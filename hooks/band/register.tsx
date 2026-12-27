import { atom, read, update, type EngineInterface, type Register } from 'claude-code'

import { boardHtml, meaningfulTitle, tasksFrom } from './board'
import {
  // the ledger, the clipboard and the webhook
  catchUp, csvRow, resume, snapshot, taskKey, webhookRequest,
  // code and tests
  addedLines, callsIn, defsIn, GREP_DEFS, hits, inProject, isCode, isSource, isTestCommand, parseDefs, testCounts,
  // figures
  addTokens, age, CACHE_WARN, cacheStats, elapsed, fmtTokens, NO_TOKENS, totalTokens,
  // sessions, programs and names
  countModels, mainModel, programPaths, projectBase, sessionTitles, taskName,
  // modes, personas and badges
  activePersona, badge, checkpointSummary, familyName, levelName, memBadge, MODE_HINTS, MODES, parsePersona, recapStep, registryIds,
  // troopers and pipelines
  brief, BUILD_DRAFT, capLines, DEBT_PATTERN, type Earlier, type Job, jobOf, JOBS, openPipeline, pendingConflicts, reportPrompt,
  RESOLVE_FILES, RESOLVE_RUN, resolveReport, runName, SCOPES, SECRET_PATHS, skillSection, trooperRole, TROOPERS,
  type Snapshot,
} from './metrics'
import { redact } from './redact'
import type { Band, Panel, Tests, Trooper } from './types'
const LEVELS = ['off', 'lite', 'full', 'ultra']
// Slate ground, emerald mark, tinted chips: fixed colours, so a light theme reads them too.
const INK = { ground: '#1e293b', pill: '#334155', edge: '#10b981', mark: '#34d399', text: '#e2e8f0', dim: '#94a3b8', rule: '#64748b', warn: '#fbbf24', bad: '#f87171', done: '#93c5fd' } as const
// VS Code draws a button's text in the theme's own colour, so there the ground has to be the theme's too.
const THEMED: Record<keyof typeof INK, string> = { ground: 'background', pill: 'userMessageBackground', edge: 'success', mark: 'success', text: 'text', dim: 'inactive', rule: 'subtle', warn: 'warning', bad: 'error', done: 'suggestion' }
// What belongs to one task. A new session begins with this, and so does the time after a /clear.
const TASK = {
  name: '', firstPrompt: '', model: '',
  spent: 0, turns: 0, turnCosts: [], busyMs: 0, shrunk: 0,
  tokens: NO_TOKENS, split: true, cache: [], cacheSkip: true,
  created: [], reused: [], removed: [], openCallers: [], tests: { state: 'none' },
  late: false, unread: false,
  panel: '', troopers: [], confirm: null, ask: null,
} satisfies Partial<Band>
const EMPTY: Band = { ...TASK, split: false, level: 'off', cost: 0, project: '', session: '', transcript: '', rev: 0 }

const band = atom({ plugin: 'bandana', key: 'band' } as const, EMPTY)
// The state may come from an older version of the band, so what that one did not have is filled in.
const load = async ($: EngineInterface): Promise<Band> => ({ ...EMPTY, ...(await read($, band)) })
const change = ($: EngineInterface, how: (b: Band) => Partial<Band>) =>
  update($, band, stored => {
    const b: Band = { ...EMPTY, ...stored }
    return { ...b, ...how(b) }
  })

const union = (known: string[], more: string[]) => Array.from(new Set(known.concat(more)))

