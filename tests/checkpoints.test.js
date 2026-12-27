// Checkpoints and rollback: temp git repos and plain folders only, never the user's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { HOOKS, isolate, node } = require('./helpers');

const box = isolate({ BANDANA_CHECKPOINT_SCREENSHOT: '0' });
const cp = require(path.join(HOOKS, 'bandana-checkpoints.js'));
const SCRIPT = path.join(HOOKS, 'bandana-checkpoints.js');
const SECRET = 'sk-abcdefghijklmnopqrstuvwx';
const SESSION = 'sess-cp';

let count = 0;
const folder = () => {
  const dir = path.join(box.root, 'p' + ++count);
  fs.mkdirSync(dir);
  return dir;
};
const put = (dir, name, data) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');
const has = (dir, name) => fs.existsSync(path.join(dir, name));
const run = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, encoding: 'utf8' });
const repo = ({ commit = true } = {}) => {
  const dir = folder();
  run(dir, 'init', '-q');
  run(dir, 'config', 'core.autocrlf', 'true'); // Windows' usual setting: bytes must still round-trip
  put(dir, '.gitignore', '.env\nignored/\n');
  put(dir, 'a.sh', 'one\ntwo\n');
  put(dir, 'src/b.txt', 'bee\n');
  if (commit) {
    run(dir, 'add', '-A');
    run(dir, 'commit', '-qm', 'start');
  }
  return dir;
};
const take = (dir, more) => cp.createCheckpoint({ root: dir, sessionId: SESSION, ...more });

test('a git checkpoint leaves HEAD, the index, status and history alone', () => {
  const dir = repo();
  put(dir, 'staged.txt', 'staged\n');
  run(dir, 'add', 'staged.txt');
  put(dir, 'src/b.txt', 'changed\n');
  put(dir, '.env', 'API_KEY=' + SECRET + '\n');
  const state = () => [run(dir, 'rev-parse', 'HEAD'), run(dir, 'status', '--porcelain'), run(dir, 'ls-files', '-s'), run(dir, 'log', '--all', '--oneline')];
  const before = state();
  const meta = take(dir, { label: 'first password=hunter2secret' });
  assert.deepEqual(state(), before);
  assert.equal(meta.backend, 'git-tree');
  assert.equal(meta.kind, 'manual');
  assert.ok(!meta.label.includes('hunter2secret'));
  assert.ok(run(dir, 'for-each-ref', '--format=%(refname)', 'refs/bandana').includes(meta.id));
  const held = run(dir, 'ls-tree', '-r', '--name-only', meta.tree);
  assert.ok(held.includes('staged.txt') && !held.includes('.env'));
  assert.ok(path.relative(dir, cp.find(meta.id).dir).startsWith('..'), 'stored outside the project');
});

test('rollback restores, removes new files, keeps ignored ones and can be undone exactly', () => {
  const dir = repo();
  put(dir, '.env', 'KEY=1\n');
  put(dir, 'ignored/cache.bin', 'x');
  const meta = take(dir);
  put(dir, 'a.sh', 'rewritten\r\n');
  fs.unlinkSync(path.join(dir, 'src/b.txt'));
  put(dir, 'new/deep/file.txt', 'new\n');
  put(dir, '.env', 'KEY=2\n');
  const head = run(dir, 'rev-parse', 'HEAD');

  const plan = cp.rollbackPreview(meta.id);
  assert.deepEqual([plan.write, plan.remove], [['a.sh', 'src/b.txt'], ['new/deep/file.txt']]);
  const result = cp.rollbackTo(meta.id);
  assert.deepEqual(result.skipped, []);
  assert.equal(read(dir, 'a.sh'), 'one\ntwo\n', 'no CRLF conversion');
  assert.equal(read(dir, 'src/b.txt'), 'bee\n');
  assert.ok(!has(dir, 'new'), 'the emptied folders go too');
  assert.equal(read(dir, '.env'), 'KEY=2\n');
  assert.equal(read(dir, 'ignored/cache.bin'), 'x');
  assert.equal(run(dir, 'rev-parse', 'HEAD'), head);
  assert.equal(cp.find(result.backup).meta.kind, 'auto-pre-rollback');

  cp.rollbackTo(result.backup);
  assert.equal(read(dir, 'a.sh'), 'rewritten\r\n');
  assert.equal(read(dir, 'new/deep/file.txt'), 'new\n');
  assert.ok(!has(dir, 'src/b.txt'));
});

test('a repo with no commits works', () => {
  const dir = repo({ commit: false });
  const meta = take(dir);
  put(dir, 'a.sh', 'changed\n');
  cp.rollbackTo(meta.id);
  assert.equal(read(dir, 'a.sh'), 'one\ntwo\n');
  assert.equal(meta.headSha, null);
});

