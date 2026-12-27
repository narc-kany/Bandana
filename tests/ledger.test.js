// The task ledgers: an unreadable one is never replaced, and writers at the same time keep each other's rows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { HOOKS, isolate } = require('./helpers');

const box = isolate();
const ledger = require('../hooks/bandana-ledger');
const bandImport = require('../hooks/bandana-band-import');

const DIR = path.join(box.configDir, 'band');
fs.mkdirSync(DIR, { recursive: true });
const SCRIPT = path.join(HOOKS, 'bandana-ledger.js');
const row = (id, cost = '1.00', level = 'full', name = 'task') => id.padEnd(8, '_') + '-1,2026-01-01 10:00,app,' + name + ',' + cost + ',1,1.0,10,1,,0,0,0,,' + level + ',claude-opus-5-6';
const full = (rows) => [ledger.CSV_HEADER, ...rows].join('\n') + '\n';
const many = (n) => full(Array.from({ length: n }, (_, i) => row('s' + i)));
const upsert = (file, line) => spawnSync(process.execPath, [SCRIPT, 'upsert', file], { input: line + '\n', encoding: 'utf8', env: box.env });
const rowsIn = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').slice(1);

// Reads of `file` fail as Windows fails them while another program holds it.
function holding(file, code, run, times = Infinity) {
  const real = fs.readFileSync;
  let left = times;
  fs.readFileSync = (target, ...rest) => {
    if (target === file && left-- > 0) throw Object.assign(new Error(code), { code });
    return real(target, ...rest);
  };
  try { return run(); } finally { fs.readFileSync = real; }
}

test('a 500-row ledger that cannot be read is left alone, by the row writer and by the importer', () => {
  const file = path.join(DIR, 'locked.csv');
  const before = many(500);
  fs.writeFileSync(file, before);
  for (const code of ['EBUSY', 'EACCES', 'EPERM']) {
    holding(file, code, () => {
      assert.throws(() => ledger.upsertRow(file, row('new')), new RegExp('cannot read .*' + code + '.*left as it is'));
      // Any unreadable ledger stops the import, also one of another project: its sessions would come in twice.
      assert.throws(() => bandImport.addRows(DIR, new Map([['other', [row('s1')]]])), /cannot read/);
    });
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.ok(!fs.existsSync(path.join(DIR, 'other.csv')));
  }
  assert.deepEqual(fs.readdirSync(DIR), ['locked.csv'], 'no lock or temp file is left');
  // A short hold is waited out.
  holding(file, 'EBUSY', () => ledger.upsertRow(file, row('new')), 2);
  assert.equal(rowsIn(file).length, 501);
  fs.unlinkSync(file);
});

test('a real Windows lock fails the command and keeps every row', { skip: process.platform !== 'win32' }, async () => {
  const file = path.join(DIR, 'held.csv');
  const before = many(500);
  fs.writeFileSync(file, before);
  // Share=Write: others may write the file and not read it, which is what used to empty it.
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command',
    "$f=[IO.File]::Open($env:HELD,'Open','ReadWrite','Write'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()"], { env: { ...process.env, HELD: file } });
  try {
    await new Promise((done, fail) => { holder.stdout.once('data', done); holder.once('error', fail); });
    const ran = upsert(file, row('new'));
    assert.equal(ran.status, 1);
    assert.match(ran.stderr, /cannot read .*left as it is/);
  } finally {
    holder.stdin.end('\n');
    await new Promise((done) => holder.once('close', done));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.unlinkSync(file);
});

test('writers at the same time, sessions and importer, keep every row', async () => {
  const file = path.join(DIR, 'app.csv');
  fs.writeFileSync(file, many(50));
  const run = (args, input = '') => new Promise((done) => {
    const child = spawn(process.execPath, args, { env: box.env });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => done({ code, err }));
    child.stdin.end(input);
  });
  const importer = 'require(' + JSON.stringify(path.join(HOOKS, 'bandana-band-import.js')) + ').addRows(' + JSON.stringify(DIR) + ', new Map([["app", ' + JSON.stringify([row('imp1'), row('imp2')]) + ']]))';
  const done = await Promise.all([
    ...Array.from({ length: 6 }, (_, i) => run([SCRIPT, 'upsert', file], row('w' + i) + '\n')),
    run(['-e', importer]), run([SCRIPT, 'upsert', file], row('s3', '9.99') + '\n'),
  ]);
  assert.deepEqual(done.filter((r) => r.code !== 0), []);
  const rows = rowsIn(file);
  assert.equal(rows.length, 58);
  assert.equal(new Set(rows.map((r) => r.split(',')[0])).size, 58);
  assert.equal(rows.filter((r) => r.startsWith('s3______-1,')).join(), row('s3', '9.99'), 'a session has one row, its latest');
  fs.unlinkSync(file);
});

