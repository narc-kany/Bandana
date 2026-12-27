#!/usr/bin/env node
// bandana: the Task-to-PR pipeline: a task or issue becomes a plan, a person says go, the work happens in its own
// worktree and branch, a gate that costs no tokens runs first, and fresh reviewers look until nothing is left.
//
//   node hooks/bandana-pr-pipeline.js <command> [--root <dir>] [--id <pipeline>] [--stdin]
//   init, save-plan, approve, create-worktree, pre-gate, open-pr, review-input, record-review, judge, override,
//   resume, status, list, sync, abort, cleanup
//
// Every answer is one JSON object. Text goes in as JSON on stdin (--stdin), so it never passes through a shell.
// There is no merge command here: a person merges, on the host or with two presses on the Dashboard.
// State: <config>/pr-pipelines/<project>/<id>.json, changed only under a short lock. Git, tests and hosts run outside it.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { getConfigDir, writeFileAtomic } = require('./bandana-config');
const { redact, secretHit } = require('./bandana-redact');
const { isSecretFile } = require('./bandana-secret-files');
const { withLock } = require('./bandana-mem-jsonl');
const checkpoints = require('./bandana-checkpoints');
const agentLogs = require('./bandana-agent-logs');
const git = require('./bandana-git');
const hosts = require('./bandana-git-hosts');

const { fail } = git;
const ID = /^pl-[a-z0-9]{6,12}-[0-9a-f]{6}$/;
const HASH = /^[0-9a-f]{16}$/;
const FINDING = /^f\d{1,3}-\d{1,3}$/;
const PLAN_HASH = /^[0-9a-f]{64}$/;
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const FLOORS = { all: 0, medium: 1, high: 2 };
const ROUND_LIMIT = 10;
const TEST_MS = 10 * 60 * 1000;
const PAYLOAD_DIFF = 120 * 1024;
const CLAIM_MS = 30 * 60 * 1000;
const INCLUDE_FILES = 500;
const INCLUDE_BYTES = 5 * 1024 * 1024;
const WORKTREES = '.claude/worktrees';

// state -> where it may go. "aborted" is open to all but the last two; "merged" to any state that has a PR.
const NEXT = {
  draft: ['planned'],
  planned: ['awaiting_go'],
  awaiting_go: ['planned', 'worktree_ready'],
  worktree_ready: ['implementing'],
  implementing: ['pre_review_gate', 'judging', 'awaiting_human'],
  pre_review_gate: ['implementing', 'pr_open', 'reviewing', 'judging', 'awaiting_human'],
  pr_open: ['implementing', 'reviewing', 'judging', 'awaiting_human'],
  reviewing: ['judging', 'pre_review_gate', 'awaiting_human', 'clean_pr'],
  judging: ['implementing', 'pre_review_gate', 'awaiting_human'],
  awaiting_human: ['judging', 'pre_review_gate'],
  clean_pr: ['judging', 'awaiting_human'],
  merged: [],
  aborted: [],
};
const DONE = ['merged', 'aborted'];

// Redacted before the cut: a secret cut in two no longer matches its pattern.
const words = (value, cap) => redact(String(value ?? '').replace(/\u0000/g, '')).trim().slice(0, cap);
const line = (value, cap) => words(value, cap * 4).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, cap);
const need = (value, cap, what) => { const text = words(value, cap); if (typeof value !== 'string' || !text) throw fail(what + ' is needed'); return text; };
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
// Texts that go to a host or a page name files by their place in the project, not by a folder of this machine.
function scrub(p, text) {
  let out = String(text ?? '');
  for (const [dir, to] of [[p.worktree?.path, '.'], [p.root, '.'], [os.homedir(), '~']]) {
    if (!dir || dir.length < 4) continue;
    const parts = dir.split(/[\\/]+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    out = out.replace(new RegExp(parts.join('[\\\\/]+') + '(?![\\w-])', process.platform === 'win32' ? 'gi' : 'g'), to);
  }
  return out;
}
const lstat = (file) => { try { return fs.lstatSync(file); } catch (e) { return null; } };
const listOf = (value, cap, each) => (Array.isArray(value) ? value : value ? [value] : []).slice(0, cap).map((v) => line(v, each)).filter(Boolean);

// ---- the project ----

// The main checkout, wherever inside the repository or one of its worktrees the call came from.
async function mainRoot(dir) {
  const listed = await git.tryGit(dir, ['worktree', 'list', '--porcelain']);
  if (listed === null) throw fail('not a Git repository', 409);
  const [first] = listed.split(/\n\n/);
  if (/^bare$/m.test(first)) throw fail('the main repository is bare: open a checkout of it', 409);
  return fs.realpathSync.native(first.split('\n')[0].replace(/^worktree /, ''));
}
async function open(dir) {
  const root = await mainRoot(dir);
  return { root, hash: git.projectHash(root) };
}

// ---- storage ----

const storeDir = (hash) => path.join(getConfigDir(), 'pr-pipelines', hash);
function fileOf(hash, id) {
  if (!HASH.test(String(hash)) || !ID.test(String(id))) throw fail('not a pipeline id');
  return path.join(storeDir(hash), id + '.json');
}
function load(hash, id) {
  const file = fileOf(hash, id);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw e.code === 'ENOENT' ? fail('no such pipeline', 404) : e; }
  try { return JSON.parse(text); } catch (e) { throw fail('this pipeline\'s file is damaged; it was left as it is', 409); }
}
const names = (dir) => { try { return fs.readdirSync(dir); } catch (e) { return []; } };
function all(hash) {
  return names(storeDir(hash)).filter((f) => f.endsWith('.json') && ID.test(f.slice(0, -5)))
    .flatMap((f) => { try { return [load(hash, f.slice(0, -5))]; } catch (e) { return []; } })
    .sort((a, b) => DONE.includes(a.state) - DONE.includes(b.state) || b.updatedAt - a.updatedAt);
}
// The project a pipeline belongs to, for a request that names only the pipeline.
const hashOf = (id) => (ID.test(String(id)) && names(path.join(getConfigDir(), 'pr-pipelines')).find((h) => HASH.test(h) && fs.existsSync(fileOf(h, id)))) || null;

function save(p) {
  p.updatedAt = Date.now();
  p.rev = (p.rev || 0) + 1;
  writeFileAtomic(fileOf(p.projectHash, p.id), JSON.stringify(p, null, 1));
}
// Reads, changes and writes one pipeline while no other process can.
function mutate(hash, id, change) {
  const p = withLock(fileOf(hash, id) + '.lock', () => {
    const now = load(hash, id);
    change(now);
    save(now);
    return now;
  });
  point(p);
  return p;
}

const pointerFile = () => path.join(git.bandDir(), 'pr-pipelines.json');
// What the strip reads: names and states only, for the project it is in.
function point(p) {
  try {
    withLock(pointerFile() + '.lock', () => {
      let every = {};
      try { every = JSON.parse(fs.readFileSync(pointerFile(), 'utf8')) || {}; } catch (e) { /* first one */ }
      const items = all(p.projectHash).filter((x) => !DONE.includes(x.state)).slice(0, 5)
        .map((x) => ({ id: x.id, title: x.title.slice(0, 60), state: x.state, approved: Boolean(x.goApprovedAt), round: x.rounds.length, maxRounds: x.limits.maxRounds }));
      if (items.length) every[p.projectHash] = { root: p.root, at: Date.now(), items };
      else delete every[p.projectHash];
      writeFileAtomic(pointerFile(), JSON.stringify(every));
    });
  } catch (e) { /* the strip shows the older state */ }
}

// The project the PR Pipeline address opens on: the one a strip just asked for, else the one with the newest open pipeline.
function onShow() {
  const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { return {}; } };
  const open = Object.entries(read(pointerFile())).filter(([hash, x]) => HASH.test(hash) && typeof x?.root === 'string' && fs.existsSync(x.root) && git.projectHash(x.root) === hash)
    .map(([hash, x]) => ({ hash, root: x.root, at: Number(x.at) || 0 })).sort((a, b) => b.at - a.at);
  const asked = read(path.join(git.bandDir(), 'pr-pipeline-open.json'));
  const folder = (dir) => { const full = path.resolve(String(dir)); return process.platform === 'win32' ? full.toLowerCase() : full; };
  return (Date.now() - asked.at < 5 * 60e3 && open.find((x) => folder(x.root) === folder(asked.root))) || open[0] || null;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const running = (busy) => Boolean(busy) && Date.now() - busy.at < CLAIM_MS && alive(busy.pid);
// One long step at a time per pipeline, also between the server and the command line.
async function claimed(hash, id, step, run) {
  const mark = crypto.randomBytes(6).toString('hex');
  mutate(hash, id, (p) => {
    if (running(p.busy)) throw fail('busy: ' + p.busy.step + ' is still running', 409);
    p.busy = { step, at: Date.now(), pid: process.pid, mark };
  });
  try { await run(load(hash, id)); } finally {
    mutate(hash, id, (p) => { if (p.busy?.mark === mark) p.busy = null; });
  }
  return load(hash, id);
}

function move(p, state, note = '') {
  const allowed = state === 'aborted' ? !DONE.includes(p.state) : state === 'merged' ? Boolean(p.pr) && !DONE.includes(p.state) : NEXT[p.state]?.includes(state);
  if (!allowed) throw fail('a pipeline cannot go from ' + p.state + ' to ' + state, 409);
  p.state = state;
  p.stop = null;
  p.history.push({ at: Date.now(), state, round: p.rounds.length, ...(note ? { note: line(note, 200) } : {}) });
  p.history = p.history.slice(-300);
}
function stop(p, kind, message) {
  move(p, 'awaiting_human', message);
  p.stop = { kind, message, at: Date.now() };
}
const inState = (p, ...states) => { if (!states.includes(p.state)) throw fail('not now: this pipeline is at ' + p.state + '. ' + next(p), 409, { state: p.state }); };
const notice = (p, text) => { const said = line(text, 300); if (said && !p.notices.some((n) => n.text === said)) p.notices = [...p.notices, { at: Date.now(), text: said }].slice(-20); };

