// Programs come from PATH and never from a repository, and one list says which files hold credentials.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { HOOKS, band, isolate, node } = require('./helpers');

const box = isolate();
const { which, resolveGitBin } = require('../hooks/bandana-which');
const { EXAMPLES, SECRET_GLOBS, isSecretFile } = require('../hooks/bandana-secret-files');

const WINDOWS = process.platform === 'win32';
const realPath = process.env.PATH || process.env.Path;
const withPath = (value, run) => {
  const had = process.env.PATH;
  process.env.PATH = value;
  try { return run(); } finally { process.env.PATH = had ?? realPath; }
};

// A cloned repository that brings its own git. On Windows git.exe is Node itself under that name.
function planted() {
  const repo = fs.mkdtempSync(path.join(box.root, 'planted-'));
  for (const name of ['git', 'git.exe', 'git.cmd', 'git.bat']) {
    if (name.endsWith('.exe')) fs.copyFileSync(process.execPath, path.join(repo, name));
    else fs.writeFileSync(path.join(repo, name), WINDOWS ? '@echo ran> "%~dp0ran.txt"\r\n' : '#!/bin/sh\necho ran > "' + repo + '/ran.txt"\n', { mode: 0o755 });
  }
  return repo;
}

test('git planted in a repository is never found, however PATH points at it', () => {
  const repo = planted();
  const real = resolveGitBin(repo);
  assert.ok(path.isAbsolute(real) && !real.startsWith(repo));
  const was = process.cwd();
  process.chdir(repo);
  try {
    for (const bad of ['', '.', './', 'bin', '""', repo, repo + path.sep, ...(WINDOWS ? [repo.toUpperCase(), '"' + repo + '"'] : [])]) {
      withPath(bad, () => {
        assert.equal(which('git', repo), null, JSON.stringify(bad));
        assert.throws(() => resolveGitBin(repo), { code: 'ENOENT' });
      });
      withPath([bad, realPath].join(path.delimiter), () => assert.equal(which('git', repo), real, JSON.stringify(bad)));
    }
  } finally { process.chdir(was); }
  // The repository is skipped when it is not the working folder too.
  withPath(repo, () => assert.equal(which('git', repo), null));
  // On Windows a .cmd or .bat is not a program to start without a shell.
  if (WINDOWS) {
    fs.unlinkSync(path.join(repo, 'git.exe'));
    withPath(repo, () => assert.equal(which('git'), null));
  }
});

