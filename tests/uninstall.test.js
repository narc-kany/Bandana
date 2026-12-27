// The uninstaller, run only against a made-up home in the temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { CSV_HEADER } = require('../hooks/bandana-ledger');
const SCRIPT = path.join(__dirname, '..', 'scripts', 'uninstall.js');
const TEMP = fs.realpathSync(os.tmpdir());

// Every variable that decides a folder is set, so nothing can resolve to the real home.
function home(t, { xdg = false } = {}) {
  const root = fs.mkdtempSync(path.join(TEMP, 'bandana-uninstall-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^(GIT_|BANDANA_|CLAUDE|XDG_|QODER|CODEBUDDY|CURSOR|COPILOT|PLUGIN_DATA)/i.test(key)) env[key] = value;
  Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: path.join(root, 'AppData', 'Roaming'), CLAUDE_CONFIG_DIR: path.join(root, '.claude'),
    QODER_CONFIG_DIR: path.join(root, '.qoder'), CODEBUDDY_CONFIG_DIR: path.join(root, '.codebuddy') });
  if (xdg) env.XDG_CONFIG_HOME = path.join(root, 'xdg');
  const shared = path.join(xdg ? env.XDG_CONFIG_HOME : path.join(root, '.config'), 'bandana');
  const config = !xdg && process.platform === 'win32' ? path.join(env.APPDATA, 'bandana') : shared;
  const put = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  const box = {
    root, env, config, band: path.join(shared, 'band'), claude: env.CLAUDE_CONFIG_DIR, put,
    run(...args) {
      // The targets are checked before anything may be deleted.
      const dry = spawnSync(process.execPath, ['-e', 'const p=require(process.argv[1]).plan({purge:true});console.log(JSON.stringify([...p.remove,...p.folders,p.settings].filter(Boolean)))', SCRIPT], { env, encoding: 'utf8' });
      for (const file of JSON.parse(dry.stdout)) assert.ok(path.resolve(file).startsWith(root + path.sep), 'outside the test home: ' + file);
      return spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    },
  };
  return box;
}

function furnish(box) {
  const command = process.platform === 'win32' ? `powershell -ExecutionPolicy Bypass -File "${path.join(box.claude, 'bandana-statusline.ps1')}"` : `bash "${path.join(box.claude, 'bandana-statusline.sh')}"`;
  return {
    made: [
      box.put(path.join(box.config, 'cache', 'map.json')), box.put(path.join(box.config, 'shrink-cache', 'a.txt')), box.put(path.join(box.config, 'guard', 's.json')),
      box.put(path.join(box.band, 'board.html')), box.put(path.join(box.band, 'state.json'), '{}'),
      box.put(path.join(box.claude, '.bandana-active'), 'full'), box.put(path.join(box.claude, 'bandana-modes', 'abc'), 'full'),
      box.put(path.join(box.claude, process.platform === 'win32' ? 'bandana-statusline.ps1' : 'bandana-statusline.sh')),
      box.put(path.join(box.root, '.cursor', '.bandana-active'), 'full'),
    ],
    data: [
      box.put(path.join(box.config, 'mem', 'p.jsonl')), box.put(path.join(box.config, 'groundhog', 'p.jsonl')), box.put(path.join(box.config, 'invoices', 'i.json')),
      box.put(path.join(box.config, 'config.json'), '{}'), box.put(path.join(box.band, 'app.csv'), CSV_HEADER + '\n'), box.put(path.join(box.band, 'sessions', 's.json')),
    ],
    theirs: [
      box.put(path.join(box.config, 'my-notes.txt')), box.put(path.join(box.band, 'budget.csv'), 'month,spend\n1,2\n'),
      box.put(path.join(box.claude, 'CLAUDE.md')), box.put(path.join(box.claude, 'projects', 'p', 's.jsonl')),
    ],
    settings: box.put(path.join(box.claude, 'settings.json'), JSON.stringify({ model: 'opus', statusLine: { type: 'command', command }, hooks: { Stop: [] } })),
  };
}
const there = (files) => files.filter((f) => fs.existsSync(f));

