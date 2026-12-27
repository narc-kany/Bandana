import { expect, mock, test } from 'claude-code/testing'
import { markdown } from '../hooks/band/metrics'

const BAND = { plugin: 'bandana', requestId: 'above', component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} } } as const

// A file another program holds open: it exists and cannot be read.
let unreadable = ''
const engine = (on: any, files: Record<string, string>, session = 'abc', usage: () => object = () => ({ startedAt: 0 }), now: number | null = 1000) => {
  on('env.get', (_: any, e: any) => ({ value: ({ HOME: '/h', PATH: '.::/work/app:/usr/bin' } as Record<string, string>)[e.name] }))
  // On PATH, and planted in the project: only the first may ever run.
  const programs = ['usr/bin/git', 'usr/bin/node', 'work/app/git', 'work/app/node']
  const find = (path: string) => [...Object.keys(files), ...programs].find(name => path.replace(/\\/g, '/').endsWith('/' + name))
  on('fs.read', (_: any, e: any) => {
    const name = find(e.path)
    if (name === undefined) throw new Error('ENOENT')
    if (name === unreadable) throw new Error('EBUSY')
    return { value: e.offset === undefined ? files[name] : files[name]!.slice(e.offset, e.offset + e.length) }
  })
  on('fs.stat', (_: any, e: any) => {
    const name = find(e.path)
    if (name === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file', size: (files[name] ?? '').length, mtimeMs: 0 } }
  })
  on('fs.exists', (_: any, e: any) => ({ value: find(e.path) !== undefined }))
  on('session.id', () => ({ value: session }))
  on('session.usage', () => ({ value: usage() }))
  // null leaves the clock to a test's own mock.
  if (now !== null) on('clock.now', () => ({ value: now }))
}

const texts = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('|')

test('draws with no persona, memory or flag files', async ($, on) => {
  engine(on, {})
  const ui = await $.ui.mount(BAND)
  const all = await texts(ui)
  expect(all).toContain('$0.00')
  expect(all.includes('recap:') || all.includes('mem:off')).toBe(false)
  await ui.unmount()
})

test('shows the badge from the flag files', async ($, on) => {
  engine(on, { '.bandana-persona': 'jev:noul\n', '.bandana-mem-status': 'abc recap:d2\n' })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'details' })
  expect(await texts(ui)).toContain('recap:d2')
  await ui.unmount()
})

test('hideStatus hides the badge and the cost', async ($, on) => {
  engine(on, { '.bandana-hide-status': '1', '.bandana-persona': 'jev:noul\n' })
  const ui = await $.ui.mount(BAND)
  const all = await texts(ui)
  expect(all).toContain('Checkpoint')
  for (const gone of ['jev', '$']) expect(all.includes(gone)).toBe(false)
  await ui.unmount()
})

// Everything the frame draws, in order: every Text and Button.
const line = async (ui: any) => (await ui.findAll({ type: 'Box' }))[0].text as string
// The rows under the frame's Box, open panel included.
const frameOf = async (ui: any) => (await ui.findAll({ type: 'Box' })).find((b: any) => ['#1e293b', 'background'].includes(b.props.backgroundColor)) as any
const rows = async (ui: any) => ((await frameOf(ui)).children as any[]).filter(Boolean)
const label = async (ui: any, key: string) => (await ui.find({ type: 'Button', key }))?.props.label as string | undefined
// An invented persona, so nothing about the real ones can be hardcoded.
const PERSONAS = {
  'personas/registry.json': '{"personas":["zebra","barbarian"]}',
  'zebra/persona.json': '{"id":"zebra","defaultLevel":"stripy","levels":{"stripy":{"file":"s.md"},"plain":{"file":"p.md"}}}',
  'barbarian/persona.json': '{"id":"barbarian","defaultLevel":"barbarian","levels":{"barbarian":{"file":"b.md"},"neanderthal":{"file":"n.md"}}}',
}
const POINTS = { 'checkpoints/abcd.json': '{"count":2,"last":{"id":"a1b2c3d4","shortId":"a1b2c3","ts":0,"screenshot":true}}' }
const framed = async (ui: any) => (await ui.findAll({ type: 'Box' })).filter((x: any) => x.props.borderStyle !== undefined).map((x: any) => x.props.borderStyle)
const at = (props: object, surface = 'terminal') => ({ ...BAND, surface, props: { ...BAND.props, ...props } }) as any

const IDLE = '$0.00 · 0 tok · 0s · 0t'
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile']

test('the closed strip is two rows with no separators, whole before the first turn', async ($, on) => {
  engine(on, {})
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(at({}, surface))
    const all = await line(ui)
    for (const word of ['BANDANA', 'Off ▾', 'Persona ▾', '● mem', 'Checkpoint', 'Rollback', IDLE, 'Troopers · 0', 'Dashboard', 'Tools ▾', 'Details ▾']) expect(all).toContain(word)
    for (const gone of ['|', '│', 'Spend', 'Mode:', 'Sessions', 'Clip', 'Open Saved HTML', 'turn 0/10', '[------]', 'Idle', 'Lean', 'Shield', 'Iron', '⌀']) expect(all.includes(gone)).toBe(false)
    expect((await rows(ui)).length).toBe(2)
    // The frame costs two more rows, so only a graphical surface draws it.
    expect((await framed(ui)).length > 0).toBe(surface !== 'terminal')
    await ui.unmount()
  }
})

test('the strip names the level, the persona and the memory backend', async ($, on) => {
  engine(on, { '.bandana-active': 'ultra', '.bandana-persona': 'zebra\n', '.bandana-mem-status': 'abc recap:d2\n', 'state.json': '{"backend":"jsonl"}', ...PERSONAS })
  const ui = await $.ui.mount(at({ bodyColumns: 120 }))
  const all = await line(ui)
  for (const word of ['Strict ▾', 'Stripy ▾', '● jsonl']) expect(all).toContain(word)
  await ui.unmount()
})

test('hideStatus keeps the controls and drops the badges and figures', async ($, on) => {
  engine(on, { '.bandana-active': 'full', '.bandana-hide-status': '1', '.bandana-mem-status': 'mem:off', '.bandana-persona': 'jev:noul' })
  const ui = await $.ui.mount(BAND)
  const all = await line(ui)
  for (const word of ['BANDANA', 'Guard ▾', 'Persona ▾', 'Checkpoint', 'Rollback', 'Dashboard', 'Tools ▾']) expect(all).toContain(word)
  for (const gone of ['$', 'mem', 'jev', 'JEV', 'Noul', 'Details']) expect(all.includes(gone)).toBe(false)
  await ui.unmount()
})

test('failing engine calls still draw the frame', async ($, on) => {
  const fail = () => {
    throw new Error('down')
  }
  for (const call of ['env.get', 'fs.read', 'fs.exists', 'session.id', 'session.usage', 'clock.now']) on(call as any, fail)
  const ui = await $.ui.mount(BAND)
  const all = await line(ui)
  expect(all).toContain('BANDANA')
  expect(all).toContain(IDLE)
  await ui.unmount()
})

// Cells a row takes in a terminal: every text and button, padding, and every gap between siblings.
// chrome: what a graphical surface's own button adds to its label.
const cells = (node: any, chrome = 0): number => {
  if (typeof node === 'string') return node.length
  const kids: any[] = (node.children ?? []).filter(Boolean)
  const inner = kids.reduce((sum, k) => sum + cells(k, chrome), 0) + 2 * (node.props?.paddingX ?? 0)
  if (node.type === 'Button') return (node.props.label?.length ?? inner) + (node.props.plain ? Math.min(chrome, 2) : chrome)
  return node.type === 'Text' ? inner : inner + (node.props?.gap ?? 0) * Math.max(0, kids.length - 1)
}
const KEPT = ['BANDANA', 'Strict ▾', 'Neanderthal ▾', '● jsonl', 'Checkpoint', 'Rollback', 'Troopers', 'Dashboard', 'Tools ▾', 'Details ▾', IDLE]

