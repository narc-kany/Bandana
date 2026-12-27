// bandana-guard: what it stops, the near misses it lets through, and that it fails open.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isolate, hook } = require('./helpers');

const box = isolate();
const { destructive, secretRead, judge } = require('../hooks/bandana-guard');
const { setMode, clearMode } = require('../hooks/bandana-runtime');

const temp = os.tmpdir().replace(/\\/g, '/');

test('destructive commands are recognised', () => {
  for (const command of ['rm -rf src', 'sudo rm -fr /var/lib/x', 'rm -r --force build', 'cd a && git reset --hard HEAD~1', 'git -C repo clean -fdx',
    'dd if=/dev/zero of=/dev/sda', 'Remove-Item -Recurse -Force .\\src', 'bash -c "rm -rf src"', 'cmd /c rmdir /s /q C:\\proj', 'rm -rf /tmp/../etc', 'rm -rf /tmp',
    'git restore .', 'git restore --staged --worktree .', 'git restore -SW .', 'git restore --source=HEAD~1 ./', 'git checkout -- .', 'git checkout .', 'git checkout HEAD -- .',
    'git -C repo checkout -- .', 'git checkout -f main', 'git push --force', 'git push -f origin main', 'git push -uf origin x', 'git push origin +main',
    'bash -lc "git push --force"', 'pwsh -c "git restore ."', 'sh -c "bash -c \\"rm -rf src\\""', 'ls | xargs -0 rm -rf']) {
    assert.ok(destructive(command), command);
  }
});

test('near misses pass', () => {
  for (const command of ['rm -rf /tmp/build', 'rm -rf "' + temp + '/x y"', 'rm -rf $TMPDIR/cache', 'rm file.txt', 'rm -r dir', 'git reset --soft HEAD~1',
    'git clean -nfd', 'echo "rm -rf /"', 'git commit -m "never git reset --hard"', "grep -r 'dd of=' docs",
    'git restore --staged .', 'git restore -S .', 'git restore src/a.js', 'git checkout main', 'git checkout -b fix', 'git checkout -- a.js', 'git push', 'git push -u origin fix',
    'git push --force-with-lease', 'git commit -m "git push --force"', 'cat <<EOF > notes.md\nrm -rf src\nEOF']) {
    assert.strictEqual(destructive(command), '', command);
  }
});

test('credential files are refused, examples and patterns are not', () => {
  for (const command of ['cat .env', 'cat config/.env.production', 'type C:\\Users\\a\\.ssh\\id_rsa', 'Get-Content secrets.json', 'grep KEY .env', 'sort < .npmrc', 'cp server.pem /tmp/',
    'bash -c "cat .env"', "sh -c 'cat .env'", 'bash -lc "cd app && cat .env.local"', 'pwsh -c "Get-Content .env"', 'powershell -NoProfile -Command "gc .env"', 'cmd /c type .env',
    'bash -c "sh -c \\"cat .env\\""', 'cat .env*', 'Select-String -Path .env -Pattern KEY', 'grep -e KEY .env', 'git show HEAD:.env', '$x = gc .env', 'cat .kube/config', 'cat app.jks']) {
    assert.ok(secretRead(command), command);
  }
  for (const command of ['cat .env.example', 'grep -r ".env" src', 'cat id_rsa.pub', 'echo "cat .env"', 'cat a.js > .env', 'ls -la .env',
    'bash -c "cat .env.example"', 'bash -c "echo .env"', 'cat src/credentials.ts', 'cat credentials-manager.js', 'grep -e .env README.md', 'git show HEAD:.env.example', 'cat *.js']) {
    assert.strictEqual(secretRead(command), '', command);
  }
});

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
const withMode = (mode, run) => {
  setMode(mode);
  try { return run(); } finally { clearMode(); }
};

