#!/usr/bin/env node
// bandana — checkpoints: a copy of the project's files at one moment, and a way back to it.
//
//   node hooks/bandana-checkpoints.js create|rollback|list|delete --session <id> [--root <dir>]
//        [--id <cpId>] [--label "..."] [--note "..."] [--no-screenshot] [--background]
//   node hooks/bandana-checkpoints.js patch --id <cpId> [--raw]
//
// Stored under <config dir>/checkpoints/<projectHash>/<session>/<cpId>/, never in the project tree.
// In a git repo the file contents are git objects held by refs/bandana/checkpoints/...; HEAD, the
// index and branches are never written. Bytes go in and out unfiltered (no autocrlf, no .gitattributes),
// so a restored file is exactly the file that was saved.
// tradeoff: every checkpoint hashes every file; seed from the index's stat cache if a large repo makes it slow.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const { getConfigDir, readConfigState, writeFileAtomic } = require('./bandana-config');
const { redact } = require('./bandana-redact');
const { sessionName } = require('./bandana-mem-jsonl');
const { SECRET_FILE } = require('./bandana-secret-files');
const { resolveGitBin } = require('./bandana-which');

const ID = /^[a-zA-Z0-9_-]{4,64}$/;
const REFS = 'refs/bandana/checkpoints/';
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build']); // folders without git only
const COPY_LIMIT = 5 * 1024 * 1024; // folders without git
const GIT_LIMIT = 50 * 1024 * 1024;
const MAX_FILES = 20000; // folders without git: beyond this it is not a project folder
const PATCH_LINES = 2000; // per file, in the structured diff the board draws
const DIFF_BYTES = 2 * 1024 * 1024;
const DEFAULT_KEEP = 30;
const SHOT_TIMEOUT = 6000;

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const stampOf = (stat) => stat.size + ':' + stat.mtimeMs;
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const readJson = (file) => {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? value : null;
  } catch (e) { return null; }
};
const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; } };
const lstat = (file) => { try { return fs.lstatSync(file); } catch (e) { return null; } };
const clip = (text, n) => redact(String(text ?? '')).replace(/\s+/g, ' ').trim().slice(0, n);

const storeDir = () => path.join(getConfigDir(), 'checkpoints');
// The folder the band reads: ~/.config on every system, like its ledgers.
const bandDir = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bandana', 'band');

function settings() {
  const config = readConfigState().config.checkpoints || {};
  const env = process.env.BANDANA_CHECKPOINT_SCREENSHOT;
  const keep = Number(config.keep);
  return {
    screenshot: env === '0' ? false : env === '1' ? true : config.captureScreenshot !== false,
    keep: Number.isInteger(keep) && keep > 0 ? keep : DEFAULT_KEEP,
  };
}

// ---- git ----

// No inherited GIT_* (a hook's GIT_DIR or GIT_INDEX_FILE would redirect every call), no hooks, no filters.
function git(root, args, { input, index, raw = false, plain = false } = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^GIT_/i.test(key)) env[key] = value;
  env.GIT_TERMINAL_PROMPT = '0';
  if (index) env.GIT_INDEX_FILE = index;
  const config = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false'];
  // plain: report changes the way the user's own git would.
  if (!plain) config.push('-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false');
  const ran = spawnSync(resolveGitBin(root), ['--no-optional-locks', ...config, ...args], {
    cwd: root, env, input, maxBuffer: 512 * 1024 * 1024, windowsHide: true,
  });
  if (ran.error) throw ran.error;
  if (ran.status !== 0) {
    const error = new Error('git ' + args[0] + ': ' + redact(String(ran.stderr).trim().split('\n')[0] || 'exit ' + ran.status));
    error.stderr = String(ran.stderr);
    throw error;
  }
  return raw ? ran.stdout : ran.stdout.toString('utf8');
}
const tryGit = (...args) => { try { return git(...args); } catch (e) { return null; } };

const real = (dir) => fs.realpathSync.native(dir);
const projectHash = (root) => {
  const slashed = root.replace(/\\/g, '/').replace(/\/+$/, '');
  return sha256(process.platform === 'win32' ? slashed.toLowerCase() : slashed).slice(0, 16);
};

// The project a folder belongs to: its git repo, else the folder itself.
function projectOf(dir) {
  const start = real(dir);
  let root = start;
  let backend = 'file-copy';
  try {
    root = real(git(start, ['rev-parse', '--show-toplevel']).trim());
    backend = 'git-tree';
  } catch (e) {
    if (e.code !== 'ENOENT' && !/not a git repository|must be run in a work tree/i.test(e.stderr || '')) throw e;
  }
  // A project holding the store would see its own checkpoints as new files, and remove them on rollback.
  if (root === path.parse(root).root || [os.homedir(), storeDir(), bandDir()].some((dir) => contains(root, dir))) {
    throw new Error('checkpoints are not taken of a drive root or of a folder that holds your home or bandana data');
  }
  return { root, backend, hash: projectHash(root) };
}

// The real path of a folder that may not exist yet.
function realNearest(dir) {
  let at = path.resolve(dir);
  const rest = [];
  while (!lstat(at) && at !== path.dirname(at)) {
    rest.unshift(path.basename(at));
    at = path.dirname(at);
  }
  return path.join(real(at), ...rest);
}

