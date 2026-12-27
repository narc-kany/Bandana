#!/usr/bin/env node
// bandana: remove what Bandana wrote outside its own folder.
//
//   node scripts/uninstall.js                    dry run: list what would go
//   node scripts/uninstall.js --confirm          flags, caches and the status line entry
//   node scripts/uninstall.js --purge --confirm  also notes, logs, ledgers, invoices, checkpoints and config
//
// Only names on the lists below are touched. Anything else in those folders is left and reported, and a
// link is removed as a link: what it points at stays.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { getClaudeDir, getConfigDir, getQoderDir, writeFileAtomic } = require('../hooks/bandana-config');
const { resolveGitBin } = require('../hooks/bandana-which');

// Made again when needed.
const CACHES = ['harness', 'cache', 'git-cache', 'shrink-cache', 'guard', 'stop-cursors.json', 'git-handoff.json'];
// Recorded or typed: only --purge removes these.
const RECORDS = ['mem', 'groundhog', 'guardrails', 'agent-logs', 'agent-reuse.jsonl', 'reusable-agents.json', 'invoices',
  'checkpoints', 'git-audit.jsonl', 'git-conflicts', 'git-hosts.json', 'bench.json', 'config.json'];
const BAND_CACHES = ['board.html', 'state.json', 'shrink', 'checkpoints', 'analytics-server.json', 'kg.json', 'git-handoff.json', 'import.log', 'ledger.lock'];
const BAND_RECORDS = ['sessions', 'sessions.json'];
const FLAGS = ['.bandana-active', '.bandana-persona', '.bandana-shrink', '.bandana-band', '.bandana-hide-status', '.bandana-mem-status',
  '.bandana-statusline-nudged', 'bandana-modes', 'bandana-personas', 'bandana-shrinks'];
const SCRIPTS = ['bandana-statusline.sh', 'bandana-statusline.ps1'];
// The two commands Bandana offers, whole: a longer command holds something of the user's.
const STATUS_LINE = /^(?:bash|sh|(?:powershell|pwsh)(?:\.exe)?(?: -ExecutionPolicy Bypass)?(?: -NoProfile)? -File) (?:"[^"]*bandana-statusline\.(?:sh|ps1)"|[^\s"|;&<>]*bandana-statusline\.(?:sh|ps1))$/i;

const lstat = (file) => { try { return fs.lstatSync(file); } catch (e) { return null; } };
const names = (dir) => { try { return fs.readdirSync(dir); } catch (e) { return []; } };
// The band's folder, as in hooks/bandana-ledger.js callers: ~/.config on Windows too.
const bandDir = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bandana', 'band');
const hostDirs = () => [...new Set([getClaudeDir(), getQoderDir(), process.env.CODEBUDDY_CONFIG_DIR || path.join(os.homedir(), '.codebuddy'),
  path.join(os.homedir(), '.cursor')].map((dir) => path.resolve(dir)))];

// A ledger is a CSV with the band's own first columns.
function isLedger(file) {
  if (!/\.csv$/i.test(file) || !lstat(file)?.isFile()) return false;
  const { CSV_HEADER } = require('../hooks/bandana-ledger');
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').startsWith(CSV_HEADER.split(',').slice(0, 5).join(',')); } catch (e) { return false; }
}

// { remove: [path], keep: [{ path, why }], folders: [path], settings: path | '' }
function plan({ purge = false } = {}) {
  const remove = [];
  const keep = [];
  const folders = [];
  let settings = '';

  const sweep = (dir, caches, records, own = () => false, skip = []) => {
    const stat = lstat(dir);
    if (!stat) return;
    if (!stat.isDirectory()) { keep.push({ path: dir, why: 'it is a link, so what it points at may not be Bandana\'s' }); return; }
    folders.push(dir);
    for (const name of names(dir)) {
      const file = path.join(dir, name);
      const base = name.replace(/\.tmp\.\d+\.[a-z0-9]+$/, ''); // left by a write that was cut off
      if (skip.includes(name)) continue;
      if (caches.includes(base)) remove.push(file);
      else if (records.includes(base) || own(file)) { if (purge) remove.push(file); else keep.push({ path: file, why: 'your data: --purge removes it' }); }
      else keep.push({ path: file, why: 'not made by Bandana' });
    }
  };
  // Where both folders are the same (macOS, Linux, XDG), the band's is inside the config folder.
  const config = getConfigDir();
  const band = bandDir();
  if (lstat(path.dirname(band))?.isSymbolicLink()) keep.push({ path: path.dirname(band), why: 'it is a link, so what it points at may not be Bandana\'s' });
  else sweep(band, BAND_CACHES, BAND_RECORDS, isLedger);
  sweep(config, CACHES, RECORDS, undefined, path.dirname(band) === config ? ['band'] : []);
  if (path.dirname(band) !== config && lstat(path.dirname(band))?.isDirectory()) folders.push(path.dirname(band));

  for (const dir of hostDirs()) for (const name of FLAGS) if (lstat(path.join(dir, name))) remove.push(path.join(dir, name));

  // The status line: its settings entry first, since the script must stay while a command still runs it.
  const claude = getClaudeDir();
  const scripts = SCRIPTS.map((name) => path.join(claude, name)).filter(lstat);
  const file = path.join(claude, 'settings.json');
  let command = '';
  let unread = false;
  if (lstat(file)) try { command = String(readSettings(file).statusLine?.command ?? ''); } catch (e) { unread = true; }
  if (unread) keep.push({ path: file, why: 'it could not be read as JSON: remove a Bandana statusLine by hand' });
  else if (STATUS_LINE.test(command.trim())) settings = file;
  else if (/bandana-statusline/i.test(command)) { unread = true; keep.push({ path: file, why: 'its statusLine runs more than Bandana: edit it by hand' }); }
  for (const script of scripts) if (unread) keep.push({ path: script, why: 'the status line may still run it' }); else remove.push(script);
  return { remove, keep, folders, settings };
}

