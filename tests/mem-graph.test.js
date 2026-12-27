const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { HOOKS, isolate, node } = require('./helpers');

const box = isolate();
const jsonl = require('../hooks/bandana-mem-jsonl');
let n = 0;
const fresh = () => path.join(box.root, 'stores', 's' + ++n, 'a'.repeat(64) + '.jsonl');
const write = (file, lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join('\n')); };
const DAY = 86400000;

test('lines written by the earlier version are read as they are', () => {
  const file = fresh();
  write(file, [
    JSON.stringify({ op: 'node', id: 1, type: 'memory', label: 'old note', metadata: {}, created_at: 1000 }),
    JSON.stringify({ op: 'node', id: 2, type: 'file', label: 'a.js', metadata: {}, created_at: 1001 }),
    JSON.stringify({ op: 'edge', source_id: 1, target_id: 2, relation: 'mentions', weight: 1, created_at: 1002 }),
    JSON.stringify({ op: 'node', id: 3, type: 'memory', label: 'newer note', metadata: {}, created_at: 1003 }),
    JSON.stringify({ op: 'supersede', id: 1, by: 3 }),
    '',
  ]);
  const store = jsonl.open(file);
  assert.equal(store.getNode(1).superseded_by, 3);
  assert.equal(store.traverse(2)[0], undefined, 'a superseded neighbour is hidden');
  assert.deepEqual(store.searchText(['note']).map((h) => h.node.id), [3]);
  assert.equal(store.getNode(1).label, 'old note', 'still readable by id');
  assert.equal(store.saveNode({ type: 'memory', label: 'third' }), 4);
  assert.equal(store.stats().skippedLines, 0);
});

test('opening a store that does not exist creates nothing', () => {
  const file = fresh();
  jsonl.open(file, { sessionId: 'x' }).all();
  assert.equal(fs.existsSync(path.dirname(file)), false);
});

test('a torn last line is skipped and does not swallow the next record', () => {
  const file = fresh();
  write(file, [JSON.stringify({ op: 'node', id: 1, type: 'memory', label: 'kept', metadata: {}, created_at: 1 }), '{"op":"node","id":2,"ty']);
  const store = jsonl.open(file);
  assert.equal(store.stats().skippedLines, 1);
  store.saveNode({ type: 'memory', label: 'after the crash' });
  assert.deepEqual(jsonl.open(file).all().map((x) => x.label), ['kept', 'after the crash']);
});

test('every stored string is redacted and capped', () => {
  const store = jsonl.open(fresh());
  const id = store.saveNode({ type: 'task', label: 'x'.repeat(170) + ' password=hunter2secret', think: 'DB_PASSWORD=abc123 ' + 'y'.repeat(900), files: Array(30).fill('f.js'), tags: Array(20).fill('t') });
  const saved = store.getNode(id);
  assert.ok(saved.label.length <= 180 && !saved.label.includes('hunter'));
  assert.ok(saved.think.length <= 600 && !saved.think.includes('abc123'));
  assert.deepEqual([saved.files.length, saved.tags.length], [20, 12]);
});

test('cycles, depth and width are refused', () => {
  const store = jsonl.open(fresh(), { limits: { maxDepth: 2, maxSubtasks: 2 } });
  const make = (label) => store.saveNode({ type: 'task', label });
  const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(make);
  assert.equal(store.saveEdge(a, b, 'DECOMPOSES_INTO'), true);
  assert.equal(store.saveEdge(b, c, 'DECOMPOSES_INTO'), true);
  assert.equal(store.saveEdge(c, a, 'DECOMPOSES_INTO'), false, 'cycle');
  assert.match(store.edgeProblem(c, d, 'DECOMPOSES_INTO'), /maxDepth/);
  assert.equal(store.saveEdge(a, d, 'DECOMPOSES_INTO'), true);
  assert.match(store.edgeProblem(a, e, 'DECOMPOSES_INTO'), /maxSubtasks/);
  assert.equal(store.saveEdge(a, b, 'SUPERSEDES'), true);
  assert.equal(store.saveEdge(b, a, 'supersedes'), false, 'cycle across spellings');
});