// Whether dir is root or lies under it.
function contains(root, dir) {
  const rel = path.relative(root, realNearest(dir));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// ---- snapshots: path -> { mode, id, size } ----

// write: store the contents (a checkpoint); without it nothing is written (a diff against the working files).
function gitSnapshot(root, { write }) {
  const files = new Map();
  const skipped = [];
  const modes = new Map();
  for (const row of git(root, ['ls-files', '-z', '--stage']).split('\0')) {
    const m = /^(\d{6}) [0-9a-f]+ \d\t([\s\S]+)$/.exec(row);
    if (m) modes.set(m[2], m[1]);
  }
  const names = new Set(git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean));
  const plain = [];
  const odd = []; // names hash-object cannot take one per line
  const links = [];
  for (const name of names) {
    if (modes.get(name) === '160000') continue; // a submodule: not ours to copy
    if (name.endsWith('/')) { skipped.push({ path: name, reason: 'nested repository' }); continue; }
    const stat = lstat(path.join(root, name));
    if (!stat || stat.isDirectory()) continue;
    if (SECRET_FILE.test(name)) { skipped.push({ path: name, reason: 'secret file' }); continue; }
    if (stat.isSymbolicLink()) { links.push(name); continue; }
    if (!stat.isFile()) continue;
    if (stat.size > GIT_LIMIT) { skipped.push({ path: name, reason: 'over 50 MB' }); continue; }
    const executable = process.platform === 'win32' ? modes.get(name) === '100755' : (stat.mode & 0o111) !== 0;
    files.set(name, { mode: executable ? '100755' : '100644', id: '', size: stat.size, stamp: stampOf(stat) });
    (/[\n\r"]/.test(name) ? odd : plain).push(name);
  }
  const hash = ['hash-object', '--no-filters', ...(write ? ['-w'] : [])];
  if (plain.length) {
    const ids = git(root, [...hash, '--stdin-paths'], { input: plain.join('\n') + '\n' }).trim().split('\n');
    plain.forEach((name, i) => { files.get(name).id = ids[i]; });
  }
  for (const name of odd) files.get(name).id = git(root, [...hash, '--', name]).trim();
  for (const name of links) {
    const stamp = stampOf(fs.lstatSync(path.join(root, name)));
    const target = fs.readlinkSync(path.join(root, name));
    files.set(name, { mode: '120000', id: git(root, [...hash, '--stdin'], { input: target }).trim(), size: target.length, stamp });
  }
  const ignored = git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']).split('\0').filter(Boolean);
  return { files, skipped, ignored };
}

// into: a folder to copy the files to; without it nothing is written.
function copySnapshot(root, { into }) {
  const files = new Map();
  const skipped = [];
  const ignored = [];
  const walk = (rel) => {
    for (const entry of list(path.join(root, rel))) {
      const name = rel ? rel + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) ignored.push(name + '/');
        else walk(name);
        continue;
      }
      if (!entry.isFile()) { skipped.push({ path: name, reason: 'not a regular file' }); continue; }
      if (SECRET_FILE.test(name)) { skipped.push({ path: name, reason: 'secret file' }); continue; }
      let data;
      let stamp;
      try {
        const stat = fs.statSync(path.join(root, name));
        if (stat.size > COPY_LIMIT) { skipped.push({ path: name, reason: 'over 5 MB' }); continue; }
        stamp = stampOf(stat);
        data = fs.readFileSync(path.join(root, name));
      } catch (e) { skipped.push({ path: name, reason: 'unreadable' }); continue; }
      if (files.size >= MAX_FILES) throw new Error('more than ' + MAX_FILES + ' files: use a git repository for a folder this large');
      files.set(name, { mode: '100644', id: sha256(data), size: data.length, stamp });
      if (into) {
        const target = path.join(into, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data, { mode: 0o600 });
      }
    }
  };
  walk('');
  return { files, skipped, ignored };
}

const workingSnapshot = (project) => (project.backend === 'git-tree' ? gitSnapshot(project.root, { write: false }) : copySnapshot(project.root, {}));

// The files a stored checkpoint holds.
function savedSnapshot(cp) {
  const files = new Map();
  if (cp.meta.backend === 'git-tree') {
    for (const row of git(cp.meta.rootPath, ['ls-tree', '-r', '-z', '-l', '--full-tree', cp.meta.tree]).split('\0')) {
      const m = /^(\d{6}) blob ([0-9a-f]+) +(\d+)\t([\s\S]+)$/.exec(row);
      if (m) files.set(m[4], { mode: m[1], id: m[2], size: Number(m[3]) });
    }
  } else {
    const saved = readJson(path.join(cp.dir, 'files.json'));
    // An unreadable list is an error: read as empty it would make every file look new.
    if (!saved || !Array.isArray(saved.files)) throw new Error('that checkpoint is damaged');
    for (const [name, mode, id, size] of saved.files) files.set(name, { mode, id, size });
  }
  return files;
}