const readSettings = (file) => {
  const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
  return value;
};

// Checkpoints of a Git project are held by refs inside that repository.
function dropCheckpointRefs() {
  const checkpoints = require('../hooks/bandana-checkpoints');
  const failed = [];
  const repos = new Set();
  for (const meta of checkpoints.listCheckpoints()) {
    if (meta.backend === 'git-tree' && lstat(meta.rootPath)) repos.add(meta.rootPath);
    try { checkpoints.deleteCheckpoint(meta.id); } catch (e) { failed.push({ path: meta.id, why: e.message }); }
  }
  for (const root of repos) {
    let left = 'git did not answer';
    try { left = spawnSync(resolveGitBin(root), ['-C', root, 'for-each-ref', '--format=%(refname)', 'refs/bandana/'], { encoding: 'utf8', timeout: 15000, windowsHide: true }).stdout ?? left; } catch (e) { /* no git */ }
    if (left.trim()) failed.push({ path: root, why: 'its refs/bandana/checkpoints refs may remain: delete them with git update-ref -d' });
  }
  return failed;
}

function apply(todo) {
  const failed = [];
  const attempt = (file, fn) => { try { fn(); } catch (e) { failed.push({ path: file, why: e.code || e.message }); } };
  if (todo.settings) attempt(todo.settings, () => {
    const value = readSettings(todo.settings);
    delete value.statusLine;
    writeFileAtomic(todo.settings, JSON.stringify(value, null, 2) + '\n');
  });
  const stuck = failed.length > 0;
  for (const file of todo.remove) {
    if (stuck && SCRIPTS.includes(path.basename(file))) continue;
    attempt(file, () => {
      if (lstat(file)?.isSymbolicLink()) fs.unlinkSync(file);
      else fs.rmSync(file, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    });
  }
  // rmdir takes an empty folder only, so anything kept keeps its folder.
  for (const dir of todo.folders) try { fs.rmdirSync(dir); } catch (e) { /* not empty */ }
  return failed;
}

function serverPid() {
  try {
    const pid = JSON.parse(fs.readFileSync(path.join(bandDir(), 'analytics-server.json'), 'utf8')).pid;
    if (!Number.isInteger(pid) || pid < 1) return 0;
    process.kill(pid, 0);
    return pid;
  } catch (e) { return 0; }
}

function main(argv) {
  const unknown = argv.filter((a) => a !== '--purge' && a !== '--confirm');
  if (unknown.length) {
    process.stderr.write(`unknown option: ${unknown[0]}\nusage: node scripts/uninstall.js [--purge] [--confirm]\n`);
    return 2;
  }
  const purge = argv.includes('--purge');
  const confirm = argv.includes('--confirm');
  // Refs first: dropping them rewrites a summary file that the plan then has to see.
  const refs = purge && confirm && lstat(path.join(getConfigDir(), 'checkpoints'))?.isDirectory() ? dropCheckpointRefs() : [];
  const todo = plan({ purge });
  const say = (text) => process.stdout.write(text + '\n');
  const pid = serverPid();
  const failed = confirm ? [...refs, ...apply(todo)] : [];
  const gone = todo.remove.filter((file) => !confirm || !lstat(file));
  say(confirm ? `Removed ${gone.length}:` : `Dry run, nothing removed. Would remove ${gone.length}:`);
  for (const file of gone) say('  ' + file);
  if (todo.settings && !failed.some((f) => f.path === todo.settings)) say(`  the statusLine entry in ${todo.settings}`);
  if (todo.keep.length) say(`Left ${todo.keep.length}:`);
  for (const k of todo.keep) say(`  ${k.path} (${k.why})`);
  if (pid) say(`The dashboard server may be running (process ${pid}): close it, or it can write files again.`);
  if (!confirm) say(`Run again with ${purge ? '--purge --confirm' : '--confirm'} to remove them.${purge ? ' This cannot be undone.' : ''}`);
  else say('Now remove the plugin itself: claude plugin uninstall bandana, or stop passing --plugin-dir.');
  if (!failed.length) return 0;
  process.stderr.write(`Could not finish ${failed.length}. If a file is in use, close Claude Code and the dashboard, then run this again:\n${failed.map((f) => `  ${f.path} (${f.why})`).join('\n')}\n`);
  return 1;
}

module.exports = { apply, main, plan };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