test('every row fits at every width from 60 to 140, with the longest persona', async ($, on) => {
  engine(on, { '.bandana-active': 'ultra', '.bandana-persona': 'barbarian:neanderthal', '.bandana-mem-status': 'abc recap:d2', 'state.json': '{"backend":"jsonl"}', ...PERSONAS })
  for (let bodyColumns = 60; bodyColumns <= 140; bodyColumns++) {
    const ui = await $.ui.mount(at({ bodyColumns }))
    const drawn = await rows(ui)
    expect(drawn.length).toBe(2)
    for (const row of drawn) expect(cells(row)).toBeLessThanOrEqual(bodyColumns)
    const all = await line(ui)
    for (const word of KEPT) expect(all).toContain(word)
    await ui.unmount()
  }
})

test('a graphical surface keeps both rows on one line from 80 cells, and wraps rather than cuts below', async ($, on) => {
  engine(on, { '.bandana-active': 'ultra', '.bandana-persona': 'barbarian:neanderthal', 'state.json': '{"backend":"jsonl"}', ...PERSONAS })
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    for (const bodyColumns of [0, 80, 85, 95, 140]) {
      const ui = await $.ui.mount(at({ bodyColumns }, surface))
      for (const row of await rows(ui)) {
        expect(row.props.flexWrap).toBe('nowrap')
        expect(cells(row, 3)).toBeLessThanOrEqual((bodyColumns || 80) - 3)
      }
      expect(await line(ui)).toContain('Neanderthal ▾')
      await ui.unmount()
    }
    const ui = await $.ui.mount(at({ bodyColumns: 40 }, surface))
    for (const row of await rows(ui)) expect(row.props.flexWrap).toBe('wrap')
    for (const word of ['Checkpoint', 'Rollback', 'Dashboard']) expect(await line(ui)).toContain(word)
    await ui.unmount()
  }
})

test('only Checkpoint is an accent button, and VS Code gets every other one dim', async ($, on) => {
  engine(on, PERSONAS)
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    const ui = await $.ui.mount(at({}, surface))
    for (const panel of ['mode', 'persona', 'troopers', 'tools', 'details']) {
      await ui.press({ key: panel })
      const all = (await ui.findAll({ type: 'Button' })) as any[]
      expect(all.filter(x => x.props.variant === 'primary').map(x => x.props.label)).toEqual(['Checkpoint'])
      expect(all.some(x => x.props.hotkey !== undefined)).toBe(false)
      if (surface !== 'vscode') continue
      expect(all.filter(x => x.props.dimColor !== true).length).toBe(1)
      // Its buttons take the theme's text colour, so nothing around them may have a fixed one.
      const colours = [...(await ui.findAll({ type: 'Box' })), ...(await ui.findAll({ type: 'Text' }))].flatMap((x: any) => [x.props.color, x.props.backgroundColor, x.props.borderColor])
      expect(colours.filter(x => x?.startsWith('#'))).toEqual([])
    }
    await ui.unmount()
  }
})

test('every panel draws on every surface, wide and narrow, with no separators', async ($, on) => {
  engine(on, { '.bandana-persona': 'zebra', ...PERSONAS })
  const titles = { mode: 'Guard Mode', persona: 'Selected: Zebra · Stripy', troopers: '0 active · 0 ran this session', tools: 'full project audit', details: 'Session Telemetry' }
  for (const surface of SURFACES) {
    for (const bodyColumns of [60, 95]) {
      const ui = await $.ui.mount(at({ bodyColumns }, surface))
      for (const [key, title] of Object.entries(titles)) {
        await ui.press({ key })
        const all = await line(ui)
        expect(all).toContain(title)
        for (const gone of ['|', '│']) expect(all.includes(gone)).toBe(false)
        expect((await rows(ui)).length).toBe(3)
      }
      await ui.press({ key: 'details' })
      await ui.unmount()
    }
  }
})

test('Details ▾ has four titled cards, opens from the figures too, and hideStatus closes it', async ($, on) => {
  const files: Record<string, string> = { '.bandana-active': 'full', 'state.json': '{"backend":"jsonl","session":"abcd","current":"wire the server"}', ...POINTS }
  engine(on, files, 'abcd', undefined, 180000)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'metrics' })
  const all = await line(ui)
  for (const word of ['Session Telemetry', 'Since band loaded', 'SPEND', 'TOKENS', 'AGENT TIME', 'SESSION', '0 turns · Guard', '2 checkpoints', 'Last: 3m ago', 'Mem: jsonl', 'Plan: wire the server']) expect(all).toContain(word)
  for (const gone of ['In 0', 'Cache', 'NaN']) expect(all.includes(gone)).toBe(false)
  await ui.press({ key: 'metrics' })
  expect((await line(ui)).includes('Session Telemetry')).toBe(false)
  await ui.press({ key: 'details' })
  await ui.unmount()
  files['.bandana-hide-status'] = '1'
  const hidden = await $.ui.mount(BAND)
  for (const gone of ['Session Telemetry', '$']) expect((await line(hidden)).includes(gone)).toBe(false)
  await hidden.unmount()
})

test('the Clip text averages only the turns that were seen', () => {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const text = markdown({ cost: 33.32, lastTurn: 0.32, turns: 3, tokens, agentMs: 9000, name: 'x', session: 's', tests: '' } as any, [0.32])
  expect(text).toContain('⌀ $0.32 / turn (last 1)')
  expect(text.includes('11.11')).toBe(false)
})

test('Mode ▾ lists the four levels with hints and switches by their ids', async ($, on) => {
  engine(on, {})
  const ran: string[] = []
  on('command.run', (_: any, e: any) => {
    ran.push(`${e.command} ${e.args}`)
    return { text: '' }
  })
  const ui = await $.ui.mount(BAND)
  for (const [id, name] of [['off', 'Off'], ['lite', 'Light'], ['full', 'Guard'], ['ultra', 'Strict']] as const) {
    await ui.press({ key: 'mode' })
    expect(await label(ui, `level-${id}`)).toContain(name)
    expect(await line(ui)).toContain('strict rules, tight shrink + guards')
    await ui.press({ key: `level-${id}` })
    await settle()
    expect((await line(ui)).includes('strict rules')).toBe(false)
  }
  expect(ran).toEqual(['bandana:bandana off', 'bandana:bandana lite', 'bandana:bandana full', 'bandana:bandana ultra'])
  await ui.unmount()
})

test('Persona ▾ lists Off and every persona level from the registry, and switching does not wait', async ($, on) => {
  engine(on, { '.bandana-persona': 'zebra', ...PERSONAS })
  const ran: string[] = []
  on('command.run', (_: any, e: any) => {
    ran.push(`${e.command} ${e.args}`)
    // Never settles: the press must still finish.
    return new Promise(() => {}) as any
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'persona' })
  expect(await label(ui, 'persona-off')).toBe('Off')
  expect(await label(ui, 'persona-zebra-stripy')).toBe('● Stripy')
  // A level named after its family is not said twice.
  expect(await label(ui, 'persona-barbarian-barbarian')).toBe('Standard')
  expect((await line(ui)).includes('barbarian')).toBe(false)
  const box = async (key: string) => (await ui.findAll({ type: 'Box' })).find((b: any) => b.key === key) as any
  for (const id of ['zebra', 'barbarian']) {
    const family = await box(`persona-${id}`)
    expect(family.children[0].props.width).toBe(12)
    expect(family.text.includes('Off')).toBe(false)
  }
  for (const key of ['persona-zebra-plain', 'persona-barbarian-barbarian', 'persona-barbarian-neanderthal']) expect(await ui.find({ type: 'Button', key })).toBeTruthy()
  await ui.press({ key: 'persona-zebra-plain' })
  await settle()
  expect(await ui.find({ type: 'Button', key: 'persona-off' })).toBeUndefined()
  for (const key of ['persona-off', 'persona-reset']) {
    await ui.press({ key: 'persona' })
    await ui.press({ key })
    await settle()
  }
  expect(ran).toEqual(['bandana:bandana persona zebra plain', 'bandana:bandana persona off', 'bandana:bandana persona reset'])
  await ui.unmount()
})

