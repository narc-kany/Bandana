const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { HOOKS, REPO, sandbox, isolate, node, hook, everything } = require('./helpers');

const own = isolate();
const kg = require('../hooks/bandana-kg');
const jsonl = require('../hooks/bandana-mem-jsonl');
const DAY = 86400000;
const sqlite = (() => { try { require('node:sqlite'); return true; } catch (e) { return false; } })();
const BACKENDS = ['jsonl', ...(sqlite ? ['sqlite'] : [])];

const write = (root, files) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
};
function box(backend = 'jsonl', env = {}) {
  const b = sandbox(env);
  if (backend === 'sqlite') write(b.configDir, { 'config.json': JSON.stringify({ mem: { backend: 'sqlite' } }) });
  return b;
}
const tool = (b, name, input, more = {}) => hook(b, 'bandana-kg-capture.js', {
  session_id: 'sess-1', cwd: b.project, hook_event_name: more.error ? 'PostToolUseFailure' : 'PostToolUse', tool_name: name, tool_input: input, ...more,
});
const edit = (b, file) => tool(b, 'Edit', { file_path: path.join(b.project, file) });
const cli = (b, ...args) => {
  const ran = node(b, [path.join(HOOKS, 'bandana-mem.js'), 'kg', ...args]);
  assert.equal(ran.status, 0, ran.stderr);
  return ran.stdout;
};
// A folder as Git Bash spells it.
const shell = (dir) => dir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (all, drive) => '/' + drive.toLowerCase());
// The graph as a reader in that sandbox sees it.
const graphOf = (b) => JSON.parse(node(b, ['-e', 'const kg=require(' + JSON.stringify(path.join(HOOKS, 'bandana-kg.js')) +
  ');process.stdout.write(JSON.stringify(kg.withGraph((g)=>({backend:g.backend,nodes:[...g.nodes.values()],edges:[...g.edges.values()]}))||{nodes:[],edges:[]}))']).stdout);
const has = (g, from, rel, to) => g.edges.find((e) => e.rel === rel && from.test(e.from) && to.test(e.to));
const context = (out) => out; // Claude Code reads plain stdout at session start

const memory = () => jsonl.graphStore({ backend: 'test', stamp: () => '', transact: (fn) => fn(), load: () => ({ meta: { root: own.project }, nodes: [], edges: [] }), write() {}, close() {} });