// ---- approval ----

const planHashOf = (p) => sha256(JSON.stringify([p.id, p.base, p.task.text, p.plan]));
// Checked again before every step that changes the repository: a plan edited after the go is not the approved one.
function approved(p) {
  if (!p.goApprovedAt || !p.approvedPlanHash) throw fail('blocked: nobody has said go for this plan yet', 409, { needsGo: true });
  if (!p.plan || p.approvedPlanHash !== planHashOf(p)) throw fail('blocked: the plan changed after it was approved, so it needs a new go', 409, { needsGo: true });
}

// ---- starting ----

function limitsFrom(input, old = { maxRounds: 6, maxBudgetUsd: 2, maxTokens: null, severityFloor: 'medium' }) {
  const out = { ...old };
  const given = (key) => input[key] !== undefined && input[key] !== null && input[key] !== '';
  if (given('maxRounds')) {
    out.maxRounds = Number(input.maxRounds);
    if (!Number.isInteger(out.maxRounds) || out.maxRounds < 1 || out.maxRounds > ROUND_LIMIT) throw fail('maxRounds is a whole number from 1 to ' + ROUND_LIMIT);
  }
  if (given('maxBudgetUsd')) {
    out.maxBudgetUsd = Number(input.maxBudgetUsd);
    if (!(out.maxBudgetUsd > 0 && out.maxBudgetUsd <= 1000)) throw fail('maxBudgetUsd is an amount above 0 and at most 1000');
  }
  if (given('maxTokens')) {
    out.maxTokens = Number(input.maxTokens);
    if (!Number.isSafeInteger(out.maxTokens) || out.maxTokens < 1000) throw fail('maxTokens is a whole number of at least 1000');
  }
  if (given('severityFloor')) {
    if (!Object.hasOwn(FLOORS, input.severityFloor)) throw fail('severityFloor is all, medium or high');
    out.severityFloor = input.severityFloor;
  }
  return out;
}

const refExists = async (root, ref) => (await git.tryGit(root, ['rev-parse', '--verify', '-q', ref + '^{commit}'])) !== null;

async function baseBranch(root, asked) {
  const { remote, profile } = await hosts.origin(root);
  const known = async (name) => await refExists(root, 'refs/heads/' + name) || Boolean(remote && await refExists(root, 'refs/remotes/' + remote + '/' + name));
  if (asked) {
    const name = await git.branchName(root, asked);
    if (!await known(name)) throw fail('no branch called ' + line(name, 80), 404);
    return name;
  }
  if (profile?.defaultBranch && await known(profile.defaultBranch)) return profile.defaultBranch;
  const { current } = await git.branches(root);
  if (!current) throw fail('name the base branch: no branch is checked out', 409);
  return current;
}

async function create(dir, input) {
  const { root, hash } = await open(dir);
  if (!await refExists(root, 'HEAD')) throw fail('this repository has no commit yet: make the first commit, then start a pipeline', 409);
  const limits = limitsFrom(input);
  const issue = input.issue === undefined || input.issue === null || input.issue === '' ? null : Number(String(input.issue).replace(/^#/, ''));
  if (issue !== null && (!Number.isSafeInteger(issue) || issue < 1)) throw fail('not an issue number');
  let task;
  let title;
  if (issue !== null) {
    const found = await (await hosts.providerFor(root)).api.issue(issue);
    const text = [found.title, found.body, ...found.comments.map((c) => c.author + ': ' + c.body)].filter(Boolean).join('\n\n');
    task = { source: 'issue', issue, url: found.url, untrusted: true, text: words(text, 20000) };
    title = found.title;
  } else {
    task = { source: 'task', issue: null, url: '', untrusted: false, text: need(input.task, 20000, 'a task or an issue number') };
    title = input.title || task.text.split('\n')[0];
  }
  const now = Date.now();
  const p = {
    id: 'pl-' + now.toString(36) + '-' + crypto.randomBytes(3).toString('hex'), projectHash: hash, project: line(path.basename(root), 80), root,
    title: line(title, 120) || 'Task', task, base: await baseBranch(root, input.base), limits, state: 'draft', rev: 0, createdAt: now, updatedAt: now,
    plan: null, planHash: null, goApprovedAt: null, approvedPlanHash: null, approval: null, worktree: null, gate: null, allowedSha: null, pr: null,
    rounds: [], findings: [], ledger: [], spend: { usd: null, tokens: null, entries: [] }, stop: null, busy: null, notices: [],
    history: [{ at: now, state: 'draft', round: 0 }],
  };
  save(p);
  point(p);
  record(p, 'pipeline-create');
  return p;
}

function record(p, action, extra = {}) {
  git.audit({ host: p.pr?.host, repo: p.pr?.repo ?? p.project, branch: p.worktree?.branch, action, issue: p.task.issue, status: p.id + ' ' + p.state, ...extra });
}

// ---- the plan ----

const PATTERN = /^(?![/\\]|[a-zA-Z]:)[^\u0000-\u001f\\]{1,200}$/;
function planFile(value) {
  const name = String(value ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!PATTERN.test(name) || name.split('/').includes('..')) throw fail('not a path inside the project: ' + line(name, 80));
  return name;
}

// "a b 'c d'" -> ["a","b","c d"]. It runs without a shell, so what only a shell understands is refused.
function argv(command) {
  const out = [];
  let rest = String(command).trim();
  while (rest) {
    const m = /^(?:"([^"]*)"|'([^']*)'|([^\s"'|&;<>`$()]+))(?=\s|$)\s*/.exec(rest);
    if (!m) throw fail('the test command runs without a shell: use one plain command, with no pipes, && or variables');
    out.push(m[1] ?? m[2] ?? m[3]);
    rest = rest.slice(m[0].length);
  }
  return out;
}

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; } };
// The project's usual test command, or ''.
function detectTests(root) {
  const has = (name) => Boolean(lstat(path.join(root, name)));
  let scripts = {};
  try { scripts = JSON.parse(readText(path.join(root, 'package.json')) || '{}').scripts || {}; } catch (e) { /* not JSON */ }
  if (scripts.test && !/no test specified/.test(scripts.test)) return has('pnpm-lock.yaml') ? 'pnpm test' : has('yarn.lock') ? 'yarn test' : has('bun.lock') || has('bun.lockb') ? 'bun run test' : 'npm test';
  if (has('Cargo.toml')) return 'cargo test';
  if (has('go.mod')) return 'go test ./...';
  if (has('pytest.ini') || has('pyproject.toml') || has('tox.ini')) return 'python -m pytest';
  const folder = ['tests', 'test'].find((d) => names(path.join(root, d)).some((f) => /\.test\.[cm]?js$/.test(f)));
  return folder ? 'node --test ' + folder + '/*.test.js' : '';
}
function configuredTests() {
  try { return String(JSON.parse(readText(path.join(getConfigDir(), 'config.json'))).prPipeline?.testCommand || ''); } catch (e) { return ''; }
}

async function savePlan(dir, id, input) {
  const { root, hash } = await open(dir);
  const command = String(input.testCommand || configuredTests() || detectTests(root)).trim();
  const noTests = command ? '' : words(input.noTests, 300);
  if (command.length > 400 || secretHit(command)) throw fail('not a usable test command');
  if (command) argv(command);
  else if (!noTests) throw fail('no test command was found: give testCommand, or say in noTests why there is none', 422);
  const files = [...new Set((Array.isArray(input.files) ? input.files : []).slice(0, 200).map(planFile))];
  if (!files.length) throw fail('name the files or folders the plan expects to change');
  const plan = { goal: need(input.goal, 2000, 'a goal in plain words'), steps: listOf(input.steps, 30, 400), files, testCommand: command, noTests, risks: listOf(input.risks, 20, 400) };
  return mutate(hash, id, (p) => {
    inState(p, 'draft', 'planned', 'awaiting_go');
    if (running(p.busy)) throw fail('busy: ' + p.busy.step + ' is still running', 409);
    Object.assign(p, { plan, goApprovedAt: null, approvedPlanHash: null, approval: null });
    p.planHash = planHashOf(p);
    if (p.state !== 'planned') move(p, 'planned');
    move(p, 'awaiting_go');
  });
}

async function approve(dir, id, { planHash, via = 'dashboard', said = '' }) {
  const { hash } = await open(dir);
  if (!PLAN_HASH.test(String(planHash))) throw fail('name the plan you approve by its hash');
  if (via === 'chat' && !line(said, 200)) throw fail('say in "said" the words the person used to approve this plan');
  const p = mutate(hash, id, (x) => {
    inState(x, 'awaiting_go');
    if (planHash !== planHashOf(x)) throw fail('the plan changed since you read it: look again', 409, { planHash: planHashOf(x) });
    Object.assign(x, { goApprovedAt: Date.now(), approvedPlanHash: planHash, approval: { via, said: line(said, 200) } });
  });
  record(p, 'pipeline-approve', { status: p.id + ' via ' + via });
  return p;
}

// ---- the worktree ----

const realDir = (dir) => { const s = lstat(dir); return s === null || (s.isDirectory() && !s.isSymbolicLink()); };
// check-ignore refuses the literal path option that every other call here runs with.
const CHECK_IGNORE = ['--no-literal-pathspecs', 'check-ignore'];
const ignored = async (root, name) => (await git.run(root, [...CHECK_IGNORE, '-q', '--', name])).code === 0;