test('one panel at a time, and its own trigger closes it', async ($, on) => {
  engine(on, PERSONAS)
  const ui = await $.ui.mount(BAND)
  const marks = { mode: 'level-off', persona: 'persona-off', tools: 'condense' }
  const shown = async () => {
    const out: string[] = []
    for (const [name, key] of Object.entries(marks)) if (await ui.find({ type: 'Button', key })) out.push(name)
    if ((await line(ui)).includes('Full run timeline')) out.push('troopers')
    if ((await line(ui)).includes('Session Telemetry')) out.push('details')
    return out
  }
  expect(await shown()).toEqual([])
  for (const key of ['mode', 'persona', 'troopers', 'details', 'tools']) {
    await ui.press({ key })
    expect(await shown()).toEqual([key])
  }
  await ui.press({ key: 'tools' })
  expect(await shown()).toEqual([])
  await ui.unmount()
})

test('Tools ▾ has Condense alone under Context, and a 2×2 grid of troopers', async ($, on) => {
  engine(on, {}, 'abcd')
  on('session.root', () => ({ value: '/work/app' }))
  const seen = host(on, () => ({ value: { exitCode: 0, stdout: 'BANDANA MEMORY: compacted: 2 expired actions removed, 900 -> 700 bytes. Confirm in one short line.\n', stderr: '' } }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'tools' })
  expect(await ui.find({ type: 'Button', key: 'minimize' })).toBeUndefined()
  expect((await line(ui)).includes('Minimize')).toBe(false)
  for (const word of ['Context', 'prune memory graph', '/compact for chat (plan step kept)', 'Checks & Troopers', 'trooper-reviewer · diff check', 'trooper-scout · comment markers', 'trooper-scout · full project audit', 'trooper-builder · scoped edit / fix']) expect(await line(ui)).toContain(word)
  const context = (await ui.findAll({ type: 'Box' })).find((b: any) => b.key === 'tools-context') as any
  expect(buttons(context)).toEqual(['Condense'])
  expect(await grid(ui)).toEqual([['Review', 'Debt'], ['Audit', 'Build']])
  await ui.press({ key: 'condense' })
  await settle()
  expect(seen.argv.slice(2)).toEqual(['--project', '/work/app', '--session', 'abcd', 'compact'])
  expect(seen.argv[1]).toContain('/hooks/bandana-mem.js')
  expect(seen.toasts).toContain('Memory graph compacted: 2 expired actions removed, 900 -> 700 bytes.')
  await ui.unmount()
})

// Every button label under a node, and the grid's labels row by row.
const buttons = (node: any): string[] => (typeof node === 'string' || !node ? [] : node.type === 'Button' ? [node.props.label] : (node.children ?? []).flatMap(buttons))
const grid = async (ui: any) => (await ui.findAll({ type: 'Box' })).filter((b: any) => /^grid-/.test(b.key ?? '')).map(buttons)

// Cells an open panel's row needs: a fixed-width box takes its width, a column its widest child.
const need = (node: any, chrome: number): number => {
  if (typeof node === 'string') return node.length
  if (node.type === 'Button') return (node.props.label?.length ?? 0) + (node.props.plain ? 0 : chrome)
  if (typeof node.props?.width === 'number') return node.props.width
  const widths = (node.children ?? []).filter(Boolean).map((k: any) => need(k, chrome))
  if (node.props?.flexDirection === 'column') return Math.max(0, ...widths)
  return widths.reduce((a: number, b: number) => a + b, 0) + (node.props?.gap ?? node.props?.columnGap ?? 0) * Math.max(0, widths.length - 1)
}

test('the open Tools and Troopers panels fit at 60 and 95 cells, never two and one', async ($, on) => {
  engine(on, {})
  for (const surface of SURFACES) {
    for (const bodyColumns of [60, 95]) {
      const room = surface === 'terminal' ? bodyColumns : bodyColumns - 3
      const chrome = surface === 'terminal' ? 0 : 3
      const ui = await $.ui.mount(at({ bodyColumns }, surface))
      await ui.press({ key: 'tools' })
      expect((await grid(ui)).map((r: string[]) => r.length)).toEqual(bodyColumns === 95 ? [2, 2] : [1, 1, 1, 1])
      const boxes = (await ui.findAll({ type: 'Box' })) as any[]
      for (const row of boxes.filter(b => /^(grid-|tools-context)/.test(b.key ?? ''))) expect(need(row, chrome)).toBeLessThanOrEqual(room)
      // A line in a fixed cell fits beside its button.
      for (const cell of boxes.filter(b => /^tool-/.test(b.key ?? ''))) expect(need({ ...cell, props: { ...cell.props, width: undefined } }, chrome)).toBeLessThanOrEqual(cell.props.width)
      await ui.press({ key: 'troopers' })
      for (const row of ((await ui.findAll({ type: 'Box' })) as any[]).filter(b => /^trooper-/.test(b.key ?? ''))) {
        const acts = row.children[5]
        expect(need({ ...acts, props: { ...acts.props, width: undefined } }, chrome)).toBeLessThanOrEqual(acts.props.width)
        expect(row.children.slice(0, 4).reduce((sum: number, c: any) => sum + c.props.width, acts.props.width)).toBeLessThanOrEqual(room)
      }
      await ui.press({ key: 'troopers' })
      await ui.unmount()
    }
  }
})

const SKILLS = {
  'bandana-review/SKILL.md': '# R\n## Read-only rules\nREVIEW-CHECKLIST\n## 4. Output\nREVIEW-FORMAT',
  'bandana-debt/SKILL.md': '# D\n## 2. Classify\nDEBT-FLAGS\n## 3. Output\nDEBT-FORMAT',
}

// A session with a project, a shell and agents; `scan` answers the band's own commands.
const troopersHost = (on: any, scan: (argv: string[]) => unknown = argv => ({ value: { exitCode: 0, stdout: argv[0] === '/usr/bin/git' ? 'src/a.js:3:// tradeoff: one user, add locks at two\n' : 'Top 1 Actions:\n  1. Split | src/a.js:1 | big file\n', stderr: '' } }), now: number | null = 1000) => {
  engine(on, SKILLS, 'abcd', undefined, now)
  on('session.repo', () => ({ value: { root: '/work/app' } }))
  const spawns: any[] = []
  const submitted: string[] = []
  on('agent.spawn', (_: any, e: any) => {
    spawns.push(e)
    return { model: 'm', agentId: `id-${spawns.length}` } as any
  })
  on('agent.report', (_: any, e: any) => ({ text: e.text }) as any)
  on('prompt.submit', (_: any, e: any) => {
    submitted.push(e.text)
    return { text: e.text } as any
  })
  return { ...host(on, scan), spawns, submitted }
}