test('a lock left by a crash is taken over; a bad row or path is refused', () => {
  const file = path.join(DIR, 'app.csv');
  const lock = path.join(DIR, 'ledger.lock');
  fs.writeFileSync(lock, 'dead');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(lock, old, old);
  ledger.upsertRow(file, row('a'));
  assert.deepEqual(rowsIn(file), [row('a')]);
  assert.ok(!fs.existsSync(lock));
  for (const bad of ['', 'key,x', 'two\nlines,1']) assert.equal(upsert(file, bad).status, 1);
  assert.equal(upsert(path.join(DIR, 'x.txt'), row('a')).status, 1);
  assert.deepEqual(rowsIn(file), [row('a')]);
  fs.unlinkSync(file);
});

test('a session imported without a price gets its cost later, and nothing else of its row changes', () => {
  const file = path.join(DIR, 'app.csv');
  const band = row('live', '', 'full');
  fs.writeFileSync(file, full([row('old1', 'unpriced', 'import', '"a, ""b"""'), row('old2', '', 'import'), row('old3', '3.00', 'import'), band]));
  const ran = bandImport.addRows(DIR, new Map([['app', ['old1', 'old2', 'old3', 'live'].map((id) => row(id, '7.50', 'import'))]]));
  assert.deepEqual(ran, { added: 0, priced: 2 });
  assert.deepEqual(rowsIn(file), [row('old1', '7.50', 'import', '"a, ""b"""'), row('old2', '7.50', 'import'), row('old3', '3.00', 'import'), band]);
  fs.unlinkSync(file);
});

test('new models are priced as listed, and config.json can add or replace a price', () => {
  const use = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation: { ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 1e6 } };
  const cost = (model) => { const c = bandImport.replyCost(model, use); return c === null ? null : +c.toFixed(4); };
  assert.equal(cost('claude-opus-5-6'), 37.2);
  assert.equal(cost('claude-sonnet-5-6'), 18.6);
  assert.equal(cost('claude-fable-5-2'), 74.2);
  assert.equal(cost('claude-new-9'), null);
  const prices = { 'claude-new-9': [1, 1, 1, 1, 1], 'claude-opus-5-6[1m]': [2, 0, 0, 0, 0], 'claude-bad-1': [1, 2, 3], 'claude-bad-2': [1, 1, 1, 1, -1], 'claude-bad-3': 'free' };
  fs.writeFileSync(path.join(box.configDir, 'config.json'), JSON.stringify({ prices }));
  const script = 'const { replyCost } = require(' + JSON.stringify(path.join(HOOKS, 'bandana-band-import.js')) + '); const u = ' + JSON.stringify(use) +
    '; console.log(JSON.stringify(["claude-new-9-20270101", "claude-opus-5-6", "claude-sonnet-5-6", "claude-bad-1", "claude-bad-2", "claude-bad-3"].map((m) => { const c = replyCost(m, u); return c === null ? null : +c.toFixed(4); })))';
  const ran = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: box.env });
  assert.deepEqual(JSON.parse(ran.stdout), [5, 2, 18.6, null, null, null]);
});

test('an import started from the prompt leaves its result or its error in a log', async () => {
  const child = isolate();
  const log = path.join(child.env.XDG_CONFIG_HOME, 'bandana', 'band', 'import.log');
  const ran = spawnSync(process.execPath, [path.join(HOOKS, 'bandana-mode-tracker.js')], {
    env: child.env, encoding: 'utf8', input: JSON.stringify({ prompt: '/bandana band import', session_id: 's-1' }),
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /import\.log/);
  for (let i = 0; i < 100 && !(fs.existsSync(log) && fs.statSync(log).size); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(fs.readFileSync(log, 'utf8'), /bandana band import: 0 past sessions found/);
});