// Yields [name, entry, bytes] for [name, entry] pairs. One git process per batch, not per file.
function* savedBytes(cp, pairs) {
  if (cp.meta.backend !== 'git-tree') {
    for (const [name, entry] of pairs) yield [name, entry, fs.readFileSync(path.join(cp.dir, 'files', name))];
    return;
  }
  for (let from = 0; from < pairs.length;) {
    let to = from;
    for (let size = 0; to < pairs.length && to - from < 500 && size < 32 * 1024 * 1024; to++) size += pairs[to][1].size;
    const batch = pairs.slice(from, to);
    const out = git(cp.meta.rootPath, ['cat-file', '--batch'], { raw: true, input: batch.map(([, e]) => e.id).join('\n') + '\n' });
    let at = 0;
    for (const [name, entry] of batch) {
      const end = out.indexOf(10, at);
      const header = out.toString('utf8', at, end).split(' ');
      if (header[1] !== 'blob') throw new Error('that checkpoint is damaged: ' + name + ' is missing');
      const size = Number(header[2]);
      yield [name, entry, out.subarray(end + 1, end + 1 + size)];
      at = end + 2 + size;
    }
    from = to;
  }
}

const workingBytes = (root, name, entry) => (entry.mode === '120000'
  ? Buffer.from(fs.readlinkSync(path.join(root, name)))
  : fs.readFileSync(path.join(root, name)));

// Whether a path was outside what a checkpoint saw (ignored or skipped), so it says nothing about it.
function unknownTo(meta) {
  const names = new Set([...(meta.ignored || []), ...(meta.skipped || []).map((s) => s.path)]);
  const folders = [...names].filter((n) => n.endsWith('/'));
  return (name) => names.has(name) || SECRET_FILE.test(name) || folders.some((f) => name.startsWith(f));
}

// ---- the store ----

function find(id) {
  if (!ID.test(String(id))) throw new Error('not a checkpoint id');
  const found = all().filter((cp) => cp.meta.id === id || cp.meta.shortId === id);
  if (found.length !== 1) throw new Error(found.length ? 'that short id is ambiguous' : 'no checkpoint ' + id);
  return found[0];
}

function all(hash) {
  const out = [];
  const projects = hash ? [hash] : list(storeDir()).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const project of projects) {
    for (const session of list(path.join(storeDir(), project))) {
      if (!session.isDirectory()) continue;
      for (const entry of list(path.join(storeDir(), project, session.name))) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || !ID.test(entry.name)) continue;
        const dir = path.join(storeDir(), project, session.name, entry.name);
        const meta = readJson(path.join(dir, 'meta.json'));
        if (meta && meta.id === entry.name) out.push({ dir, meta, project, session: session.name });
      }
    }
  }
  return out.sort((a, b) => b.meta.ts - a.meta.ts || (b.meta.seq || 0) - (a.meta.seq || 0));
}

// Newest first. Filters are optional.
function listCheckpoints({ root, sessionId } = {}) {
  return all(root ? projectOf(root).hash : undefined)
    .filter((cp) => !sessionId || cp.session === sessionName(sessionId))
    .map((cp) => cp.meta);
}

// One writer per project: create, rollback and restore never interleave.
let held = '';
function locked(hash, fn) {
  if (held === hash) return fn();
  const file = path.join(storeDir(), hash, '.lock');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = Date.now() + 30000;
  for (;;) {
    try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); break; } catch (e) {
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      try {
        const owner = Number(fs.readFileSync(file, 'utf8'));
        let alive = true;
        if (owner) try { process.kill(owner, 0); } catch (e2) { alive = e2.code === 'EPERM'; }
        if (!alive || Date.now() - fs.statSync(file).mtimeMs > 10 * 60000) fs.unlinkSync(file);
      } catch (e2) { /* gone */ }
      if (Date.now() > deadline) throw new Error('another checkpoint operation is still running for this project');
      sleepSync(50);
    }
  }
  held = hash;
  try { return fn(); } finally {
    held = '';
    try { fs.unlinkSync(file); } catch (e) { /* taken as stale */ }
  }
}

// What the band's strip shows for one session, where the band can read it.
function summarize(session) {
  const mine = all().filter((cp) => cp.session === session);
  const file = path.join(bandDir(), 'checkpoints', session + '.json');
  const manual = mine.find((cp) => cp.meta.kind === 'manual');
  try {
    writeFileAtomic(file, JSON.stringify({
      count: mine.length,
      last: manual ? {
        id: manual.meta.id, shortId: manual.meta.shortId, ts: manual.meta.ts,
        screenshot: manual.meta.screenshot.captured === true,
      } : null,
    }));
  } catch (e) { /* a status display never fails a checkpoint */ }
}

// ---- screenshot ----

const PS_SHOT = [
  "$ErrorActionPreference = 'Stop'",
  // Without this a scaled display is captured cropped.
  "Add-Type -Namespace B -Name U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();'",
  '[void][B.U]::SetProcessDPIAware()',
  'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
  '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
  '$i = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
  '$g = [System.Drawing.Graphics]::FromImage($i)',
  '$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)',
  '$i.Save($env:BANDANA_SHOT, [System.Drawing.Imaging.ImageFormat]::Png)',
].join('; ');