test('on in full and ultra, off in lite; environment and config override', () => {
  withMode('full', () => assert.strictEqual(judge(bash('rm -rf src'))[0], 'ask'));
  withMode('ultra', () => assert.strictEqual(judge(bash('cat .env'))[0], 'deny'));
  withMode('lite', () => assert.strictEqual(judge(bash('rm -rf src')), null));
  process.env.BANDANA_GUARD_DESTRUCTIVE = '1';
  withMode('lite', () => assert.strictEqual(judge(bash('rm -rf src'))[0], 'ask'));
  delete process.env.BANDANA_GUARD_DESTRUCTIVE;
  fs.mkdirSync(box.configDir, { recursive: true });
  fs.writeFileSync(path.join(box.configDir, 'config.json'), '{"guards":{"destructive":false}}');
  withMode('full', () => assert.strictEqual(judge(bash('rm -rf src')), null));
  fs.unlinkSync(path.join(box.configDir, 'config.json'));
});

test('Grep cannot open a credential file, by path, by glob or by searching its folder', () => {
  const dir = path.join(box.project, 'grep');
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
  const put = (name) => fs.writeFileSync(path.join(dir, name), 'X=1\n');
  const search = (input, cwd = dir) => withMode('full', () => judge({ tool_name: 'Grep', cwd, tool_input: { pattern: 'X', ...input } }));
  const refused = (input) => { const verdict = search(input); assert.strictEqual(verdict?.[0], 'deny', JSON.stringify(input)); return verdict[1]; };
  for (const input of [{ path: '.env' }, { path: 'app/.env.local' }, { path: path.join(dir, '.env') }, { glob: '.env' }, { glob: '.env*' }, { glob: '**/.env' }, { glob: '*.js,{.env,.env.local}' },
    { glob: '.env.production' }, { glob: '*.pem' }]) refused(input);
  // Nothing secret here yet.
  for (const input of [{}, { path: 'app' }, { glob: '*.js' }, { glob: '.env.example' }, { glob: '.env.{sample,template}' }, { path: '.env.example' }, { glob: '!.env*' }, { path: 'credentials.ts' }]) {
    if (input.path) put(input.path.includes('.') ? input.path : 'app/a.js');
    assert.strictEqual(search(input), null, JSON.stringify(input));
  }
  // Outside a repository the folder's own .env is searched, and the refusal says how to go on.
  put('.env');
  const again = /glob: "([^"]+)"/.exec(refused({}))[1];
  assert.strictEqual(again, '!**/.env');
  assert.strictEqual(search({ glob: again }), null);
  assert.match(refused({ glob: '*' }), /glob: "\* !\*\*\/\.env"/);
  assert.strictEqual(search({ glob: '* !**/.env' }), null);
  for (const input of [{ glob: '*.js' }, { type: 'js' }, { path: 'app' }]) assert.strictEqual(search(input), null, JSON.stringify(input));
  // In a repository an ignored .env is skipped by Grep itself; one in a subfolder that is not ignored is found.
  const git = (...args) => assert.strictEqual(require('child_process').spawnSync('git', args, { cwd: dir }).status, 0);
  git('init', '-q');
  refused({});
  fs.writeFileSync(path.join(dir, '.gitignore'), '/.env\n');
  assert.strictEqual(search({}), null);
  refused({ glob: '.e*' });
  put('app/.env');
  assert.match(refused({}), /app\/\.env/);
  process.env.BANDANA_GUARD_SECRETS = '0';
  try { assert.strictEqual(search({ path: '.env' }), null); } finally { delete process.env.BANDANA_GUARD_SECRETS; }
  withMode('lite', () => assert.strictEqual(judge({ tool_name: 'Grep', cwd: dir, tool_input: { pattern: 'X', path: '.env' } }), null));
  const matcher = JSON.parse(fs.readFileSync(path.join(__dirname, '../hooks/claude-band.json'), 'utf8')).hooks.PreToolUse[0].matcher;
  assert.deepStrictEqual(matcher.split('|'), ['Bash', 'PowerShell', 'Read', 'Grep']);
});