for (const backend of BACKENDS) {
  test('activity alone builds the graph, with no plan (' + backend + ')', () => {
    const b = box(backend);
    write(b.project, { 'src/a.js': 'export function add(x) { return x }\n', 'src/a.test.js': "import { add } from './a'\n" });
    edit(b, 'src/a.js');
    tool(b, 'Bash', { command: 'npm test' }, { error: 'Exit code 1\nTypeError: add is not a function\n    at ' + path.join(b.project, 'src', 'a.js') + ':1:1' });
    let g = graphOf(b);
    assert.equal(g.backend, backend);
    assert.ok(has(g, /^sess:/, 'edited', /^file:src\/a\.js$/));
    const failed = has(g, /^cmd:/, 'failed_with', /^err:/);
    assert.ok(failed && has(g, /^sess:/, 'ran', /^cmd:/) && has(g, /^err:/, 'mentions', /a\.js$/));
    assert.equal(g.nodes.find((n) => n.id === failed.to).status, 'open');
    assert.equal(g.nodes.find((n) => n.id === failed.to).label, 'TypeError: add is not a function');
    edit(b, 'src/a.js');
    tool(b, 'Bash', { command: 'npm test' });
    g = graphOf(b);
    assert.equal(g.nodes.find((n) => n.id === failed.to).status, 'resolved');
    assert.ok(has(g, /^err:/, 'fixed_by', /^file:src\/a\.js$/));
    assert.equal(g.nodes.filter((n) => n.type === 'recap_step').length, 0);
    assert.match(cli(b, 'slice', '--query', 'add is not a function'), /error, resolved .*add is not a function.*fixed_by -> src\/a\.js/);
    assert.match(cli(b, 'stats'), new RegExp('nodes, \\d+ edges \\(' + backend + '\\)'));
  });

  test('noisy commands from before are merged or removed, and nothing else is lost (' + backend + ')', () => {
    const b = box(backend);
    write(b.project, { 'src/a.js': 'export function add() {}\n' });
    edit(b, 'src/a.js');
    const at = shell(b.project);
    const script = (body) => JSON.parse(node(b, ['-e', 'const kg=require(' + JSON.stringify(path.join(HOOKS, 'bandana-kg.js')) + ');console.log(JSON.stringify(kg.withGraph((g)=>{' + body + '})))']).stdout);
    // Written the way the first version wrote them: the typed text on one line, once per spelling.
    const before = script('const sess=kg.sessionId("sess-1");const put=(text,n)=>{const id=kg.commandId(text);for(let i=0;i<n;i++)g.upsertNode({id,type:"command",label:text,summary:text,sessionId:"sess-1"});g.upsertEdge({from:sess,to:id,rel:"ran",weight:1,sessionId:"sess-1"});return id};' +
      'const at=' + JSON.stringify(at) + ';put("cd "+at+" && npm test",3);put("cd "+at+" npm test",2);put("cat src/a.js",1);const bad=put("cd "+at+"/nowhere",1);' +
      'for(const [id,type,label] of [["err:kept","error","no such folder"],["chk:kept","checkpoint","before the change"],["dec:kept","decision","no mutex"],["fix:kept","fix","use add"]])g.upsertNode({id,type,label,status:"open"});' +
      'g.upsertEdge({from:bad,to:"err:kept",rel:"failed_with",weight:1,sessionId:"sess-1"});return g.nodes.size');
    assert.ok(before >= 10);
    assert.match(cli(b, 'prune-noise'), /3/);
    const g = graphOf(b);
    assert.deepEqual(g.nodes.filter((n) => n.type === 'command').map((n) => [n.label, n.hitCount]).sort(), [['cat src/a.js', 1], ['npm test', 5]]);
    for (const id of ['err:kept', 'chk:kept', 'dec:kept', 'fix:kept', 'file:src/a.js']) assert.ok(g.nodes.some((n) => n.id === id), id);
    assert.ok(has(g, /^sess:/, 'failed_with', /^err:kept$/), 'the error of a removed command hangs on its session');
    assert.ok(g.edges.every((e) => g.nodes.some((n) => n.id === e.from) && g.nodes.some((n) => n.id === e.to)));
    assert.match(cli(b, 'prune-noise'), /\b0\b|[Nn]o /);
    assert.deepEqual(graphOf(b).nodes.length, g.nodes.length);
  });

  test('condense drops expired history with its edges and keeps what still counts (' + backend + ')', () => {
    const b = box(backend);
    write(b.project, { 'a.js': "require('./b')\n", 'b.js': 'function b() {}\n' });
    cli(b, 'rebuild-static');
    const script = 'const kg=require(' + JSON.stringify(path.join(HOOKS, 'bandana-kg.js')) + ');const DAY=86400000,old=Date.now()-200*DAY;' +
      'kg.withGraph((g)=>g.batch(()=>{const n=(id,type,o)=>g.upsertNode({id,type,label:id,ts:old,...o});const e=(from,rel,to,ts=old)=>g.upsertEdge({from,rel,to,ts});' +
      "n('sess:o','session');n('cmd:old','command');n('err:done','error',{status:'resolved'});n('err:open','error',{status:'open'});n('cmd:pin','command',{pinned:true});" +
      "n('err:fixed','error',{status:'resolved'});n('fix:new','fix');e('sess:o','ran','cmd:old');e('cmd:old','failed_with','err:done');e('err:fixed','fixed_by','fix:new',Date.now()-5*DAY)}))";
    assert.equal(node(b, ['-e', script]).status, 0);
    assert.match(node(b, [path.join(HOOKS, 'bandana-mem.js'), 'compact']).stdout, /Knowledge graph: 3 expired nodes and 2 edges removed/);
    const g = graphOf(b);
    const ids = new Set(g.nodes.map((n) => n.id));
    for (const id of ['err:open', 'cmd:pin', 'err:fixed', 'fix:new', 'file:a.js', 'file:b.js', 'sym:b.js:b']) assert.ok(ids.has(id), id);
    for (const id of ['cmd:old', 'err:done', 'sess:o']) assert.ok(!ids.has(id), id);
    assert.ok(g.edges.every((e) => ids.has(e.from) && ids.has(e.to)));
    assert.ok(has(g, /a\.js/, 'imports', /b\.js/) && has(g, /err:fixed/, 'fixed_by', /fix:new/));
  });

  test('no secret reaches the store, a slice or the export (' + backend + ')', () => {
    const b = box(backend);
    // Joined here, so that no scanner takes this file for a leak.
    const keys = ['sk_li' + 've_51H8abcdefghijklmnop', 'gh' + 'p_abcdefghijklmnopqrstuvwxyz0123456789', 'glp' + 'at-abcdefghij0123456789', 'AKI' + 'AIOSFODNN7EXAMPLE'];
    write(b.project, { 'a.js': 'x\n' });
    for (const key of keys) {
      tool(b, 'Bash', { command: 'curl -H "Authorization: Bearer ' + key + '" https://example.com' }, { error: 'Error: rejected key ' + key + '\n at a.js:1' });
      tool(b, 'Bash', { command: 'deploy ' + key });
      edit(b, key + '.js');
    }
    const out = [everything(b.configDir)];
    out.push(cli(b, 'slice', '--query', 'rejected key deploy'), cli(b, 'stats'), node(b, [path.join(HOOKS, 'bandana-mem.js'), 'kg', 'slice', '--json']).stdout, everything(b.configDir), JSON.stringify(graphOf(b)));
    for (const key of keys) for (const text of out) assert.ok(!text.includes(key), key.slice(0, 6));
    assert.match(out[1], /REDACTED/);
  });
}