// Best effort: every failure is a reason string, never an error.
function takeScreenshot(file, { platform = process.platform, run = spawnSync } = {}) {
  const options = { timeout: SHOT_TIMEOUT, windowsHide: true, env: { ...process.env, BANDANA_SHOT: file }, stdio: 'ignore' };
  let commands;
  if (platform === 'win32') {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    commands = [[exe, ['-NoProfile', '-NonInteractive', '-Command', PS_SHOT]]];
  } else if (platform === 'darwin') {
    commands = [['screencapture', ['-x', file]]];
  } else {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return { captured: false, file: null, reason: 'no display' };
    commands = [['gnome-screenshot', ['-f', file]], ['scrot', [file]], ['import', ['-window', 'root', file]]];
  }
  let reason = 'no screenshot tool';
  for (const [command, args] of commands) {
    try {
      const ran = run(command, args, options);
      if (ran.error) reason = ran.error.code === 'ETIMEDOUT' ? 'timed out' : ran.error.code === 'ENOENT' ? 'no screenshot tool' : 'could not start';
      else if (ran.status !== 0) reason = 'capture failed (no desktop or not permitted)';
      else if ((lstat(file)?.size || 0) > 0) return { captured: true, file: 'screenshot.png', reason: null };
      else reason = 'capture produced no image';
      if (reason === 'timed out') break;
    } catch (e) { reason = 'capture failed'; }
  }
  try { fs.unlinkSync(file); } catch (e) { /* none */ }
  return { captured: false, file: null, reason };
}

// ---- create ----

function context() {
  try {
    const runtime = require('./bandana-runtime');
    const persona = require('./bandana-persona');
    const spec = persona.resolvePersona(runtime.readPersonaState());
    return { mode: runtime.readMode() || 'off', persona: spec ? persona.formatPersonaSpec(spec) : null };
  } catch (e) { return { mode: 'off', persona: null }; }
}

// Lines and files that differ from the last commit, as the user's own git counts them.
function gitChanges(root) {
  const filesChanged = [];
  let added = 0;
  let deleted = 0;
  const fields = (tryGit(root, ['status', '--porcelain', '-z', '-uall', '--no-renames'], { plain: true }) || '').split('\0');
  for (const field of fields) if (field.length > 3) filesChanged.push(field.slice(3));
  for (const row of (tryGit(root, ['diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--no-renames', 'HEAD'], { plain: true }) || '').split('\0')) {
    const [a, d] = row.split('\t');
    added += Number(a) || 0;
    deleted += Number(d) || 0;
  }
  return { filesChanged: filesChanged.filter((f) => !SECRET_FILE.test(f)).slice(0, 500), added, deleted };
}