for (const xdg of [false, true]) test('uninstall: a dry run removes nothing, --confirm keeps the data, --purge takes it' + (xdg ? ' (XDG)' : ''), (t) => {
  const box = home(t, { xdg });
  const f = furnish(box);
  const every = [...f.made, ...f.data, ...f.theirs];

  for (const args of [[], ['--purge']]) {
    const dry = box.run(...args);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Dry run, nothing removed/);
    assert.deepEqual(there(every), every);
    assert.ok(JSON.parse(fs.readFileSync(f.settings, 'utf8')).statusLine);
  }
  const plain = box.run('--confirm');
  assert.equal(plain.status, 0, plain.stderr);
  assert.deepEqual(there(f.made), []);
  assert.deepEqual(there([...f.data, ...f.theirs]), [...f.data, ...f.theirs]);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.settings, 'utf8')), { model: 'opus', hooks: { Stop: [] } });

  const purge = box.run('--purge', '--confirm');
  assert.equal(purge.status, 0, purge.stderr);
  assert.deepEqual(there(f.data), []);
  assert.deepEqual(there(f.theirs), f.theirs);
  for (const file of f.theirs.slice(0, 2)) fs.unlinkSync(file);
  assert.equal(box.run('--purge', '--confirm').status, 0);
  assert.equal(fs.existsSync(box.band), false);
  assert.equal(fs.existsSync(box.config), false);
  assert.equal(box.run('--purge', '--confirm').status, 0, 'nothing left is fine');
});

test('uninstall: a status line that runs something else too, or settings it cannot read, are left with the script', (t) => {
  for (const text of [JSON.stringify({ statusLine: { command: 'my-line; bash "/h/.claude/bandana-statusline.sh"' } }), '{ "statusLine": broken']) {
    const box = home(t);
    const script = box.put(path.join(box.claude, 'bandana-statusline.sh'));
    const settings = box.put(path.join(box.claude, 'settings.json'), text);
    const ran = box.run('--purge', '--confirm');
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(fs.readFileSync(settings, 'utf8'), text);
    assert.ok(fs.existsSync(script));
    assert.match(ran.stdout, /by hand/);
  }
});

test('uninstall: a link goes, what it points at stays', (t) => {
  const box = home(t);
  const outside = box.put(path.join(box.root, 'elsewhere', 'keep.txt'));
  fs.mkdirSync(path.join(box.config, 'cache'), { recursive: true });
  fs.symlinkSync(path.dirname(outside), path.join(box.config, 'mem'), 'junction');
  fs.symlinkSync(path.dirname(outside), path.join(box.config, 'cache', 'inner'), 'junction');
  assert.equal(box.run('--purge', '--confirm').status, 0);
  assert.equal(fs.existsSync(box.config), false);
  assert.ok(fs.existsSync(outside));
});

test('uninstall: a Bandana folder that is itself a link is left alone', (t) => {
  const box = home(t);
  const outside = box.put(path.join(box.root, 'dotfiles', 'mem', 'p.jsonl'));
  fs.mkdirSync(path.dirname(box.config), { recursive: true });
  fs.symlinkSync(path.join(box.root, 'dotfiles'), box.config, 'junction');
  const ran = box.run('--purge', '--confirm');
  assert.equal(ran.status, 0, ran.stderr);
  assert.ok(fs.existsSync(outside));
  assert.match(ran.stdout, /it is a link/);
});

test('uninstall: --purge drops the checkpoint refs from the repository and leaves its files', (t) => {
  const box = home(t);
  const repo = path.join(box.root, 'work');
  const file = box.put(path.join(repo, 'a.txt'), 'one\n');
  const git = (...args) => spawnSync('git', args, { cwd: repo, env: box.env, encoding: 'utf8' }).stdout;
  git('init', '-q');
  const made = spawnSync(process.execPath, ['-e', 'require(process.argv[1]).createCheckpoint({root:process.argv[2],sessionId:"s-1234",label:"x",screenshot:false})', path.join(__dirname, '..', 'hooks', 'bandana-checkpoints.js'), repo], { env: box.env, encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  assert.match(git('for-each-ref'), /refs\/bandana\/checkpoints/);
  assert.equal(box.run('--confirm').status, 0);
  assert.match(git('for-each-ref'), /refs\/bandana\/checkpoints/);
  const ran = box.run('--purge', '--confirm');
  assert.equal(ran.status, 0, ran.stderr);
  assert.doesNotMatch(git('for-each-ref'), /refs\/bandana/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'one\n');
  assert.deepEqual([box.band, box.config].filter((dir) => fs.existsSync(dir)), []);
});

test('uninstall: an unknown option stops it', (t) => {
  const box = home(t);
  const f = furnish(box);
  const ran = box.run('--confirm', '--force');
  assert.equal(ran.status, 2);
  assert.deepEqual(there(f.made), f.made);
});