test('imports and tests become edges, are read again only when a file changes, and go with a deleted file', () => {
  const root = path.join(own.root, 'static');
  write(root, {
    'src/util.ts': 'export function shared() {}\nexport const other = () => 1\n', 'src/main.tsx': "import { shared } from './util'\nimport './side.js'\nexport * from './util'\n", 'src/side.js': "const { shared } = require('./util')\n",
    'src/loop.js': "require('./loop2')\n", 'src/loop2.js': "require('./loop')\n", 'tests/main.test.js': 'run()\n', 'tests/util.test.js': "const x = require('path').join(__dirname, '..')\nimport { shared } from '../src/util'\n",
    'pkg/__init__.py': '', 'pkg/core.py': 'def work():\n    pass\n', 'pkg/cli.py': 'from .core import work\nimport os\n', 'test_core.py': 'from pkg.core import (work)\nfrom pkg import cli\n', '.env': 'A=1\n',
  });
  const g = memory();
  kg.rebuildStatic(g, root);
  const edges = () => new Set([...g.edges.values()].map((e) => e.id));
  for (const id of ['file:src/main.tsx|imports|file:src/util.ts', 'file:src/main.tsx|imports|file:src/side.js', 'file:src/side.js|imports|file:src/util.ts', 'file:src/loop.js|imports|file:src/loop2.js', 'file:src/loop2.js|imports|file:src/loop.js',
    'file:src/util.ts|defines|sym:src/util.ts:shared', 'file:src/main.tsx|calls_or_refs|sym:src/util.ts:shared', 'file:tests/util.test.js|covers|file:src/util.ts', 'file:tests/main.test.js|covers|file:src/main.tsx',
    'file:pkg/cli.py|imports|file:pkg/core.py', 'file:test_core.py|imports|file:pkg/core.py', 'file:test_core.py|imports|file:pkg/cli.py', 'file:test_core.py|covers|file:pkg/core.py']) assert.ok(edges().has(id), id);
  assert.ok(![...g.nodes.keys()].some((id) => id.includes('.env')));

  const before = JSON.stringify([...g.nodes]);
  kg.rebuildStatic(g, root);
  assert.equal(JSON.stringify([...g.nodes]), before, 'nothing changed, so nothing was written');
  write(root, { 'src/side.js': "import x from './loop'\nfunction fresh() {}\n" });
  kg.applyEvent(g, { ts: Date.now(), s: 's', k: 'edit', f: 'src/side.js' }, root);
  assert.ok(edges().has('file:src/side.js|imports|file:src/loop.js') && !edges().has('file:src/side.js|imports|file:src/util.ts'));
  assert.ok(g.nodes.has('sym:src/side.js:fresh'));
  fs.unlinkSync(path.join(root, 'src/util.ts'));
  kg.rebuildStatic(g, root);
  assert.ok(![...edges()].some((id) => id.includes('util.ts')) && !g.nodes.has('sym:src/util.ts:shared'));
});