function createCheckpoint({ root: dir, sessionId, label, note, kind = 'manual', screenshot, keepIds = [], capture, onSnapshot } = {}) {
  const project = projectOf(dir || process.cwd());
  const session = sessionName(sessionId);
  return locked(project.hash, () => {
    const config = settings();
    const short = crypto.randomBytes(3).toString('hex');
    const ts = Date.now();
    const id = 'cp-' + ts.toString(36) + '-' + short;
    const sessionDir = path.join(storeDir(), project.hash, session);
    const tmp = path.join(sessionDir, '.tmp-' + id);
    const target = path.join(sessionDir, id);
    fs.mkdirSync(tmp, { recursive: true });
    try {
      const previous = all(project.hash)[0];
      const meta = {
        id, shortId: short, ts, seq: (previous?.meta.seq || 0) + 1, sessionId: String(sessionId || 'default'),
        project: path.basename(project.root), rootPath: project.root,
        label: clip(label, 120), note: clip(note, 1000), pinned: false, kind, ...context(),
        backend: project.backend, branch: null, headSha: null, parentHeadSha: null, tree: null,
      };
      let snapshot;
      if (project.backend === 'git-tree') {
        snapshot = gitSnapshot(project.root, { write: true });
        const index = path.join(tmp, 'index');
        const rows = [...snapshot.files].map(([name, f]) => f.mode + ' ' + f.id + '\t' + name + '\0').join('');
        git(project.root, ['update-index', '-z', '--index-info'], { index, input: rows });
        meta.tree = git(project.root, ['write-tree'], { index }).trim();
        fs.rmSync(index, { force: true });
        meta.headSha = tryGit(project.root, ['rev-parse', '-q', '--verify', 'HEAD'])?.trim() || null;
        meta.parentHeadSha = meta.headSha;
        meta.branch = tryGit(project.root, ['symbolic-ref', '-q', '--short', 'HEAD'])?.trim() || null;
        Object.assign(meta, gitChanges(project.root));
        if (!meta.headSha) Object.assign(meta, { added: null, deleted: null });
      } else {
        snapshot = copySnapshot(project.root, { into: path.join(tmp, 'files') });
        writeFileAtomic(path.join(tmp, 'files.json'), JSON.stringify({ files: [...snapshot.files].map(([n, f]) => [n, f.mode, f.id, f.size]) }));
        const changed = previous ? changedPaths(savedSnapshot(previous), snapshot.files) : [];
        Object.assign(meta, { filesChanged: changed.slice(0, 500), added: null, deleted: null });
      }
      onSnapshot?.(snapshot);
      meta.fileCount = snapshot.files.size;
      meta.skipped = snapshot.skipped;
      meta.ignored = snapshot.ignored;
      const wanted = screenshot === undefined ? config.screenshot : screenshot && process.env.BANDANA_CHECKPOINT_SCREENSHOT !== '0';
      meta.screenshot = wanted
        ? takeScreenshot(path.join(tmp, 'screenshot.png'), capture)
        : { captured: false, file: null, reason: 'turned off' };
      writeFileAtomic(path.join(tmp, 'meta.json'), JSON.stringify(meta, null, 2));
      fs.renameSync(tmp, target);
      if (meta.tree) {
        try { git(project.root, ['update-ref', REFS + project.hash + '/' + id, meta.tree]); } catch (e) {
          fs.rmSync(target, { recursive: true, force: true });
          throw e;
        }
      }
      prune(project.hash, config.keep, [id, ...keepIds]);
      summarize(session);
      require('./bandana-kg').recordFor(meta.rootPath, { s: meta.sessionId.slice(0, 64), k: 'checkpoint', id: meta.shortId, label: meta.label, note: meta.note, files: (meta.filesChanged || []).slice(0, 40) });
      return meta;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

function remove(cp) {
  if (cp.meta.backend === 'git-tree' && fs.existsSync(cp.meta.rootPath)) {
    tryGit(cp.meta.rootPath, ['update-ref', '-d', REFS + cp.project + '/' + cp.meta.id]);
  }
  fs.rmSync(cp.dir, { recursive: true, force: true });
}

// Oldest unpinned first, past the cap.
function prune(hash, keep, keepIds) {
  const unpinned = all(hash).filter((cp) => !cp.meta.pinned);
  const touched = new Set();
  let extra = unpinned.length - keep;
  for (const cp of unpinned.reverse()) {
    if (extra <= 0) break;
    if (keepIds.includes(cp.meta.id)) continue;
    remove(cp);
    touched.add(cp.session);
    extra--;
  }
  for (const session of touched) summarize(session);
}

function updateCheckpoint(id, { label, note, pinned } = {}) {
  return locked(find(id).project, () => {
    const cp = find(id);
    if (label !== undefined) cp.meta.label = clip(label, 120);
    if (note !== undefined) cp.meta.note = clip(note, 1000);
    if (pinned !== undefined) cp.meta.pinned = pinned === true;
    writeFileAtomic(path.join(cp.dir, 'meta.json'), JSON.stringify(cp.meta, null, 2));
    return cp.meta;
  });
}

function deleteCheckpoint(id) {
  return locked(find(id).project, () => {
    const cp = find(id);
    remove(cp);
    summarize(cp.session);
    return cp.meta.id;
  });
}

// The screenshot file of a checkpoint, or null.
function screenshotPath(id) {
  const cp = find(id);
  if (cp.meta.screenshot?.captured !== true) return null;
  const file = path.join(cp.dir, 'screenshot.png');
  const stat = lstat(file);
  return stat && stat.isFile() ? file : null;
}

// ---- restore ----

// The file a checkpoint path names inside the project, or an error. Blocks "..", absolute paths,
// the .git folder and any folder link that leads outside.
function safeTarget(root, name) {
  const parts = String(name).split(/[\\/]/);
  const bad = !name || String(name).includes('\0') || path.isAbsolute(name) || /^[a-zA-Z]:/.test(name)
    || parts.some((p) => p === '..' || p === '.' || p === '' || /^(\.git[. ]*|git~1)$/i.test(p) || (process.platform === 'win32' && p.includes(':')));
  if (bad) throw new Error('unsafe path: ' + name);
  const target = path.join(root, ...parts);
  let parent = path.dirname(target);
  while (!lstat(parent) && parent !== path.dirname(parent)) parent = path.dirname(parent);
  const inside = path.relative(real(root), fs.realpathSync.native(parent));
  if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('unsafe path: ' + name + ' leads outside the project');
  return target;
}

const same = (a, b) => Boolean(a && b) && a.id === b.id && a.mode === b.mode;
const changedPaths = (from, to) => [...new Set([...from.keys(), ...to.keys()])].filter((n) => !same(from.get(n), to.get(n))).sort();

function writeFile(target, data, mode) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Written beside the file and renamed over it: a failure leaves the old file, and a link is replaced, not followed.
  const tmp = target + '.bandana-' + crypto.randomBytes(4).toString('hex');
  try {
    if (mode === '120000') fs.symlinkSync(data.toString('utf8'), tmp);
    else fs.writeFileSync(tmp, data, { flag: 'wx', mode: mode === '100755' ? 0o755 : 0o644 });
    fs.renameSync(tmp, target);
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { /* renamed */ }
  }
}

// Folders a removal left empty. rmdir refuses a folder that still holds anything.
function tidy(root, folder) {
  while (folder !== root && folder.startsWith(root)) {
    try { fs.rmdirSync(folder); } catch (e) { return; }
    folder = path.dirname(folder);
  }
}

// What going back to a checkpoint would do to the files now on disk. Changes nothing.
function rollbackPreview(id) {
  const cp = find(id);
  const project = projectOf(cp.meta.rootPath);
  const target = savedSnapshot(cp);
  const now = workingSnapshot(project);
  const unknown = unknownTo(cp.meta);
  const write = [];
  const removed = [];
  const skipped = [];
  for (const [name, entry] of target) {
    if (same(now.files.get(name), entry)) continue;
    if (!now.files.has(name) && lstat(path.join(project.root, name))) skipped.push({ path: name, reason: 'on disk but not backed up' });
    else write.push(name);
  }
  const kept = [];
  for (const name of now.files.keys()) if (!target.has(name)) (unknown(name) ? kept : removed).push(name);
  return { id: cp.meta.id, shortId: cp.meta.shortId, write: write.sort(), remove: removed.sort(), kept: kept.sort(), skipped };
}

// Back to a checkpoint. The current state is saved first; if that fails nothing is touched, and only
// files that save holds are ever overwritten or removed.
function rollbackTo(id) {
  const cp = find(id);
  const project = projectOf(cp.meta.rootPath);
  return locked(project.hash, () => {
    const target = savedSnapshot(cp);
    let seen;
    const backup = createCheckpoint({
      root: project.root, sessionId: cp.meta.sessionId, kind: 'auto-pre-rollback',
      label: 'Before rollback to ' + cp.meta.shortId, screenshot: false, keepIds: [cp.meta.id],
      onSnapshot: (snapshot) => { seen = snapshot.files; },
    });
    const unknown = unknownTo(cp.meta);
    const result = { id: cp.meta.id, shortId: cp.meta.shortId, backup: backup.id, backupShortId: backup.shortId, written: [], removed: [], kept: [], skipped: [] };
    const skip = (name, reason) => result.skipped.push({ path: name, reason });
    // The backup took a moment, and something may still be editing: it must be the file that was saved.
    const moved = (file, name) => {
      const stat = lstat(file);
      return Boolean(stat) && stampOf(stat) !== seen.get(name).stamp;
    };

    // Removals first, so a file can take a folder's place and a folder a file's.
    for (const name of seen.keys()) {
      if (target.has(name)) continue;
      if (unknown(name)) { result.kept.push(name); continue; }
      try {
        const file = safeTarget(project.root, name);
        if (moved(file, name)) { skip(name, 'changed since the backup'); continue; }
        fs.unlinkSync(file);
        tidy(project.root, path.dirname(file));
        result.removed.push(name);
      } catch (e) { skip(name, e.code === 'ENOENT' ? 'already gone' : redact(e.message)); }
    }
    const wanted = [...target].filter(([name, entry]) => !same(seen.get(name), entry) || !lstat(path.join(project.root, name)));
    for (const [name, entry, data] of savedBytes(cp, wanted)) {
      try {
        const file = safeTarget(project.root, name);
        const stat = lstat(file);
        if (stat && stat.isDirectory()) fs.rmdirSync(file); // only when empty
        else if (stat && !seen.has(name)) { skip(name, 'on disk but not backed up'); continue; }
        else if (stat && moved(file, name)) { skip(name, 'changed since the backup'); continue; }
        writeFile(file, data, entry.mode);
        result.written.push(name);
      } catch (e) { skip(name, redact(e.message)); }
    }
    return result;
  });
}

function restoreFile(id, relPath) {
  const cp = find(id);
  const project = projectOf(cp.meta.rootPath);
  const name = String(relPath).replace(/\\/g, '/');
  safeTarget(project.root, name);
  return locked(project.hash, () => {
    const entry = savedSnapshot(cp).get(name);
    if (!entry || SECRET_FILE.test(name)) throw new Error('that checkpoint does not hold ' + name);
    const backup = createCheckpoint({
      root: project.root, sessionId: cp.meta.sessionId, kind: 'auto-pre-rollback',
      label: 'Before restoring ' + name + ' from ' + cp.meta.shortId, screenshot: false, keepIds: [cp.meta.id],
    });
    const file = safeTarget(project.root, name);
    if (lstat(file) && !savedSnapshot(find(backup.id)).has(name)) {
      throw new Error(name + ' is on disk but could not be backed up, so it was left alone');
    }
    for (const [, , data] of savedBytes(cp, [[name, entry]])) writeFile(file, data, entry.mode);
    return { id: cp.meta.id, path: name, backup: backup.id, backupShortId: backup.shortId };
  });
}

// ---- diff ----

// Lines with their line ends, so "no newline at end of file" survives.
const splitLines = (text) => (text === '' ? [] : text.split(/(?<=\n)/));

// Myers' shortest edit script: [' ' | '-' | '+', line] rows.
function diffLines(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const n = x.length;
  const m = y.length;
  const max = Math.min(n + m, 1000);
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = n + m === 0;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]) ? v[max + k + 1] : v[max + k - 1] + 1;
      let j = i - k;
      while (i < n && j < m && x[i] === y[j]) { i++; j++; }
      v[max + k] = i;
      if (i >= n && j >= m) { found = true; break; }
    }
  }
  const middle = [];
  if (!found) {
    // tradeoff: past 1000 edits the whole file is shown as replaced; still a correct patch.
    for (const line of x) middle.push(['-', line]);
    for (const line of y) middle.push(['+', line]);
  } else {
    let i = n;
    let j = m;
    for (let d = trace.length - 1; d > 0; d--) {
      const before = trace[d];
      const k = i - j;
      const down = k === -d || (k !== d && before[max + k - 1] < before[max + k + 1]);
      const pk = down ? k + 1 : k - 1;
      const pi = before[max + pk];
      const pj = pi - pk;
      while (i > pi && j > pj && x[i - 1] === y[j - 1]) { middle.push([' ', x[i - 1]]); i--; j--; }
      if (down) middle.push(['+', y[--j]]);
      else middle.push(['-', x[--i]]);
    }
    while (i > 0 && j > 0) { middle.push([' ', x[i - 1]]); i--; j--; }
    middle.reverse();
  }
  return [...a.slice(0, head).map((l) => [' ', l]), ...middle, ...a.slice(a.length - tail).map((l) => [' ', l])];
}