test('rollback never overwrites or deletes what the backup does not hold', () => {
  const dir = repo();
  put(dir, 'notes.txt', 'old notes\n');
  put(dir, 'ignored/keep.txt', 'mine\n');
  const meta = take(dir);
  // notes.txt is ignored now, so a backup cannot hold it; keep.txt is no longer ignored.
  put(dir, '.gitignore', '.env\nnotes.txt\n');
  put(dir, 'notes.txt', 'irreplaceable\n');
  const result = cp.rollbackTo(meta.id);
  assert.equal(read(dir, 'notes.txt'), 'irreplaceable\n');
  assert.equal(read(dir, 'ignored/keep.txt'), 'mine\n', 'ignored at checkpoint time, so never removed');
  assert.deepEqual(result.skipped.map((s) => s.path), ['notes.txt']);
});

test('a failed backup leaves every file as it was', () => {
  const dir = repo();
  const meta = take(dir);
  put(dir, 'a.sh', 'keep me\n');
  const lock = path.join(dir, '.git', 'index');
  const index = fs.readFileSync(lock);
  fs.writeFileSync(lock, 'not an index');
  assert.throws(() => cp.rollbackTo(meta.id));
  fs.writeFileSync(lock, index);
  assert.equal(read(dir, 'a.sh'), 'keep me\n');
});

test('a folder without git copies files, skips the heavy ones and restores', () => {
  const dir = folder();
  put(dir, 'a.txt', 'one\n');
  put(dir, 'grows.txt', 'small\n');
  put(dir, 'node_modules/m/index.js', 'dependency');
  put(dir, 'big.bin', Buffer.alloc(5 * 1024 * 1024 + 1, 1));
  const meta = take(dir);
  assert.equal(meta.backend, 'file-copy');
  const files = path.join(cp.find(meta.id).dir, 'files');
  assert.deepEqual(fs.readdirSync(files).sort(), ['a.txt', 'grows.txt']);

  put(dir, 'a.txt', 'two\n');
  put(dir, 'extra.txt', 'new\n');
  const grown = Buffer.alloc(5 * 1024 * 1024 + 1, 2);
  put(dir, 'grows.txt', grown); // too large for the backup now
  const result = cp.rollbackTo(meta.id);
  assert.equal(read(dir, 'a.txt'), 'one\n');
  assert.ok(!has(dir, 'extra.txt'));
  assert.ok(fs.readFileSync(path.join(dir, 'grows.txt')).equals(grown));
  assert.deepEqual(result.skipped.map((s) => s.path), ['grows.txt']);
  assert.equal(read(dir, 'node_modules/m/index.js'), 'dependency');
});

test('a session started in a subfolder covers the whole repo', () => {
  const dir = repo();
  const meta = cp.createCheckpoint({ root: path.join(dir, 'src'), sessionId: SESSION });
  assert.equal(fs.realpathSync.native(meta.rootPath), fs.realpathSync.native(dir));
});

test('a screenshot that cannot be taken never fails the checkpoint', (t) => {
  process.env.BANDANA_CHECKPOINT_SCREENSHOT = '1';
  t.after(() => { process.env.BANDANA_CHECKPOINT_SCREENSHOT = '0'; });
  const dir = repo();
  const missing = () => ({ error: Object.assign(new Error('no'), { code: 'ENOENT' }) });
  const meta = take(dir, { screenshot: true, capture: { platform: 'darwin', run: missing } });
  assert.deepEqual(meta.screenshot, { captured: false, file: null, reason: 'no screenshot tool' });
  const thrown = take(dir, { screenshot: true, capture: { platform: 'win32', run: () => { throw new Error('boom'); } } });
  assert.equal(thrown.screenshot.captured, false);
  const slow = () => ({ error: Object.assign(new Error('t'), { code: 'ETIMEDOUT' }) });
  assert.equal(take(dir, { screenshot: true, capture: { platform: 'win32', run: slow } }).screenshot.reason, 'timed out');
  const shoot = (command, args, options) => { fs.writeFileSync(options.env.BANDANA_SHOT, 'png'); return { status: 0 }; };
  const taken = take(dir, { screenshot: true, capture: { platform: 'win32', run: shoot } });
  assert.equal(taken.screenshot.captured, true);
  const file = cp.screenshotPath(taken.id);
  assert.ok(file);
  cp.deleteCheckpoint(taken.id);
  assert.ok(!fs.existsSync(file));
});