test('a specific recent fix ranks above a busy hub, and above an old error', () => {
  const g = memory();
  const now = Date.now();
  const add = (id, type, label, more = {}) => g.upsertNode({ id, type, label, path: type === 'file' ? label : '', ts: now, ...more });
  const link = (from, rel, to, days = 0) => g.upsertEdge({ from, rel, to, weight: kg.WEIGHTS[rel], ts: now - days * DAY });
  add('file:hub.js', 'file', 'src/hub.js');
  add('file:pay.js', 'file', 'src/payment.js');
  add('file:fix.js', 'file', 'src/retry.js');
  add('cmd:t', 'command', 'npm test payment');
  add('err:new', 'error', 'payment timeout', { status: 'resolved' });
  add('err:old', 'error', 'payment timeout earlier', { status: 'resolved' });
  add('file:oldfix.js', 'file', 'src/legacy.js');
  for (let i = 0; i < 25; i++) { add('file:m' + i, 'file', 'src/m' + i + '.js'); link('file:m' + i, 'imports', 'file:hub.js'); }
  link('file:pay.js', 'imports', 'file:hub.js');
  link('cmd:t', 'failed_with', 'err:new', 1); link('err:new', 'mentions', 'file:pay.js', 1); link('err:new', 'fixed_by', 'file:fix.js', 1);
  link('cmd:t', 'failed_with', 'err:old', 90); link('err:old', 'fixed_by', 'file:oldfix.js', 90);
  const { score, ids } = kg.rank(g, { query: 'npm test payment', now });
  const at = (id) => score.get(id) || 0;
  assert.ok(at('err:new') > at('file:hub.js') && at('file:fix.js') > at('file:hub.js'), JSON.stringify(ids.slice(0, 6)));
  assert.ok(at('err:new') > at('err:old') && at('file:fix.js') > at('file:oldfix.js') && at('file:fix.js') > at('err:old') * 0.5);
  // An error nobody fixed does not fade.
  g.upsertNode({ id: 'err:old', type: 'error', status: 'open', hit: false });
  assert.equal(kg.decay(g, g.edges.get('cmd:t|failed_with|err:old'), now), 1);
  assert.ok(Math.abs(kg.decay(g, g.edges.get('err:new|fixed_by|file:fix.js'), now + 44 * DAY) - 0.5) < 1e-9);
});

test('words come apart at case, underscores, dashes and slashes', () => {
  assert.deepEqual(kg.tokenize('getHTTPServer snake_case src/kebab-file.js'), ['get', 'http', 'server', 'gethttpserver', 'snake', 'case', 'src', 'kebab', 'file', 'js']);
});

test('a slice stays inside its budget, names more to open, and survives circular imports', () => {
  const g = memory();
  g.batch(() => {
    for (let i = 0; i < 400; i++) g.upsertNode({ id: 'file:src/module' + i + '.js', type: 'file', label: 'src/module' + i + '.js', path: 'src/module' + i + '.js', estTokens: 900 });
    for (let i = 0; i < 400; i++) for (const j of [i + 1, i + 7]) g.upsertEdge({ from: 'file:src/module' + i + '.js', rel: 'imports', to: 'file:src/module' + (j % 400) + '.js', weight: 0.75 });
  });
  for (const budget of [150, 400, 650, 1800, 99999]) {
    const { text, tokens } = kg.slice(g, { query: 'module7', budget });
    assert.ok(tokens <= Math.min(budget, 1875) && text.length <= 7500, budget + ': ' + tokens);
    assert.equal(tokens, Math.ceil(text.length / 4));
    if (budget >= 400) assert.match(text, /\nfile:src\/module\d+\.js \[~900 tok\]\n[\s\S]*kg node <id>$/);
  }
  assert.equal(kg.slice(memory(), {}).text, '');
});