test('Tools and Troopers start the same troopers with the same briefs', async ($, on) => {
  const seen = troopersHost(on)
  const ui = await $.ui.mount(BAND)
  for (const panel of ['tools', 'troopers']) {
    for (const job of ['review', 'debt', 'audit']) {
      if (!(await ui.find({ type: 'Button', key: panel === 'tools' ? job : `run-${job}` }))) await ui.press({ key: panel })
      await ui.press({ key: panel === 'tools' ? job : `run-${job}` })
      await settle()
    }
  }
  // The harness shows a plugin's own spawn as the Agent tool's input.
  expect(seen.spawns.map(s => s.description)).toEqual(Array(2).fill(['bandana Review', 'bandana Debt', 'bandana Audit']).flat())
  expect(seen.spawns.map(s => s.subagent_type)).toEqual(Array(2).fill(['bandana:trooper-reviewer', 'bandana:trooper-scout', 'bandana:trooper-scout']).flat())
  expect(seen.spawns.slice(3).map(s => s.prompt)).toEqual(seen.spawns.slice(0, 3).map(s => s.prompt))
  const [review, debt, audit] = seen.spawns.map(s => s.prompt as string)
  for (const prompt of [review!, debt!, audit!]) {
    expect(prompt).toContain('do not start another subagent')
    expect(prompt).toContain('Never open or search .env')
    expect(prompt).toContain('no file contents, diffs or listings')
  }
  // The reviewer has a shell; the scout is fed and told to run nothing.
  expect(review).toContain('git diff --staged')
  for (const words of ['git status --short --untracked-files=all', 'Untracked files are part of the change', 'With no commit yet', 'those exclusions left out']) expect(review).toContain(words)
  expect(review).toContain('REVIEW-CHECKLIST')
  expect(review!.includes('REVIEW-FORMAT')).toBe(false)
  expect(debt).toContain('src/a.js:3:// tradeoff')
  expect(debt).toContain('DEBT-FLAGS')
  expect(audit).toContain('Top 1 Actions')
  for (const prompt of [debt!, audit!]) for (const command of ['git diff', 'git grep', 'node ']) expect(prompt.includes(command)).toBe(false)
  const node = seen.runs.find(a => a[1]?.endsWith('bandana-audit.js'))!
  expect(node.length).toBe(3)
  expect(node[1]).toContain('/hooks/bandana-audit.js')
  expect(node[2]).toBe('/work/app')
  const git = seen.runs.find(a => a[0] === '/usr/bin/git' && a.includes('--untracked') && a.includes('--') )!
  expect(git).toContain(':(exclude,glob,icase)**/.env.*')
  await ui.unmount()
})

// The test kit does not run a plugin's hooks on its own spawn, as the engine does, so these start the run
// the way a button does: same type and description.
const started = ($: any, description = 'bandana Audit') => $.agent.spawn({ subagentType: 'bandana:trooper-scout', description, prompt: 'x' } as any)

test('a button run shows as running, then its report arrives once and it is done', async ($, on) => {
  const clock = mock.clock(on)
  const seen = troopersHost(on, undefined, null)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'troopers' })
  await started($)
  await settle()
  expect(await line(ui)).toContain('Troopers · 1 active')
  await ui.press({ key: 'run-audit' })
  await settle()
  expect(seen.toasts).toContain('bandana: Audit is already running')
  expect(seen.spawns.length).toBe(1)
  const answer = await $.agent.report({ agentId: 'id-1', subagentType: 'trooper-scout', status: 'completed', text: '1. split src/a.js:1 token=sk-ant-abcdefghijklmnop1234567890' } as any)
  await settle()
  expect((answer as any).consumed).toContain('bandana')
  await clock.advance(1)
  await settle()
  expect(seen.submitted.length).toBe(1)
  expect(seen.submitted[0]).toContain('Audit report from trooper-scout')
  expect(seen.submitted[0]).toContain('1. split src/a.js:1')
  expect(seen.submitted[0]!.includes('sk-ant-abcdefghijklmnop')).toBe(false)
  expect(await line(ui)).toContain('0 active · 1 ran this session')
  // A trooper the model started keeps the engine's own delivery.
  await started($, 'look')
  const own = await $.agent.report({ agentId: 'id-2', subagentType: 'trooper-scout', status: 'completed', text: 'rows' } as any)
  expect((own as any).text).toBe('rows')
  expect(seen.submitted.length).toBe(1)
  await ui.unmount()
})

test('a failed button run submits nothing', async ($, on) => {
  const seen = troopersHost(on)
  await started($)
  await $.agent.report({ agentId: 'id-1', subagentType: 'trooper-scout', status: 'failed', text: '' } as any)
  await settle()
  expect(seen.toasts).toContain('bandana: the Audit trooper failed')
  expect(seen.submitted.length).toBe(0)
})

test('a press does not wait for the scan, and a failed one says why without starting anything', async ($, on) => {
  let finish: (v: unknown) => void = () => {}
  let code = 2
  const seen = troopersHost(on, argv => (argv[1]?.endsWith('bandana-audit.js') ? new Promise(done => { finish = done }) : { value: { exitCode: code, stdout: '', stderr: 'boom' } }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'audit' })
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'audit' })
  await settle()
  expect(seen.toasts).toContain('bandana: Audit is already running')
  expect(seen.spawns.length).toBe(0)
  finish({ value: { exitCode: 1, stdout: '', stderr: 'audit broke' } })
  await settle()
  expect(seen.toasts).toContain('bandana band: could not start Audit: audit broke')
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'debt' })
  await settle()
  expect(seen.toasts).toContain('bandana band: could not start Debt: boom')
  code = 1
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'debt' })
  await settle()
  expect(seen.toasts).toContain('No tradeoff debt found. Clean ledger.')
  expect(seen.spawns.length).toBe(0)
  await ui.unmount()
})

test('a refused spawn is a toast', async ($, on) => {
  engine(on, SKILLS, 'abcd')
  on('session.repo', () => ({ value: { root: '/work/app' } }) as any)
  on('agent.spawn', () => ({ deny: 'too many agents' }) as any)
  const seen = host(on, () => answered({}))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'troopers' })
  await ui.press({ key: 'run-review' })
  await settle()
  expect(seen.toasts).toContain('bandana: Review did not start: too many agents')
  await ui.unmount()
})

test('Build only stages a draft: no agent, no command, typed text kept', async ($, on) => {
  const seen = troopersHost(on)
  let box = 'rename foo'
  let takes = true
  on('prompt.read', () => ({ value: { text: box, cursor: box.length } }))
  on('prompt.fill', (_: any, e: any) => {
    if (takes) box = e.text
    return { isFilled: takes, text: box, cursor: box.length } as any
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'build' })
  await settle()
  expect(box.startsWith('Delegate the next scoped edit')).toBe(true)
  expect(box.endsWith('Task: rename foo')).toBe(true)
  const staged = box
  await ui.press({ key: 'troopers' })
  await ui.press({ key: 'run-build' })
  await settle()
  expect(box).toBe(staged)
  expect(seen.toasts).toContain('Build is already in the prompt box')
  box = ''
  takes = false
  await ui.press({ key: 'run-build' })
  await settle()
  expect(seen.toasts.at(-1)).toContain('To hand off, type: Delegate')
  expect([seen.spawns.length, seen.runs.length, seen.submitted.length]).toEqual([0, 0, 0])
  await ui.unmount()
})

test('with memory off Condense is muted and only says how to turn it on', async ($, on) => {
  engine(on, { '.bandana-mem-status': 'mem:off' })
  const seen = host(on, () => answered({}))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'tools' })
  expect((await ui.find({ type: 'Text', text: 'Condense' }))?.props.color).toBe('#94a3b8')
  expect((await line(ui)).includes('plan step kept')).toBe(false)
  await ui.press({ key: 'condense' })
  await settle()
  expect(seen.toasts).toContain('Memory is off: run /bandana mem on first')
  expect(seen.runs.length).toBe(0)
  await ui.unmount()
})