// .claude/worktrees when it can be kept out of `git status`, else a folder beside the project.
async function worktreeHome(root) {
  const beside = path.join(path.dirname(root), path.basename(root) + '-bandana-worktrees');
  const inside = path.join(root, ...WORKTREES.split('/'));
  if (!realDir(path.join(root, '.claude')) || !realDir(inside)) return beside;
  if ((await git.tryGit(root, ['ls-files', '-z', '--', WORKTREES]) || '') !== '') return beside;
  const probe = WORKTREES + '/bandana-x/y';
  if (await ignored(root, probe)) return inside;
  // This clone's own exclude file: nothing that is tracked or shared changes.
  const exclude = (await git.git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])).trim();
  try {
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const text = readText(exclude);
    fs.appendFileSync(exclude, (text && !text.endsWith('\n') ? '\n' : '') + '/' + WORKTREES + '/\n');
  } catch (e) { return beside; }
  return await ignored(root, probe) ? inside : beside;
}

// .worktreeinclude uses .gitignore patterns. Only ignored, regular, small files are copied, and never one with credentials.
async function copyIncluded(root, target) {
  if (!lstat(path.join(root, '.worktreeinclude'))?.isFile()) return { copied: [], warnings: [] };
  const warnings = [];
  const listed = (await git.git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-from=' + path.join(root, '.worktreeinclude')])).split('\0')
    .filter((f) => f && !f.startsWith(WORKTREES + '/'));
  const own = listed.length ? new Set((await git.run(root, [...CHECK_IGNORE, '-z', '--stdin'], { input: listed.join('\0') + '\0' })).out.toString('utf8').split('\0')) : new Set();
  const copied = [];
  const left = { secret: [], tracked: [], other: [] };
  for (const name of listed) {
    let from;
    let to;
    try { from = checkpoints.safeTarget(root, name); to = checkpoints.safeTarget(target, name); } catch (e) { left.other.push(name); continue; }
    const stat = lstat(from);
    if (isSecretFile(name)) left.secret.push(name);
    else if (!own.has(name)) left.tracked.push(name);
    else if (!stat?.isFile() || stat.size > INCLUDE_BYTES || copied.length >= INCLUDE_FILES || lstat(to)) left.other.push(name);
    else if (fs.readFileSync(from, 'utf8').split('\n').some(secretHit)) left.secret.push(name);
    else {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      copied.push(name);
    }
  }
  const some = (list) => list.slice(0, 5).join(', ') + (list.length > 5 ? ' and ' + (list.length - 5) + ' more' : '');
  if (left.secret.length) warnings.push('Left out, they hold credentials: ' + some(left.secret) + '. Set these up in the worktree by hand if the tests need them.');
  if (left.tracked.length) warnings.push('Left out, Git does not ignore them: ' + some(left.tracked) + '.');
  if (left.other.length) warnings.push('Left out, too large, too many or no regular file: ' + some(left.other) + '.');
  return { copied: copied.slice(0, 100), warnings };
}

async function createWorktree(dir, id, { session } = {}) {
  const { root, hash } = await open(dir);
  const before = load(hash, id);
  inState(before, 'awaiting_go');
  approved(before);
  return claimed(hash, id, 'create-worktree', async (p) => {
    inState(p, 'awaiting_go');
    approved(p);
    const warnings = [];
    const { remote, profile } = await hosts.origin(root);
    if (remote && profile) {
      await git.fetchRemote(root, remote).catch(() => warnings.push('The remote could not be fetched, so the branch starts from what this clone last saw.'));
    }
    const tracking = remote && profile ? 'refs/remotes/' + remote + '/' + p.base : '';
    const baseRef = tracking && await refExists(root, tracking) ? tracking : 'refs/heads/' + p.base;
    const baseSha = (await git.git(root, ['rev-parse', '--verify', baseRef + '^{commit}'])).trim();
    if (baseRef === tracking && await refExists(root, 'refs/heads/' + p.base)) {
      const ahead = Number((await git.git(root, ['rev-list', '--count', baseRef + '..refs/heads/' + p.base])).trim());
      if (ahead) warnings.push(p.base + ' has ' + ahead + ' local commit(s) that are not on the remote. They are not in this branch.');
    }
    const home = await worktreeHome(root);
    const checkpoint = await git.takeCheckpoint(root, session, 'auto-pre-task-to-pr', 'before ' + p.id);
    const wanted = (p.task.issue ? p.task.issue + '-' : '') + (slug(p.title) || 'task');
    let made = null;
    for (let n = 1; n <= 50 && !made; n++) {
      const name = wanted + (n > 1 ? '-' + n : '');
      const branch = await git.branchName(root, 'bandana/' + name);
      const target = path.join(home, 'bandana-' + name);
      if (lstat(target) || await refExists(root, 'refs/heads/' + branch)) continue;
      const ran = await git.run(root, ['worktree', 'add', '--no-track', '-b', branch, target, baseSha], { read: false, timeout: 120000 });
      if (ran.code === 0) made = { branch, target };
      // Another pipeline took the name a moment ago: try the next one.
      else if (!/already exists/i.test(ran.stderr)) throw fail('git worktree: ' + (ran.stderr.trim().split('\n').pop() || 'failed'), 409);
    }
    if (!made) throw fail('no free branch name for this task', 409);
    const included = await copyIncluded(root, made.target).catch(() => ({ copied: [], warnings: ['.worktreeinclude could not be read.'] }));
    const done = mutate(hash, id, (x) => {
      x.worktree = { path: fs.realpathSync.native(made.target), inside: home.startsWith(root + path.sep), branch: made.branch, baseRef, baseSha, checkpoint, copied: included.copied, warnings: [...warnings, ...included.warnings], removedAt: null };
      move(x, 'worktree_ready');
    });
    record(done, 'pipeline-worktree');
  });
}

// The pipeline's worktree, still there and still on its own branch.
async function at(p) {
  const dir = p.worktree && !p.worktree.removedAt ? p.worktree.path : null;
  if (!dir || !lstat(dir)?.isDirectory()) throw fail('the worktree of this pipeline is gone', 409);
  const info = await git.plainStatus(dir);
  if (info.branch !== p.worktree.branch) throw fail('the worktree is not on ' + p.worktree.branch + ': switch it back first', 409);
  return { dir, head: info.head, dirty: changedFiles(info), staged: info.staged.length > 0 };
}
const changedFiles = (info) => [...new Set([...info.staged, ...info.unstaged, ...info.untracked, ...info.conflicted].map((f) => f.path))];

const commitsSince = async (dir, from, to = 'HEAD') => (await git.git(dir, ['rev-list', '--max-count=501', from + '..' + to])).split('\n').filter(Boolean);

// ---- the gate ----

const expected = (patterns) => {
  const tests = patterns.map((p) => {
    const folder = p.replace(/\/+$/, '');
    if (!/[*?]/.test(folder)) return (f) => f === folder || f.startsWith(folder + '/');
    const re = new RegExp('^' + folder.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[m]) + '(?:/.*)?$');
    return (f) => re.test(f);
  });
  return (f) => tests.some((t) => t(f));
};