test('session start adds the graph after a compaction and to a project with history, never to a resumed or forked session', () => {
  const b = box('jsonl', { BANDANA_MAP: '0' });
  const start = (source) => context(hook(b, 'bandana-activate.js', { session_id: 'sess-1', source, hook_event_name: 'SessionStart' }));
  assert.ok(!start('startup').includes('KNOWLEDGE GRAPH'), 'a fresh project pays nothing');
  write(b.project, { 'a.js': "require('./b')\n", 'b.js': 'function b() {}\n' });
  edit(b, 'a.js');
  tool(b, 'Bash', { command: 'npm test' }, { error: 'Error: broken thing in a.js' });
  hook(b, 'bandana-precompact.js', { session_id: 'sess-1', hook_event_name: 'PreCompact' });
  assert.ok(has(graphOf(b), /^sess:/, 'checkpointed', /^chk:compact-/));
  const block = (text) => text.slice(text.indexOf('BANDANA KNOWLEDGE GRAPH'));
  assert.match(start('compact'), /KNOWLEDGE GRAPH[\s\S]*unresolved error .*broken thing[\s\S]*a\.js \| edited .*imports -> b\.js/);
  for (const source of ['startup', 'clear']) assert.ok(block(start(source)).split('\n\n')[0].length <= 1400);
  for (const source of ['resume', 'fork']) assert.ok(!start(source).includes('KNOWLEDGE GRAPH'), source);
});

test('troopers get a slice, other subagents do not, and a prompt gets one hint once', () => {
  const b = box();
  write(b.project, { 'src/pay.js': 'function charge() {}\n', 'src/z.js': '\n' });
  edit(b, 'src/pay.js');
  tool(b, 'Bash', { command: 'node pay' }, { error: 'TimeoutError: gateway connection dropped during charge' });
  edit(b, 'src/pay.js');
  tool(b, 'Bash', { command: 'node pay' });
  const sub = (type) => hook(b, 'bandana-subagent.js', { session_id: 'sess-1', agent_id: 'x', agent_type: type, hook_event_name: 'SubagentStart' });
  for (const type of ['bandana:trooper-reviewer', 'bandana:trooper-scout', 'bandana:trooper-builder']) assert.match(sub(type), /KNOWLEDGE GRAPH.*src\/pay\.js/, type);
  assert.ok(!sub('general-purpose').includes('KNOWLEDGE GRAPH'));
  const ask = (prompt, session = 'sess-2') => hook(b, 'bandana-mode-tracker.js', { session_id: session, prompt, hook_event_name: 'UserPromptSubmit' });
  assert.ok(!ask('rename the button on the settings page').includes('KNOWLEDGE GRAPH'));
  const hint = ask('the gateway connection is dropped again when we charge a card, TimeoutError');
  assert.match(hint, /KNOWLEDGE GRAPH: recorded earlier.*fixed_by -> src\/pay\.js/);
  assert.ok(hint.length <= 880);
  assert.ok(!ask('the gateway connection is dropped again when we charge a card, TimeoutError').includes('KNOWLEDGE GRAPH'), 'once per session');
});

test('parallel hooks lose no event, and a torn line costs only itself', async () => {
  const b = box('jsonl', { BANDANA_KG_INDEX: '0' });
  const script = path.join(HOOKS, 'bandana-kg-capture.js').replace(/\\/g, '/');
  const files = Array.from({ length: 12 }, (_, i) => 'f' + i + '.js');
  write(b.project, Object.fromEntries(files.map((f) => [f, 'x\n'])));
  await Promise.all(files.map((f, i) => new Promise((done) => {
    const child = spawn(process.execPath, [script], { env: b.env, cwd: b.project, stdio: ['pipe', 'ignore', 'inherit'] });
    child.on('exit', done);
    child.stdin.end(JSON.stringify({ session_id: 's', cwd: b.project, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(b.project, f) } }));
    if (i % 4 === 3) graphOf(b); // a reader folds while others write
  })));
  const dir = path.join(b.configDir, 'mem');
  const base = fs.readdirSync(dir).find((f) => f.endsWith('.kg.jsonl') || f.endsWith('.kg.pending.jsonl')).split('.')[0];
  fs.appendFileSync(path.join(dir, base + '.kg.pending.jsonl'), '{"ts":1,"s":"s","k":"ed');
  assert.equal(graphOf(b).edges.filter((e) => e.rel === 'edited').length, 12);
  fs.appendFileSync(path.join(dir, base + '.kg.jsonl'), '{"kind":"node","id":"x');
  edit(b, 'f1.js');
  assert.equal(graphOf(b).edges.filter((e) => e.rel === 'edited' && e.from === 'sess:sess-1').length, 1);
});