test('a report that fails outranks the turn that ended, and a report alone ends a run', async ($, on) => {
  engine(on, {}, 'abcd')
  on('agent.spawn', (_: any, e: any) => ({ model: 'm', agentId: `id-${e.subagentType}` }) as any)
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }) as any)
  on('agent.report', () => ({ text: '' }) as any)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'troopers' })
  await $.agent.spawn({ subagentType: 'trooper-builder', description: 'a', prompt: 'x' } as any)
  await $.turn.complete({ answer: 'done', durationMs: 5, agentId: 'id-trooper-builder' } as any)
  await $.agent.report({ agentId: 'id-trooper-builder', subagentType: 'trooper-builder', status: 'failed', text: 'no' } as any)
  await $.agent.spawn({ subagentType: 'trooper-reviewer', description: 'b', prompt: 'x' } as any)
  await $.agent.report({ agentId: 'id-trooper-reviewer', subagentType: 'trooper-reviewer', status: 'completed', text: 'ok' } as any)
  await settle()
  const all = await line(ui)
  for (const word of ['failed', 'done', 'Troopers · 2', '0 active · 2 ran this session']) expect(all).toContain(word)
  expect(all.includes('running')).toBe(false)
  await ui.unmount()
})

test('an open Troopers panel counts up while one is running', async ($, on) => {
  const clock = mock.clock(on)
  engine(on, {}, 'abcd', undefined, null)
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }) as any)
  const ui = await $.ui.mount(BAND)
  await $.agent.spawn({ subagentType: 'trooper-scout', description: 'look', prompt: 'x' } as any)
  await ui.press({ key: 'troopers' })
  expect(await line(ui)).toContain('1 run · 0s')
  await clock.advance(3000)
  expect(await line(ui)).toContain('1 run · 3s')
  await ui.press({ key: 'troopers' })
  await clock.advance(3000)
  await ui.unmount()
})

test('a graphical surface borders the metric cards', async ($, on) => {
  engine(on, {})
  for (const surface of ['terminal', 'desktop']) {
    const ui = await $.ui.mount(at({}, surface))
    await ui.press({ key: 'details' })
    const boxes = await ui.findAll({ type: 'Box' })
    const card = boxes.find((b: any) => b.props.paddingX === 1 && b.props.backgroundColor === '#334155') as any
    expect(card.props.borderStyle).toBe(surface === 'desktop' ? 'round' : undefined)
    await ui.press({ key: 'details' })
    await ui.unmount()
  }
})

test('the Troopers panel follows a trooper from idle to running to done', async ($, on) => {
  engine(on, { 'state.json': '{"session":"abcd","current":"wire the server"}' }, 'abcd')
  on('agent.spawn', (_: any, e: any) => ({ model: 'm', agentId: `id-${e.subagentType}` }) as any)
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }) as any)
  const ui = await $.ui.mount(BAND)
  expect(await line(ui)).toContain('Troopers · 0')
  const aligned = async () => {
    const drawn = (await ui.findAll({ type: 'Box' })).filter((b: any) => /^trooper-/.test(b.key ?? '')) as any[]
    expect(drawn.length).toBe(3)
    for (const row of drawn) {
      expect(row.props.flexWrap).toBe('nowrap')
      expect(row.children.slice(0, 4).map((c: any) => c.props.width)).toEqual([2, 18, 9, 17])
    }
  }
  await ui.press({ key: 'troopers' })
  for (const word of ['trooper-builder', 'trooper-reviewer', 'trooper-scout', 'idle', '0 runs', 'waiting for delegation', 'Full run timeline → Dashboard · Sessions']) expect(await line(ui)).toContain(word)
  await aligned()
  await $.agent.spawn({ subagentType: 'bandana:trooper-scout', description: 'find callers token=sk-ant-abcdefghijklmnop1234567890', prompt: 'x' } as any)
  await $.agent.spawn({ subagentType: 'Explore', description: 'not a trooper', prompt: 'x' } as any)
  await settle()
  let all = await line(ui)
  for (const word of ['Troopers · 1 active', 'running', 'find callers', 'wire the server', '1 run · 0s']) expect(all).toContain(word)
  await aligned()
  for (const gone of ['sk-ant-abcdefghijklmnop', 'not a trooper']) expect(all.includes(gone)).toBe(false)
  const narrow = await $.ui.mount({ ...at({ bodyColumns: 60 }), requestId: 'narrow' })
  expect(await line(narrow)).toContain('Troopers · 1')
  expect((await narrow.find({ type: 'Text', text: 'Troopers · 1' }))?.props.color).toBe('#34d399')
  await narrow.unmount()
  await $.turn.complete({ answer: 'done', durationMs: 5, agentId: 'id-bandana:trooper-scout' } as any)
  await settle()
  all = await line(ui)
  for (const word of ['Troopers · 1', 'done']) expect(all).toContain(word)
  await aligned()
  expect(all.includes('running')).toBe(false)
  await ui.unmount()
})

// Records what a press toasts and runs.
const host = (on: any, run: (argv: string[]) => unknown) => {
  const seen = { written: {} as Record<string, string>, toasts: [] as string[], argv: [] as string[], runs: [] as string[][] }
  on('ui.toast', (_: any, e: any) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('fs.write', (_: any, e: any) => {
    seen.written[e.path] = e.text
    return { value: undefined }
  })
  on('process.run', (_: any, e: any) => {
    seen.argv = [...e.argv]
    seen.runs.push(seen.argv)
    return run(seen.argv)
  })
  return seen
}
const answered = (body: object) => ({ value: { exitCode: 0, stdout: JSON.stringify(body) + '\n', stderr: '' } })
// Lets the work a press left running finish.
const settle = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}
const checkpointRuns = (seen: { runs: string[][] }) => seen.runs.filter(a => a.join(' ').includes('bandana-checkpoints.js'))

test('Rollback asks first; Cancel changes nothing and Confirm rolls back the shown checkpoint', async ($, on) => {
  engine(on, { ...POINTS, '.bandana-hide-status': '1' }, 'abcd')
  const seen = host(on, () => answered({ ok: true, backupShortId: 'ffff11' }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'rollback' })
  await settle()
  expect(await line(ui)).toContain('Roll back to a1b2c3?')
  expect(checkpointRuns(seen).length).toBe(0)
  await ui.press({ key: 'cancel' })
  await settle()
  expect((await line(ui)).includes('Roll back to')).toBe(false)
  await ui.press({ key: 'rollback' })
  await settle()
  await ui.press({ key: 'confirm' })
  await settle()
  expect(checkpointRuns(seen).map(a => a.slice(2))).toEqual([['rollback', '--id', 'a1b2c3d4', '--background']])
  expect(seen.toasts.join('|')).toContain('Rolled back to a1b2c3 · backup ffff11')
  await ui.unmount()
})

test('with no checkpoint Rollback is muted and says to make one', async ($, on) => {
  engine(on, {}, 'abcd')
  const seen = host(on, () => answered({}))
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Text', text: 'Rollback' }))?.props.color).toBe('#94a3b8')
  await ui.press({ key: 'rollback' })
  await settle()
  expect(seen.toasts).toContain('No checkpoint yet: click Checkpoint first')
  expect((await line(ui)).includes('Roll back to')).toBe(false)
  await ui.unmount()
})