// Every line of a private key block is masked, wherever a hunk happens to cut it.
function keyLines(lines) {
  const inside = new Set();
  let open = false;
  for (const line of lines) {
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) open = true;
    if (open) inside.add(line);
    if (/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) open = false;
  }
  return inside;
}

function hunks(rows, mask) {
  const out = [];
  let oldLine = 1;
  let newLine = 1;
  let masked = 0;
  for (let i = 0; i < rows.length;) {
    if (rows[i][0] === ' ') { oldLine++; newLine++; i++; continue; }
    const start = Math.max(0, i - 3);
    let end = i;
    for (let j = i; j < rows.length && j - end <= 6; j++) if (rows[j][0] !== ' ') end = j;
    const stop = Math.min(rows.length, end + 4);
    const lead = i - start;
    const body = [];
    let olds = 0;
    let news = 0;
    for (let j = start; j < stop; j++) {
      const [tag, line] = rows[j];
      if (tag !== '+') olds++;
      if (tag !== '-') news++;
      const ended = line.endsWith('\n');
      const text = ended ? line.slice(0, -1) : line;
      const safe = mask(text, line);
      if (safe !== text) masked++;
      body.push(tag + safe);
      if (!ended) body.push('\\ No newline at end of file');
    }
    const oldStart = oldLine - lead;
    const newStart = newLine - lead;
    out.push('@@ -' + (olds ? oldStart : oldStart - 1) + ',' + olds + ' +' + (news ? newStart : newStart - 1) + ',' + news + ' @@', ...body);
    for (; i < stop; i++) {
      if (rows[i][0] !== '+') oldLine++;
      if (rows[i][0] !== '-') newLine++;
    }
  }
  return { lines: out, masked };
}

