const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { HOOKS, sandbox, node } = require('./helpers');

const MEM = JSON.stringify(path.join(HOOKS, 'bandana-mem.js'));
const config = (box, value) => {
  fs.mkdirSync(box.configDir, { recursive: true });
  fs.writeFileSync(path.join(box.configDir, 'config.json'), JSON.stringify(value));
};
// Runs memory commands in a child; `stub` is what requiring node:sqlite throws.
function run(box, commands, stub) {
  const script = (stub ? 'const M = require("module"); const load = M._load; M._load = function (r, ...a) { if (r === "node:sqlite") { const e = new Error(' +
    JSON.stringify(stub.message) + '); e.code = ' + JSON.stringify(stub.code) + '; throw e; } return load.call(this, r, ...a); };' : '') +
    'const mem = require(' + MEM + '); for (const [name, args] of ' + JSON.stringify(commands) + ') console.log(mem.runMemCommand({ name, args }));';
  const result = node(box, ['-e', script]);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
const memFiles = (box) => { try { return fs.readdirSync(path.join(box.configDir, 'mem')); } catch (e) { return []; } };

const sqlite = (() => { try { require('node:sqlite'); return true; } catch (e) { return false; } })();

test('JSONL is the default even where SQLite exists', () => {
  const box = sandbox();
  run(box, [['remember', 'a note']]);
  assert.ok(memFiles(box).some((f) => f.endsWith('.jsonl')));
  assert.ok(!memFiles(box).some((f) => f.endsWith('.db')));
});

test('asking for SQLite where it is missing falls back and says so', () => {
  const box = sandbox();
  config(box, { mem: { backend: 'sqlite' } });
  const out = run(box, [['remember', 'a note'], ['status', '']], { code: 'ERR_UNKNOWN_BUILTIN_MODULE', message: 'No such built-in module: node:sqlite' });
  assert.match(out, /saved as #1/);
  assert.match(out, /not available here, so the JSONL store is used/);
});

test('a locked or broken SQLite store is reported, not replaced by a second store', () => {
  const box = sandbox();
  config(box, { mem: { backend: 'sqlite' } });
  const out = run(box, [['remember', 'a note']], { code: 'ERR_SQLITE_ERROR', message: 'database is locked' });
  assert.match(out, /could not be used \(.*database is locked.*\)\. Nothing changed/);
  assert.ok(!memFiles(box).some((f) => f.endsWith('.jsonl')));
});

test('status creates no database when SQLite is chosen but holds nothing yet', { skip: !sqlite }, () => {
  const box = sandbox();
  run(box, [['remember', 'a JSONL note']]);
  config(box, { mem: { backend: 'sqlite' } });
  const before = memFiles(box);
  assert.match(run(box, [['status', '']]), /backend: sqlite[\s\S]*skipped lines: 0/);
  assert.deepEqual(memFiles(box), before);
});

test('a corrupt database file is reported and left byte for byte', { skip: !sqlite }, () => {
  const box = sandbox();
  config(box, { mem: { backend: 'sqlite' } });
  run(box, [['remember', 'first']]);
  const db = path.join(box.configDir, 'mem', memFiles(box).find((f) => f.endsWith('.db')));
  const garbage = Buffer.from('this is not a database'.repeat(400));
  fs.writeFileSync(db, garbage);
  assert.match(run(box, [['remember', 'second']]), /could not be used[\s\S]*Nothing changed/);
  assert.ok(fs.readFileSync(db).equals(garbage));
  assert.ok(!memFiles(box).some((f) => f.endsWith('.jsonl')));
});

test('old SQLite notes are announced, migrated once, redacted, and the .db is kept', { skip: !sqlite }, () => {
  const box = sandbox();
  config(box, { mem: { backend: 'sqlite' } });
  run(box, [['remember', 'the pool wrapper lives in db.js'], ['remember', 'second note'], ['supersede', '1 the pool wrapper moved to pool.js']]);
  const db = path.join(box.configDir, 'mem', memFiles(box).find((f) => f.endsWith('.db')));
  // A secret an older version let through.
  const seed = 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]);' +
    'db.prepare("INSERT INTO nodes(type, label, metadata, created_at) VALUES (\'memory\', \'DB_PASSWORD=hunter2secret\', \'{}\', 5)").run(); db.close();';
  assert.equal(node(box, ['-e', seed, db]).status, 0);
  config(box, {});

  assert.match(run(box, [['status', '']]), /migrate-sqlite/);
  const first = run(box, [['migrate-sqlite', '']]);
  assert.match(first, /migrated [1-9]\d* notes/);
  assert.ok(fs.existsSync(db), 'the .db is never deleted');
  const after = run(box, [['recall', 'pool wrapper'], ['list', ''], ['status', '']]);
  assert.match(after, /moved to pool\.js/);
  assert.ok(!after.includes('hunter2secret'));
  assert.ok(!after.includes('migrate-sqlite'), 'no more notice');
  const log = path.join(box.configDir, 'mem', memFiles(box).find((f) => f.endsWith('.jsonl')));
  assert.ok(!fs.readFileSync(log, 'utf8').includes('hunter2secret'));
  assert.match(run(box, [['migrate-sqlite', db.replace(/\\/g, '/')]]), /migrated 0 notes/);
});

test('migrate-sqlite without node:sqlite changes nothing and says why', () => {
  const box = sandbox();
  const file = path.join(box.project, 'old.db');
  fs.writeFileSync(file, 'not a database');
  const out = run(box, [['migrate-sqlite', 'old.db']], { code: 'ERR_UNKNOWN_BUILTIN_MODULE', message: 'No such built-in module: node:sqlite' });
  assert.match(out, /could not read .*old\.db .*Nothing changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'not a database');
});