test('a Checkpoint press does not wait, and a second one says it is running', async ($, on) => {
  engine(on, {}, 'abcd')
  let finish = () => {}
  const running = new Promise(resolve => {
    finish = () => resolve(answered({ ok: true, shortId: 'c0ffee' }))
  })
  const seen = host(on, () => running)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'checkpoint' })
  await ui.press({ key: 'checkpoint' })
  await settle()
  expect(seen.toasts.join('|')).toContain('Creating checkpoint…|bandana: a checkpoint is still running')
  finish()
  await settle()
  expect(seen.toasts.join('|')).toContain('Checkpoint c0ffee saved')
  expect(checkpointRuns(seen)[0]?.slice(2, 5)).toEqual(['create', '--session', 'abcd'])
  await ui.unmount()
})

test('a checkpoint command that cannot run is a toast, not a throw', async ($, on) => {
  engine(on, {}, 'abcd')
  const seen = host(on, () => {
    throw new Error('spawn refused')
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'checkpoint' })
  await settle()
  expect(seen.toasts.join('|')).toContain('bandana: checkpoint')
  expect(await line(ui)).toContain('BANDANA')
  await ui.unmount()
})

test('Dashboard is the one way to the browser page, and launches the server in the background', async ($, on) => {
  engine(on, {})
  const seen = host(on, () => ({ value: { exitCode: 0, stdout: 'http://127.0.0.1:5000/#analytics\n', stderr: '' } }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'analytics' })
  await settle()
  expect(seen.argv[1]).toContain('/hooks/bandana-analytics-server.js')
  expect(seen.argv.slice(2)).toEqual(['--background', '--tab', 'analytics'])
  expect(seen.toasts.join('|')).toContain('Opening Dashboard…|Dashboard: http://127.0.0.1:5000/#analytics')
  await ui.unmount()
})

test('a launch that rejects or exits non-zero is a toast, and the frame stays', async ($, on) => {
  engine(on, {})
  let reject = true
  const seen = host(on, () => {
    if (reject) throw new Error('spawn refused')
    return { value: { exitCode: 1, stdout: '', stderr: 'bandana analytics: the server did not start' } }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'analytics' })
  await settle()
  reject = false
  await ui.press({ key: 'analytics' })
  await settle()
  expect(seen.toasts.filter(t => t.includes('could not open Dashboard')).length).toBe(2)
  expect(await line(ui)).toContain('BANDANA')
  await ui.unmount()
})

test('a session, a prompt and a turn fill the ledger, the session record and the strip', async ($, on) => {
  const id = 'abcd-1234'
  const boilerplate = 'Below is a conversation log from a Claude Code coding session'
  const files: Record<string, string> = {
    'checkpoints/abcd-1234.json': POINTS['checkpoints/abcd.json'],
    '.bandana-active': 'ultra',
    // Past the 4 MiB a whole read is refused at: the title and models are found by reading in ranges.
    'abcd-1234.jsonl': '{"model":"claude-old-1"}\n' + '{"pad":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}\n'.repeat(110000) +
      '{"model":"claude-opus-9"}\n{"model":"claude-opus-9"}\n{"type":"ai-title","aiTitle":"Fix the export button"}\n',
  }
  const written: Record<string, string> = {}
  let sent = { argv: [] as string[], stdin: '' }
  let cost = 33.32
  engine(on, files, id, () => ({ startedAt: 0, cost: { usd: cost } }), 180000)
  on('session.turns', () => ({ value: 3 }))
  on('session.repo', () => ({ value: { root: '/work/app' } }) as any)
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.root', () => ({ value: '/work/app' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', (_: any, e: any) => {
    written[e.path.replace(/\\/g, '/')] = e.text
    return { value: undefined }
  })
  on('process.run', (_: any, e: any) => {
    const argv = e.argv as string[]
    const out = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '' } }) as any
    if (argv.includes('-nw')) return out('src/use.js:3:gone()\n')
    if (argv[1]?.endsWith('bandana-ledger.js')) sent = { argv, stdin: e.init.stdin }
    return out('')
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }) as any)
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {}, text: 'Tests: 5 passed' }) as any)
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }) as any)

  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: boilerplate, origin: { kind: 'user' } } as any)
  await ($.tool.call as any)({ tool: 'Edit', file_path: '/work/app/src/a.js', old_string: 'function gone() {}', new_string: '' } as any)
  await ($.tool.call as any)({ tool: 'Bash', command: 'npm test' } as any)
  cost = 33.64
  await $.turn.complete({ answer: 'done', durationMs: 9000, usage: { input_tokens: 2000, output_tokens: 200, cache_read_input_tokens: 100000, cache_creation_input_tokens: 0 } } as any)
  await settle()

  const path = (end: string) => Object.keys(written).find(name => name.endsWith(end)) as string
  const record = JSON.parse(written[path(`sessions/${id}.json`)] as string)
  expect(record.root).toBe('/work/app')
  expect(record.aiTitle).toBe('Fix the export button')
  expect(record.firstPrompt).toBe('')
  expect(record.transcript.endsWith(`/${id}.jsonl`)).toBe(true)
  // The row goes to the one writer that locks the ledger; the band itself never writes the file.
  expect(path('app.csv')).toBe(undefined)
  expect(sent.argv[0]).toBe('/usr/bin/node')
  expect(sent.argv.slice(2)).toEqual(['upsert', '/h/.config/bandana/band/app.csv'])
  const csv = sent.stdin
  expect(csv.startsWith('abcd-123-')).toBe(true)
  expect(csv.trim().includes('\n')).toBe(false)
  expect(csv).toContain('Fix the export button')
  expect(csv).toContain(',claude-opus-9')
  expect(csv.includes('Below is a')).toBe(false)
  expect(path('board.html') === undefined).toBe(false)

  // A second start, as after a reload, must not drop the late note.
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  for (let bodyColumns = 60; bodyColumns <= 140; bodyColumns++) {
    const ui = await $.ui.mount(at({ bodyColumns }))
    for (const row of await rows(ui)) expect(cells(row)).toBeLessThanOrEqual(bodyColumns)
    expect(await line(ui)).toContain('$33.64')
    await ui.unmount()
  }
  const ui = await $.ui.mount(at({ bodyColumns: 140 }))
  expect(await line(ui)).toContain('$33.64 · 102.2k tok · 9s · 3t')
  await ui.press({ key: 'tools' })
  expect((await line(ui)).includes('count from when')).toBe(false)
  await ui.press({ key: 'details' })
  for (const word of ['Last $0.32', 'Avg $0.32 (1t)', 'In 2k · Out 200', 'Cache 100k', '3 turns · Strict', 'Resumed · lifetime spend', 'callers open', 'Tokens and agent time count from when the band loaded.', 'Avg covers the 1 of 3 turns the band saw.']) expect(await line(ui)).toContain(word)
  await ui.unmount()
})