test('the hooks run in a repository with a planted git and leave it unrun', () => {
  const repo = planted();
  assert.equal(spawnSync(resolveGitBin(), ['init', '-q'], { cwd: repo }).status, 0);
  fs.writeFileSync(path.join(repo, 'a.js'), 'export function alpha() {} // tradeoff: x\n');
  // Without this variable, set by Claude Code for its hooks, Windows does look in the working folder.
  const env = { ...box.env, PATH: ['.', '', repo, realPath].join(path.delimiter), CLAUDE_PROJECT_DIR: repo };
  delete env.NoDefaultCurrentDirectoryInExePath;
  delete env.Path;
  const ran = path.join(repo, 'ran.txt');
  if (WINDOWS) {
    // Every Node started from here on says so when it goes by the name git.
    const trace = path.join(box.root, 'trace.js');
    fs.writeFileSync(trace, 'if (/git\\.exe$/i.test(process.execPath)) { require("fs").writeFileSync(' + JSON.stringify(ran) + ', process.argv.join(" ")); process.exit(0); }');
    env.NODE_OPTIONS = '--require ' + trace.replace(/\\/g, '/');
  }
  // The danger is real: a bare name does start the planted one.
  spawnSync(process.execPath, ['-e', 'require("child_process").spawnSync("git", ["status"])'], { cwd: repo, env });
  assert.ok(fs.existsSync(ran), 'the planted git leaves its mark when run');
  fs.unlinkSync(ran);
  const script = ['map', 'audit', 'mem', 'reuse', 'checkpoints', 'git'].map((m) => 'const ' + m + ' = require(' + JSON.stringify(path.join(HOOKS, 'bandana-' + m + '.js')) + ');').join('') +
    'const out = map.buildMap(process.cwd()); reuse.fingerprint(process.cwd(), { scopeKey: "audit:repo", filesRead: [] });' +
    'checkpoints.createCheckpoint({ root: process.cwd(), sessionId: "abcd", label: "x", screenshot: false }); console.log(out);';
  const hooks = spawnSync(process.execPath, ['-e', script], { cwd: repo, env, encoding: 'utf8', timeout: 60000 });
  assert.match(hooks.stdout, /alpha/, hooks.stderr);
  const audit = spawnSync(process.execPath, [path.join(HOOKS, 'bandana-audit.js'), repo], { cwd: repo, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(audit.status, 0, audit.stderr);
  assert.ok(!fs.existsSync(ran), fs.existsSync(ran) && fs.readFileSync(ran, 'utf8'));
});

test('no hook or strip starts git, node or another program by a bare name', () => {
  const files = [HOOKS, path.join(HOOKS, 'band'), path.join(HOOKS, '..', 'scripts')].flatMap((dir) => fs.readdirSync(dir).filter((f) => /\.(js|tsx?)$/.test(f)).map((f) => path.join(dir, f)));
  const bare = files.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')
    .filter((line) => /\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*['"]|\brun\(\[\s*['"]/.test(line)).map((line) => path.basename(file) + ': ' + line.trim()));
  assert.deepEqual(bare, []);
});

test('the strip looks for programs by the same rule', async () => {
  const { programPaths } = await band('metrics');
  assert.deepEqual(programPaths('.;;bin;C:\\repo;"C:\\Program Files\\Git\\cmd";c:/REPO/;C:\\repo\\sub\\..;\\\\host\\share;D:\\x\\', 'git', ['C:\\Repo']),
    ['C:\\Program Files\\Git\\cmd/git.exe', '\\\\host\\share/git.exe', 'D:\\x/git.exe']);
  assert.deepEqual(programPaths('.::bin:/work/app:/usr/bin:/work/app/', 'node', ['/work/app', '']), ['/usr/bin/node']);
  assert.deepEqual(programPaths('', 'git', []), []);
});

// [file, whether it holds credentials]
const FILES = [
  ...['.env', '.env.local', '.env.production', 'app/.env', '.ENV', '.envrc', '.npmrc', '.netrc', '.pypirc', '.git-credentials', 'id_rsa', 'keys/id_ed25519', 'server.pem', 'tls.key', 'a.pfx', 'a.p12',
    'a.keystore', 'a.jks', 'credentials', 'credentials.json', 'gcp-credentials.json', 'credentials.yml', 'secrets.json', 'config/secrets.yaml', 'secrets.toml', '.kube/config', '.docker/config.json'].map((f) => [f, true]),
  ...['.env.example', '.env.sample', 'app/.env.template', 'credentials.ts', 'credentials-manager.js', 'src/credentialsForm.tsx', 'CredentialsProvider.java', 'secrets.py', 'secrets.md', 'id_rsa.pub', 'environment.ts',
    'keyboard.js', 'config.json', 'package.json', 'monkey.json'].map((f) => [f, false]),
];

test('real source is not taken for a credential file, and real credential files are', () => {
  for (const [file, secret] of FILES) assert.equal(isSecretFile(file), secret, file);
  assert.equal(isSecretFile('C:\\app\\.env'), true);
});

test('Review leaves out the same files the hooks do, as git itself reads the patterns', async () => {
  const metrics = await band('metrics');
  assert.deepEqual(metrics.SECRET_GLOBS, SECRET_GLOBS);
  const repo = fs.mkdtempSync(path.join(box.root, 'paths-'));
  const git = (...args) => { const ran = spawnSync(resolveGitBin(), args, { cwd: repo, encoding: 'utf8' }); assert.equal(ran.status, 0, ran.stderr); return ran.stdout.split('\0').filter(Boolean).sort(); };
  git('init', '-q');
  // .ENV and .env are one file on Windows and macOS.
  const files = FILES.filter(([f]) => f !== '.ENV');
  for (const [file] of files) {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), 'x\n');
  }
  const isExample = (f) => EXAMPLES.includes(path.basename(f));
  assert.deepEqual(git('ls-files', '-z', '--others', '--', '.', ...metrics.SECRET_PATHS), files.filter(([f, secret]) => !secret && !isExample(f)).map(([f]) => f).sort());
  assert.deepEqual(git('ls-files', '-z', '--others', '--', ...metrics.EXAMPLE_PATHS), files.map(([f]) => f).filter(isExample).sort());
  const brief = metrics.brief('review', { root: repo, rules: '' });
  for (const word of ["':(exclude,glob,icase)**/credentials'", "':(glob,icase)**/.env.example'", 'naming any changed file those exclusions left out']) assert.ok(brief.includes(word), word);
});