const home = async ($: EngineInterface) => (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) // the second one on Windows
const claudeDir = async ($: EngineInterface) => (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await home($)}/.claude`

// One of the small files the hooks leave for the band and the status line. '' when it is not there.
async function flag($: EngineInterface, name: 'active' | 'band'): Promise<string> {
  try {
    const text = await $.fs.read(`${await claudeDir($)}/.bandana-${name}`)
    return text.trim()
  } catch {
    return ''
  }
}

// `/bandana band` turns the strip off and on.
const bandHidden = async ($: EngineInterface) => (await flag($, 'band')) === 'off'

// "hideStatus" hides the badges and numbers only: the frame and its buttons stay, and `/bandana band` is its own switch.
// Every read may fail: a missing file or a failing call costs that badge, never the frame.
async function readBadges($: EngineInterface): Promise<{ persona: string; mem: string; recap: string; hidden: boolean; memOff: boolean }> {
  const none = { persona: '', mem: '', recap: '', hidden: false, memOff: false }
  try {
    const dir = await claudeDir($)
    const read = (file: string) => $.fs.read(file).catch(() => '')
    // The persona and the memory switch drive controls, so they are read even when badges are hidden.
    const persona = await read(`${dir}/.bandana-persona`)
    const status = await read(`${dir}/.bandana-mem-status`)
    const memOff = status.trim().split(' ')[0] === 'mem:off'
    if (await $.fs.exists(`${dir}/.bandana-hide-status`).catch(() => false)) return { ...none, persona, hidden: true, memOff }
    const state = await read(`${await ledgerDir($)}/state.json`)
    const session = await $.session.id().catch(() => '')
    const depth = badge('', status, session)
    const recap = [recapStep(state, session), depth.startsWith('recap:') ? depth : ''].filter(Boolean).join(' · ')
    return { persona, mem: memBadge(status, state), recap, hidden: false, memOff }
  } catch {
    return none
  }
}

// The personas this install ships, straight from the registry: nothing is listed here by name.
async function readPersonas($: EngineInterface) {
  const root = `${$.plugin.root}/personas`
  const read = (file: string) => $.fs.read(`${root}/${file}`).catch(() => '')
  const ids = registryIds(await read('registry.json'))
  const all = await Promise.all(ids.map(async id => parsePersona(id, await read(`${id}/persona.json`))))
  return all.flatMap(p => (p ? [p] : []))
}

// The level the hooks work at. Nothing is written while bandana is off.
// tradeoff: all sessions share this file, so two projects show the level set last, read the per-project one if that confuses people.
async function readLevel($: EngineInterface): Promise<string> {
  const level = await flag($, 'active')
  return LEVELS.includes(level) ? level : 'off'
}

// A button does what the typed command does, so there is one implementation of each.
const run = ($: EngineInterface, command: string, args = '') => $.command.run({ command, args })

type Options = Readonly<Record<string, unknown>>

// How far a transcript has been read, and what it said so far.
type Scan = { at: number; carry: string; custom: string; ai: string; models: Map<string, number> }
const CHUNK = 1024 * 1024

// The session's sidebar name, Claude Code's own title and the model that wrote most replies. Read in ranges,
// because $.fs.read refuses a whole file over 4 MiB and transcripts grow past that; only new bytes are read.
async function scanTranscript($: EngineInterface, scans: Map<string, Scan>, transcript: string): Promise<{ titles: { custom: string; ai: string }; model: string }> {
  let scan = scans.get(transcript)
  const size = transcript === '' ? 0 : (await $.fs.stat(transcript).catch(() => undefined))?.size ?? 0
  if (!scan || size < scan.at) scan = { at: 0, carry: '', custom: '', ai: '', models: new Map() }
  scans.set(transcript, scan)
  while (scan.at < size) {
    const length = Math.min(CHUNK, size - scan.at)
    const chunk = await $.fs.read(transcript, { offset: scan.at, length }).catch(() => undefined)
    if (chunk === undefined) break
    scan.at += length
    const text = scan.carry + chunk
    const cut = text.lastIndexOf('\n') + 1
    scan.carry = text.slice(cut)
    const lines = text.slice(0, cut)
    const titles = sessionTitles(lines)
    scan.custom = titles.custom || scan.custom
    scan.ai = titles.ai || scan.ai
    countModels(lines, scan.models)
  }
  return { titles: { custom: scan.custom, ai: scan.ai }, model: mainModel(scan.models) }
}

// The session's transcript, or ''. Claude Code tells hooks where it is, but not on managed, Team and Enterprise
// machines, so it is looked for. Usually the folder is named after the project. It is not for a name over 200
// characters, or after /cd, /resume or a move to a worktree, and then every folder is tried.
// tradeoff: without session files on disk that search runs every turn, ask the engine for the path once it has it.
async function findTranscript($: EngineInterface, session: string): Promise<string> {
  const projects = `${await claudeDir($)}/projects`
  const inFolder = async (folder: string) => {
    const file = `${projects}/${folder}/${session}.jsonl`
    return (await $.fs.exists(file).catch(() => false)) ? file : ''
  }
  const root = await $.session.root().catch(() => '')
  let file = root && (await inFolder(root.replace(/[^a-z0-9]/gi, '-')))
  if (file) return file
  // In turn, because thousands of checks at the same time take longer.
  for (const { kind, name } of await $.fs.list(projects).catch(() => [])) {
    if (kind === 'dir' && (file = await inFolder(name))) return file
  }
  return ''
}

// The folder of the ledgers and the Dashboard page.
// tradeoff: it is under ~/.config on Windows too, move it to %APPDATA% together with hooks/bandana-ledger.js if that matters.
async function ledgerDir($: EngineInterface): Promise<string> {
  const config = (await $.env.get('XDG_CONFIG_HOME')) ?? `${await home($)}/.config`
  return `${config}/bandana/band`
}

const ledgerFile = (dir: string, project: string) => `${dir}/${project.replace(/[^\w.-]/g, '_')}.csv`

// '' only when there is no ledger yet. One that is there but cannot be read (open in Excel, say) is tried
// again, then thrown: taken as empty, it would cost the session its earlier counts.
async function readLedger($: EngineInterface, file: string): Promise<string> {
  for (let left = 3; ; left--) {
    if (!(await $.fs.exists(file))) return ''
    try {
      return await $.fs.read(file)
    } catch (error) {
      if (left <= 1) throw error
    }
  }
}

// A program by its full path, looked for on PATH only: Windows takes a bare name from the working folder first.
const programs = new Map<string, string>()
async function program($: EngineInterface, name: 'node' | 'git', root = ''): Promise<string> {
  const path = (await $.env.get('PATH')) ?? (await $.env.get('Path')) ?? ''
  const cwd = await $.session.cwd().catch(() => '')
  const key = [name, path, root, cwd].join('\0')
  const known = programs.get(key)
  if (known) return known
  for (const file of programPaths(path, name, [root, cwd])) {
    const stat = await $.fs.stat(file).catch(() => null)
    if (stat?.kind !== 'file') continue
    programs.set(key, file)
    return file
  }
  throw new Error(`${name} is not on PATH`)
}

type RunInit = Parameters<EngineInterface['process']['run']>[1]
const runNode = async ($: EngineInterface, script: string, args: string[], init: NonNullable<RunInit>) =>
  $.process.run([await program($, 'node', init.cwd), `${$.plugin.root}/hooks/${script}`, ...args], init)
// No file monitor: a repository's own config may name any program as one.
const runGit = async ($: EngineInterface, args: string[], init?: RunInit) =>
  $.process.run([await program($, 'git', init?.cwd), '-c', 'core.fsmonitor=false', ...args], init)

// Whether the status line now shows a ledger failure, so the next good write can clear it.
let ledgerFailed = ''

// Runs after every turn: the task's row goes into its project's ledger, and to the webhook when there is one.
async function record($: EngineInterface, now: Band, options: Options, titles: { custom: string; ai: string }) {
  const { startedAt } = await $.session.usage()
  let failed = ''
  let b = now
  if (options.ledger !== false && b.project !== '') {
    const dir = await ledgerDir($)
    const file = ledgerFile(dir, b.project)
    try {
      if (b.unread) {
        const csv = await readLedger($, file)
        b = { ...EMPTY, ...(await update($, band, x => catchUp({ ...EMPTY, ...x }, csv, taskKey(b.session, startedAt)))) }
      }
      // The one writer that locks and renames: another session may be ending a turn right now.
      const ran = await runNode($, 'bandana-ledger.js', ['upsert', file], { cwd: $.plugin.root, stdin: csvRow(snapshot(b, startedAt)) + '\n', timeoutMs: 15000 })
      if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n')[0]?.replace(/^bandana ledger: /, '') || `exit ${ran.exitCode}`)
    } catch (error) {
      failed = `bandana band: task ledger not updated: ${redact(String((error as Error)?.message ?? error)).slice(0, 160)}`
    }
    if (failed || ledgerFailed) $.ui.status(failed || undefined)
    ledgerFailed = failed
    // Where the Sessions page takes checkpoints for this session, and what it calls it.
    if (/^[A-Za-z0-9_-]{4,64}$/.test(b.session)) {
      await $.fs.write(`${dir}/sessions/${b.session}.json`, JSON.stringify({
        session: b.session, project: b.project, root: await projectRoot($), startedAt, transcript: b.transcript,
        customTitle: titles.custom, aiTitle: titles.ai, firstPrompt: b.firstPrompt,
      })).catch(() => undefined)
    }
    // The page is a file that a reload reads again, so it has to follow the ledger.
    await writeBoard($, dir).catch(() => undefined)
  }
  // Without the session's earlier turns the counts are too low, and a receiver would take them for the total.
  if (!b.unread) await post($, snapshot(b, startedAt), options, failed)
}

// Sends one task to the webhook from the settings. `status` is the line to leave in place when that works.
async function post($: EngineInterface, task: Snapshot, options: Options, status: string) {
  const [url, token] = [options.webhookUrl, options.webhookToken].map(option => (typeof option === 'string' ? option.trim() : ''))
  if (!url) return
  const say = (problem: string) => $.ui.status(`bandana band: ${problem}`)
  const request = webhookRequest(url, token ?? '', options.sendNames !== false, task)
  if ('refused' in request) return say(request.refused)
  // The turn does not wait for the answer.
  void $.http.fetch(request.url, request.init).then(
    answer => (answer.ok ? $.ui.status(status || undefined) : say(`webhook answered ${answer.status}`)),
    () => say('webhook unreachable'),
  )
}

// Writes the Dashboard page from every project's ledger and what the hooks and the server left next to them.
async function writeBoard($: EngineInterface, dir: string) {
  const text = (name: string) => $.fs.read(`${dir}/${name}`).catch(() => '') // a missing file is an empty panel
  const files = await $.fs.list(dir).catch(() => [])
  const ledgers = files.filter(({ kind, name }) => kind === 'file' && name.endsWith('.csv'))
  const tasks = (await Promise.all(ledgers.map(({ name }) => text(name)))).flatMap(tasksFrom)
  const memory = await text('state.json')
  const sessions = await text('sessions.json')
  await $.fs.write(`${dir}/board.html`, boardHtml(tasks, await $.clock.now(), memory, sessions, false, await text('kg.json')))
}

// Serves the board on 127.0.0.1 and opens it at a tab. The launcher starts the server detached and exits
// as soon as it answers, so nothing here waits on the server itself.
async function openServed($: EngineInterface, tab: 'analytics' | 'pr-pipeline'): Promise<string> {
  // The page the server falls back to on a Node too old to build it.
  const dir = await ledgerDir($)
  await writeBoard($, dir).catch(() => undefined)
  // The page names no folder in its address, so the project to show is left here for the server.
  if (tab === 'pr-pipeline') await $.fs.write(`${dir}/pr-pipeline-open.json`, JSON.stringify({ root: await projectRoot($), at: await $.clock.now() })).catch(() => undefined)
  const root = $.plugin.root
  const ran = await runNode($, 'bandana-analytics-server.js', ['--background', '--tab', tab], { cwd: root, timeoutMs: 10000 })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n')[0] || `exit ${ran.exitCode}`)
  return ran.stdout.trim()
}

const projectRoot = async ($: EngineInterface) => (await $.session.repo().catch(() => null))?.root ?? (await $.session.cwd().catch(() => ''))

// What the checkpoint tool knows of this session: how many, and the last manual one.
async function readCheckpoints($: EngineInterface, session: string) {
  const text = /^[A-Za-z0-9_-]{4,64}$/.test(session) ? await $.fs.read(`${await ledgerDir($)}/checkpoints/${session}.json`).catch(() => '') : ''
  return checkpointSummary(text)
}

type Answer = { ok?: boolean; pending?: boolean; error?: string; shortId?: string; backupShortId?: string; skipped?: unknown[]; kept?: unknown[]; screenshot?: { captured?: boolean; reason?: string } }

// The checkpoint tool does the change in a detached worker (--background), so a reload of the band cannot cut it off.
async function checkpointTool($: EngineInterface, args: string[]): Promise<Answer> {
  const root = $.plugin.root
  const ran = await runNode($, 'bandana-checkpoints.js', [...args, '--background'], { cwd: root, timeoutMs: 100000 })
  try {
    return JSON.parse(ran.stdout.trim().split('\n').pop() ?? '') as Answer
  } catch {
    return { ok: false, error: ran.stderr.trim().split('\n')[0] || `exit ${ran.exitCode}` }
  }
}

async function endTrooper($: EngineInterface, id: string, status: Trooper['status']) {
  const { troopers } = await load($)
  const takes = (t: Trooper) => t.id === id && (t.status === 'running' || (t.status === 'done' && status !== 'done'))
  if (!troopers.some(takes)) return
  const now = await $.clock.now()
  await update($, band, b => ({ ...EMPTY, ...b, troopers: (b?.troopers ?? []).map(t => (takes(t) ? { ...t, status, ended: t.ended ?? now } : t)) }))
}

// The scan for a trooper with no shell. `empty` says why there is nothing to send.
async function scanRepo($: EngineInterface, job: 'debt' | 'audit', root: string): Promise<{ data: string } | { empty: string }> {
  const options = { cwd: root, timeoutMs: 120000 }
  if (job === 'audit') {
    const ran = await runNode($, 'bandana-audit.js', [root], options)
    if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n')[0] || `audit exit ${ran.exitCode}`)
    return { data: capLines(redact(ran.stdout)) }
  }
  const search = (flags: string[]) => runGit($, ['grep', ...flags, '-nE', DEBT_PATTERN, '--', '.', ':!BANDANA-DEBT.md', ...SECRET_PATHS], options)
  let ran = await search(['--untracked'])
  // Outside a repository git grep still searches the folder.
  if (ran.exitCode > 1) ran = await search(['--no-index', '--exclude-standard'])
  if (ran.exitCode === 1) return { empty: 'No tradeoff debt found. Clean ledger.' }
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n')[0] || `git grep exit ${ran.exitCode}`)
  return { data: capLines(redact(ran.stdout)) }
}

// An earlier run that still holds, fully or except for some files. Any trouble means: just run it.
async function earlierRun($: EngineInterface, job: Exclude<Job, 'build'>): Promise<Omit<NonNullable<Band['ask']>, 'session'> | null> {
  try {
    const root = await projectRoot($)
    const ran = await runNode($, 'bandana-agent-logs.js', ['check', '--scope', SCOPES[job], '--agent', `trooper-${JOBS[job].role}`, '--root', root, '--json'], { cwd: root, timeoutMs: 6000 })
    const found = JSON.parse(ran.stdout)
    if (!['reuse', 'delta'].includes(found.decision) || !found.matchedRun || !found.unchangedSummary) return null
    return { job, runId: String(found.matchedRun.runId), ageMs: Number(found.ageMs) || 0, files: (found.changedFiles ?? []).map(String), delta: found.decision === 'delta' && String(found.unchangedSummary).length <= 4000 && !found.truncated, summary: redact(String(found.unchangedSummary)) }
  } catch {
    return null
  }
}

// Counts a cached result that was used; a miss only leaves the counter short.
async function countReuse($: EngineInterface, runId: string) {
  const root = await projectRoot($)
  await runNode($, 'bandana-agent-logs.js', ['mark-reused', '--run', runId], { cwd: root, timeoutMs: 6000 }).catch(() => undefined)
}

// Starts the trooper behind a button and returns what to tell the person.
async function startTrooper($: EngineInterface, job: Exclude<Job, 'build'>, again: { delta?: Earlier; supersedes?: string } = {}): Promise<string> {
  const { label, role } = JOBS[job]
  const root = await projectRoot($)
  const found = job === 'review' ? { data: '' } : await scanRepo($, job, root)
  if ('empty' in found) return found.empty
  // Inlined, not read by the trooper: in another project the plugin folder is outside its workspace.
  const skill = job === 'audit' ? '' : await $.fs.read(`${$.plugin.root}/skills/bandana-${job}/SKILL.md`).catch(() => '')
  const rules = job === 'review' ? skillSection(skill, '## Read-only', '## 4.') : skillSection(skill, '## 2.', '## 3.')
  const started = await $.agent.spawn({ subagentType: `bandana:trooper-${role}`, description: runName(job), prompt: brief(job, { root, rules, data: found.data, ...again }) })
  if (started.deny !== undefined) return `bandana: ${label} did not start: ${redact(started.deny).slice(0, 120)}`
  return `${label}: trooper-${role} started`
}

// Puts the hand-off in the prompt box. Nothing is sent and no file is touched until the person presses Enter.
async function stageBuild($: EngineInterface) {
  const { text } = await $.prompt.read()
  if (text.startsWith(BUILD_DRAFT)) return 'Build is already in the prompt box'
  const filled = await $.prompt.fill({ text: BUILD_DRAFT + text })
  return filled.isFilled ? 'Build: finish the Task line, then press Enter' : `To hand off, type: ${BUILD_DRAFT}<your task>`
}

// The conflicted files a hand-off from the Dashboard is waiting on, in this project.
async function waitingConflicts($: EngineInterface) {
  const text = await ledgerDir($).then(dir => $.fs.read(`${dir}/git-handoff.json`)).catch(() => '')
  return text ? pendingConflicts(text, await projectRoot($), await $.clock.now()) : 0
}

// The task-to-PR pipeline of this project that needs the person most, or none.
async function currentPipeline($: EngineInterface) {
  const text = await ledgerDir($).then(dir => $.fs.read(`${dir}/pr-pipelines.json`)).catch(() => '')
  return text ? openPipeline(text, await projectRoot($)) : null
}

// One or two files go to trooper-builder; more go in the prompt box, unsent.
async function resolveConflicts($: EngineInterface): Promise<string> {
  const plugin = $.plugin.root
  const ran = await runNode($, 'bandana-git.js', ['handoff', '--root', await projectRoot($)], { cwd: plugin, timeoutMs: 15000 })
  const found = JSON.parse(ran.stdout.trim().split('\n').pop() || '{}') as { ok?: boolean; prompt?: string; files?: string[] }
  if (!found.ok || !found.prompt || !found.files) return 'bandana: no conflict hand-off is waiting for this project'
  if (found.files.length <= RESOLVE_FILES) {
    const started = await $.agent.spawn({ subagentType: 'bandana:trooper-builder', description: RESOLVE_RUN, prompt: `${found.prompt}\n\nYou cannot run commands: instead of running tests, name the command that would check these files.` })
    if (started.deny !== undefined) return `bandana: Resolve did not start: ${redact(started.deny).slice(0, 120)}`
    return 'Resolve: trooper-builder started'
  }
  const { text } = await $.prompt.read()
  if (text.startsWith(found.prompt.slice(0, 80))) return 'The resolution prompt is already in the prompt box'
  const filled = await $.prompt.fill({ text: found.prompt + (text ? '\n\n' + text : '') })
  return filled.isFilled ? `Resolve: ${found.files.length} files are more than trooper-builder takes. Check the prompt, then press Enter` : 'bandana: use Copy Resolution Prompt on the Dashboard'
}

// Redraws each second while the Troopers panel shows a running one, so its elapsed time moves; stops itself otherwise.
let ticker: { cancel: () => void } | undefined
function tick($: EngineInterface) {
  ticker ??= $.clock.every(1000, () => {
    void load($).then(async b => {
      if (b.panel === 'troopers' && b.troopers.some(t => t.status === 'running')) {
        await update($, band, x => ({ ...EMPTY, ...x, rev: (x?.rev ?? 0) + 1 }))
        return
      }
      ticker?.cancel()
      ticker = undefined
    })
  })
}

// Makes the band this session's: its level, project, ledger row and cost so far. Gives back the definitions the
// project has at this point, which is what later code can reuse.
async function start($: EngineInterface): Promise<Map<string, string>> {
  const defined = await runGit($, ['grep', '--untracked', '-nE', GREP_DEFS]).catch(() => undefined)
  const level = await readLevel($)
  const project = projectBase(await projectRoot($))
  const session = await $.session.id().catch(() => '')
  const usage = await $.session.usage().catch(() => undefined)
  const csv = usage ? await readLedger($, ledgerFile(await ledgerDir($), project)).catch(() => null) : ''
  const key = usage ? taskKey(session, usage.startedAt) : ''
  // A trooper whose end was missed (a reload in between) is no longer in the engine's list.
  const alive = await $.agent.list().catch(() => undefined)
  const now = await $.clock.now().catch(() => 0)
  await update($, band, b => {
    // Another session's pending rollback question does not carry over.
    const confirm = b?.confirm?.session === session ? b.confirm : null
    // Nor does its first prompt.
    const firstPrompt = b?.session && b.session !== session ? '' : (b?.firstPrompt ?? '')
    // Another session's troopers do not carry over, and every start opens closed.
    const troopers = (b?.session && b.session !== session ? [] : (b?.troopers ?? [])).map(t =>
      t.status === 'running' && alive && !alive.some(a => a.id === t.id && ['pending', 'running', 'waiting'].includes(a.status)) ? { ...t, status: 'stopped' as const, ended: now } : t,
    )
    const base = { ...EMPTY, ...b, level, panel: '' as const, troopers, project, session, confirm, firstPrompt, cost: usage?.cost?.usd ?? b.cost }
    const resumed = resume(base, csv ?? '', key)
    // Counts kept from before a reload stand on their own; a band at zero has to add the row's later.
    const unread = (b?.session === session && b.unread) || (csv === null && totalTokens(base.tokens) === 0 && base.busyMs === 0)
    // Stays true for the session once seen: tokens counted later do not make the earlier ones known.
    const late = (b?.session === session && b.late) || (resumed === base && (usage?.cost?.usd ?? 0) > 0 && totalTokens(base.tokens) === 0)
    // The ledger keeps no input and cache split, so tokens taken from it have none to show.
    const split = totalTokens(resumed.tokens) === 0 || (b?.session === session && b.split === true && resumed.tokens === base.tokens)
    return { ...resumed, late, split, unread, cacheSkip: true }
  })
  return parseDefs(defined?.exitCode === 0 ? defined.stdout : '')
}

// What an edit did to the project's definitions, and whether it calls any that were there before.
async function noteEdit($: EngineInterface, file: string, before: string, after: string, known: Map<string, string>) {
  const had = defsIn(file, before)
  const has = defsIn(file, after)
  const source = isSource(file)
  await change($, b => ({
    removed: union(b.removed, had.filter(name => !has.includes(name))),
    ...(source && { created: union(b.created, has.filter(name => !had.includes(name))), reused: union(b.reused, callsIn(addedLines(before, after), known, has)) }),
    ...(isCode(file) && b.tests.state !== 'none' && { tests: { ...b.tests, state: 'stale' } }),
  }))
}

// The removed definitions that something still calls, each with those places. One that was only moved is left out.
// tradeoff: this goes by name, so a call to a namesake in another module counts too, resolve imports if that gets noisy.
async function brokenCalls($: EngineInterface, removed: string[]): Promise<Map<string, string[]>> {
  const broken = new Map<string, string[]>()
  for (const name of removed) {
    const grep = await runGit($, ['grep', '--untracked', '-nw', '-e', name]).catch(() => undefined)
    const found = hits(grep?.stdout ?? '')
    const isCall = new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}\\s*\\(`)
    const places = found.flatMap(({ file, line, text }) => (isCall.test(text) ? [`${file}:${line}`] : []))
    const moved = found.some(({ file, text }) => defsIn(file, text.trimStart()).includes(name))
    if (places.length && !moved) broken.set(name, places)
  }
  return broken
}