const within = (dir, folder) => { const rel = path.relative(dir, folder); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
// The program of a test command by its full path. npm, pnpm and yarn are .cmd files on Windows, which need a shell,
// so the script inside them is run with this Node instead.
function programOf(name, dir) {
  if (name === 'node') return [process.execPath];
  if (/[\\/]/.test(name)) {
    const file = checkpoints.safeTarget(dir, name.replace(/^\.[\\/]/, ''));
    return lstat(file)?.isFile() ? [file] : null;
  }
  const found = git.which(name, dir);
  if (found) return [found];
  if (process.platform !== 'win32') return null;
  for (const entry of String(process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    const folder = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(folder) || within(dir, folder)) continue;
    const scripts = [...readText(path.join(folder, name + '.cmd')).matchAll(/%~?dp0%?\\([^"%]+\.[cm]?js)/gi)].map((m) => path.join(folder, m[1]));
    const script = scripts.find((s) => path.basename(s) === name + '-cli.js') || scripts.at(-1);
    if (script && lstat(script)?.isFile()) return [process.execPath, script];
  }
  return null;
}

// Ends the whole tree: a test runner's own children outlive a plain kill.
function endTree(child) {
  if (process.platform === 'win32') spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { child.kill('SIGKILL'); } }
}

function runTests(plan, dir, timeout = TEST_MS) {
  if (!plan.testCommand) return Promise.resolve({ status: 'none', command: '', note: plan.noTests });
  const [name, ...args] = argv(plan.testCommand);
  const program = programOf(name, dir);
  if (!program) return Promise.resolve({ status: 'failed', command: plan.testCommand, exitCode: null, tail: name + ' was not found on PATH', durationMs: 0 });
  const env = {};
  // GIT_* would point the tests at another repository; NODE_TEST_CONTEXT would hide their failures.
  for (const [key, value] of Object.entries(process.env)) if (!/^(GIT_|NODE_TEST_CONTEXT$)/i.test(key)) env[key] = value;
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(program[0], [...program.slice(1), ...args], { cwd: dir, env: { ...env, CI: '1' }, windowsHide: true, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let late = false;
    const timer = setTimeout(() => { late = true; endTree(child); }, timeout);
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (d) => { out = (out + d).slice(-64 * 1024); });
    const finish = (status, exitCode, tail) => { clearTimeout(timer); done({ status, command: plan.testCommand, exitCode, tail: redact(tail).slice(-4000), durationMs: Date.now() - started }); };
    child.on('error', (e) => finish('failed', null, 'could not start: ' + e.code));
    child.on('close', (code) => finish(late ? 'timed_out' : code === 0 ? 'passed' : 'failed', code, out));
  });
}

const DEBT = /\b(?:tradeoff|shortcut|bandana):|\b(?:TODO|FIXME|HACK)\b/;
async function changesOf(dir, baseRef) {
  const files = [];
  for (const row of (await git.git(dir, [...git.DIFF, '--numstat', '-z', '--no-renames', baseRef + '...HEAD'])).split('\0')) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(row);
    if (m) files.push({ path: m[3], added: Number(m[1]) || 0, deleted: Number(m[2]) || 0 });
  }
  return files;
}
const patchOf = async (dir, range, options = []) => (await git.run(dir, [...git.DIFF, ...options, ...range], { limit: 8 * 1024 * 1024 })).out.toString('utf8');

// Costs no tokens. A failing gate sends the work back before a reviewer is paid for.
async function preGate(dir, id, { override } = {}) {
  const { hash } = await open(dir);
  const allowed = ['worktree_ready', 'implementing', 'pre_review_gate', 'pr_open', 'judging'];
  inState(load(hash, id), ...allowed);
  return claimed(hash, id, 'pre-gate', async (p) => {
    inState(p, ...allowed);
    approved(p);
    const where = await at(p);
    const commits = await commitsSince(where.dir, p.worktree.baseRef);
    const problems = [];
    if (where.dirty.length) problems.push('Commit these first, or the tests check other code than the pull request holds: ' + where.dirty.slice(0, 10).join(', '));
    if (!commits.length) problems.push('There is no commit on ' + p.worktree.branch + ' yet.');
    const scan = await git.scanCommits(where.dir, { commits: commits.slice(0, 500), cut: commits.length > 500 });
    if (where.staged) {
      const staged = await git.scanIndex(where.dir);
      scan.hard.push(...staged.hard);
      scan.soft.push(...staged.soft);
      scan.tooLarge ||= staged.tooLarge;
    }
    const soft = scan.soft.length > 0 || scan.tooLarge;
    const cleared = soft && !scan.hard.length && (override === where.head || p.allowedSha === where.head);
    const secrets = { status: scan.hard.length ? 'blocked' : soft && !cleared ? 'check' : 'clean', hard: scan.hard, soft: scan.soft, tooLarge: scan.tooLarge, cleared };
    if (secrets.status === 'blocked') problems.push('A credential file or private key is in the commits. Take it out of the history of this branch.');
    if (secrets.status === 'check') problems.push('Some added lines look like secrets. Take them out of the history of this branch, or let a person confirm on the Dashboard that they are harmless.');
    const files = await changesOf(where.dir, p.worktree.baseRef);
    const planned = expected(p.plan.files);
    const unexpected = files.map((f) => f.path).filter((f) => !planned(f));
    const patch = await patchOf(where.dir, [p.worktree.baseRef + '...HEAD'], ['-U0', '--no-renames']);
    const stats = { files: files.length, added: files.reduce((n, f) => n + f.added, 0), deleted: files.reduce((n, f) => n + f.deleted, 0), debt: patch.split('\n').filter((l) => /^\+(?!\+\+ )/.test(l) && DEBT.test(l)).length };
    // Uncommitted work means the wrong code would be tested; a secret does not stop the tests from telling more.
    const tests = where.dirty.length || !commits.length ? { status: 'skipped', command: p.plan.testCommand } : await runTests(p.plan, where.dir);
    if (tests.status === 'failed') problems.push('The tests fail.');
    if (tests.status === 'timed_out') problems.push('The tests did not finish in ' + TEST_MS / 60000 + ' minutes.');
    const after = await at(p);
    if (after.head !== where.head) problems.push('The branch moved while the gate ran. Run it again.');
    if (!where.dirty.length && after.dirty.length) problems.push('The tests leave files behind. Remove them or add them to .gitignore: ' + after.dirty.slice(0, 10).join(', '));
    if (tests.tail) tests.tail = scrub(p, tests.tail);
    const ok = !problems.length;
    const done = mutate(hash, id, (x) => {
      x.gate = { at: Date.now(), sha: where.head, passed: ok, problems, tests, secrets, scope: { unexpected: unexpected.slice(0, 200), count: unexpected.length }, stats };
      if (cleared) x.allowedSha = where.head;
      if (DONE.includes(x.state)) return; // stopped while the gate ran
      if (x.state === 'worktree_ready') move(x, 'implementing');
      if (!ok) { if (x.state !== 'implementing') move(x, 'implementing', problems[0]); }
      else if (openOf(x).length) { if (x.state !== 'judging') move(x, 'judging'); }
      else if (!['pre_review_gate', 'pr_open'].includes(x.state)) move(x, 'pre_review_gate');
    });
    record(done, 'pipeline-gate', { sha: where.head, status: p.id + (ok ? ' passed' : ' failed') });
  });
}

// The commit at the tip, when the gate passed on exactly that commit and nothing is left uncommitted.
async function gated(p) {
  const where = await at(p);
  if (where.dirty.length) throw fail('commit first: ' + where.dirty.slice(0, 5).join(', '), 409);
  if (!p.gate?.passed || p.gate.sha !== where.head) throw fail('run pre-gate first: it has not passed on the latest commit', 409);
  return where;
}

// ---- the pull request ----

async function pushBranch(p, where, remote) {
  const { profile } = await hosts.origin(p.root);
  if (!p.worktree.branch.startsWith('bandana/')) throw fail('only a bandana/ branch is pushed from here', 409);
  return git.push(where.dir, { remote, branch: p.worktree.branch, head: where.head, override: p.allowedSha === where.head ? where.head : undefined }, { defaultBranch: profile?.defaultBranch });
}

const prBody = (p, body) => [
  words(body, 10000) || p.plan.goal,
  p.plan.steps.length ? '**Plan**\n' + p.plan.steps.map((s) => '- ' + s).join('\n') : '',
  '**Checks**\n- Tests: ' + (p.gate.tests.status === 'passed' ? 'passed (`' + p.plan.testCommand + '`)' : 'none, ' + p.plan.noTests) + '\n- Secret scan: clean' +
    (p.gate.scope.count ? '\n- Outside the plan: ' + p.gate.scope.unexpected.slice(0, 10).map((f) => '`' + f + '`').join(', ') : ''),
  p.task.issue ? 'Fixes #' + p.task.issue : '',
].filter(Boolean).join('\n\n');

async function openPr(dir, id, input = {}) {
  const { root, hash } = await open(dir);
  return claimed(hash, id, 'open-pr', async (p) => {
    inState(p, 'pre_review_gate');
    approved(p);
    if (p.pr) throw fail('the pull request is open already', 409);
    const where = await gated(p);
    const { parsed, profile } = await hosts.origin(root);
    let pr = { mode: 'local', type: 'local', number: null, url: '', sha: where.head, state: 'open', ci: { state: 'none', checks: [] }, others: [], syncedAt: null };
    if (input.local !== true && parsed && profile && profile.type !== 'generic') {
      const { api, remote } = await hosts.providerFor(root);
      await pushBranch(p, where, remote);
      const { branch } = p.worktree;
      // A call that was cut off after the host made it: take that one, never a second.
      const same = (await api.pulls({ state: 'open' })).find((x) => x.head === branch && x.base === p.base);
      const made = same || await api.createPull({ title: line(scrub(p, input.title), 200) || line(scrub(p, p.plan.goal), 100), body: scrub(p, prBody(p, input.body)), head: branch, base: p.base, draft: input.draft === true });
      pr = { ...pr, mode: 'remote', type: profile.type, host: parsed.host, repo: parsed.path, remote, number: made.number, url: made.url, draft: made.draft };
    }
    const done = mutate(hash, id, (x) => { x.pr = pr; move(x, 'pr_open'); });
    record(done, 'pipeline-open-pr', { sha: where.head });
  });
}

// The host's calls for this pipeline's pull request, or null in local mode.
const hostOf = async (p) => (p.pr?.mode === 'remote' ? (await hosts.providerFor(p.root)).api : null);
const plainError = (e) => (e.status ? line(e.message, 200) : 'the host could not be asked');

async function readHost(p, api) {
  const pull = await api.pullInfo(p.pr.number);
  const sha = pull.sha || p.pr.sha;
  let checks = await api.checks(sha).catch(() => null);
  if (!checks?.length && api.statuses) checks = await api.statuses(sha).catch(() => checks);
  // null: the list could not be read, which is told apart from "nobody else commented".
  let unread = '';
  const threads = await api.threads(p.pr.number).catch((e) => { unread = 'The review threads could not be read, so comments by other people may be missing here: ' + plainError(e); return null; });
  return { unread, pull, ci: checks ? { state: hosts.ciState(checks), checks: checks.slice(0, 20) } : { state: 'unknown', checks: [] }, threads };
}
function takeHost(p, seen) {
  Object.assign(p.pr, { state: seen.pull.merged ? 'merged' : seen.pull.state, draft: seen.pull.draft, hostSha: seen.pull.sha, ci: seen.ci, syncedAt: Date.now() });
  if (seen.unread) notice(p, seen.unread);
  if (!seen.threads) return;
  const others = [];
  for (const t of seen.threads) {
    const f = p.findings.find((x) => (x.remoteThreadId && x.remoteThreadId === t.id) || (x.remoteCommentId && x.remoteCommentId === t.commentId));
    if (f) Object.assign(f, { remoteThreadId: t.id, ...(t.resolved ? { threadResolved: true, sync: 'resolved' } : {}) });
    else if (!t.resolved) others.push({ author: t.author, file: t.path, line: t.line, body: words(t.body, 500) });
  }
  p.pr.others = others.slice(0, 20);
}

async function sync(dir, id) {
  const { root, hash } = await open(dir);
  const p = load(hash, id);
  if (!p.pr) throw fail('there is no pull request yet', 409);
  const api = await hostOf(p);
  if (api) {
    const seen = await readHost(p, api);
    return mutate(hash, id, (x) => {
      takeHost(x, seen);
      if (seen.pull.merged && !DONE.includes(x.state)) move(x, 'merged', 'merged on the host');
    });
  }
  const { branch, baseSha } = p.worktree;
  const merged = (await commitsSince(root, baseSha, 'refs/heads/' + branch).catch(() => [])).length > 0
    && (await git.run(root, ['merge-base', '--is-ancestor', 'refs/heads/' + branch, 'refs/heads/' + p.base])).code === 0;
  return mutate(hash, id, (x) => {
    x.pr.syncedAt = Date.now();
    if (merged && !DONE.includes(x.state)) { x.pr.state = 'merged'; move(x, 'merged', 'merged into ' + x.base); }
  });
}

// ---- spend ----

// Tokens and list price of the subagents whose prompt names this pipeline. What the main chat spent is not visible here.
// Reading the transcripts can take seconds, so it happens before the lock is taken.
function runsOf(id) {
  try { return agentLogs.listRuns().filter((r) => r.taskPrompt.includes(id) && r.tokens); } catch (e) { return []; }
}
function countSpend(p, runs) {
  const reported = p.spend.entries.filter((e) => e.source === 'reported');
  const roundAt = (time) => p.rounds.filter((r) => r.startedAt <= time).length;
  const logged = runs.map((r) => ({ source: 'agent log', runId: r.runId, agent: line(r.agentName, 40), round: roundAt(r.startedAt), usd: r.estCost, tokens: r.tokens.total ?? null }));
  const seen = new Set(logged.map((e) => e.round));
  const counted = [...logged, ...reported.filter((e) => !seen.has(e.round))];
  const total = (key) => { const known = counted.map((e) => e[key]).filter((v) => typeof v === 'number'); return known.length ? known.reduce((a, b) => a + b, 0) : null; };
  p.spend = { usd: total('usd'), tokens: total('tokens'), entries: [...logged, ...reported].slice(-200) };
}
function overBudget(p) {
  const { usd, tokens } = p.spend;
  if (usd !== null && usd >= p.limits.maxBudgetUsd) return 'Budget hit: $' + usd.toFixed(2) + ' of $' + p.limits.maxBudgetUsd.toFixed(2) + '. Needs you.';
  if (p.limits.maxTokens && tokens !== null && tokens >= p.limits.maxTokens) return 'Budget hit: ' + tokens + ' of ' + p.limits.maxTokens + ' tokens. Needs you.';
  return '';
}

// ---- the review loop ----

const openOf = (p) => p.findings.filter((f) => f.status === 'open');
const aboveFloor = (p, f) => SEVERITIES.indexOf(f.severity) >= FLOORS[p.limits.severityFloor];
const normal = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const keyOf = (f) => [f.file, f.line ?? '', normal(f.title)].join('|');

// Each hunk as removed and added text, so a later change that puts the old lines back can be recognised.
function hunksOf(patch) {
  const out = [];
  let file = '';
  let hunk = null;
  const close = () => { if (hunk && (hunk.minus + hunk.plus).trim()) out.push([file, sha256(hunk.minus).slice(0, 16), sha256(hunk.plus).slice(0, 16)]); hunk = null; };
  for (const row of patch.split('\n')) {
    if (row.startsWith('diff --git ')) { close(); file = ''; } else if (row.startsWith('@@')) { close(); hunk = { minus: '', plus: '' }; }
    else if (!hunk && /^(---|\+\+\+) [ab]\//.test(row)) file = row.slice(6);
    else if (hunk && row[0] === '-') hunk.minus += row.slice(1) + '\n';
    else if (hunk && row[0] === '+') hunk.plus += row.slice(1) + '\n';
  }
  close();
  return out.slice(0, 2000);
}
const reverts = (now, earlier) => { const old = new Set(earlier.map((h) => h.join('|'))); return now.some(([file, minus, plus]) => old.has([file, plus, minus].join('|'))); };

const taskText = (p) => (p.task.untrusted ? git.UNTRUSTED + '\n\n' + git.fence('ISSUE', p.task.text) : p.task.text);

async function reviewDiff(p, where) {
  const patch = await patchOf(where.dir, [p.worktree.baseRef + '...HEAD']);
  const files = await changesOf(where.dir, p.worktree.baseRef);
  let left = PAYLOAD_DIFF;
  const kept = [];
  const cut = [];
  for (const part of patch.split(/^(?=diff --git )/m).filter(Boolean)) {
    const name = /^\+\+\+ b\/(.*)$/m.exec(part)?.[1] || /^diff --git a\/.* b\/(.*)$/m.exec(part)?.[1] || 'unknown file';
    if (isSecretFile(name)) { cut.push(name + ' (holds credentials: do not open it)'); continue; }
    const clean = redact(part);
    if (clean.length <= left) { kept.push(clean); left -= clean.length; } else cut.push(name);
  }
  const summary = files.map((f) => '- ' + f.path + ' +' + f.added + ' -' + f.deleted).slice(0, 300).join('\n');
  return { diff: kept.join(''), summary, cut };
}

// All a reviewer is given: the task, the approved plan, the diff with the gate's verdict, and the rejected findings.
async function payload(p, where, round) {
  const { diff, summary, cut } = await reviewDiff(p, where);
  const ledger = p.ledger.map((l) => ({ id: l.id, round: l.round, file: l.file, line: l.line, summary: l.summary, rejectionReason: l.rejectionReason, overriddenByHuman: l.overriddenByHuman }));
  const { tests, secrets, scope } = p.gate;
  return [
    `# Review of pipeline ${p.id}, round ${round}`,
    'You have not seen this change before. Judge only what is in this file and in the code it points at.',
    `The code is checked out at ${where.dir} (branch ${p.worktree.branch}). Read files there. Change nothing, run nothing that writes, and never start another subagent.`,
    git.UNTRUSTED,
    '## 1. The task', taskText(p),
    '## 2. The approved plan', [p.plan.goal, ...p.plan.steps.map((s) => '- ' + s), 'Files expected to change: ' + p.plan.files.join(', '), p.plan.risks.length ? 'Known risks: ' + p.plan.risks.join('; ') : ''].filter(Boolean).join('\n'),
    '## 3. The complete change', 'Tests: ' + (tests.status === 'passed' ? 'passed with `' + tests.command + '`' : 'none, ' + (tests.note || 'no reason given')) + '. Secret scan: ' + secrets.status + '.',
    scope.count ? 'Changed outside the plan, look at these first: ' + scope.unexpected.join(', ') : 'Every changed file is in the plan.',
    summary, git.fence('DIFF', diff),
    cut.length ? 'Left out for size or safety. Unless marked as credentials, read the file in the checkout, or run `git diff ' + p.worktree.baseSha.slice(0, 12) + '...HEAD -- <file>` there:\n' + cut.map((c) => '- ' + c).join('\n') : '',
    '## 4. Rejected Findings Ledger', 'Earlier reviewers raised these and they were rejected for the reason given. Do not raise one again, unless the code at that exact place changed materially after the rejection. "overriddenByHuman": true means a person disagreed with the rejection: check that it is fixed now.',
    git.fence('LEDGER', JSON.stringify(ledger, null, 1)),
    '## 5. Your answer', 'Answer with one JSON array and nothing else. No finding: `[]`. Otherwise, worst first, at most 20:',
    '[{"severity": "critical|high|medium|low", "file": "path/in/repo", "line": 42, "title": "what is wrong, under 100 characters", "detail": "what goes wrong and when", "suggestedFix": "the smallest fix"}]',
    'Report bugs, security holes, data loss, missing error handling, behaviour without a test and needless code. `line` is a line of the new file, inside the diff where possible.',
  ].filter(Boolean).join('\n\n');
}

const payloadFile = (p) => p.worktree.path + '.review.md';

// Starts a round, or hands out the current one again. Its prompt is made here, so nothing of the chat can get in.
async function reviewInput(dir, id) {
  const { hash } = await open(dir);
  let review = null;
  const pipeline = await claimed(hash, id, 'review-input', async (now) => {
    inState(now, 'pr_open', 'pre_review_gate', 'reviewing');
    approved(now);
    if (!now.pr) throw fail('open the pull request first', 409);
    if (openOf(now).length) throw fail('judge the open findings first', 409);
    const where = await gated(now);
    const again = now.state === 'reviewing';
    const runs = runsOf(id);
    const checked = mutate(hash, id, (x) => {
      countSpend(x, runs);
      const over = again ? '' : overBudget(x);
      if (over) stop(x, 'budget', over);
      else if (!again && x.rounds.length >= x.limits.maxRounds) stop(x, 'round_cap', 'After round ' + x.rounds.length + ', the latest state was not reviewed. Needs you.');
    });
    if (checked.state === 'awaiting_human') return;
    const round = again ? now.rounds.length : now.rounds.length + 1;
    const previous = again ? null : now.rounds.at(-1);
    const hunks = previous && previous.sha !== where.head ? hunksOf(await patchOf(where.dir, [previous.sha, 'HEAD'], ['-U0', '--no-renames'])) : [];
    const file = payloadFile(now);
    const text = await payload(now, where, round);
    writeFileAtomic(file, text);
    review = { round, file, prompt: `Pipeline ${id}, review round ${round}. Read ${file.replace(/\\/g, '/')} and do what it says. It has ${text.split('\n').length} lines: read on with offset until you have seen the last one. It is all you need.` };
    mutate(hash, id, (x) => {
      if (again) { x.rounds.at(-1).sha = where.head; return; }
      x.rounds.push({ n: round, startedAt: Date.now(), endedAt: null, sha: where.head, hunks, raised: 0, belowFloor: 0 });
      move(x, 'reviewing');
    });
  });
  return { pipeline, review };
}

const MARKS = { '🔴': 'high', '🟡': 'medium', '🔵': 'low' };
const MARKED = /🔴|🟡|🔵/u;
// The reviewer's answer as findings. Anything that is not clearly a whole review is refused: silence, a cut-off
// answer or a "[]" inside a sentence is not approval.
function parseReview(input) {
  if (Array.isArray(input)) return input;
  const refused = fail('that is no review: a JSON array of findings is needed, [] when there are none', 422);
  const text = String(input ?? '').trim();
  const array = text.search(/\[\s*\{/);
  if (array >= 0) {
    try { return JSON.parse(text.slice(array, text.lastIndexOf(']') + 1)); } catch (e) { if (!MARKED.test(text)) throw refused; }
  }
  const marked = text.split('\n').filter((l) => MARKED.test(l));
  if (marked.length) {
    const rows = marked.map((l) => /^\s*[`*-]*\s*([^\s:`]+):(\d+)`?:?\s*(🔴|🟡|🔵)\s*(?:\w+:\s*)?(.+)$/u.exec(l));
    if (rows.includes(null)) throw refused;
    return rows.map((m) => ({ severity: MARKS[m[3]], file: m[1], line: Number(m[2]), title: m[4].split(/\.\s/)[0], detail: m[4] }));
  }
  if (/^No issues\.?$/i.test(text) || (!text.includes('"severity"') && /(?:^|\n)\s*\[\s*\]\s*(?:```)?$/.test(text))) return [];
  throw refused;
}

function findingFrom(p, raw, round, n) {
  if (!raw || typeof raw !== 'object') throw fail('finding ' + n + ' is not an object', 422);
  const severity = String(raw.severity ?? '').toLowerCase();
  if (!SEVERITIES.includes(severity)) throw fail('finding ' + n + ': severity is critical, high, medium or low', 422);
  let file;
  try { file = planFile(scrub(p, raw.file)); } catch (e) { throw fail('finding ' + n + ': name its file by the path in the repository', 422); }
  const title = line(scrub(p, raw.title), 200);
  if (!title) throw fail('finding ' + n + ' has no title', 422);
  const row = Number(raw.line);
  return {
    id: 'f' + round + '-' + n, round, severity, file, line: Number.isSafeInteger(row) && row > 0 ? row : null, title,
    detail: words(scrub(p, raw.detail), 2000), suggestedFix: words(scrub(p, raw.suggestedFix), 2000), status: 'open', resolutionCommit: null, replyText: '',
    remoteCommentId: null, remoteThreadId: null, inline: false, threadResolved: false, sync: 'local', repeatOf: null, reopened: false, humanNote: '',
  };
}
const ledgerRow = (f, reason, by) => ({ id: f.id, round: f.round, file: f.file, line: f.line, summary: f.title, rejectionReason: reason, overriddenByHuman: false, by });

const commentOf = (f) => ['**' + f.severity[0].toUpperCase() + f.severity.slice(1) + '**: ' + f.title, f.detail, f.suggestedFix ? 'Suggested fix: ' + f.suggestedFix : '', '_Fresh review, round ' + f.round + ', finding ' + f.id + '_'].filter(Boolean).join('\n\n');

async function recordReview(dir, id, { findings, text, tokens, usd } = {}) {
  const { hash } = await open(dir);
  const raw = parseReview(findings ?? text);
  if (raw.length > 50) throw fail('more than 50 findings: ask the reviewer for the worst 20', 422);
  return claimed(hash, id, 'record-review', async (p) => {
    inState(p, 'reviewing');
    approved(p);
    const where = await at(p);
    const round = p.rounds.at(-1);
    const seen = new Set();
    const fresh = raw.map((r, i) => findingFrom(p, r, round.n, i + 1)).filter((f) => !seen.has(keyOf(f)) && seen.add(keyOf(f)));
    const before = new Set(p.findings.filter((f) => f.round === round.n - 1 && !f.reopened).map(keyOf));
    for (const f of fresh) {
      f.repeatOf = p.ledger.find((l) => !l.overriddenByHuman && l.file === f.file && normal(l.summary) === normal(f.title))?.id ?? null;
      // Nits below the floor are answered at once and kept in the ledger, so they cost no further round.
      if (!aboveFloor(p, f)) Object.assign(f, { status: 'rejected', replyText: 'Below the severity floor (' + p.limits.severityFloor + '): logged, not acted on.' });
    }
    const raised = fresh.filter((f) => f.status === 'open');

    let host = null;
    const notes = [];
    try {
      const api = await hostOf(p);
      if (api) await catchUp(p);
      for (const f of api ? raised : []) {
        const put = await api.reviewComment(p.pr.number, { path: f.file, line: f.line, sha: round.sha, body: commentOf(f) });
        Object.assign(f, { remoteCommentId: put.commentId, remoteThreadId: put.threadId, inline: put.inline, sync: 'posted' });
      }
      if (api) host = await readHost(p, api);
    } catch (e) {
      // Without the host nobody can say that nothing is open there: record the same answer again later.
      if (!raised.length) throw e;
      notes.push('The host was not updated completely: ' + plainError(e));
    }
    const runs = runsOf(id);

    const done = mutate(hash, id, (x) => {
      const now = x.rounds.at(-1);
      Object.assign(now, { endedAt: Date.now(), raised: fresh.length, belowFloor: fresh.length - raised.length });
      x.findings.push(...fresh);
      x.ledger.push(...fresh.filter((f) => f.status === 'rejected').map((f) => ledgerRow(f, f.replyText, 'floor')));
      const number = (v) => (v !== null && v !== undefined && v !== '' && Number(v) >= 0 && Number.isFinite(Number(v)) ? Number(v) : null);
      if (number(usd) !== null || number(tokens) !== null) x.spend.entries.push({ source: 'reported', round: now.n, usd: number(usd), tokens: number(tokens) });
      countSpend(x, runs);
      if (host) takeHost(x, host);
      notes.forEach((n) => notice(x, n));

      const left = openOf(x).length;
      const over = overBudget(x);
      const repeated = x.oscillationOk !== now.n - 1 && raised.some((f) => before.has(keyOf(f)));
      const undone = reverts(now.hunks, x.rounds.slice(0, -1).flatMap((r) => r.hunks));
      if (!left) {
        if (where.head !== now.sha || where.dirty.length || !x.gate?.passed || x.gate.sha !== where.head) move(x, 'pre_review_gate', 'the code changed during the review');
        else if (x.findings.some(untold)) stop(x, 'host', x.findings.filter(untold).length + ' answer(s) could not be posted on the pull request. Needs you.');
        else if (x.pr.others.length) stop(x, 'other_threads', x.pr.others.length + ' review comment(s) by other people are still open on the pull request. Needs you.');
        else { x.cleanSha = where.head; move(x, 'clean_pr'); }
      } else if (repeated) stop(x, 'oscillation', 'Rounds ' + (now.n - 1) + ' and ' + now.n + ' raised the same finding. Needs you.');
      else if (undone) stop(x, 'oscillation', 'The last fix undid an earlier one and findings are still open. Needs you.');
      else if (over) stop(x, 'budget', over);
      else if (now.n >= x.limits.maxRounds) stop(x, 'round_cap', 'After round ' + now.n + ', ' + left + ' finding(s) still open. Needs you.');
      else move(x, 'judging');
    });
    fs.rmSync(payloadFile(p), { force: true });
    record(done, 'pipeline-review', { sha: round.sha });
  });
}

const onHost = (f) => Boolean(f.remoteCommentId || f.remoteThreadId);
const untold = (f) => onHost(f) && f.sync === 'posted' && ['fixed', 'rejected'].includes(f.status);
// Tells the host about a verdict. The verdict stands when the host cannot be told.
async function answerThread(p, f) {
  const out = { sync: f.sync, threadResolved: true, notes: [] };
  if (!onHost(f)) return out;
  try {
    const api = await hostOf(p);
    if (!api) return out;
    let thread = { inline: f.inline, commentId: f.remoteCommentId, threadId: f.remoteThreadId, path: f.file, line: f.line };
    await api.replyComment(p.pr.number, thread, f.replyText);
    out.sync = 'replied';
    if (f.inline && !thread.threadId) {
      const found = (await api.threads(p.pr.number) || []).find((t) => t.commentId === f.remoteCommentId);
      if (found) { thread = { ...thread, threadId: found.id }; out.remoteThreadId = found.id; }
    }
    const resolved = await api.resolveThread(p.pr.number, thread);
    if (resolved.resolved) out.sync = 'resolved';
    else out.notes.push(resolved.note);
  } catch (e) {
    out.threadResolved = out.sync !== 'posted';
    out.notes.push('The host was not told everything about ' + f.id + ': ' + plainError(e));
  }
  return out;
}
// Posts the answers the host has not heard yet: a call that failed, or a person's decision on the Dashboard.
async function catchUp(p) {
  for (const f of p.findings.filter(untold)) {
    const { notes, ...state } = await answerThread(p, f);
    Object.assign(f, state);
    mutate(p.projectHash, p.id, (x) => { Object.assign(x.findings.find((y) => y.id === f.id), state); notes.forEach((n) => notice(x, n)); });
  }
}

// The knowledge graph keeps why, so that the next session does not raise it again.
const noteRejection = (p, f, reason) => require('./bandana-kg').recordFor(p.root, { k: 'reject', f: f.file, label: line(f.title, 180), reason });

async function judge(dir, id, { finding, verdict, commit, reason, reply }) {
  const { hash } = await open(dir);
  if (!FINDING.test(String(finding))) throw fail('name the finding, such as f1-2');
  if (!['fixed', 'rejected', 'needs_human'].includes(verdict)) throw fail('the verdict is fixed, rejected or needs_human');
  return claimed(hash, id, 'judge', async (p) => {
    inState(p, 'judging');
    approved(p);
    const f = p.findings.find((x) => x.id === finding);
    if (!f) throw fail('no such finding', 404);
    if (f.status !== 'open') throw fail(f.id + ' is answered already: ' + f.status, 409);
    const why = words(scrub(p, reason), 1000);
    if (verdict !== 'fixed' && why.length < 10) throw fail('give the concrete reason');
    if (verdict === 'rejected' && f.reopened) throw fail('a person reopened this finding: fix it, or ask with needs_human', 409);
    let sha = null;
    let head = null;
    if (verdict === 'fixed') {
      const where = await gated(p);
      head = where.head;
      sha = /^[0-9a-f]{7,40}$/i.test(String(commit)) ? (await git.tryGit(where.dir, ['rev-parse', '--verify', '-q', commit + '^{commit}']) || '').trim() : '';
      if (!sha || !(await commitsSince(where.dir, p.rounds.at(-1).sha)).includes(sha)) throw fail('name the commit that fixes it: one made on this branch after the review', 422);
      if (p.pr.mode === 'remote') await pushBranch(p, where, p.pr.remote);
    }
    const said = words(scrub(p, reply), 1000);
    const replyText = verdict === 'fixed' ? 'Fixed in ' + sha.slice(0, 10) + '.' + (said ? ' ' + said : '') : (verdict === 'rejected' ? 'Not changed: ' : 'Waiting for a decision by a person: ') + why;
    const answered = { ...f, status: verdict, resolutionCommit: sha, replyText };
    mutate(hash, id, (x) => {
      Object.assign(x.findings.find((y) => y.id === f.id), answered);
      if (head) x.pr.sha = head;
      if (verdict === 'rejected') x.ledger.push(ledgerRow(f, why, 'agent'));
      if (verdict === 'needs_human') stop(x, 'needs_human', f.id + ' needs your decision: ' + line(why, 150));
    });
    const told = verdict === 'needs_human' ? null : await answerThread(p, answered);
    const done = mutate(hash, id, (x) => {
      if (!told) return;
      const { notes, ...state } = told;
      Object.assign(x.findings.find((y) => y.id === f.id), state);
      notes.forEach((n) => notice(x, n));
      settle(x);
    });
    if (verdict === 'rejected') noteRejection(p, f, why);
    record(done, 'pipeline-judge', { sha, status: p.id + ' ' + f.id + ' ' + verdict });
  });
}

// Once nothing is open the next step is the gate, or a new reviewer when it already passed.
function settle(p) { if (!openOf(p).length && p.state === 'judging') move(p, 'pre_review_gate'); }

// ---- the person's say ----

async function overrideFinding(dir, id, { finding, action = 'reopen', note, via = 'dashboard' }) {
  const { hash } = await open(dir);
  if (!FINDING.test(String(finding))) throw fail('name the finding, such as f1-2');
  if (!['reopen', 'dismiss'].includes(action)) throw fail('the action is reopen or dismiss');
  const said = line(note, 500);
  if (via === 'chat' && !said) throw fail('say in "note" what the person decided');
  const p = mutate(hash, id, (x) => {
    if (DONE.includes(x.state) || !x.worktree || x.worktree.removedAt) throw fail('this pipeline is finished or its worktree is gone', 409);
    const f = x.findings.find((y) => y.id === finding);
    if (!f) throw fail('no such finding', 404);
    if (action === 'reopen') {
      if (!['rejected', 'needs_human'].includes(f.status)) throw fail('only a rejected finding, or one that waits for you, can be reopened', 409);
      Object.assign(f, { status: 'open', reopened: true, humanNote: said, threadResolved: false });
      x.ledger.filter((l) => l.id === f.id).forEach((l) => { l.overriddenByHuman = true; });
    } else {
      if (!['open', 'needs_human'].includes(f.status)) throw fail('that finding is answered already', 409);
      const why = said || 'A person decided to leave this as it is.';
      Object.assign(f, { status: 'rejected', humanNote: said, replyText: 'Not changed, decided by a person: ' + why });
      x.ledger = [...x.ledger.filter((l) => l.id !== f.id), ledgerRow(f, why, 'human')];
    }
    if (onHost(f)) f.sync = 'posted';
    if (x.state === 'awaiting_human') {
      const waiting = x.findings.some((y) => y.status === 'needs_human');
      if (x.stop?.kind === 'needs_human' && !waiting) move(x, openOf(x).length ? 'judging' : 'pre_review_gate');
    } else if (openOf(x).length && ['clean_pr', 'pre_review_gate', 'pr_open'].includes(x.state)) move(x, 'judging', f.id + ' reopened by a person');
    else settle(x);
  });
  const f = p.findings.find((x) => x.id === finding);
  if (f.status === 'rejected') noteRejection(p, f, said || f.replyText);
  else require('./bandana-kg').recordFor(p.root, { k: 'reopen', f: f.file, label: line(f.title, 180) });
  record(p, 'pipeline-override', { status: p.id + ' ' + finding + ' ' + action });
  return p;
}

// Goes on after a stop, once what stopped it is dealt with.
async function resume(dir, id, input = {}) {
  const { hash } = await open(dir);
  if (input.via === 'chat' && !line(input.said, 200)) throw fail('say in "said" the words the person used to go on');
  const runs = runsOf(id);
  const p = mutate(hash, id, (x) => {
    inState(x, 'awaiting_human');
    x.limits = limitsFrom(input, x.limits);
    countSpend(x, runs);
    if (x.findings.some((f) => f.status === 'needs_human')) throw fail('answer the findings that wait for you first', 409);
    if (x.rounds.length >= x.limits.maxRounds) throw fail(x.rounds.length >= ROUND_LIMIT ? 'ten rounds is the limit: decide on the pull request itself' : 'allow more rounds first: maxRounds above ' + x.rounds.length, 409);
    const over = overBudget(x);
    if (over) throw fail(over + ' Raise the limit to go on.', 409);
    if (x.stop?.kind === 'oscillation') x.oscillationOk = x.rounds.length;
    move(x, openOf(x).length ? 'judging' : 'pre_review_gate', 'a person said go on');
  });
  record(p, 'pipeline-resume');
  return p;
}

async function merge(dir, id, { confirm } = {}) {
  if (confirm !== true) throw fail('confirm must be true');
  const { hash } = await open(dir);
  inState(load(hash, id), 'clean_pr');
  return claimed(hash, id, 'merge', async (p) => {
    inState(p, 'clean_pr');
    approved(p);
    const api = await hostOf(p);
    if (!api) throw fail('there is no pull request on a host: merge ' + p.worktree.branch + ' into ' + p.base + ' yourself', 409);
    const seen = await readHost(p, api);
    mutate(hash, id, (x) => takeHost(x, seen));
    if (seen.pull.merged) { mutate(hash, id, (x) => move(x, 'merged', 'merged on the host')); return; }
    if (seen.pull.sha !== p.cleanSha) throw fail('the pull request is no longer at the commit that was reviewed: look at it on the host', 409);
    if (seen.pull.base !== p.base) throw fail('the pull request now goes into another branch: look at it on the host', 409);
    if (seen.ci.state === 'failing') throw fail('checks are failing on the host', 409);
    const { merged } = await api.mergePull(p.pr.number, p.cleanSha);
    if (!merged) throw fail('the host did not merge it: look at the pull request there', 409);
    const done = mutate(hash, id, (x) => { x.pr.state = 'merged'; move(x, 'merged', 'merged from the Dashboard'); });
    record(done, 'pipeline-merge', { sha: p.cleanSha });
  });
}

async function abort(dir, id, { confirm } = {}) {
  if (confirm !== true) throw fail('confirm must be true');
  const { hash } = await open(dir);
  const p = mutate(hash, id, (x) => {
    // A step that makes a branch or a pull request must get to write down what it made.
    if (running(x.busy) && x.busy.step !== 'pre-gate') throw fail('busy: ' + x.busy.step + ' is still running', 409);
    move(x, 'aborted');
  });
  record(p, 'pipeline-abort');
  return p;
}

// What is only in the worktree or on this machine.
async function unsaved(p) {
  const files = changedFiles(await git.plainStatus(p.worktree.path));
  const list = await git.git(p.worktree.path, ['log', '--max-count=50', '--format=%h %s', 'HEAD', '--not', '--remotes', p.worktree.baseSha]);
  return { files, commits: redact(list).split('\n').filter(Boolean) };
}

// Removes the folder only. The branch and its commits always stay.
async function cleanupWorktree(dir, id, { confirm } = {}) {
  const { root, hash } = await open(dir);
  return claimed(hash, id, 'cleanup', async (p) => {
    if (!p.worktree || p.worktree.removedAt) throw fail('there is no worktree to remove', 409);
    if (!['clean_pr', 'awaiting_human', ...DONE].includes(p.state)) throw fail('this pipeline is still at work: abort it first', 409);
    const target = p.worktree.path;
    if (lstat(target)) {
      const listed = (await git.git(root, ['worktree', 'list', '--porcelain'])).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
      const same = (d) => { try { return path.relative(fs.realpathSync.native(d), target) === ''; } catch (e) { return false; } };
      if (!listed.some(same) || !path.basename(target).startsWith('bandana-')) throw fail('that folder is not a worktree this pipeline made', 409);
      const left = await unsaved(p);
      if ((left.files.length || left.commits.length) && confirm !== true) {
        throw fail('this worktree holds ' + left.files.length + ' unsaved file(s) and ' + left.commits.length + ' commit(s) that are on no remote', 409, { needsConfirm: 'cleanup', files: left.files.slice(0, 200), commits: left.commits });
      }
      const ran = await git.run(root, ['worktree', 'remove', ...(left.files.length ? ['--force'] : []), target], { read: false, timeout: 120000 });
      if (ran.code !== 0) throw fail('git worktree: ' + (ran.stderr.trim().split('\n').pop() || 'failed'), 409);
    }
    fs.rmSync(payloadFile(p), { force: true });
    record(mutate(hash, id, (x) => { x.worktree.removedAt = Date.now(); }), 'pipeline-cleanup');
  });
}

// ---- reading ----

// What to do next, in one line.
function next(p) {
  return {
    draft: 'Read the task and save a plan with save-plan.',
    planned: 'Save the plan again with save-plan.',
    awaiting_go: p.goApprovedAt ? 'Approved. Run create-worktree.' : 'Show the plan and stop. Only a person can say go.',
    worktree_ready: 'Write the code and tests in the worktree, commit, then run pre-gate.',
    implementing: 'Fix what the gate or the tests reported, commit, then run pre-gate.',
    pre_review_gate: !p.pr ? 'Run open-pr.' : 'Run pre-gate if the code changed, then review-input, and start a fresh reviewer.',
    pr_open: 'Run review-input and start a fresh reviewer.',
    reviewing: 'Give the reviewer\'s answer to record-review.',
    judging: 'Judge each open finding. For a fix: commit, run pre-gate, then judge with that commit.',
    awaiting_human: (p.stop?.message || 'Needs you.') + ' Stop and ask the person.',
    clean_pr: 'Ready for you to merge.',
    merged: 'Merged. The worktree can be cleaned up.',
    aborted: 'Stopped. The worktree can be cleaned up.',
  }[p.state];
}

const counts = (p) => Object.fromEntries(['open', 'fixed', 'rejected', 'needs_human'].map((s) => [s, p.findings.filter((f) => f.status === s).length]));
const summary = (p) => ({
  id: p.id, title: p.title, issue: p.task.issue, state: p.state, round: p.rounds.length, maxRounds: p.limits.maxRounds, stop: p.stop, updatedAt: p.updatedAt,
  createdAt: p.createdAt, counts: counts(p), approved: Boolean(p.goApprovedAt), pr: p.pr ? { mode: p.pr.mode, number: p.pr.number, url: p.pr.url } : null, worktree: Boolean(p.worktree && !p.worktree.removedAt),
});
// For the page: no folder of this machine.
function view(p) {
  const { root, busy, worktree, rounds, ...rest } = p;
  return {
    ...rest, counts: counts(p), next: next(p), command: '/bandana-task-to-pr ' + p.id, busy: running(busy) ? busy.step : null,
    rounds: rounds.map(({ hunks, ...r }) => r),
    worktree: worktree && { ...worktree, path: (worktree.inside ? WORKTREES + '/' : '../' + path.basename(path.dirname(worktree.path)) + '/') + path.basename(worktree.path) },
  };
}

async function detail(dir, id) {
  const { hash } = await open(dir);
  const p = load(hash, id);
  const live = { exists: false, files: [], commits: [] };
  if (p.worktree && !p.worktree.removedAt && lstat(p.worktree.path)) {
    try { Object.assign(live, { exists: true }, await unsaved(p)); } catch (e) { live.error = plainError(e); }
  }
  return { ...view(p), live: { ...live, files: live.files.slice(0, 100) } };
}

async function list(dir, page = 1) {
  const { hash } = await open(dir);
  const every = all(hash);
  const pages = Math.max(1, Math.ceil(every.length / 20));
  const now = Math.min(Math.max(1, Math.trunc(Number(page)) || 1), pages);
  return { pipelines: every.slice((now - 1) * 20, now * 20).map(summary), total: every.length, page: now, pages };
}

// The latest pipelines of every project, for the saved copy of the board: no task text and no test output.
function cached() {
  return names(path.join(getConfigDir(), 'pr-pipelines')).filter((h) => HASH.test(h)).flatMap(all)
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10)
    .map((p) => {
      const { projectHash, notices, ...v } = view(p);
      return {
        ...v, notices: [], spend: { ...v.spend, entries: [] }, findings: v.findings.slice(-100), ledger: v.ledger.slice(-100),
        task: { ...v.task, text: '' }, approval: v.approval && { via: v.approval.via },
        gate: v.gate && { ...v.gate, tests: { ...v.gate.tests, tail: '' } }, pr: v.pr && { ...v.pr, others: v.pr.others.map((o) => ({ ...o, body: '' })) },
      };
    });
}

// ---- the command line ----

// What Claude is told. A remote title is untrusted text, so it appears only inside the fence.
function brief(p, more = {}) {
  const finding = (x) => ({ id: x.id, severity: x.severity, file: x.file, line: x.line, title: x.title, detail: x.detail, suggestedFix: x.suggestedFix, repeatOf: x.repeatOf, reopened: x.reopened, humanNote: x.humanNote });
  const { gate, pr, worktree } = p;
  return {
    id: p.id, state: p.state, next: next(p), planHash: p.planHash, approved: Boolean(p.goApprovedAt), base: p.base, issue: p.task.issue,
    ...(worktree ? { worktree: worktree.removedAt ? null : worktree.path, branch: worktree.branch, warnings: worktree.warnings } : {}),
    ...(gate ? { gate: { passed: gate.passed, problems: gate.problems, tests: gate.tests.status, tail: gate.passed ? undefined : gate.tests.tail, secrets: gate.secrets.status, secretLines: [...gate.secrets.hard, ...gate.secrets.soft].slice(0, 10), outsidePlan: gate.scope.unexpected.slice(0, 20), stats: gate.stats } } : {}),
    ...(pr ? { pr: { mode: pr.mode, number: pr.number, url: pr.url, ci: pr.ci.state } } : {}),
    round: p.rounds.length, maxRounds: p.limits.maxRounds, findings: counts(p), open: openOf(p).map(finding), spend: { usd: p.spend.usd, tokens: p.spend.tokens, limitUsd: p.limits.maxBudgetUsd, covers: 'subagents only' },
    ...(p.notices.length ? { notices: p.notices.map((n) => n.text) } : {}), ...more,
  };
}

const COMMANDS = {
  init: async (dir, id, o) => { const p = await create(dir, o); return brief(p, { task: taskText(p), testCommand: configuredTests() || detectTests(p.root) }); },
  'save-plan': async (dir, id, o) => { const p = await savePlan(dir, id, o); return brief(p, { plan: p.plan }); },
  approve: async (dir, id, o) => brief(await approve(dir, id, { planHash: o.planHash, said: o.said, via: 'chat' })),
  'create-worktree': async (dir, id, o) => brief(await createWorktree(dir, id, o)),
  // Only the Dashboard can clear a suspected secret, so no override is taken here.
  'pre-gate': async (dir, id) => brief(await preGate(dir, id)),
  'open-pr': async (dir, id, o) => brief(await openPr(dir, id, o)),
  'review-input': async (dir, id) => { const { pipeline, review } = await reviewInput(dir, id); return brief(pipeline, { review }); },
  'record-review': async (dir, id, o) => brief(await recordReview(dir, id, o)),
  judge: async (dir, id, o) => brief(await judge(dir, id, o)),
  override: async (dir, id, o) => brief(await overrideFinding(dir, id, { ...o, via: 'chat' })),
  resume: async (dir, id, o) => brief(await resume(dir, id, { ...o, via: 'chat' })),
  status: async (dir, id) => { const p = load((await open(dir)).hash, id); return brief(p, { task: taskText(p), plan: p.plan }); },
  list: async (dir, id, o) => { const found = await list(dir, o.page); return { ...found, pipelines: found.pipelines.map((p) => ({ id: p.id, issue: p.issue, state: p.state, round: p.round })) }; },
  sync: async (dir, id) => brief(await sync(dir, id)),
  abort: async (dir, id, o) => brief(await abort(dir, id, o)),
  cleanup: async (dir, id, o) => brief(await cleanupWorktree(dir, id, o)),
};
const SWITCHES = ['confirm', 'local', 'draft'];

async function main(args) {
  const [name, ...rest] = args;
  if (!Object.hasOwn(COMMANDS, name ?? '')) throw fail('commands: ' + Object.keys(COMMANDS).join(', '));
  const o = {};
  for (let i = 0; i < rest.length; i++) {
    const key = /^--([a-z-]+)$/.exec(rest[i])?.[1]?.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
    if (!key) throw fail('not an option: ' + line(rest[i], 40));
    if (key === 'stdin' || SWITCHES.includes(key)) o[key] = true;
    else if (i + 1 < rest.length) o[key] = rest[++i];
    else throw fail('--' + key + ' needs a value');
  }
  if (o.stdin) {
    let given;
    try { given = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (e) { throw fail('stdin is not valid JSON'); }
    // A bare array is a list of findings.
    Object.assign(o, Array.isArray(given) ? { findings: given } : given);
  }
  if (!['init', 'list'].includes(name) && !ID.test(String(o.id))) throw fail('name the pipeline with --id');
  return COMMANDS[name](path.resolve(o.root || process.cwd()), o.id, o);
}

module.exports = {
  ID, abort, approve, argv, cached, cleanupWorktree, create, createWorktree, detail, detectTests, hashOf, judge, list, load, main, onShow,
  mainRoot, merge, openPr, overrideFinding, parseReview, payloadFile, preGate, recordReview, resume, reviewInput, runTests, savePlan, scrub, slug, sync, taskText, view,
};

if (require.main === module) {
  main(process.argv.slice(2)).then((answer) => ({ ok: true, ...answer }), (e) => {
    process.exitCode = 1;
    // Only messages meant for the reader carry a status; anything else may name a path.
    return { ok: false, error: e.status ? redact(String(e.message)) : 'that did not work: ' + redact(String(e?.message)).slice(0, 200), ...(e.status ? e.extra : {}) };
  }).then((answer) => process.stdout.write(JSON.stringify(answer, null, 1) + '\n'));
}