test('off means nothing is written, files outside the project are left out, and purge removes the graph', () => {
  for (const env of [{ BANDANA_MEMORY: 'off' }, { BANDANA_KG: '0' }]) {
    const b = box('jsonl', env);
    write(b.project, { 'a.js': 'x\n' });
    edit(b, 'a.js');
    assert.ok(!fs.existsSync(path.join(b.configDir, 'mem')), JSON.stringify(env));
  }
  const b = box();
  write(b.project, { 'a.js': 'x\n' });
  tool(b, 'Edit', { file_path: path.join(b.root, 'outside.js') });
  tool(b, 'Read', { file_path: path.join(b.project, 'a.js') });
  tool(b, 'Read', { file_path: path.join(b.project, 'a.js') });
  const g = graphOf(b);
  assert.ok(!JSON.stringify(g).includes('outside'));
  assert.equal(g.edges.filter((e) => e.rel === 'read').length, 1);
  assert.equal(g.nodes.find((n) => n.id === 'file:a.js').hitCount, 2);
  const mem = (command) => node(b, ['-e', 'console.log(require(' + JSON.stringify(path.join(HOOKS, 'bandana-mem.js')) + ').runMemCommand(' + JSON.stringify(command) + ',{sessionId:"sess-1"}))']).stdout;
  assert.match(mem({ name: 'purge', args: '--project --confirm' }), /deleted \d+ files/);
  assert.deepEqual(fs.readdirSync(path.join(b.configDir, 'mem')).filter((f) => f.includes('.kg')), []);
});

test('a rejected finding is kept with its reason, and goes when a person reopens it', () => {
  const g = memory();
  const event = { ts: Date.now(), k: 'reject', f: 'src/a.js', label: 'use a mutex here', reason: 'only one writer exists' };
  kg.applyEvent(g, event, own.project);
  assert.match(kg.slice(g, { query: 'mutex' }).text, /rejected: use a mutex here \| rejected_because -> src\/a\.js \| reason: only one writer exists/);
  kg.applyEvent(g, { ...event, k: 'reopen' }, own.project);
  assert.ok(![...g.nodes.values()].some((n) => n.type === 'decision'));
});

test('the hooks run in the background, and shrinking keeps its own entry', () => {
  const read = (name) => JSON.parse(fs.readFileSync(path.join(REPO, 'hooks', name), 'utf8')).hooks;
  const bandHooks = read('claude-band.json');
  for (const event of ['PostToolUse', 'PostToolUseFailure']) {
    const entry = bandHooks[event].flatMap((x) => x.hooks).find((h) => h.args[0].endsWith('bandana-kg-capture.js'));
    assert.equal(entry.async, true, event);
  }
  assert.ok(bandHooks.SessionEnd[0].hooks[0].args[0].endsWith('bandana-kg-capture.js'));
  assert.match(JSON.stringify(read('claude-codex-hooks.json').PostToolUse), /bandana-shrink\.js/);
});

test('a view over its limit counts what it left out and never sends an edge without both ends', () => {
  const g = memory();
  const session = 'big-1';
  g.batch(() => {
    g.upsertNode({ id: 'sess:' + session, type: 'session', label: 'big', sessionId: session });
    for (let i = 0; i < 450; i++) {
      g.upsertNode({ id: 'file:f' + i + '.js', type: 'file', label: 'f' + i + '.js', path: 'f' + i + '.js' });
      g.upsertEdge({ from: 'sess:' + session, rel: 'edited', to: 'file:f' + i + '.js', sessionId: session });
      if (i) g.upsertEdge({ from: 'file:f' + i + '.js', rel: 'imports', to: 'file:f' + (i - 1) + '.js' });
    }
  });
  for (const asked of [session, 'all']) {
    const seen = kg.view(g, { session: asked, hops: 2 });
    const ids = new Set(seen.nodes.map((n) => n.id));
    assert.deepEqual([seen.nodes.length, seen.truncatedCount, seen.stats.nodes], [400, 51, 451], asked);
    assert.ok(seen.edges.length && seen.edges.every((e) => ids.has(e.from) && ids.has(e.to)), asked);
  }
});

