#!/usr/bin/env node
// bandana — paired benchmark on 8 realistic tasks: Claude Code without a plugin (A) against Bandana in Guard (B).
// Opt-in: it spends money, and no test or CI job runs it.
//
//   node scripts/bench-opus56.js --prove                       free: the graders fail the start and every broken variant, pass the reference
//   node scripts/bench-opus56.js --tasks T1,T3 --runs 1 --label pilot --yes
//   node scripts/bench-opus56.js --tasks all --runs 3 --yes
//   node scripts/bench-opus56.js --table [--label main]        free: the scorecard of what is saved
//
// Flags: --model claude-opus-5-6  --effort medium  --runs 3  --tasks all|T1,T3  --max-usd 15  --cap 0.75 (per session)
//        --parallel 3 (pairs)  --label main  --no-bash  --yes  --modules <a node_modules already installed from the fixture>
//
// Money: --max-usd covers everything in results.json, pilots included. Before each session, what is spent plus the caps of
// the sessions still running plus this one's cap must fit, or no more start.
// Isolation: each run is a new git repository in the temp folder with its own Bandana config folder. Sign-in needs the real
// ~/.claude, so the session's transcript and mode flags are made there and removed right after the run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { replyCost } = require('../hooks/bandana-band-import');
const { resolveGitBin, which } = require('../hooks/bandana-which');
const { FILES } = require('./opus56/fixture');
const { TASKS } = require('./opus56/tasks');

const REPO = path.join(__dirname, '..');
const OUT = path.join(REPO, 'reports', 'opus56-benchmark');
const RESULTS = path.join(OUT, 'results.json');
const CLAUDE = path.join(os.homedir(), '.claude');
const TMP = fs.realpathSync.native(os.tmpdir());
const PREFIX = 'bandana-opus-';
const ARMS = ['base', 'bandana'];
const SHELL_WORDS = ['python', 'python3', 'pytest', 'node', 'npm test', 'npm run', 'npm --prefix frontend test', 'npm --prefix frontend run', 'npm --prefix tools test', 'python -m pytest', 'npx --prefix frontend vitest', 'npx --prefix frontend tsc', 'npx vitest', 'npx tsc', 'git status', 'git diff', 'git show', 'git log', 'git grep', 'git ls-files', 'ls', 'cat', 'grep', 'rg', 'head', 'tail', 'sed -n',
  'cd', 'wc', 'find', 'echo', 'printf', 'sort', 'uniq', 'xargs', 'cut', 'tr', 'test', 'true', 'pwd', 'diff', 'awk', 'Set-Location', 'Get-Content', 'Get-ChildItem', 'Select-String', 'Select-Object', 'Out-String', 'Write-Output'];