const isBinary = (data) => data.subarray(0, 8000).includes(0);

// Per-file changes from a checkpoint to the working files or to another checkpoint of the same project.
function changes(id, target, { raw }) {
  const from = find(id);
  const project = projectOf(from.meta.rootPath);
  const a = savedSnapshot(from);
  let b;
  let to = null;
  if (target === 'working') {
    b = workingSnapshot(project).files;
  } else {
    to = find(target);
    if (to.project !== from.project) throw new Error('those checkpoints belong to different projects');
    b = savedSnapshot(to);
  }
  const unknownA = unknownTo(from.meta);
  const unknownB = to ? unknownTo(to.meta) : null;
  const files = [];
  const names = changedPaths(a, b).filter((name) => {
    // Absent from a side that never looked at it is not a change.
    if (!a.has(name)) return !unknownA(name);
    if (!b.has(name)) return !(to ? unknownB(name) : lstat(path.join(project.root, name)));
    return true;
  });
  const large = (name) => (a.get(name)?.size || 0) > DIFF_BYTES || (b.get(name)?.size || 0) > DIFF_BYTES;
  const read = (cp, side) => {
    const out = new Map();
    for (const [name, , data] of savedBytes(cp, names.filter((n) => side.has(n) && !large(n)).map((n) => [n, side.get(n)]))) out.set(name, data);
    return out;
  };
  const olds = read(from, a);
  const news = to ? read(to, b) : null;
  const none = Buffer.alloc(0);
  for (const name of names) {
    const before = a.get(name);
    const after = b.get(name);
    const status = !before ? 'added' : !after ? 'deleted' : 'modified';
    const file = { path: name, status, added: 0, deleted: 0, binary: false, masked: 0, lines: [], oldMode: before?.mode, newMode: after?.mode };
    files.push(file);
    if (large(name)) { file.tooLarge = true; continue; }
    const oldData = olds.get(name) || none;
    const newData = !after ? none : news ? news.get(name) : workingBytes(project.root, name, after);
    file.binary = isBinary(oldData) || isBinary(newData);
    if (file.binary) continue;
    const oldLines = splitLines(oldData.toString('utf8'));
    const newLines = splitLines(newData.toString('utf8'));
    const rows = diffLines(oldLines, newLines);
    file.added = rows.filter((r) => r[0] === '+').length;
    file.deleted = rows.filter((r) => r[0] === '-').length;
    const secret = new Set([...keyLines(oldLines), ...keyLines(newLines)]);
    const mask = raw ? (text) => text : (text, line) => (secret.has(line) ? '[REDACTED]' : redact(text));
    Object.assign(file, hunks(rows, mask));
  }
  return { checkpoint: from.meta.id, target: to ? to.meta.id : 'working', files };
}

function diffCheckpoint(id, target = 'working') {
  const result = changes(id, target, { raw: false });
  result.masked = 0;
  for (const file of result.files) {
    result.masked += file.masked;
    file.truncated = file.lines.length > PATCH_LINES;
    file.hunks = file.lines.slice(0, PATCH_LINES).join('\n');
    delete file.lines;
  }
  return result;
}