test('diffs mask secrets and flag binary, added and deleted files', () => {
  const dir = repo();
  const key = '-----BEGIN PRIVATE KEY-----\n' + Array.from({ length: 12 }, (_, i) => 'MIIEkeybody' + i).join('\n') + '\n-----END PRIVATE KEY-----\n';
  put(dir, 'key.txt', key);
  const first = take(dir);
  put(dir, 'config.js', 'const password = "hunter2secret"\nconst t = "' + SECRET + '"\n');
  put(dir, 'key.txt', key.replace('MIIEkeybody9', 'MIIEnewbody9'));
  put(dir, 'logo.bin', Buffer.from([0, 1, 2, 0]));
  fs.unlinkSync(path.join(dir, 'src/b.txt'));

  for (const target of ['working', take(dir).id]) {
    const diff = cp.diffCheckpoint(first.id, target);
    const by = Object.fromEntries(diff.files.map((f) => [f.path, f]));
    assert.deepEqual([by['config.js'].status, by['src/b.txt'].status, by['logo.bin'].binary], ['added', 'deleted', true]);
    const exported = cp.exportPatch(first.id, target);
    const text = JSON.stringify(diff) + exported.patch;
    for (const secret of ['hunter2secret', SECRET, 'MIIEkeybody', 'MIIEnewbody']) assert.ok(!text.includes(secret), secret);
    assert.ok(diff.masked > 0 && exported.masked > 0);
  }
  assert.ok(cp.exportPatch(first.id, 'working', { raw: true }).patch.includes('hunter2secret'));
});

test('an exported patch applies with git, and viewing a diff stores nothing', () => {
  const dir = repo();
  const meta = take(dir);
  put(dir, 'a.sh', 'one\ninserted\ntwo');
  put(dir, 'with space.txt', 'hello\n');
  fs.unlinkSync(path.join(dir, 'src/b.txt'));
  const objects = () => run(dir, 'count-objects');
  const before = objects();
  const { patch, masked } = cp.exportPatch(meta.id);
  assert.equal(objects(), before);
  assert.equal(masked, 0);
  cp.rollbackTo(meta.id);
  const file = path.join(box.root, 'change.patch');
  fs.writeFileSync(file, patch);
  run(dir, '-c', 'core.autocrlf=false', 'apply', file);
  assert.equal(read(dir, 'a.sh'), 'one\ninserted\ntwo');
  assert.equal(read(dir, 'with space.txt'), 'hello\n');
  assert.ok(!has(dir, 'src/b.txt'));
});

test('one file restores; traversal and links out of the project are refused', () => {
  const dir = repo();
  const outside = folder();
  put(outside, 'victim.txt', 'safe\n');
  const meta = take(dir);
  put(dir, 'a.sh', 'changed\n');
  put(dir, 'src/b.txt', 'also changed\n');
  cp.restoreFile(meta.id, 'a.sh');
  assert.equal(read(dir, 'a.sh'), 'one\ntwo\n');
  assert.equal(read(dir, 'src/b.txt'), 'also changed\n');
  for (const bad of ['../victim.txt', 'src/../../x', path.join(outside, 'victim.txt'), '.git/config', '']) {
    assert.throws(() => cp.restoreFile(meta.id, bad), /unsafe path/, bad);
  }
  // src is swapped for a link that leads outside: nothing is written through it.
  fs.rmSync(path.join(dir, 'src'), { recursive: true });
  fs.symlinkSync(outside, path.join(dir, 'src'), 'junction');
  assert.throws(() => cp.restoreFile(meta.id, 'src/b.txt'), /unsafe path/);
  cp.rollbackTo(meta.id);
  assert.ok(!has(outside, 'b.txt'));
  assert.equal(read(outside, 'victim.txt'), 'safe\n');
  assert.throws(() => cp.find('../..'), /not a checkpoint id/);
});

test('label, note, pin, delete and the retention cap', () => {
  const dir = repo();
  fs.mkdirSync(box.configDir, { recursive: true });
  fs.writeFileSync(path.join(box.configDir, 'config.json'), JSON.stringify({ checkpoints: { keep: 3 } }));
  const first = take(dir);
  cp.updateCheckpoint(first.id, { label: 'named', note: 'token=' + SECRET, pinned: true });
  assert.deepEqual([cp.find(first.shortId).meta.label, cp.find(first.id).meta.pinned], ['named', true]);
  assert.ok(!cp.find(first.id).meta.note.includes(SECRET));
  const rest = [1, 2, 3, 4, 5].map(() => take(dir));
  const left = cp.listCheckpoints({ root: dir }).map((m) => m.id);
  assert.deepEqual(left, [...rest.slice(-3).map((m) => m.id).reverse(), first.id]);
  assert.ok(!run(dir, 'for-each-ref', 'refs/bandana').includes(rest[0].id));
  cp.deleteCheckpoint(first.id);
  assert.ok(!run(dir, 'for-each-ref', 'refs/bandana').includes(first.id));
  const band = path.join(box.env.XDG_CONFIG_HOME, 'bandana', 'band', 'checkpoints', SESSION + '.json');
  const summary = JSON.parse(fs.readFileSync(band, 'utf8'));
  assert.equal(summary.last.id, rest[4].id);
  fs.unlinkSync(path.join(box.configDir, 'config.json'));
});