export const register: Register = (on, options) => {
  // Definitions from before this session: what new code can reuse.
  let known = new Map<string, string>()
  // The checkpoint command still running, so a second press does nothing.
  let busy = ''
  let loadedAt = 0
  // What each transcript has been read up to, so a turn reads only what it added.
  const scans = new Map<string, Scan>()
  // Buttons whose trooper is being prepared, so a second press does nothing.
  const starting = new Set<Job>()
  let resolving = false
  // A hand-off is staged in the browser, so nothing here says when: looked for every few seconds.
  let watcher: { cancel: () => void } | undefined
  let waiting = 0
  let pipelineShown = ''

  on('session.start', async ($, e, next) => {
    loadedAt = await $.clock.now().catch(() => 0)
    known = await start($)
    watcher?.cancel()
    watcher = $.clock.every(5000, () => {
      void waitingConflicts($).then(async count => {
        if (count === waiting) return
        waiting = count
        await update($, band, x => ({ ...EMPTY, ...x, rev: (x?.rev ?? 0) + 1 }))
      }).catch(() => undefined)
      void currentPipeline($).then(async found => {
        const label = found?.label ?? ''
        if (label === pipelineShown) return
        pipelineShown = label
        await update($, band, x => ({ ...EMPTY, ...x, rev: (x?.rev ?? 0) + 1 }))
      }).catch(() => undefined)
    })
    return next(e)
  }).catch(($, e, next) => next(e))

  // These three move the conversation to another session id without a session.start, and the band would show "off"
  // until the end of the first turn. No other command is hooked: the engine puts the name of every plugin that
  // hooks a command in front of what the command prints.
  // tradeoff: bandana-activate.js may set the default level just after this, so a level chosen before /clear can show for one turn, use a later event if the engine gets one.
  on('command.run', { command: ['clear', 'resume', 'branch'] }, async ($, e, next) => {
    const before = await $.session.id()
    const result = await next(e)
    const moved = (await $.session.id()) !== before
    if (moved) known = await start($).catch(() => known)
    return result
  }).catch(($, e, next) => next(e))

  // A compaction rewrites the conversation, so the next turn's cache write says nothing about the prefix.
  on('session.compact', async ($, e, next) => {
    await change($, () => ({ cacheSkip: true }))
    return next(e)
  }).catch(($, e, next) => next(e))

  // A model switch drops a warm cache. Said, never blocked. A plugin reload has no event: the help card covers it.
  on('classic.PreModelSwitch', async ($, e, next) => {
    if (e.prompt_cache_warm) $.ui.toast(`Warm prompt cache: this switch re-caches ~${fmtTokens(e.context_tokens)} tokens (about $${e.estimated_cache_write_usd.toFixed(2)})`)
    return next(e)
  }).catch(($, e, next) => next(e))

  // After a /clear the counters are the next task's. The cost so far stays, to measure the next turn from.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') await change($, () => TASK)
    return next(e)
  }).catch(($, e, next) => next(e))

  // Troopers are seen starting and reporting here, so the strip redraws itself. Neither event is ever held up.
  on('agent.spawn', async ($, e, next) => {
    const role = trooperRole(e.subagentType)
    const result = await next(e)
    if (role !== undefined && result.deny === undefined && result.agentId !== undefined) {
      const state = await ledgerDir($).then(dir => $.fs.read(`${dir}/state.json`)).catch(() => '')
      const session = await $.session.id().catch(() => '')
      const started = await $.clock.now()
      // The band's own spawns come through here too; their name says which button, so the report can be delivered.
      const run: Trooper = { id: result.agentId, role, job: jobOf(e.description), resolve: e.description === RESOLVE_RUN, task: redact(e.description ?? '').slice(0, 48), step: recapStep(state, session), started, ended: null, status: 'running' }
      await update($, band, b => ({ ...EMPTY, ...b, troopers: [...(b?.troopers ?? []).filter(t => t.id !== run.id), run].slice(-60) }))
      if ((await load($)).panel === 'troopers') tick($)
    }
    return result
  }).catch(($, e, next) => next(e))

  // A report of an agent a plugin started reaches no conversation by itself, so a button's is taken here
  // and submitted once: consuming it keeps a host that would deliver it from showing it twice.
  on('agent.report', async ($, e, next) => {
    const run = (await load($)).troopers.find(t => t.id === e.agentId)
    const job = run?.job
    await endTrooper($, e.agentId, e.status === 'completed' ? 'done' : e.status).catch(() => undefined)
    if (job === undefined && !run?.resolve) return next(e)
    const label = job ? JOBS[job].label : 'Resolve'
    const reviewed = await next(e)
    if (reviewed.consumed !== undefined) return reviewed
    if (e.status !== 'completed' || reviewed.text.trim() === '') $.ui.toast(`bandana: the ${label} trooper ${e.status === 'completed' ? 'returned nothing' : e.status}`)
    // From a timer: a submit made inside this hook is refused, as it would wait on the turn the hook holds.
    else $.clock.after(0, () => void $.prompt.submit({ text: job ? reportPrompt(job, redact(reviewed.text), reviewed.warning) : resolveReport(redact(reviewed.text), reviewed.warning) }).catch(error => $.ui.toast(`bandana: could not show the ${label} report: ${redact(String(error?.message ?? error)).slice(0, 100)}`)))
    return { consumed: 'bandana delivers the reports of its own buttons' }
  }).catch(($, e, next) => next(e))

  // A task is called after its first prompt until the session gets a title.
  on('prompt.submit', async ($, e, next) => {
    const text = e.text.trim()
    const typed = e.origin.kind !== 'plugin' && !text.startsWith('/')
    const name = typed ? taskName(text) : ''
    if (meaningfulTitle(name)) await change($, b => ({ name: b.name || name, firstPrompt: b.firstPrompt || name }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    if (e.tool === 'Bash') {
      const result = await next(e)
      if (result.deny === undefined && isTestCommand(e.command)) {
        const tests: Tests = { state: result.isError ? 'fail' : 'pass', ...testCounts(result.text ?? '') }
        await change($, () => ({ tests }))
      }
      return result
    }
    if (e.tool !== 'Write' && e.tool !== 'Edit') return next(e)
    // A scratch script somewhere else is not part of the project's code.
    const root = await projectRoot($)
    if (root === '' || !inProject(e.file_path, root)) return next(e)
    // What a Write replaces has to be read before it happens.
    const [before, after] = e.tool === 'Edit' ? [e.old_string, e.new_string] : [await $.fs.read(e.file_path).catch(() => ''), e.content]
    const result = await next(e)
    if (result.deny === undefined && !result.isError) await noteEdit($, e.file_path, before, after, known)
    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const { usage: used, agentId } = e
    if (agentId !== undefined) {
      // Only the tokens of a subagent are added: its cost is part of the session's, which the main turn reads.
      if (used) await change($, b => ({ tokens: addTokens(b.tokens, used) }))
      // The fallback end of a trooper run: a report may never come.
      await endTrooper($, agentId, 'done').catch(() => undefined)
      return next(e)
    }

    const total = (await $.session.usage()).cost?.usd
    const turns = await $.session.turns()
    const level = await readLevel($)
    const session = await $.session.id()
    const past = await load($)
    // Looked for now, because the file is only there after the first turn, and /clear, /resume, /cd or a worktree move it.
    const same = projectBase(past.transcript) === `${session}.jsonl` && (await $.fs.exists(past.transcript).catch(() => false))
    const transcript = same ? past.transcript : await findTranscript($, session)
    const { titles, model } = await scanTranscript($, scans, transcript)
    // hooks/bandana-shrink.js adds up what it kept out of context, per session (an estimate).
    const shrunkFile = await $.fs.read(`${await ledgerDir($)}/shrink/${session}.json`).catch(() => '')
    let shrunk = 0
    try { shrunk = Number(JSON.parse(shrunkFile || '{}').tokens) || 0 } catch { /* a torn write: count it next turn */ }
    const broken = await brokenCalls($, past.removed)

    const b = await change($, b => {
      const cost = total ?? b.cost
      // The session's total only falls when the engine began counting again, and then all of it is this turn's.
      const turn = cost < b.cost ? cost : cost - b.cost
      const cache = { input: used?.input_tokens ?? 0, read: used?.cache_read_input_tokens ?? 0, write: used?.cache_creation_input_tokens ?? 0 }
      return {
        level, session, transcript, shrunk,
        name: titles.custom || titles.ai || b.name,
        model: model || b.model,
        // The session's own totals where there are any, so a reload or a second copy of the band does not count twice.
        turns,
        cost,
        spent: total ?? b.spent + turn,
        turnCosts: b.turnCosts.concat(turn).slice(-20),
        busyMs: b.busyMs + e.durationMs,
        ...(used && { tokens: addTokens(b.tokens, used), cacheSkip: false, cache: b.cacheSkip ? b.cache : b.cache.concat(cache).slice(-5) }),
        removed: [...broken.keys()],
        openCallers: [...broken.values()].flat(),
      }
    })
    await record($, b, options, titles).catch(() => $.ui.status('bandana band: could not write the task ledger'))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await bandHidden($))) return next(e)
    // What other mods draw in this place goes under the strip. It rejects when there are none, as in the tests.
    const below = await next(e).catch(() => undefined)

    const b = await load($).catch(() => EMPTY)
    const badges = await readBadges($)
    // The flag, not the stored level: at a fresh start the band can be set up before the flag is written.
    const level = await readLevel($)
    const now = await $.clock.now().catch(() => 0)
    const session = await $.session.id().catch(() => b.session)
    const points = await readCheckpoints($, session).catch(() => checkpointSummary(''))
    const confirm = b.confirm?.session === session ? b.confirm : null
    const ask = b.ask?.session === session ? b.ask : null
    const open: Panel = confirm || (b.panel === 'details' && badges.hidden) ? '' : b.panel
    const flag = badges.persona.trim()
    // Read only when the list shows, or when the flag leaves the default level to be looked up.
    const personas = open === 'persona' || (flag !== '' && flag !== 'off' && !flag.includes(':')) ? await readPersonas($).catch(() => []) : []
    const active = activePersona(flag, personas)
    const troopers = Array.isArray(b.troopers) ? b.troopers : []
    const running = troopers.filter(t => t.status === 'running').length

    const redraw = () => update($, band, x => ({ ...EMPTY, ...x, rev: (x?.rev ?? 0) + 1 }))
    const show = (panel: Panel) => update($, band, x => ({ ...EMPTY, ...x, panel }))
    // Opening one panel closes any other: there is only the one field.
    const flip = (panel: Panel) => async () => {
      await show(open === panel ? '' : panel)
      if (panel === 'troopers' && open !== panel && running > 0) tick($)
    }
    const close = (then: () => unknown) => async () => {
      await show('')
      then()
    }
    // Never awaited by a press: a command can take a whole turn, and a press has ten seconds.
    // The flag files change when it has run, so the strip is drawn again then.
    const launch = (command: string, args = '') => {
      void run($, command, args)
        .then(() => redraw())
        .catch(() => $.ui.toast(`bandana band: could not run /${command}`))
    }
    const later = e.props.isWorking ? ' · applies after this turn' : ''
    const setLevel = async (chosen: string) => {
      await update($, band, x => ({ ...EMPTY, ...x, level: chosen, panel: '' as const }))
      $.ui.toast(`Mode: ${MODES[chosen] ?? chosen}${later}`)
      launch('bandana:bandana', chosen)
    }
    const setPersona = (words: string, label: string) =>
      close(() => {
        $.ui.toast(`Persona: ${label}${later}`)
        launch('bandana:bandana', `persona ${words}`)
      })
    const openDashboard = (tab: 'analytics' | 'pr-pipeline') => {
      $.ui.toast('Opening Dashboard…')
      void openServed($, tab)
        .then(url => $.ui.toast(`Dashboard: ${url}`))
        .catch(error => $.ui.toast(`bandana band: could not open Dashboard: ${redact(String(error?.message ?? error)).slice(0, 120)}`))
    }
    // The one way Tools and Troopers start a trooper. Never awaited by a press: a scan can take longer than ten seconds.
    const dispatch = (job: Job) => {
      const { label } = JOBS[job]
      const failed = (error: unknown) => $.ui.toast(`bandana band: could not start ${label}: ${redact(String((error as Error)?.message ?? error)).slice(0, 100)}`)
      if (job === 'build') {
        void stageBuild($).then(said => $.ui.toast(said)).catch(failed)
        return
      }
      if (starting.has(job) || troopers.some(t => t.job === job && t.status === 'running')) {
        $.ui.toast(`bandana: ${label} is already running`)
        return
      }
      if (ask?.job === job) {
        $.ui.toast(`${label}: choose in the strip`)
        return
      }
      starting.add(job)
      $.ui.toast(`${label}: preparing…`)
      void earlierRun($, job)
        .then(async found => {
          if (!found) return startTrooper($, job)
          await update($, band, x => ({ ...EMPTY, ...x, ask: { ...found, session } }))
          return `${label}: an earlier result still ${found.delta ? 'mostly ' : ''}holds, choose in the strip`
        })
        .then(said => $.ui.toast(said))
        .catch(failed)
        .finally(() => starting.delete(job))
    }
    const answerAsk = () => update($, band, x => ({ ...EMPTY, ...x, ask: null }))
    const useCached = async (chosen: NonNullable<Band['ask']>) => {
      await answerAsk()
      const note = `Cached from ${elapsed(chosen.ageMs)} ago (run ${chosen.runId}); nothing was run.${chosen.files.length ? ` Changed since: ${chosen.files.join(', ')}.` : ''}`
      // Not awaited: submitting can take a whole turn. Counted only once it is in.
      void $.prompt.submit({ text: reportPrompt(chosen.job, chosen.summary, note) })
        .then(() => countReuse($, chosen.runId))
        .catch(error => $.ui.toast(`bandana: could not show the cached ${JOBS[chosen.job].label} report: ${redact(String(error?.message ?? error)).slice(0, 100)}`))
    }
    // An Audit is brought up to date by a new scan; a trooper is started only when that cannot tell.
    const scriptedDelta = async (chosen: NonNullable<Band['ask']>) => {
      const root = await projectRoot($)
      const ran = await runNode($, 'bandana-agent-logs.js', ['delta', '--run', chosen.runId], { cwd: root, timeoutMs: 120000 })
      const report = ran.exitCode === 0 ? redact(ran.stdout.trim()) : ''
      if (!report) return startTrooper($, chosen.job, { delta: chosen })
      // Not awaited: submitting can take a whole turn.
      void $.prompt.submit({ text: reportPrompt(chosen.job, report, 'The scan was run again; no trooper was started.') })
        .then(() => countReuse($, chosen.runId))
        .catch(error => $.ui.toast(`bandana: could not show the ${JOBS[chosen.job].label} report: ${redact(String(error?.message ?? error)).slice(0, 100)}`))
      return `${JOBS[chosen.job].label}: scanned again, no trooper needed`
    }
    const runAgain = async (chosen: NonNullable<Band['ask']>, delta: boolean) => {
      await answerAsk()
      const { job } = chosen
      if (starting.has(job)) return
      starting.add(job)
      void (delta && job === 'audit' ? scriptedDelta(chosen) : startTrooper($, job, delta ? { delta: chosen } : { supersedes: chosen.runId }))
        .then(said => $.ui.toast(said))
        .catch(error => $.ui.toast(`bandana band: could not start ${JOBS[job].label}: ${redact(String(error?.message ?? error)).slice(0, 100)}`))
        .finally(() => starting.delete(job))
    }
    const MEMORY_OFF = 'Memory is off: run /bandana mem on first'
    // /bandana mem compact, run as the command line does it: no model turn, and the counts come back.
    const condense = () => {
      if (badges.memOff) {
        $.ui.toast(MEMORY_OFF)
        return
      }
      if (busy !== '') {
        $.ui.toast(`bandana: a ${busy} is still running`)
        return
      }
      busy = 'condense'
      const root = $.plugin.root
      void $.session
        .root()
        .then(project => runNode($, 'bandana-mem.js', ['--project', project, '--session', session, 'compact'], { cwd: root, timeoutMs: 60000 }))
        .then(ran => {
          const said = redact(ran.stdout.trim().split('\n')[0] ?? '').replace(/^BANDANA MEMORY:\s*/, '').replace(/\s*Confirm in one short line\.?$/, '')
          if (ran.exitCode !== 0 || said === '') $.ui.toast('bandana: memory was not condensed')
          else $.ui.toast(/memory is off/i.test(said) ? MEMORY_OFF : `Memory graph ${said.slice(0, 200)}`)
        })
        .catch(error => $.ui.toast(`bandana band: could not condense: ${redact(String(error?.message ?? error)).slice(0, 100)}`))
        .finally(() => {
          busy = ''
        })
    }
    // Runs one checkpoint command off the press; a second press while it runs says so.
    const checkpointRun = (what: 'checkpoint' | 'rollback', args: () => Promise<string[]>, done: (a: Answer) => string) => {
      if (busy !== '') {
        $.ui.toast(`bandana: a ${busy} is still running`)
        return
      }
      busy = what
      $.ui.toast(what === 'rollback' ? 'Rolling back…' : 'Creating checkpoint…')
      void args()
        .then(list => checkpointTool($, list))
        .then(a => $.ui.toast(a.pending ? `bandana: the ${what} is still running; check Sessions in a moment` : a.ok ? done(a) : `bandana: ${what} failed: ${redact(a.error ?? 'no answer').slice(0, 140)}`))
        .catch(error => $.ui.toast(`bandana: ${what} result unknown, check Sessions: ${redact(String(error?.message ?? error)).slice(0, 100)}`))
        .finally(() => {
          busy = ''
          void redraw().catch(() => undefined)
        })
    }
    const createCheckpoint = () =>
      checkpointRun(
        'checkpoint',
        async () => ['create', '--session', session, '--root', await projectRoot($), ...(b.name === '' ? [] : ['--label', b.name])],
        a => `Checkpoint ${a.shortId} saved${a.screenshot?.captured === false && a.screenshot.reason !== 'turned off' ? ` (no screenshot: ${a.screenshot.reason})` : ''}`,
      )
    // Read again at the press: the Sessions page may have added or deleted checkpoints since the last turn.
    const askRollback = async () => {
      const { last: target } = await readCheckpoints($, session)
      if (!target) {
        $.ui.toast('No checkpoint yet: click Checkpoint first')
        await redraw()
        return
      }
      await update($, band, x => ({ ...EMPTY, ...x, panel: '' as const, confirm: { id: target.id, shortId: target.shortId, session } }))
    }
    const cancelRollback = () => update($, band, x => ({ ...EMPTY, ...x, confirm: null }))
    const rollBack = async (target: { id: string; shortId: string }) => {
      await cancelRollback()
      checkpointRun(
        'rollback',
        async () => ['rollback', '--id', target.id],
        a => `Rolled back to ${target.shortId} · backup ${a.backupShortId}${a.skipped?.length ? ` · ${a.skipped.length} skipped, see Sessions` : ''}${a.kept?.length ? ` · ${a.kept.length} left as they are` : ''}`,
      )
    }

    const { Box, Text, Button } = $.ui.resolve(e)
    const terminal = e.surface === 'terminal'
    const vscode = e.surface === 'vscode'
    const ink = vscode ? THEMED : INK
    // bodyColumns counts terminal cells; 0 means not measured yet, and a graphical surface then gets a safe guess.
    const columns = e.props.bodyColumns > 0 ? e.props.bodyColumns : undefined
    // Off the terminal the frame's border and padding take cells too.
    const room = terminal ? (columns ?? Infinity) : (columns ?? 80) - 3
    const stack = (mine: NonNullable<typeof below>) => (below ? <Box flexDirection="column">{mine}{below}</Box> : mine)

    type Item = { cells: number; node: unknown }
    // main: the one accent button. on: a toggle that is open or chosen. live: something is running. muted: nothing to act on yet.
    type Look = { main?: boolean; on?: boolean; live?: boolean; muted?: boolean }
    const nodes = (items: Item[]) => items.map(i => i.node as never)
    const taken = (items: Item[]) => items.reduce((sum, i) => sum + i.cells + 1, -1)
    const text = (key: string, value: string, color: string = ink.dim, bold = false): Item => ({
      cells: value.length,
      node: (
        <Text key={key} color={color} bold={bold} wrap="truncate-end">
          {value}
        </Text>
      ),
    })
    // Around every graphical button, and only its colour changes: they stay level, and opening a panel moves nothing.
    const ring = (key: string, child: unknown, lit = false) => (
      <Box key={`ring-${key}`} flexShrink={0} borderStyle="round" borderColor={lit ? ink.edge : ink.ground}>
        {child as never}
      </Box>
    )
    const button = (key: string, label: string, onPress: () => unknown, how: Look = {}): Item => {
      const color = how.muted ? ink.dim : how.on || how.live ? ink.mark : ink.text
      if (terminal) {
        return {
          cells: label.length,
          node: (
            <Button key={key} plain label={label} onPress={onPress}>
              <Text backgroundColor={how.main ? ink.edge : ink.pill} color={how.main ? ink.ground : color} bold={how.main === true || how.on === true}>
                {label}
              </Text>
            </Button>
          ),
        }
      }
      // VS Code fills every Button that is not dim with the theme's blue, whatever its variant: there all but the main one are dim.
      const node = how.main ? (
        <Button key={key} label={label} variant="primary" onPress={onPress} />
      ) : (
        <Button key={key} label={label} variant="secondary" dimColor={vscode || how.muted} onPress={onPress} />
      )
      return { cells: label.length + 3, node: ring(key, node, how.on || how.live) }
    }
    const trigger = (key: Exclude<Panel, ''>, label: string, how: Look = {}) => button(key, label, flip(key), { ...how, on: open === key })
    const arrow = (key: Panel) => (open === key ? '▴' : '▾')
    // A fixed-width column: VS Code has no monospaced Text, so padding with spaces does not line anything up.
    const column = (key: string, cells: number, child: unknown) => (
      <Box key={key} width={cells} flexShrink={0}>
        {child as never}
      </Box>
    )
    // Two groups pushed apart on one line. Only a graphical row that cannot fit wraps, so no control is ever cut off.
    const rail = (key: string, left: Item[], right: Item[]) => {
      const wrap = !terminal && taken([...left, ...right]) > room ? 'wrap' : 'nowrap'
      return (
        <Box key={key} flexDirection="row" flexWrap={wrap} justifyContent={left.length > 0 ? 'space-between' : 'flex-end'} alignItems="center" gap={1}>
          {[left, right].map((group, i) =>
            group.length > 0 ? (
              <Box key={`${key}-${i}`} flexDirection="row" flexWrap={wrap} alignItems="center" gap={1}>
                {nodes(group)}
              </Box>
            ) : null,
          )}
        </Box>
      )
    }
    const fits = (left: Item[], right: Item[]) => taken([...left, ...right]) <= room

    // ---- row 1: who, and the safety buttons ----
    const name = text('name', 'BANDANA', ink.mark, true)
    const mode = trigger('mode', `${MODES[level] ?? level} ${arrow('mode')}`)
    const bare = trigger('persona', `Persona ${arrow('persona')}`)
    const who = badges.hidden || !active ? bare : trigger('persona', `${active.level === '' || active.level === active.id ? familyName(active.id) : levelName(active.id, active.level)} ${arrow('persona')}`)
    const backend = badges.mem.replace('mem:', '')
    const memory = badges.mem === '' ? [] : [text('mem', backend === 'off' ? '○ mem off' : `● ${backend === 'on' ? 'mem' : backend}`, backend === 'off' ? ink.dim : ink.mark)]
    const safety = confirm
      ? [text('ask', `Roll back to ${confirm.shortId}?`, ink.warn, true), button('confirm', 'Confirm', () => rollBack(confirm), { main: true }), button('cancel', 'Cancel', cancelRollback)]
      : [button('checkpoint', 'Checkpoint', createCheckpoint, { main: true }), button('rollback', 'Rollback', askRollback, { muted: !points.last })]
    // What gives way as the row narrows: the memory mark, the persona's name, then its trigger.
    const identities = [[name, mode, who, ...memory], [name, mode, who], [name, mode, bare], [name, mode]]
    const identity = identities.find(left => fits(left, safety)) ?? identities[identities.length - 1]!

    // ---- row 2: the figures, and where to go ----
    const tokens = totalTokens(b.tokens)
    const spend = `$${b.spent.toFixed(2)}`
    const alerts = [
      ...(b.openCallers.length > 0 ? [text('callers', `⚠ ${b.openCallers.length} callers open`, ink.warn)] : []),
      ...(b.tests.state === 'fail' ? [text('tests', `✗ ${b.tests.failed ?? 'tests'} failed`, ink.bad)] : []),
    ]
    const figures = [spend, `${fmtTokens(tokens)} tok`, elapsed(b.busyMs), `${b.turns}t`]
    // Reads as text and presses as a button: `plain` around a Box has no chrome on the desktop.
    const summary = (count: number): Item => {
      const label = figures.slice(0, count).join(' · ')
      const words = <Text color={ink.text} tabular>{label}</Text>
      const card = (
        <Button key="metrics" plain label={label} dimColor={vscode} onPress={flip('details')}>
          {terminal ? words : <Box>{words}</Box>}
        </Button>
      )
      return { cells: label.length + (terminal ? 0 : 2), node: terminal ? card : ring('metrics', card) }
    }
    const tools = (troopersLabel: string) => [
      trigger('troopers', troopersLabel, { live: running > 0 }),
      button('analytics', 'Dashboard', () => openDashboard('analytics')),
      trigger('tools', `Tools ${arrow('tools')}`),
      // The figures are hidden, so there are no details to open.
      ...(badges.hidden ? [] : [trigger('details', `${alerts.length > 0 ? '⚠ ' : ''}Details ${arrow('details')}`)]),
    ]
    const short = `Troopers · ${running > 0 ? running : troopers.length}`
    // A running count never gives way; the figures do.
    const rails = (running > 0 ? [`${short} active`, short] : [short, 'Troopers']).map(tools)
    const counts = badges.hidden ? [0] : [4, 3, 2, 1]
    const pairs = counts.flatMap(count => rails.map(right => ({ left: count > 0 ? [summary(count)] : [], right })))
    const second = pairs.find(p => fits(p.left, p.right)) ?? pairs[pairs.length - 1]!

    // ---- the open panel ----
    const head = (title: string, note: string, right: Item[]) => rail('head', [text('title', title, ink.text, true), text('note', note)], right)
    const closer = button('close', 'Close', () => show(''))
    const note = (key: string, value: string, color: string = ink.dim) => text(key, value, color).node as never
    const pad = terminal ? 0 : 3
    let body: unknown[] = []
    if (open === 'mode') {
      body = [
        head('Guard Mode', `Active: ${MODES[level] ?? level}`, []),
        ...LEVELS.map(one => (
          <Box key={`mode-${one}`} flexDirection="row" flexWrap="nowrap" alignItems="center">
            {column('pick', 10 + pad, button(`level-${one}`, `${one === level ? '● ' : ''}${MODES[one]}`, () => setLevel(one), { on: one === level }).node)}
            {note('hint', MODE_HINTS[one] ?? '')}
          </Box>
        )),
      ]
    } else if (open === 'persona') {
      const selected = active ? `${familyName(active.id)}${active.level === '' ? '' : ` · ${levelName(active.id, active.level)}`}` : 'Off'
      const about = personas.find(p => p.id === active?.id)?.about[active?.level ?? '']
      body = [
        head('Persona', selected, [button('persona-reset', 'Reset', setPersona('reset', 'your default')), button('persona-off', active ? 'Off' : '● Off', setPersona('off', 'Off'), { on: !active })]),
        ...personas.map(p => (
          <Box key={`persona-${p.id}`} flexDirection="row" flexWrap="nowrap" alignItems="center">
            {column('family', 12, note('family', familyName(p.id), ink.text))}
            <Box flexDirection="row" flexWrap="wrap" flexShrink={1} columnGap={1}>
              {nodes(p.levels.map(l => {
                const chosen = active?.id === p.id && active.level === l
                return button(`persona-${p.id}-${l}`, `${chosen ? '● ' : ''}${levelName(p.id, l)}`, setPersona(`${p.id} ${l}`, `${familyName(p.id)} · ${levelName(p.id, l)}`), { on: chosen })
              }))}
            </Box>
          </Box>
        )),
        personas.length === 0 ? note('unread', 'The persona registry could not be read.', ink.warn) : note('about', active ? `Selected: ${selected}${about ? `, ${about}` : ''}` : 'No persona is active.'),
      ]
    } else if (open === 'troopers') {
      const jobs = Object.keys(JOBS) as Job[]
      // Right-aligned run buttons: room for the widest pair, Debt and Audit.
      const acts = terminal ? 10 : 16
      // Narrow, the task text goes first, then the run count column shrinks.
      const runsWidth = room >= 46 + acts ? 17 : 11
      const showTask = room >= 46 + acts + 12
      // Only in this panel, so the closed strip stays as it is.
      const pipeline = await currentPipeline($).catch(() => null)
      pipelineShown = pipeline?.label ?? ''
      const jump = button('pr-pipeline', 'PR Pipeline', () => openDashboard('pr-pipeline'), { live: pipeline?.mine })
      const chip = (title: string) => [text('pipeline-dot', '●', pipeline?.mine ? ink.warn : ink.mark), text('pipeline', `Task to PR · ${pipeline?.label}${title && ` · ${title}`}`, ink.text)]
      const spare = pipeline ? room - taken([...chip(''), jump]) - 3 : 0
      const about = !pipeline || spare < 12 ? '' : pipeline.title.length > spare ? `${pipeline.title.slice(0, spare - 1)}…` : pipeline.title
      body = [
        head('Troopers', `${running} active · ${troopers.length} ran this session`, [closer]),
        ...TROOPERS.map(role => {
          const runs = troopers.filter(t => t.role === role)
          const t = runs.filter(x => x.status === 'running').pop() ?? runs[runs.length - 1]
          const status = t?.status ?? 'idle'
          const color = { idle: ink.dim, running: ink.mark, done: ink.done, failed: ink.bad, stopped: ink.warn }[status]
          const time = t ? ` · ${elapsed(Math.max(0, (t.ended ?? now) - t.started))}` : ''
          return (
            <Box key={`trooper-${role}`} flexDirection="row" flexWrap="nowrap" alignItems="center">
              {column('dot', 2, note('dot', '●', color))}
              {column('who', 18, note('who', `trooper-${role}`, ink.text))}
              {column('status', 9, note('status', status, color))}
              {column('runs', runsWidth, note('runs', `${runs.length} ${runs.length === 1 ? 'run' : 'runs'}${time}`))}
              <Box flexGrow={1} flexShrink={1}>
                {showTask ? note('task', t ? [t.task, t.step].filter(Boolean).join(' · ') : 'waiting for delegation') : null}
              </Box>
              <Box key="acts" width={acts} flexShrink={0} flexDirection="row" justifyContent="flex-end" gap={1}>
                {nodes(jobs.filter(job => JOBS[job].role === role).map(job => button(`run-${job}`, JOBS[job].label, () => dispatch(job))))}
              </Box>
            </Box>
          )
        }),
        ...(pipeline ? [rail('pipeline-row', chip(about), [jump])] : []),
        note('history', 'Full run timeline → Dashboard · Sessions'),
      ]
    } else if (open === 'tools') {
      // PreCompact and SessionStart carry the plan step over a compaction, which needs memory on.
      const hints = ['prune memory graph', `/compact for chat${badges.memOff ? '' : ' (plan step kept)'}`]
      // Wide enough for the longest "trooper-… · …" line; two to a row when both fit, else one, never two and one.
      const cell = 42 + pad
      const jobs = Object.keys(JOBS) as Job[]
      const across = room >= 2 * cell ? 2 : 1
      const grid = Array.from({ length: jobs.length / across }, (_, i) => jobs.slice(i * across, (i + 1) * across))
      body = [
        head('Tools', '', [closer]),
        <Box key="tools-context" flexDirection="row" flexWrap="nowrap" alignItems="center">
          {column('group', 9, note('group', 'Context', ink.text))}
          {column('press', 9 + pad, button('condense', 'Condense', close(condense), { muted: badges.memOff }).node)}
          <Box key="hints" flexDirection={room >= 72 + pad ? 'row' : 'column'} columnGap={2}>
            {hints.map((hint, i) => note(`hint-${i}`, hint))}
          </Box>
        </Box>,
        note('checks', 'Checks & Troopers', ink.text),
        ...grid.map((line, i) => (
          <Box key={`grid-${i}`} flexDirection="row" flexWrap="nowrap">
            {line.map(job => (
              <Box key={`tool-${job}`} width={cell} flexShrink={0} flexDirection="row" flexWrap="nowrap" alignItems="center">
                {column('press', 7 + pad, button(job, JOBS[job].label, close(() => dispatch(job))).node)}
                {note('about', `trooper-${JOBS[job].role} · ${JOBS[job].about}`)}
              </Box>
            ))}
          </Box>
        )),
      ]
    } else if (open === 'details') {
      const seen = b.turnCosts.length
      const last = b.turnCosts[seen - 1]
      const average = b.turnCosts.reduce((sum, c) => sum + c, 0) / seen
      const t = b.tokens
      const cache = cacheStats(b.cache)
      const missed = cache ? (await $.session.usage().catch(() => undefined))?.promptCache?.lastMissCauses : undefined
      const cards: [title: string, value: string, lines: string[]][] = [
        ['SPEND', spend, last === undefined ? ['No turns seen yet'] : [`Last $${last.toFixed(2)}`, `Avg $${average.toFixed(2)} (${seen}t)`]],
        ['TOKENS', fmtTokens(tokens), tokens === 0 ? ['None counted yet'] : b.split ? [`In ${fmtTokens(t.input)} · Out ${fmtTokens(t.output)}`, `Cache ${fmtTokens(t.cacheRead + t.cacheWrite)}`] : ['No split recorded']],
        // A band that loaded late timed only some of the turns, so their count is no divisor.
        ['AGENT TIME', elapsed(b.busyMs), [b.turns > 0 && !b.late ? `Avg ${elapsed(b.busyMs / b.turns)} / turn` : 'No average yet', ...(loadedAt > 0 && now >= loadedAt ? [`Band loaded: ${elapsed(now - loadedAt)}`] : [])]],
        ['SESSION', `${b.turns} ${b.turns === 1 ? 'turn' : 'turns'} · ${MODES[level] ?? level}`, [`${points.count} ${points.count === 1 ? 'checkpoint' : 'checkpoints'}`, `Last: ${points.last ? age(Math.max(0, now - points.last.ts)) : 'none'}`, `Mem: ${backend}`]],
      ]
      const across = room >= 84 ? 4 : 2
      const grid = Array.from({ length: cards.length / across }, (_, i) => cards.slice(i * across, (i + 1) * across))
      body = [
        head('Session Telemetry', '', [text('scope', b.late ? 'Resumed · lifetime spend' : 'Since band loaded')]),
        ...grid.map((line, i) => (
          <Box key={`cards-${i}`} flexDirection="row" flexWrap="nowrap" gap={1}>
            {line.map(([title, value, lines]) => (
              <Box key={`card-${title}`} width={`${100 / across}%`} flexDirection="column" paddingX={1} backgroundColor={ink.pill} {...(terminal ? {} : { borderStyle: 'round' as const, borderColor: ink.rule })}>
                {note('title', title)}
                <Text key="value" color={title === 'SPEND' ? ink.mark : ink.text} bold tabular wrap="truncate-end">{value}</Text>
                {lines.map((one, n) => note(`line-${n}`, one))}
              </Box>
            ))}
          </Box>
        )),
        ...(cache ? [note('cache', `Cache: ${Math.round(cache.readShare * 100)}% read · write/read ${Math.round(cache.ratio * 100)}% (last ${cache.turns}t)${missed?.length ? ` · miss: ${missed.join(', ')}` : ''}`)] : []),
        ...(cache && cache.ratio > CACHE_WARN ? [note('cache-warn', 'Cache is being rebuilt: avoid switching model or editing rules mid-task', ink.warn)] : []),
        ...(alerts.length > 0 ? [rail('alerts', alerts, [])] : []),
        ...(badges.recap ? [note('plan', `Plan: ${badges.recap}`)] : []),
        ...(seen > 0 && seen !== b.turns ? [note('partial', `Avg covers the ${seen} of ${b.turns} turns the band saw.`)] : []),
        ...(b.late ? [note('late', 'Tokens and agent time count from when the band loaded.')] : []),
      ]
    }
    // The choice a button asks for: one row, or the label above its buttons where they do not fit beside it.
    let askRows: unknown[] = []
    if (ask) {
      const title = [text('ask-title', `${JOBS[ask.job].label} · cached ${elapsed(ask.ageMs)} ago`, ink.mark, true)]
      const choices = [
        button('use-cached', 'Use cached', () => useCached(ask)),
        ...(ask.delta ? [button('run-delta', `Delta (${ask.files.length})`, () => runAgain(ask, true))] : []),
        button('run-again', 'Re-run', () => runAgain(ask, false)),
        button('cancel-ask', 'Cancel', answerAsk),
      ]
      askRows = fits(title, choices) ? [rail('ask', title, choices)] : [rail('ask-label', title, []), rail('ask', [], choices)]
    }
    // Conflicts handed over from the Dashboard: a row of its own, only while they wait.
    const conflicted = await waitingConflicts($).catch(() => 0)
    waiting = conflicted
    const resolve = () => {
      if (resolving || troopers.some(t => t.resolve && t.status === 'running')) {
        $.ui.toast('bandana: Resolve is already running')
        return
      }
      resolving = true
      void resolveConflicts($)
        .then(said => $.ui.toast(said))
        .catch(error => $.ui.toast(`bandana band: could not start Resolve: ${redact(String(error?.message ?? error)).slice(0, 100)}`))
        .finally(() => { resolving = false })
    }
    const conflictRows = conflicted > 0
      ? [rail('conflicts', [text('conflicts-title', 'Merge conflicts', ink.warn, true)], [button('resolve', `Resolve ${conflicted} ${conflicted === 1 ? 'conflict' : 'conflicts'}`, resolve)])]
      : []
    const space = terminal ? 0 : 0.4
    const panel = body.length > 0 && (
      <Box key="panel" flexDirection="column" rowGap={space}>
        {terminal ? <Text key="rule" color={ink.rule} wrap="truncate-end">{'─'.repeat(columns ?? 60)}</Text> : <Box key="rule" height={0.06} backgroundColor={ink.rule} />}
        {body as never}
      </Box>
    )

    // The terminal keeps its two rows: a border would make four. A graphical surface draws the frame.
    const frame = terminal ? {} : { borderStyle: 'round' as const, borderColor: ink.edge, paddingX: 1, paddingY: space }
    return stack(
      <Box flexDirection="column" width={terminal ? columns : undefined} backgroundColor={ink.ground} rowGap={space} {...frame}>
        {rail('controls', identity, safety)}
        {rail('numbers', second.left, second.right)}
        {askRows as never}
        {conflictRows as never}
        {panel || null}
      </Box>,
    )
  }).catch(async ($, e, next) => {
    // Whatever failed above, the frame still says bandana is loaded.
    if (e.props.hasSurvey) return next(e)
    const below = await next(e).catch(() => undefined)
    const { Box, Text } = $.ui.resolve(e)
    const base = (
      <Box flexDirection="row" {...(e.props.maxRows < 3 ? {} : { borderStyle: 'round', borderColor: INK.edge, backgroundColor: INK.ground, paddingX: 1 })}>
        <Text bold color={INK.mark}>
          BANDANA · ready
        </Text>
      </Box>
    )
    return below ? (
      <Box flexDirection="column">
        {base}
        {below}
      </Box>
    ) : (
      base
    )
  })
}