test('a ledger that cannot be read at start costs the session nothing', async ($, on) => {
  const row = 'key,started,project,name,cost_usd,turns,agent_minutes,tokens_total,tokens_output\nabcd-0,,app,,1.00,2,1.0,79000,4000\n'
  unreadable = 'app.csv'
  engine(on, { 'app.csv': row }, 'abcd', () => ({ startedAt: 0, cost: { usd: 1 } }))
  on('session.turns', () => ({ value: 3 }))
  on('session.repo', () => ({ value: { root: '/work/app' } }) as any)
  on('fs.list', () => ({ value: [] }))
  const written: string[] = []
  on('fs.write', (_: any, e: any) => { written.push(e.path); return { value: undefined } })
  const status: any[] = []
  on('ui.status', (_: any, e: any) => { status.push(e.text); return { value: undefined } })
  const rows: string[] = []
  on('process.run', (_: any, e: any) => {
    if (e.argv[1]?.endsWith('bandana-ledger.js')) rows.push(e.init.stdin)
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as any
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }) as any)
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }) as any)
  const turn = async () => {
    await $.turn.complete({ answer: 'a', durationMs: 60000, usage: { input_tokens: 1000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as any)
    await settle()
  }
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  await turn()
  // Still locked: no short row replaces the good one, and the band says so. The session record is still written.
  expect(rows).toEqual([])
  expect(status.some(s => String(s).includes('task ledger not updated'))).toBe(true)
  expect(written.some(p => p.replace(/\\/g, '/').endsWith('sessions/abcd.json'))).toBe(true)
  unreadable = ''
  await turn()
  // 79,000 from before, and both turns since.
  expect(rows.length).toBe(1)
  expect(rows[0]!.split(',').slice(6, 9)).toEqual(['3.0', '81000', '4000'])
  await turn()
  expect(rows[1]!.split(',').slice(6, 9)).toEqual(['4.0', '82000', '4000'])
})

test('tokens taken from the ledger show no split', async ($, on) => {
  const row = 'key,started,project,name,cost_usd,turns,agent_minutes,tokens_total,tokens_output\nabcd-0,,app,,1.00,2,1.0,79000,4000\n'
  engine(on, { 'app.csv': row }, 'abcd', () => ({ startedAt: 0, cost: { usd: 1 } }))
  on('session.repo', () => ({ value: { root: '/work/app' } }) as any)
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }) as any)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }) as any)
  // Twice: a reload finds the total already in the band.
  for (let i = 0; i < 2; i++) {
    await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount(BAND)
    await ui.press({ key: 'details' })
    const all = await line(ui)
    for (const word of ['79k', 'No split recorded']) expect(all).toContain(word)
    for (const gone of ['In 75k', 'Cache']) expect(all.includes(gone)).toBe(false)
    await ui.unmount()
  }
})

test('cache figures skip the first turn, then warn when writes outgrow reads', async ($, on) => {
  engine(on, {}, 'abc', () => ({ startedAt: 0, cost: { usd: 1 }, promptCache: { isWarm: true, ttl: '1h', lastMissCauses: ['model_changed'] } }))
  on('session.turns', () => ({ value: 1 }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }) as any)
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }) as any)
  const turn = (read: number, write: number) =>
    $.turn.complete({ answer: 'a', durationMs: 1, usage: { input_tokens: 0, output_tokens: 1, cache_read_input_tokens: read, cache_creation_input_tokens: write } } as any)
  await turn(0, 50000)
  await settle()
  await turn(80000, 20000)
  await settle()
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'details' })
  const all = await texts(ui)
  expect(all).toContain('Cache: 80% read · write/read 25% (last 1t) · miss: model_changed')
  expect(all).toContain('Cache is being rebuilt')
  await ui.unmount()
})

test('a model switch with a warm cache says what it re-caches, and still goes through', async ($, on) => {
  engine(on, {})
  const toasts: string[] = []
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text ?? e.message)
    return { value: undefined }
  })
  on('classic.PreModelSwitch' as any, () => ({}) as any)
  const event = { from_model: 'a', to_model: 'b', requested_model: 'b', source: 'command', context_tokens: 50000, estimated_cache_write_usd: 0.31 }
  await ($ as any).classic.PreModelSwitch({ ...event, prompt_cache_warm: false })
  expect(toasts.length).toBe(0)
  await ($ as any).classic.PreModelSwitch({ ...event, prompt_cache_warm: true })
  expect(toasts.join(' ')).toContain('about $0.31')
})

const earlier = (decision: string, delta = '') => (argv: string[]) => ({
  value: argv.includes('delta') ? { exitCode: delta ? 0 : 3, stderr: '', stdout: delta } : {
    exitCode: 0, stderr: '',
    stdout: argv[1]?.endsWith('bandana-agent-logs.js')
      ? JSON.stringify({ decision, ageMs: 300000, changedFiles: decision === 'delta' ? ['src/a.js', 'src/b.js'] : [], unchangedSummary: 'EARLIER-REPORT', matchedRun: { runId: 'run-1234' } })
      : 'Top 1 Actions:\n  1. Split | src/a.js:1 | big file\n',
  },
})

test('a fresh earlier result is offered before anything starts; using it starts nothing', async ($, on) => {
  const seen = troopersHost(on, earlier('reuse'))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'audit' })
  await settle()
  expect(seen.spawns.length).toBe(0)
  expect(await texts(ui)).toContain('Audit · cached')
  expect(await ui.find({ type: 'Button', key: 'run-delta' })).toBeUndefined()
  const check = seen.runs.find(a => a.includes('check'))!
  expect(check.slice(2)).toEqual(['check', '--scope', 'audit:repo', '--agent', 'trooper-scout', '--root', '/work/app', '--json'])
  await ui.press({ key: 'use-cached' })
  await settle()
  expect(seen.spawns.length).toBe(0)
  expect(seen.submitted.length).toBe(1)
  expect(seen.submitted[0]).toContain('EARLIER-REPORT')
  expect(seen.submitted[0]).toContain('nothing was run')
  expect(seen.runs.some(a => a.includes('mark-reused') && a.includes('run-1234'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'use-cached' })).toBeUndefined()
  await ui.unmount()
})

test('an audit delta that the script can answer starts no trooper', async ($, on) => {
  const seen = troopersHost(on, earlier('delta', '1. SCRIPTED-REPORT\n'))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'audit' })
  await settle()
  await ui.press({ key: 'run-delta' })
  await settle()
  expect(seen.spawns.length).toBe(0)
  expect(seen.submitted.length).toBe(1)
  expect(seen.submitted[0]).toContain('SCRIPTED-REPORT')
  expect(seen.runs.some(a => a.includes('delta') && a.includes('run-1234'))).toBe(true)
  await ui.unmount()
})

test('delta names only the changed files, re-run supersedes, cancel starts nothing', async ($, on) => {
  const seen = troopersHost(on, earlier('delta'))
  const ui = await $.ui.mount(BAND)
  for (const press of ['cancel-ask', 'run-delta', 'run-again']) {
    await ui.press({ key: 'tools' })
    await ui.press({ key: 'audit' })
    await settle()
    await ui.press({ key: press })
    await settle()
  }
  expect(seen.spawns.length).toBe(2)
  expect(seen.submitted.length).toBe(0)
  const [delta, again] = seen.spawns.map(s => s.prompt as string)
  expect(delta).toContain('delta of run-1234')
  expect(delta).toContain('src/a.js, src/b.js')
  expect(delta).toContain('whole updated report')
  expect(delta).toContain('do not start another subagent')
  expect(again).toContain('supersede run-1234')
  expect(again!.includes('EARLIER-REPORT')).toBe(false)
  await ui.unmount()
})

test('a press returns while the freshness check is still running, and nothing starts until it answers', async ($, on) => {
  let finish: (v: unknown) => void = () => {}
  const seen = troopersHost(on, argv => (argv.includes('check') ? new Promise(done => { finish = done }) : { value: { exitCode: 0, stderr: '', stdout: 'Top 1 Actions:\n  1. Split | src/a.js:1 | big file\n' } }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'audit' })
  await settle()
  expect(seen.spawns.length).toBe(0)
  await ui.press({ key: 'tools' })
  await ui.press({ key: 'audit' })
  await settle()
  expect(seen.toasts).toContain('bandana: Audit is already running')
  // A check that fails starts the trooper as before.
  finish({ value: { exitCode: 1, stdout: '', stderr: 'no' } })
  await settle()
  expect(seen.spawns.length).toBe(1)
  await ui.unmount()
})