// { patch, masked, omitted }: a unified patch `git apply` takes, from the checkpoint to the target.
function exportPatch(id, target = 'working', { raw = false } = {}) {
  const result = changes(id, target, { raw });
  const out = [];
  const omitted = [];
  let masked = 0;
  for (const file of result.files) {
    masked += file.masked;
    if (file.binary || file.tooLarge) { omitted.push(file.path); continue; }
    const tab = file.path.includes(' ') ? '\t' : '';
    out.push('diff --git a/' + file.path + ' b/' + file.path);
    if (file.status === 'added') out.push('new file mode ' + file.newMode);
    else if (file.status === 'deleted') out.push('deleted file mode ' + file.oldMode);
    else if (file.oldMode !== file.newMode) out.push('old mode ' + file.oldMode, 'new mode ' + file.newMode);
    if (!file.lines.length) continue;
    out.push(file.status === 'added' ? '--- /dev/null' : '--- a/' + file.path + tab);
    out.push(file.status === 'deleted' ? '+++ /dev/null' : '+++ b/' + file.path + tab);
    out.push(...file.lines);
  }
  const notes = [];
  if (masked) notes.push('# bandana: ' + masked + ' line(s) with secret-shaped values are masked; those hunks will not apply.');
  for (const name of omitted) notes.push('# bandana: ' + name + ' is binary or too large and is not in this patch.');
  return { patch: out.length || notes.length ? [...notes, ...out].join('\n') + '\n' : '', masked, omitted };
}

// ---- command line ----

const COMMANDS = ['create', 'rollback', 'preview', 'list', 'delete', 'update', 'restore-file', 'diff', 'patch'];
const VALUES = {
  '--session': 'session', '--root': 'root', '--label': 'label', '--note': 'note', '--id': 'id', '--result': 'result',
  '--target': 'target', '--path': 'path', '--pinned': 'pinned', '--kind': 'kind',
};
// The automatic kinds another tool may ask for: anything else stays 'manual'.
const KINDS = ['auto-pre-git-pull', 'auto-pre-git-discard', 'auto-pre-conflict-resolve', 'auto-pre-task-to-pr'];

function parseArgs(argv) {
  const args = { command: argv[0] };
  if (!COMMANDS.includes(args.command)) throw new Error('usage: ' + COMMANDS.join('|'));
  const flags = { '--background': 'background', '--no-screenshot': 'noScreenshot', '--raw': 'raw' };
  for (let i = 1; i < argv.length; i++) {
    if (flags[argv[i]]) args[flags[argv[i]]] = true;
    else if (VALUES[argv[i]] && argv[i + 1] !== undefined) args[VALUES[argv[i]]] = argv[++i];
    else throw new Error('bad argument: ' + argv[i]);
  }
  return args;
}

function execute(args) {
  if (args.command === 'create') {
    const meta = createCheckpoint({
      root: args.root, sessionId: args.session, label: args.label, note: args.note,
      kind: KINDS.includes(args.kind) ? args.kind : 'manual',
      screenshot: args.noScreenshot ? false : undefined,
    });
    return { id: meta.id, shortId: meta.shortId, files: meta.fileCount, screenshot: meta.screenshot };
  }
  if (args.command === 'list') return { checkpoints: listCheckpoints({ root: args.root || process.cwd(), sessionId: args.session }).map(({ ignored, ...m }) => m) };
  if (args.command === 'rollback') return rollbackTo(args.id);
  if (args.command === 'preview') return rollbackPreview(args.id);
  if (args.command === 'delete') return { id: deleteCheckpoint(args.id) };
  if (args.command === 'update') {
    const meta = updateCheckpoint(args.id, { label: args.label, note: args.note, pinned: args.pinned === undefined ? undefined : args.pinned === 'true' });
    return { id: meta.id, label: meta.label, note: meta.note, pinned: meta.pinned };
  }
  if (args.command === 'restore-file') return restoreFile(args.id, args.path);
  if (args.command === 'diff') return diffCheckpoint(args.id, args.target || 'working');
  return exportPatch(args.id, args.target || 'working', { raw: args.raw === true });
}

// Runs the command in a detached worker and waits for its answer, so a caller that is stopped or
// reloaded cannot cut a rollback off half way.
async function background(argv, waitMs = 90000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bandana-cp-'));
  const result = path.join(dir, 'result.json');
  // The flag only: a label or note may read the same.
  const rest = argv.filter((a, i) => a !== '--background' || Object.hasOwn(VALUES, argv[i - 1] ?? ''));
  const worker = spawn(process.execPath, [__filename, ...rest, '--result', result], { detached: true, stdio: 'ignore', windowsHide: true });
  let exited = false;
  worker.on('exit', () => { exited = true; });
  worker.on('error', () => { exited = true; });
  worker.unref();
  for (let waited = 0; waited < waitMs; waited += 50) {
    const gone = exited;
    const answer = readJson(result);
    if (answer || gone) {
      fs.rmSync(dir, { recursive: true, force: true });
      return answer || { ok: false, error: 'the checkpoint worker stopped without an answer' };
    }
    await new Promise((done) => setTimeout(done, 50));
  }
  return { ok: false, pending: true, error: 'still running; check Sessions in a moment' };
}

module.exports = {
  ID, createCheckpoint, deleteCheckpoint, diffCheckpoint, exportPatch, find, listCheckpoints,
  projectOf, restoreFile, rollbackPreview, rollbackTo, safeTarget, screenshotPath, storeDir, takeScreenshot, updateCheckpoint,
};

async function main(argv) {
  let answer;
  let resultFile = '';
  try {
    const args = parseArgs(argv);
    resultFile = args.result || '';
    answer = args.background ? await background(argv) : { ok: true, ...execute(args) };
  } catch (e) {
    answer = { ok: false, error: redact(String(e && e.message)).slice(0, 300) };
  }
  if (resultFile) writeFileAtomic(resultFile, JSON.stringify(answer));
  else process.stdout.write(JSON.stringify(answer) + '\n');
  if (answer.ok === false) process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2));