test('the project view draws every kind, however many commands there are', () => {
  const g = memory();
  g.batch(() => {
    g.upsertNode({ id: 'sess:s', type: 'session', label: 's', sessionId: 's' });
    for (let i = 0; i < 500; i++) { g.upsertNode({ id: 'cmd:' + i, type: 'command', label: 'c' + i }); g.upsertEdge({ from: 'sess:s', rel: 'ran', to: 'cmd:' + i }); }
    for (let i = 0; i < 20; i++) g.upsertNode({ id: 'file:f' + i, type: 'file', label: 'f' + i, hit: false });
    g.upsertEdge({ from: 'file:f7', rel: 'imports', to: 'file:f3' });
  });
  const seen = kg.view(g, { session: 'all', hops: 2 });
  assert.deepEqual([seen.nodes.length, seen.truncatedCount], [400, 121]);
  assert.equal(seen.nodes.slice(0, 80).filter((n) => n.type === 'file').length, 20);
  assert.deepEqual(seen.nodes.filter((n) => n.type === 'file').slice(0, 2).map((n) => n.id).sort(), ['file:f3', 'file:f7'], 'connected files first');
  assert.equal(new Set(seen.nodes.map((n) => n.id)).size, 400);
});

test('a graph copies the notes of its own project only, and an idle session does not replace the saved picture', () => {
  const mem = require('../hooks/bandana-mem');
  const other = path.join(own.root, 'other-project');
  const notes = (base, command) => write(path.dirname(base), { [path.basename(base) + '.jsonl']: [
    { op: 'node', id: 1, type: 'session', label: 'session noted', metadata: { session_id: 'noted-1' }, created_at: 1 }, { op: 'node', id: 2, type: 'command', label: command, metadata: {}, created_at: 2 },
    { op: 'edge', source_id: 1, target_id: 2, relation: 'ran', weight: 1, created_at: 3 }].map((l) => JSON.stringify(l) + '\n').join('') });
  write(other, { 'a.js': 'x\n' });
  const base = mem.storeBase(other);
  notes(mem.storeBase(), 'echo mine'); notes(base, 'echo theirs');
  kg.record({ s: 'live-1', k: 'read', f: 'a.js' }, base);
  const labels = kg.withGraph((g) => [...g.nodes.values()].map((n) => n.label), { base, root: other });
  assert.ok(labels.includes('echo theirs') && labels.includes('a.js') && !labels.includes('echo mine'), labels.join());

  kg.withGraph((g) => {
    g.upsertNode({ id: kg.sessionId('idle-1'), type: 'session', label: 'session idle-1', sessionId: 'idle-1' });
    kg.saveSnapshot(g, 'idle-1');
  }, { base, root: other });
  assert.equal(JSON.parse(fs.readFileSync(kg.snapshotFile(), 'utf8')).session, 'live-1');
});

test('a command loses its change of folder and its local paths, and one that only moves around is nothing', () => {
  const root = own.project;
  const at = shell(root);
  const cases = [
    ['cd ' + at, ''], ['cd ' + root, ''], ['cd "' + root + '" && ls -la', ''], ['cd ..', ''], ['pwd', ''], ['Set-Location ' + root + '; Get-ChildItem', ''], ['ls src', ''],
    ['cd ' + at + ' && npm test', 'npm test'], ['cd "' + root + '"; npm test', 'npm test'], ['cd ' + at + '\nnpm test', 'npm test'], ['cd ' + at + ' || exit 1; npm test', 'npm test'], ['Set-Location -Path "' + root + '"; npm test', 'npm test'],
    ['cd ' + at + '/packages/a && npm test', '[in packages/a] npm test'], ['cd ' + at + ' && cd packages/b && npm test', '[in packages/b] npm test'],
    ['node ' + at + '/src/a.js', 'node src/a.js'], ['ls src | wc -l', 'ls src | wc -l'], ['cdk deploy', 'cdk deploy'], ['npm test && cd ..', 'npm test && cd ..'],
    ['S=x; cd ' + at + '; npm test', 'S=x; npm test'], ['S=x\ncd "' + root + '"\nnpm test', 'S=x\nnpm test'], ['S=x; cd ' + at + '/web; npm test', 'S=x; cd web; npm test'],
    ['cat ' + at + '-other/x.js', 'cat ' + at + '-other/x.js'],
  ];
  for (const [typed, kept] of cases) assert.equal(kg.commandOf(typed, root), kept, typed);
});