test('the choice line fits at 60 and 95 columns, on every surface', async ($, on) => {
  troopersHost(on, earlier('delta'))
  for (const surface of SURFACES) {
    for (const bodyColumns of [60, 95]) {
      const ui = await $.ui.mount(at({ bodyColumns }, surface))
      if (!(await ui.find({ type: 'Button', key: 'use-cached' }))) {
        await ui.press({ key: 'tools' })
        await ui.press({ key: 'audit' })
        await settle()
      }
      const room = surface === 'terminal' ? bodyColumns : bodyColumns - 3
      for (const row of await rows(ui)) expect(cells(row, surface === 'terminal' ? 0 : 3)).toBeLessThanOrEqual(room)
      for (const key of ['use-cached', 'run-delta', 'run-again', 'cancel-ask']) expect(await ui.find({ type: 'Button', key })).toBeDefined()
      await ui.unmount()
    }
  }
})

const pipelines = (root: string, ...items: object[]) => JSON.stringify({ '0123456789abcdef': { root, at: 1, items } })

test('Troopers shows the pipeline that waits for the person, and its button opens PR Pipeline', async ($, on) => {
  const files = SKILLS as Record<string, string>
  const seen = troopersHost(on, () => ({ value: { exitCode: 0, stdout: 'http://127.0.0.1:5000/#pr-pipeline\n', stderr: '' } }))
  const long = 'Add a very long title that cannot fit beside the state on a narrow strip'
  const busy = { id: 'a', title: long, state: 'reviewing', approved: true, round: 2, maxRounds: 3 }
  const label = async (pointer: string, at = BAND) => {
    files['pr-pipelines.json'] = pointer
    const ui = await $.ui.mount(at)
    expect(await ui.find({ type: 'Button', key: 'pr-pipeline' })).toBeUndefined()
    if (!(await ui.find({ type: 'Button', key: 'run-review' }))) await ui.press({ key: 'troopers' })
    const said = (await line(ui)).match(/Task to PR · [^\n]*/)?.[0] ?? ''
    if (said) {
      await ui.press({ key: 'pr-pipeline' })
      await settle()
      expect(seen.runs[seen.runs.length - 1]!.slice(-3)).toEqual(['--background', '--tab', 'pr-pipeline'])
      const opened = Object.keys(seen.written).find(p => p.endsWith('pr-pipeline-open.json'))!
      expect(JSON.parse(seen.written[opened]!).root).toBe('/work/app')
    }
    await ui.press({ key: 'troopers' })
    await ui.unmount()
    return said
  }
  try {
    for (const nothing of ['', 'not json', '{"a":null}', pipelines('/work/other', busy), pipelines('/work/app'), pipelines('/work/app', { id: 'x', state: 'merged' })]) expect(await label(nothing)).toBe('')
    expect(await label(pipelines('/work/app/', busy))).toContain('reviewing, round 2 of 3')
    for (const [item, words] of [
      [{ state: 'awaiting_go', approved: false }, 'waiting for your go'],
      [{ state: 'awaiting_go', approved: true }, 'approved'],
      [{ state: 'awaiting_human' }, 'waiting for you'],
      [{ state: 'clean_pr' }, 'ready for you to merge'],
    ] as const) expect(await label(pipelines('/work/app', { id: 'b', title: 'T', ...item }))).toContain(words)
    // The one that waits for the person comes first, whatever its place in the list.
    expect(await label(pipelines('/work/app', busy, { id: 'b', title: 'Second', state: 'clean_pr' }))).toContain('ready for you to merge (+1 more)')
    // A long title is cut to what the row has left, on every surface.
    for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
      for (const bodyColumns of [60, 95]) {
        files['pr-pipelines.json'] = pipelines('/work/app', busy)
        const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns } } as any)
        await ui.press({ key: 'troopers' })
        const row = ((await ui.findAll({ type: 'Box' })) as any[]).find(x => x.key === 'pipeline-row')
        expect(cells(row, surface === 'terminal' ? 0 : 3)).toBeLessThanOrEqual(surface === 'terminal' ? bodyColumns : bodyColumns - 3)
        await ui.press({ key: 'troopers' })
        await ui.unmount()
      }
    }
  } finally {
    delete files['pr-pipelines.json']
  }
})

const handedOff = (root: string, count: number, at = 500) => JSON.stringify({ '0123456789abcdef': { root, at, count } })

test('a conflict hand-off for this project shows Resolve; up to 2 files go to trooper-builder, more to the prompt box', async ($, on) => {
  const files = SKILLS as Record<string, string>
  let names = ['src/a.js']
  const seen = troopersHost(on, () => ({ value: { exitCode: 0, stdout: JSON.stringify({ ok: true, files: names, prompt: 'Resolve the merge conflicts' }), stderr: '' } }))
  let box = 'keep me'
  on('prompt.read', () => ({ value: { text: box, cursor: box.length } }))
  on('prompt.fill', (_: any, e: any) => {
    box = e.text
    return { isFilled: true, text: box, cursor: box.length } as any
  })
  try {
    // Another project's hand-off, and an old one, show nothing.
    for (const pointer of [handedOff('/work/other', 1), handedOff('/work/app', 1, -25 * 3600 * 1000)]) {
      files['git-handoff.json'] = pointer
      const quiet = await $.ui.mount(BAND)
      expect(await quiet.find({ type: 'Button', key: 'resolve' })).toBeUndefined()
      await quiet.unmount()
    }
    files['git-handoff.json'] = handedOff('/work/app/', 1)
    const ui = await $.ui.mount(BAND)
    expect((await ui.find({ type: 'Button', key: 'resolve' }))?.props.label).toBe('Resolve 1 conflict')
    await ui.press({ key: 'resolve' })
    await settle()
    expect(seen.runs.some(a => a.join(' ').includes('bandana-git.js handoff --root /work/app'))).toBe(true)
    expect(seen.spawns.map(s => [s.subagent_type, s.description])).toEqual([['bandana:trooper-builder', 'bandana Resolve']])
    expect(seen.spawns[0].prompt).toContain('You cannot run commands')
    expect(box).toBe('keep me')
    await ui.unmount()

    names = ['a', 'b', 'c']
    files['git-handoff.json'] = handedOff('/work/app', 3)
    const more = await $.ui.mount(BAND)
    expect((await more.find({ type: 'Button', key: 'resolve' }))?.props.label).toBe('Resolve 3 conflicts')
    await more.press({ key: 'resolve' })
    await settle()
    expect(box).toBe('Resolve the merge conflicts\n\nkeep me')
    expect(seen.spawns.length).toBe(1)
    expect(seen.submitted.length).toBe(0)
    await more.unmount()
  } finally {
    delete files['git-handoff.json']
  }
})

test('a Resolve trooper\'s report arrives once, redacted, and points back to Recheck & Verify', async ($, on) => {
  const clock = mock.clock(on)
  const seen = troopersHost(on, undefined, null)
  await $.agent.spawn({ subagentType: 'bandana:trooper-builder', description: 'bandana Resolve', prompt: 'x' } as any)
  const answer = await $.agent.report({ agentId: 'id-1', subagentType: 'trooper-builder', status: 'completed', text: 'kept retries = 5 token=sk-ant-abcdefghijklmnop1234567890' } as any)
  await clock.advance(1)
  await settle()
  expect((answer as any).consumed).toContain('bandana delivers')
  expect(seen.submitted.length).toBe(1)
  expect(seen.submitted[0]).toContain('Resolve report from trooper-builder')
  expect(seen.submitted[0]).toContain('Recheck & Verify')
  expect(seen.submitted[0]).not.toContain('sk-ant-abcdefghijklmnop')
})
