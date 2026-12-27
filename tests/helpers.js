// Shared by the tests: every config, home and project folder is a temp one, never the user's.

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { spawnSync } = require('child_process');
const { pathToFileURL, fileURLToPath } = require('url');

const REPO = path.join(__dirname, '..');
const HOOKS = path.join(REPO, 'hooks');
// Only what a child needs to start; no host or bandana variable leaks in from this machine.
const KEEP = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR'];

// Removes only the folders sandbox() made.
const made = [];
process.on('exit', () => {
  for (const root of made) try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* the OS clears temp */ }
});

function sandbox(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bandana-test-'));
  made.push(root);
  const dir = (name) => {
    const d = path.join(root, name);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  const env = {};
  for (const key of KEEP) if (process.env[key] !== undefined) env[key] = process.env[key];
  Object.assign(env, {
    HOME: dir('home'), USERPROFILE: dir('home'), XDG_CONFIG_HOME: dir('xdg'), APPDATA: dir('appdata'),
    CLAUDE_CONFIG_DIR: dir('claude'), CLAUDE_PROJECT_DIR: dir('project'), BANDANA_MEMORY: 'on',
  }, extra);
  return { root, env, project: env.CLAUDE_PROJECT_DIR, configDir: path.join(env.XDG_CONFIG_HOME, 'bandana'), claudeDir: env.CLAUDE_CONFIG_DIR };
}

// The same isolation for code run inside the test process (each test file is its own process).
function isolate(extra) {
  const box = sandbox(extra);
  for (const key of Object.keys(process.env)) {
    if (/^(BANDANA_|CLAUDE_|PLUGIN_DATA|COPILOT_|QODER_|CODEBUDDY_|CURSOR_)/.test(key)) delete process.env[key];
  }
  Object.assign(process.env, box.env);
  return box;
}

const node = (box, args, { input = '', env } = {}) => spawnSync(process.execPath, args, {
  input, encoding: 'utf8', env: { ...box.env, ...env }, cwd: box.project, timeout: 30000,
});

// A hook the way the manifest runs it: node -e "require(...)", JSON on stdin.
function hook(box, name, payload, { args = [], env } = {}) {
  const script = path.join(HOOKS, name).replace(/\\/g, '/');
  const result = node(box, ['-e', 'require(' + JSON.stringify(script) + ')', ...args], { input: JSON.stringify(payload), env });
  if (result.status !== 0) throw new Error(name + ' exited ' + result.status + ': ' + result.stderr);
  return result.stdout;
}

// Every file under dir, as one string: for "this secret is nowhere on disk".
function everything(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).map((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? everything(p) : p + '\n' + fs.readFileSync(p, 'utf8');
  }).join('\n');
}

// Band modules are TypeScript ES modules with extensionless imports; the repo has no package.json.
let hooked = false;
function band(name) {
  if (!hooked) {
    hooked = true;
    Module.registerHooks({
      resolve(specifier, context, next) {
        if (/^\.\/[\w-]+$/.test(specifier) && /\/hooks\/band\//.test(context.parentURL || '')) return next(specifier + '.ts', context);
        return next(specifier, context);
      },
      load(url, context, next) {
        if (/\/hooks\/band\/[\w-]+\.ts$/.test(url)) return { format: 'module-typescript', source: fs.readFileSync(fileURLToPath(url)), shortCircuit: true };
        return next(url, context);
      },
    });
  }
  return import(pathToFileURL(path.join(HOOKS, 'band', name + '.ts')).href);
}

module.exports = { REPO, HOOKS, sandbox, isolate, node, hook, everything, band };