test('processes appending at once never share an id or lose a line', async () => {
  const file = fresh();
  const script = 'const s = require(' + JSON.stringify(path.join(HOOKS, 'bandana-mem-jsonl.js')) + ').open(process.argv[1], { sessionId: process.argv[2] });' +
    'for (let i = 0; i < 15; i++) { s.saveNode({ type: "memory", label: process.argv[2] + " " + i }); s.saveNode({ type: "task", label: "step " + i, scope: "session" }); }';
  const names = ['p1', 'p2', 'p3', 'p4'];
  await Promise.all(names.map((name) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script, file, name], { env: box.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => (code ? reject(new Error(err)) : resolve()));
  })));
  const project = jsonl.open(file).all();
  assert.equal(project.length, 60);
  assert.equal(new Set(project.map((x) => x.id)).size, 60);
  // Each session's own log holds only its own tree, and merges with the project log.
  for (const name of names) {
    const merged = jsonl.open(file, { sessionId: name });
    assert.equal(merged.all().length, 75);
    assert.equal(merged.stats().skippedLines, 0);
  }
  assert.equal(fs.existsSync(file.replace(/jsonl$/, 'lock')), false);
});

test('superseded nodes leave recall but stay readable', () => {
  const store = jsonl.open(fresh());
  const old = store.saveNode({ type: 'decision', label: 'use mysql pool' });
  const next = store.supersede(old, 'use postgres pool');
  assert.deepEqual(store.searchText(['pool']).map((h) => h.node.id), [next]);
  assert.equal(store.getNode(old).superseded_by, next);
});

test('compaction prunes only expired closed actions, and ids are not reused', () => {
  const file = fresh();
  const store = jsonl.open(file, { limits: { closedActionTtlDays: 30, maxClosedActions: 1000 } });
  const old = Date.now() - 40 * DAY;
  const action = (label, extra = {}) => store.saveNode({ type: 'action', label, status: 'done', now: old, ...extra });
  const pinned = action('pinned', { pinned: true });
  const open = action('still open', { status: 'open' });
  const tradeoff = store.saveNode({ type: 'tradeoff', label: 'a tradeoff', now: old });
  const failure = store.saveNode({ type: 'failure', label: 'boom', now: old });
  const fix = action('the fix');
  store.saveEdge(failure, fix, 'RESOLVED_BY');
  const recent = store.saveNode({ type: 'action', label: 'recent', status: 'done' });
  const gone = action('expired');
  assert.equal(store.compact().removed, 1);
  const after = jsonl.open(file);
  assert.deepEqual(after.all().map((x) => x.id).sort((a, b) => a - b), [pinned, open, tradeoff, failure, fix, recent]);
  assert.ok(after.saveNode({ type: 'memory', label: 'new' }) > gone);
  assert.ok(fs.existsSync(file.replace(/jsonl$/, 'snapshot.json')));
});

test('forget removes the text from the log and the snapshot', () => {
  const file = fresh();
  const store = jsonl.open(file);
  const id = store.saveNode({ type: 'memory', label: 'very private words' });
  store.update(id, { obs: 'private observation' });
  store.compact();
  assert.equal(store.forget(id), true);
  const dir = path.dirname(file);
  for (const name of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, name), 'utf8').includes('private'), name);
});

test('the default store works on a Node without node:sqlite', () => {
  const script = 'const M = require("module"); const load = M._load;' +
    'M._load = function (r, ...a) { if (r === "node:sqlite") throw new Error("static sqlite load"); return load.call(this, r, ...a); };' +
    'const mem = require(' + JSON.stringify(path.join(HOOKS, 'bandana-mem.js')) + ');' +
    'console.log(mem.runMemCommand({ name: "remember", args: "no sqlite here" }));' +
    'console.log(mem.runMemCommand({ name: "status", args: "" }));';
  const result = node(box, ['-e', script]);
  assert.match(result.stdout, /saved as #1/, result.stderr);
  assert.match(result.stdout, /backend: jsonl/);
});