test('with no dashboard running, cd noise makes no node, repeats count once, and edited or read files bring symbols and imports', () => {
  const b = box();
  const at = shell(b.project);
  write(b.project, {
    'src/a.js': "import { sum } from './b'\nexport function add(x) { return sum(x) }\n", 'src/b.ts': 'export function sum(x: number) { return x }\n',
    'py/app.py': 'from py.util import load\n\ndef start():\n    return load()\n', 'py/util.py': 'def load():\n    return 1\n', 'src/seen.js': 'export function seen() {}\n',
  });
  for (let i = 0; i < 20; i++) tool(b, 'Bash', { command: 'cd ' + at + ' && npm test' });
  for (const command of ['cd ' + at, 'cd src', 'pwd', 'cd ' + at + ' && ls']) tool(b, 'Bash', { command });
  tool(b, 'Bash', { command: 'cd ' + at + '/nowhere' }, { error: 'Exit code 1\nbash: cd: nowhere: No such file or directory' });
  tool(b, 'Bash', { command: 'cd ' + at + ' && sed -n 1,20p ' + at + '/src/seen.js' });
  for (const file of ['src/a.js', 'src/b.ts', 'py/app.py', 'py/util.py']) edit(b, file);
  const g = graphOf(b);
  const commands = g.nodes.filter((n) => n.type === 'command').map((n) => [n.label, n.hitCount]).sort();
  assert.deepEqual(commands, [['npm test', 20], ['sed -n 1,20p src/seen.js', 1]]);
  assert.ok(!JSON.stringify(g.nodes).includes(path.basename(b.project) + '/'), 'no absolute path');
  assert.ok(g.nodes.some((n) => n.type === 'error' && /No such file/.test(n.label)), 'a failed cd keeps its error');
  assert.ok(has(g, /^sess:/, 'failed_with', /^err:/), JSON.stringify(g.edges.filter((e) => /err:/.test(e.to))));
  assert.ok(has(g, /^sess:/, 'read', /^file:src\/seen\.js$/));
  for (const name of ['add', 'sum', 'start', 'load', 'seen']) assert.ok(g.nodes.some((n) => n.type === 'symbol' && n.id.endsWith(':' + name)), name);
  assert.ok(has(g, /a\.js$/, 'imports', /b\.ts$/) && has(g, /app\.py$/, 'imports', /util\.py$/));
  assert.match(cli(b, 'slice', '--file', 'src/a.js'), /imports -> src\/b\.ts/);
  assert.ok(!fs.existsSync(path.join(b.configDir, 'band', 'analytics-server.json')), 'no dashboard ran');
});

test('indexing a graph leaves the memory state on show alone', () => {
  const b = box();
  write(b.project, { 'a.js': 'x\n' });
  const state = path.join(b.env.XDG_CONFIG_HOME, 'bandana', 'band', 'state.json');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, '{"goal":"another project"}');
  cli(b, 'rebuild-static');
  assert.equal(fs.readFileSync(state, 'utf8'), '{"goal":"another project"}');
});

test('only a command that runs tests, a build or a linter is a key command', () => {
  for (const text of ['npm test', '[in web] npm run build', 'node --test tests/a.test.js', 'FOO=1 pytest -q', 'cargo test', 'make']) assert.ok(kg.isKeyCommand(text), text);
  for (const text of ['git status', 'grep -n test src/a.js', 'echo npm test', 'cat build.log', 'npm install']) assert.ok(!kg.isKeyCommand(text), text);
});