test('the command line creates and rolls back through a detached worker', () => {
  const dir = repo();
  const cli = (...args) => {
    const ran = node(box, [SCRIPT, ...args], { env: { BANDANA_CHECKPOINT_SCREENSHOT: '0' } });
    return { status: ran.status, ...JSON.parse(ran.stdout) };
  };
  const made = cli('create', '--root', dir, '--session', SESSION, '--background');
  assert.equal(made.ok, true);
  put(dir, 'a.sh', 'changed\n');
  assert.equal(cli('rollback', '--id', made.id, '--background').ok, true);
  assert.equal(read(dir, 'a.sh'), 'one\ntwo\n');
  assert.equal(cli('rollback', '--id', 'nope-nope', '--background').status, 1);
});

test('a project that holds the home or bandana data is refused', () => {
  for (const dir of [box.root, box.env.XDG_CONFIG_HOME, box.env.HOME]) {
    assert.throws(() => take(dir), /not taken of/, dir);
  }
});

test('files and folders that swapped places are put back', () => {
  const dir = repo();
  put(dir, 'thing', 'a file\n');
  put(dir, 'other/inside.txt', 'in a folder\n');
  const meta = take(dir);
  fs.unlinkSync(path.join(dir, 'thing'));
  put(dir, 'thing/now.txt', 'a folder now\n');
  fs.rmSync(path.join(dir, 'other'), { recursive: true });
  put(dir, 'other', 'a file now\n');
  assert.deepEqual(cp.rollbackTo(meta.id).skipped, []);
  assert.equal(read(dir, 'thing'), 'a file\n');
  assert.equal(read(dir, 'other/inside.txt'), 'in a folder\n');
});

test('a file edited after the backup was taken is left alone and reported', (t) => {
  const dir = repo();
  put(dir, 'extra.txt', 'x\n');
  const meta = take(dir);
  put(dir, 'a.sh', 'changed\n');
  put(dir, 'late.txt', 'new\n');
  // Stands in for an agent still typing: the edit lands right after the backup.
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    rename(from, to);
    if (path.basename(to).startsWith('cp-')) {
      put(dir, 'a.sh', 'typed meanwhile\n');
      put(dir, 'late.txt', 'typed meanwhile\n');
    }
  });
  const result = cp.rollbackTo(meta.id);
  assert.equal(read(dir, 'a.sh'), 'typed meanwhile\n');
  assert.equal(read(dir, 'late.txt'), 'typed meanwhile\n');
  assert.deepEqual(result.skipped.map((s) => s.path).sort(), ['a.sh', 'late.txt']);
});

test('many files restore through batched reads, and kept files are named', () => {
  const dir = repo();
  for (let i = 0; i < 620; i++) put(dir, 'many/f' + i + '.txt', 'v1 ' + i + '\n');
  put(dir, 'ignored/later.txt', 'was ignored\n');
  const meta = take(dir);
  for (let i = 0; i < 620; i++) put(dir, 'many/f' + i + '.txt', 'v2 ' + i + '\n');
  put(dir, '.gitignore', '.env\n');
  const plan = cp.rollbackPreview(meta.id);
  assert.deepEqual(plan.kept, ['ignored/later.txt']);
  const result = cp.rollbackTo(meta.id);
  assert.deepEqual(result.kept, ['ignored/later.txt']);
  assert.equal(read(dir, 'many/f619.txt'), 'v1 619\n');
  assert.equal(result.written.length, 621);
});

test('--kind takes only the automatic kinds the Git panel uses, anything else is manual', () => {
  const dir = repo();
  for (const [asked, kept] of [['auto-pre-git-pull', 'auto-pre-git-pull'], ['auto-pre-git-discard', 'auto-pre-git-discard'], ['auto-pre-conflict-resolve', 'auto-pre-conflict-resolve'], ['<script>', 'manual']]) {
    put(dir, 'k.txt', asked + '\n');
    const ran = execFileSync(process.execPath, [path.join(HOOKS, 'bandana-checkpoints.js'), 'create', '--root', dir, '--session', SESSION, '--kind', asked, '--label', asked, '--no-screenshot'], { encoding: 'utf8' });
    const short = JSON.parse(ran.trim().split('\n').pop()).shortId;
    assert.equal(cp.listCheckpoints({ root: dir }).find((m) => m.shortId === short).kind, kept, asked);
  }
});