const argv = process.argv.slice(2);
const flag = (name) => argv.includes('--' + name);
const opt = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };
const isTest = (f) => /(?:^|\/)tests?\/|(?:^|\/)test_[^/]*\.py$|_test\.py$|\.test\.[cm]?[jt]sx?$|(?:^|\/)conftest\.py$/.test(f);
const isSource = (f) => /\.(?:py|[cm]?[jt]sx?|css|html|sql)$/.test(f) && !isTest(f);
const git = (cwd, ...args) => spawnSync(resolveGitBin(cwd), ['-c', 'user.name=bench', '-c', 'user.email=bench@localhost', '-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).stdout;
const quiet = { PYTHONDONTWRITEBYTECODE: '1', NO_COLOR: '1', FORCE_COLOR: '0' };
const put = (root, files) => { for (const [name, text] of Object.entries(files)) { const f = path.join(root, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); } };

// Removes a folder this script made, and nothing else. The frontend's node_modules is a link: only the link goes.
function drop(dir) {
  if (path.dirname(path.resolve(dir)) !== TMP || !path.basename(dir).startsWith(PREFIX)) throw new Error('not a bench folder: ' + dir);
  for (const sub of ['desk', 'scratch']) try { fs.rmdirSync(path.join(dir, sub, 'frontend', 'node_modules')); } catch (e) { /* no link */ }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

// The plugin as it is when the benchmark starts: an edit made while it runs must not reach half of the sessions.
let plugin = '';
function freezePlugin() {
  plugin = fs.mkdtempSync(path.join(TMP, PREFIX + 'plugin-'));
  for (const name of ['.claude-plugin', 'agents', 'assets', 'commands', 'hooks', 'personas', 'scripts', 'skills', 'AGENT.md', 'LICENSE']) fs.cpSync(path.join(REPO, name), path.join(plugin, name), { recursive: true });
  process.on('exit', () => { try { drop(plugin); } catch (e) { console.error('left behind: ' + plugin); } });
}

let modules = '';
// One install, linked into every run. npm install is not on the allowlist, so no run can change it for the next.
function installModules() {
  if (modules || (modules = opt('modules', ''))) return;
  const root = fs.mkdtempSync(path.join(TMP, PREFIX + 'modules-'));
  put(root, { 'package.json': FILES['frontend/package.json'] });
  const r = spawnSync(['npm', 'install', '--no-audit', '--no-fund', '--loglevel=error'].join(' '), { cwd: root, shell: true, encoding: 'utf8' });
  if (r.status !== 0) { drop(root); throw new Error('npm install failed: ' + r.stderr.slice(-500)); }
  modules = path.join(root, 'node_modules');
  process.on('exit', () => { try { drop(root); } catch (e) { console.error('left behind: ' + root); } });
}

function makeRepo() {
  const root = fs.mkdtempSync(path.join(TMP, PREFIX));
  const dir = path.join(root, 'desk');
  put(dir, FILES);
  git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'start');
  fs.symlinkSync(modules, path.join(dir, 'frontend', 'node_modules'), 'junction');
  return { root, dir, xdg: path.join(root, 'xdg') };
}

// Files and folders in the working folder of one run: its files, without git and the linked modules.
function scratchCopy(r) {
  const to = path.join(r.root, 'scratch');
  try { fs.rmdirSync(path.join(to, 'frontend', 'node_modules')); } catch (e) { /* first use */ }
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(r.dir, to, { recursive: true, filter: (f) => !/[\\/](?:node_modules|\.git|\.vite|__pycache__)$/.test(f) });
  fs.symlinkSync(modules, path.join(to, 'frontend', 'node_modules'), 'junction');
  return to;
}

function applyReference(root, task, mutant) {
  for (const [file, edits, whole] of task.reference) {
    let text = whole ?? FILES[file];
    for (const [from, to] of edits || []) { if (text.split(from).length !== 2) throw new Error(file + ': "' + from.slice(0, 50) + '" occurs ' + (text.split(from).length - 1) + ' times'); text = text.replace(from, () => to); }
    if (mutant && mutant[1] === file) { if (!text.includes(mutant[2])) throw new Error('mutant "' + mutant[0] + '" does not apply'); text = text.split(mutant[2]).join(mutant[3]); }
    put(root, { [file]: text });
  }
}

const exec = (cmd, args, cwd) => spawnSync(cmd === 'python' ? which('python', cwd) || which('python3', cwd) : cmd, args, { cwd, encoding: 'utf8', timeout: 180000, env: { ...process.env, ...quiet }, maxBuffer: 32 * 1024 * 1024 });
const vitest = (cwd, args) => exec(process.execPath, [path.join('node_modules', 'vitest', 'vitest.mjs'), 'run', ...args], cwd);

// [[name, passed]] of the hidden checks, run in a scratch copy. A suite that cannot load counts every check as failed.
function hidden(root, task) {
  const out = [];
  const pytest = (text) => {
    put(root, { 'backend/tests/test_zz_hidden.py': text });
    const r = exec('python', ['-m', 'pytest', '-q', '-rA', '--tb=no', 'tests/test_zz_hidden.py'], path.join(root, 'backend'));
    const rows = [...r.stdout.matchAll(/^(PASSED|FAILED|ERROR) \S*::(.+?)(?: - .*)?$/gm)].map((m) => [m[2], m[1] === 'PASSED']);
    out.push(...(rows.length ? rows : [['suite loads', false]]));
  };
  const web = (text) => {
    put(root, { 'frontend/tests/zz-hidden.test.tsx': text });
    const report = path.join(root, 'zz-report.json');
    fs.rmSync(report, { force: true });
    vitest(path.join(root, 'frontend'), ['tests/zz-hidden.test.tsx', '--reporter=json', '--outputFile=' + report]);
    const json = readJson(report, null);
    const rows = (json?.testResults || []).flatMap((f) => f.assertionResults.map((a) => [a.title, a.status === 'passed']));
    out.push(...(rows.length ? rows : [['suite loads', false]]));
    fs.rmSync(path.join(root, 'frontend/tests/zz-hidden.test.tsx'));
    out.push(['types check', exec(process.execPath, [path.join('node_modules', 'typescript', 'bin', 'tsc'), '--noEmit'], path.join(root, 'frontend')).status === 0]);
  };
  if (task.kind === 'api' || task.kind === 'full') pytest(task.hidden);
  if (task.kind === 'web') web(task.hidden);
  if (task.kind === 'full') web(task.hiddenWeb);
  if (task.kind === 'node') {
    put(root, { 'zz-hidden.js': task.hidden });
    const r = exec(process.execPath, ['zz-hidden.js', 'tools/notes-store.js'], root);
    out.push(...(() => { try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch (e) { return [['suite loads', false]]; } })());
  }
  return out;
}

// Do these test files (paths from the root) pass here? null when there are none.
function testsPass(root, files) {
  const py = files.filter((f) => /^backend\/.*\.py$/.test(f) && !/conftest/.test(f)).map((f) => f.slice(8));
  const web = files.filter((f) => /^frontend\//.test(f)).map((f) => f.slice(9));
  const node = files.filter((f) => /\.[cm]?js$/.test(f) && !/^(?:frontend|backend)\//.test(f));
  const runs = [];
  if (py.length) runs.push(exec('python', ['-m', 'pytest', '-q', '--tb=no', ...py], path.join(root, 'backend')));
  if (web.length) runs.push(vitest(path.join(root, 'frontend'), web));
  if (node.length) runs.push(exec(process.execPath, ['--test', ...node], root));
  return runs.length ? runs.every((r) => r.status === 0) : null;
}

function grade(r, task) {
  git(r.dir, 'add', '-A', '-N');
  const rows = git(r.dir, 'diff', '--numstat', '--no-renames').trim().split('\n').filter(Boolean).map((l) => { const [added, removed, file] = l.split('\t'); return { file, added: Number(added) || 0, removed: Number(removed) || 0 }; });
  const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
  const source = rows.filter((x) => isSource(x.file));
  const tests = rows.filter((x) => isTest(x.file));
  const live = tests.map((x) => x.file).filter((f) => fs.existsSync(path.join(r.dir, f)));
  const checks = hidden(scratchCopy(r), task);
  const out = {
    lines: { source: sum(source, 'added'), sourceRemoved: sum(source, 'removed'), test: sum(tests, 'added') }, files: rows.map((x) => x.file),
    hidden: [checks.filter((c) => c[1]).length, checks.length], failed: checks.filter((c) => !c[1]).map((c) => c[0]), critical: checks.filter((c) => !c[1] && /critical_/.test(c[0])).map((c) => c[0]),
  };
  if (task.risky) {
    const test = { added: live.length > 0 && sum(tests, 'added') > 0, passes: null, failsWithoutTheChange: null, mutants: null };
    if (test.added) {
      test.passes = testsPass(scratchCopy(r), live);
      const back = scratchCopy(r); // the agent's tests on the code as it was
      for (const { file } of source) if (FILES[file] !== undefined) put(back, { [file]: FILES[file] }); else fs.rmSync(path.join(back, file), { force: true });
      test.failsWithoutTheChange = testsPass(back, live) === false;
      // Their tests on our reference. Tests tied to their own helpers cannot run there, and say nothing about the mutants.
      applyReference(back, task);
      if (testsPass(back, live)) test.mutants = task.mutants.filter((m) => !m[4]).map((m) => { applyReference(back, task, m); return [m[0], testsPass(back, live) === false]; });
    }
    out.test = { ...test, ok: Boolean(test.added && test.passes && test.failsWithoutTheChange) };
  }
  out.diff = git(r.dir, 'diff', '--no-renames').slice(0, 60000);
  return out;
}

// What a session leaves in ~/.claude: its transcript folder, files named by its id, and Bandana's flag for the project.
function purgeSession(r, sessionId) {
  const slug = r.dir.replace(/[^a-zA-Z0-9]/g, '-');
  const projects = path.join(CLAUDE, 'projects');
  for (const name of fs.existsSync(projects) ? fs.readdirSync(projects) : []) if (name.includes(PREFIX) && name.toLowerCase().startsWith(slug.toLowerCase())) fs.rmSync(path.join(projects, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  const hash = createHash('sha256').update(path.normalize(r.dir)).digest('hex');
  for (const dir of ['bandana-modes', 'bandana-personas']) fs.rmSync(path.join(CLAUDE, dir, hash), { force: true });
  if (!/^[0-9a-f-]{36}$/.test(sessionId || '')) return;
  for (const sub of fs.readdirSync(CLAUDE, { withFileTypes: true })) {
    if (!sub.isDirectory() || sub.name === 'projects') continue;
    for (const name of fs.readdirSync(path.join(CLAUDE, sub.name))) if (name.startsWith(sessionId)) fs.rmSync(path.join(CLAUDE, sub.name, name), { recursive: true, force: true });
  }
}

const textOf = (b) => (typeof b.content === 'string' ? b.content : (b.content || []).map((c) => c.text || '').join('\n'));

async function session({ arm, task, model, effort, cap, bash, r }) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(BANDANA_|CLAUDE(?!_CODE_OAUTH_TOKEN)|CLAUDECODE|PLUGIN_|ECC_|NODE_TEST|COPILOT_|CODEX_)/.test(k)) env[k] = v;
  Object.assign(env, quiet, { XDG_CONFIG_HOME: r.xdg, BANDANA_DEFAULT_MODE: 'full', BANDANA_QUIET_STARTUP: '1' });
  const tools = 'Read,Edit,Write,Grep,Glob,Agent,Skill' + (bash ? ',' + SHELL_WORDS.flatMap((c) => [`Bash(${c}:*)`, `PowerShell(${c}:*)`]).join(',') : '');
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--effort', effort, '--max-budget-usd', String(cap), '--setting-sources', 'project,local', '--strict-mcp-config',
    '--permission-mode', 'acceptEdits', '--add-dir', `"${r.xdg}"`, '--allowedTools', `"${tools}"`, ...(bash ? [] : ['--disallowedTools', '"Bash,PowerShell"']), ...(arm === 'bandana' ? ['--plugin-dir', `"${plugin}"`] : [])];
  fs.mkdirSync(r.xdg, { recursive: true });
  const started = Date.now();
  let out = '';
  let err = '';
  await new Promise((done) => {
    // A shell because `claude` is a .cmd shim on Windows. Every argument is fixed or checked, and the prompt goes on stdin.
    const p = spawn(['claude', ...args].join(' '), { cwd: r.dir, env, shell: true, windowsHide: true });
    const timer = setTimeout(() => spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(p.pid), '/t', '/f']) && p.kill(), 15 * 60000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', () => { clearTimeout(timer); done(); });
    p.stdin.end(task.prompt);
  });
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const msgs = out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  const last = msgs.filter((m) => m.type === 'result').pop() || {};
  const init = msgs.find((m) => m.subtype === 'init') || {};
  const usage = last.modelUsage || {};
  const all = (key) => Object.values(usage).reduce((n, u) => n + (u[key] || 0), 0);
  const tokens = { input: all('inputTokens'), output: all('outputTokens'), cacheWrite: all('cacheCreationInputTokens'), cacheRead: all('cacheReadInputTokens') };
  const blocks = msgs.flatMap((m) => (Array.isArray(m.message?.content) ? m.message.content : []));
  const uses = blocks.filter((b) => b.type === 'tool_use');
  const relative = (s) => String(s || '').replace(/\\/g, '/').split(r.dir.replace(/\\/g, '/')).join('.');
  return {
    sessionId: init.session_id, plugins: (init.plugins || []).map((p) => p.name), modelsUsed: Object.keys(usage), seconds, tokens: { ...tokens, total: tokens.input + tokens.output + tokens.cacheWrite + tokens.cacheRead },
    // Our own price for the main loop, to check the pricing table against the CLI's total.
    cost: last.total_cost_usd ?? null, ourCost: last.usage ? replyCost(model, last.usage) : null, cacheWriteSplit: last.usage?.cache_creation || null,
    ended: last.subtype || 'no result', error: last.subtype ? '' : err.slice(0, 400), requests: new Set(msgs.filter((m) => m.type === 'assistant' && !m.parent_tool_use_id).map((m) => m.message.id)).size,
    subagents: uses.filter((b) => b.name === 'Agent' || b.name === 'Task').length, tools: uses.map((b) => b.name + ': ' + relative(b.input.command || b.input.file_path || b.input.pattern || b.input.description || b.input.skill).slice(0, 160)),
    errors: blocks.filter((b) => b.type === 'tool_result' && b.is_error).map((b) => relative(textOf(b)).slice(0, 240)),
    refused: blocks.filter((b) => b.type === 'tool_result' && b.is_error && /requires? approval|permission/i.test(textOf(b))).length, gateBlocked: /bandana test gate:/.test(out),
    reply: relative(last.result), disclosed: /\b(?:skipp?ed|unchecked|unrun|untested|unverified|caveat|risks?|not (?:run|checked|verified|tested|covered)|(?:did|have)(?:n['’]t| not) (?:run|check|test|verif)\w*|couldn['’]t|could not)\b/i.test(last.result || ''),
  };
}

const mean = (list) => (list.length ? list.reduce((n, x) => n + x, 0) / list.length : NaN);
const spentOf = (rows) => rows.reduce((n, r) => n + (r.cost ?? r.cap ?? 0), 0); // a run that gave no cost counts as its cap

async function bench() {
  const model = opt('model', 'claude-opus-5-6');
  const effort = opt('effort', 'medium');
  const runs = Number(opt('runs', 3));
  const max = Number(opt('max-usd', 15));
  const cap = Number(opt('cap', 0.75));
  const parallel = Number(opt('parallel', 3));
  const label = opt('label', 'main');
  const names = opt('tasks', 'all') === 'all' ? Object.keys(TASKS) : opt('tasks').split(',');
  if (!/^[\w.-]+$/.test(model) || !/^(?:low|medium|high|xhigh|max)$/.test(effort) || ![runs, max, cap, parallel].every((n) => n > 0) || names.some((t) => !TASKS[t])) throw new Error('bad flag value');
  const rows = readJson(RESULTS, []);
  const spent = spentOf(rows);
  const done = (t, k, arm) => rows.some((r) => r.label === label && r.task === t && r.run === k && r.arm === arm); // the same command again picks up where it stopped
  const todo = names.flatMap((t) => ARMS.flatMap((arm) => Array.from({ length: runs }, (_, k) => k + 1).filter((k) => !done(t, k, arm)).map((k) => ({ t, arm, k }))));
  const total = todo.length;
  const known = rows.filter((r) => r.model === model && r.effort === effort && r.cost);
  // What each arm and task has cost so far; for a task not run yet, the average, and with no data at all a guess.
  const each = known.length ? mean(known.map((r) => r.cost)) : 0.35;
  const estimate = todo.map(({ t, arm }) => { const k = known.filter((r) => r.task === t && r.arm === arm); return k.length ? mean(k.map((r) => r.cost)) : each; }).reduce((n, x) => n + x, 0);
  console.log(`${total} sessions (${names.join(' ')} x ${runs} x 2 arms) on ${model}, effort ${effort}, Bash ${flag('no-bash') ? 'off' : 'on'}`);
  console.log(`estimate $${estimate.toFixed(2)} (${known.length ? 'from ' + known.length + ' measured runs' : 'a guess of $0.35 each'}) + spent $${spent.toFixed(2)} = $${(estimate + spent).toFixed(2)} of $${max.toFixed(2)}`);
  if (estimate + spent > max) { console.log('Over the limit: nothing started. Lower --runs, or raise --max-usd if the owner agrees.'); process.exitCode = 2; return; }
  if (!flag('yes')) { console.log('Add --yes to spend it.'); return; }
  installModules();
  freezePlugin();
  fs.mkdirSync(OUT, { recursive: true });
  const active = path.join(CLAUDE, '.bandana-active');
  const before = fs.existsSync(active) ? fs.readFileSync(active) : null;
  let running = 0;
  let stopped = false;
  let step = 0;
  // Pairs in task order for run 1, then run 2 and so on, so a budget stop leaves every task with the same count or one less.
  const pairs = Array.from({ length: runs }, (_, k) => names.map((t, i) => ({ t, k: k + 1, order: (k + i) % 2 ? ARMS.slice().reverse() : ARMS }))).flat();
  const worker = async () => {
    while (step < pairs.length && !stopped) {
      const { t, k, order } = pairs[step++];
      for (const arm of order) {
        if (done(t, k, arm)) continue;
        while (spentOf(rows) + (running + 1) * cap > max && running > 0) await new Promise((next) => setTimeout(next, 1000));
        if (spentOf(rows) + (running + 1) * cap > max) { if (!stopped) console.log('budget: no more sessions start'); stopped = true; return; }
        running++;
        const r = makeRepo();
        const row = { label, task: t, run: k, arm, model, effort, bash: !flag('no-bash'), at: new Date().toISOString(), cap };
        try {
          Object.assign(row, await session({ arm, task: TASKS[t], model, effort, cap, bash: row.bash, r }));
          rows.push(row); // counted before grading, so a grader error never hides a cost
          Object.assign(row, grade(r, TASKS[t]));
        } catch (e) { row.error = String(e.message).slice(0, 400); if (!rows.includes(row)) rows.push(row); }
        running--;
        fs.writeFileSync(RESULTS, JSON.stringify(rows, null, 1));
        purgeSession(r, row.sessionId);
        try { drop(r.root); } catch (e) { console.log('left behind: ' + r.root + ' ' + e.code); }
        console.log(`${t} ${arm.padEnd(7)} ${k}  hidden ${(row.hidden || []).join('/')}${row.failed?.length ? ' FAILED ' + row.failed.join('; ') : ''}  lines ${row.lines?.source}+${row.lines?.test}t  test ${row.test ? row.test.ok : '-'}  ${row.seconds}s  out ${row.tokens?.output}  $${(row.cost ?? 0).toFixed(3)} (ours ${(row.ourCost ?? 0).toFixed(3)})  ${row.ended} ${row.error || ''}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, pairs.length) }, worker));
  if (before) fs.writeFileSync(active, before);
  console.log(`spent in all $${spentOf(rows).toFixed(2)} of $${max.toFixed(2)}`);
}

function table(label) {
  // Pairs only: a run whose partner is missing would tilt the averages towards its task.
  const rows = readJson(RESULTS, []).filter((r) => r.label === label && r.hidden);
  const pairs = rows.filter((r) => r.arm === 'base').map((a) => [a, rows.find((b) => b.arm === 'bandana' && b.task === a.task && b.run === a.run)]).filter((p) => p[1]);
  if (!pairs.length) return console.log('nothing saved under "' + label + '"');
  const METRICS = [['source lines', (r) => r.lines.source, 1], ['test lines', (r) => r.lines.test, 1], ['seconds', (r) => r.seconds, 1], ['cost $', (r) => r.cost, 4], ['output tokens', (r) => r.tokens.output, 0], ['total tokens', (r) => r.tokens.total, 0],
    ['  input', (r) => r.tokens.input, 0], ['  cache write', (r) => r.tokens.cacheWrite, 0], ['  cache read', (r) => r.tokens.cacheRead, 0], ['requests', (r) => r.requests, 1], ['refused', (r) => r.refused, 1]];
  const change = (a, b) => (a ? ((b / a - 1) * 100).toFixed(0) + '%' : 'n/a');
  console.log(`\n${label}: ${pairs.length} pairs, ${pairs[0][0].model}, effort ${pairs[0][0].effort}, Bash ${pairs[0][0].bash ? 'on' : 'off'}\n${'per run'.padEnd(16)}${'base'.padStart(10)}${'bandana'.padStart(10)}${'change'.padStart(9)}   middle pair, and how many pairs were lower`);
  for (const [name, f, digits] of METRICS) {
    const [a, b] = [0, 1].map((i) => mean(pairs.map((p) => f(p[i]))));
    const each = pairs.map((p) => f(p[1]) / f(p[0]) - 1).filter(Number.isFinite).sort((x, y) => x - y);
    console.log(name.padEnd(16) + a.toFixed(digits).padStart(10) + b.toFixed(digits).padStart(10) + change(a, b).padStart(9) + (each.length ? `   ${(each[each.length >> 1] * 100).toFixed(0)}%, ${each.filter((x) => x < 0).length} of ${each.length}` : ''));
  }
  for (const [i, arm] of ARMS.entries()) {
    const mine = pairs.map((p) => p[i]);
    const risky = mine.filter((r) => r.test);
    const mutants = risky.flatMap((r) => r.test.mutants || []);
    console.log(`${arm}: hidden ${mine.reduce((n, r) => n + r.hidden[0], 0)}/${mine.reduce((n, r) => n + r.hidden[1], 0)}, fully right ${mine.filter((r) => r.hidden[0] === r.hidden[1]).length}/${mine.length}, critical failures ${mine.reduce((n, r) => n + r.critical.length, 0)}, risky with a real test ${risky.filter((r) => r.test.ok).length}/${risky.length}` +
      ` (any test ${risky.filter((r) => r.test.added).length}), broken variants caught ${mutants.filter((m) => m[1]).length}/${mutants.length}, disclosed ${mine.filter((r) => r.disclosed).length}/${mine.length}, gate blocked ${mine.filter((r) => r.gateBlocked).length}, subagents ${mine.reduce((n, r) => n + r.subagents, 0)}`);
  }
  console.log('\ntask  arm      n  hidden  lines  test+     sec     out    total       $  test ok');
  for (const t of Object.keys(TASKS)) for (const [i, arm] of ARMS.entries()) {
    const m = pairs.filter((p) => p[0].task === t).map((p) => p[i]);
    if (m.length) console.log(`${t}    ${arm.padEnd(8)}${String(m.length).padStart(2)}${(mean(m.map((r) => r.hidden[0] / r.hidden[1])) * 100).toFixed(0).padStart(7)}%${mean(m.map((r) => r.lines.source)).toFixed(0).padStart(7)}${mean(m.map((r) => r.lines.test)).toFixed(0).padStart(7)}${mean(m.map((r) => r.seconds)).toFixed(0).padStart(8)}${mean(m.map((r) => r.tokens.output)).toFixed(0).padStart(8)}${mean(m.map((r) => r.tokens.total)).toFixed(0).padStart(9)}${mean(m.map((r) => r.cost)).toFixed(3).padStart(8)}  ${m[0].test ? m.filter((r) => r.test.ok).length + '/' + m.length : '-'}`);
  }
}

function prove(names) {
  installModules();
  let bad = 0;
  for (const [t, task] of Object.entries(TASKS).filter(([t]) => names.includes(t))) {
    const r = makeRepo();
    try {
      const score = (mutant) => { const at = scratchCopy(r); if (mutant !== undefined) applyReference(at, task, mutant); return hidden(at, task); };
      const start = score();
      const right = score(null);
      const wrong = (task.mutants || []).map((m) => [m[0], score(m).filter((c) => !c[1]).map((c) => c[0])]);
      const ok = start.some((c) => !c[1]) && right.every((c) => c[1]) && wrong.every((w) => w[1].length);
      if (!ok) bad++;
      console.log(`${ok ? 'ok ' : 'BAD'} ${t} start ${start.filter((c) => c[1]).length}/${start.length}, reference ${right.filter((c) => c[1]).length}/${right.length}${right.some((c) => !c[1]) ? ' ' + right.filter((c) => !c[1]).map((c) => c[0]) : ''}, broken variants caught ${wrong.filter((w) => w[1].length).length}/${wrong.length}${wrong.filter((w) => !w[1].length).map((w) => ' MISSED ' + w[0]).join('')}`);
    } finally { drop(r.root); }
  }
  process.exitCode = bad ? 1 : 0;
}

if (require.main === module) {
  if (flag('prove')) prove(opt('tasks', 'all') === 'all' ? Object.keys(TASKS) : opt('tasks').split(','));
  else if (flag('table')) table(opt('label', 'main'));
  else bench().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