test('a large file is refused once with its outline, then read', () => {
  const file = path.join(box.project, 'big.js');
  fs.writeFileSync(file, 'function first() {\n}\n' + '// filler\n'.repeat(600));
  const read = (extra) => ({ tool_name: 'Read', session_id: 's1', cwd: box.project, tool_input: { file_path: file, ...extra } });
  withMode('full', () => {
    assert.strictEqual(judge(read({ offset: 1, limit: 20 })), null);
    const [decision, reason] = judge(read());
    assert.strictEqual(decision, 'deny');
    assert.match(reason, /602 lines[\s\S]*big\.js:1-2 first\(\)/);
    assert.strictEqual(judge(read()), null);
    fs.writeFileSync(path.join(box.project, 'big.png'), 'x'.repeat(80000));
    assert.strictEqual(judge({ ...read(), tool_input: { file_path: path.join(box.project, 'big.png') } }), null);
  });
});

test('the hook speaks the PreToolUse shape, and bad input or a missing file lets the call through', () => {
  const env = { BANDANA_GUARD_SECRETS: '1', BANDANA_GUARD_READ: '1' };
  const out = JSON.parse(hook(box, 'bandana-guard.js', bash('cat .env'), { env }));
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(hook(box, 'bandana-guard.js', { tool_name: 'Read', tool_input: { file_path: path.join(box.project, 'gone.js') } }, { env }), '');
  assert.strictEqual(hook(box, 'bandana-guard.js', null, { env }), '');
});

test('commands inside others, and links, are looked through', (t) => withMode('full', () => {
  for (const command of ['echo "$(cat .env)"', 'echo $(cat .env)', 'echo `cat .env`', 'echo "x `cat .env`"', 'timeout 5 cat .env', 'timeout -s KILL 5s cat .env', 'sudo -u me cat .env', 'env -i cat .env',
    'nice -n 5 cat .env', 'find . -name .env -exec cat {} ;', 'grep --regexp=KEY .env', 'ForEach-Object { gc .env }', 'iex "gc .env"', 'sls KEY .env', 'Format-Hex .env', 'jq . secrets.json', 'diff .env a.txt']) {
    assert.strictEqual((judge(bash(command)) || [])[0], 'deny', command);
  }
  for (const command of ['timeout 5 rm -rf src', 'nice rm -rf src', 'sudo -u root rm -rf src', 'find . -name x -exec rm -rf {} +', '`rm -rf src`', 'echo "$(rm -rf src)"', 'if ($true) {Remove-Item -Recurse -Force src}']) {
    assert.ok(destructive(command), command);
  }
  for (const command of ["echo '$(cat .env)'", 'echo "\\$(cat .env)"', 'find . -name .env', 'find . -name "*.js" -exec cat {} +', 'timeout 5 npm test', 'env NODE_ENV=test node a.js', 'git show stash@{0}',
    'git commit -m "$(cat <<\'EOF\'\nstop cat .env and rm -rf src\nEOF\n)"', 'awk \'{ print $1 }\' a.txt', 'cat {a,b}.txt', 'jq .env package.json', 'sls .env README.md', 'find . -name x -exec rm {} ;']) {
    assert.strictEqual(judge(bash(command)), null, command);
  }
  const dir = fs.mkdtempSync(path.join(box.root, 'links-'));
  fs.writeFileSync(path.join(dir, '.env'), 'API_KEY=fake');
  fs.writeFileSync(path.join(dir, 'plain.txt'), 'x');
  try { fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'notes.txt')); } catch (e) { t.diagnostic('no link made: ' + e.code); return; }
  const at = (tool_name, tool_input) => (judge({ tool_name, tool_input, cwd: dir, session_id: 's' }) || ['allow'])[0];
  assert.deepStrictEqual([at('Read', { file_path: path.join(dir, 'notes.txt') }), at('Bash', { command: 'cat notes.txt' }), at('Grep', { pattern: 'x', path: 'notes.txt' })], ['deny', 'deny', 'deny']);
  assert.deepStrictEqual([at('Read', { file_path: path.join(dir, 'plain.txt') }), at('Bash', { command: 'cat plain.txt' })], ['allow', 'allow']);
}));
