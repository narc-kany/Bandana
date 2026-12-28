// bandana — is an agent's earlier result still good? Scope keys, file fingerprints and the reuse decision.
//
// A fingerprint is taken when a run stops. Anything that cannot be shown unchanged is a rerun: a wrong
// "fresh" costs more than running again. Secret files are never opened or listed.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { spawnSync } = require('child_process');
const { isSecretFile } = require('./bandana-secret-files');
const { which } = require('./bandana-which');

const HASHED = 200; // files whose content is hashed one by one
const LISTED = 5000; // past this the set is incomplete and is never called fresh
const BIG = 2 * 1024 * 1024;
const BUDGET_MS = 4000;
const DELTA_SHARE = 0.6;
const NAMEABLE = 50; // a delta lists its files: past this it could not list them all
const LIST_BUDGET_MS = 2500; // one page or check spends no longer than this judging runs
const GUIDE_TTL_MS = 24 * 3600000;
const SKIP_DIR = new Set(['.git', 'node_modules']);
const SCOPE = /^(review|debt|audit|build|inspect|guide):[A-Za-z0-9._\/-]{1,80}$/;

const sha = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);
const shortName = (type) => String(type || 'agent').replace(/^.*:/, '');
const slug = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'general';
// The whole question, not how it starts.
const question = (text) => sha(String(text || '').toLowerCase().replace(/\s+/g, ' ').trim());
function guideKey(label) {
  const all = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'general';
  return all.length > 40 ? all.slice(0, 31) + '-' + sha(all).slice(0, 8) : all;
}

// ---- scope ----

function commonDir(files) {
  let parts = null;
  for (const file of files) {
    const mine = file.split('/').slice(0, -1);
    if (!parts) parts = mine;
    else { let i = 0; while (i < parts.length && parts[i] === mine[i]) i++; parts = parts.slice(0, i); }
  }
  const dir = (parts || []).join('/').replace(/[^A-Za-z0-9._\/-]+/g, '-').slice(0, 80);
  return dir || '.';
}

// What a run looked at, as a key two runs can be matched on.
function scopeOf(run) {
  const name = shortName(run.agentType);
  const button = /^bandana (Review|Debt|Audit)$/.exec(run.label || '')?.[1];
  if (button) return { Review: 'review:diff', Debt: 'debt:markers', Audit: 'audit:repo' }[button];
  // From the label only: the key is written into saved copies, where no prompt text may go.
  if (/guide/i.test(name)) return 'guide:' + guideKey(run.label);
  const edited = run.filesEdited || [];
  if (name === 'trooper-builder') return 'build:' + commonDir(edited.length ? edited : run.filesRead || []);
  return 'inspect:' + commonDir([...(run.filesRead || []), ...edited]);
}

const kindOf = (scopeKey) => String(scopeKey).split(':')[0];
const wholeTree = (scopeKey) => kindOf(scopeKey) === 'debt' || kindOf(scopeKey) === 'audit';

// ---- files ----

// Within one request the same git answer and file hash are asked for again and again.
const once = (memo, key, make) => {
  if (!memo) return make();
  if (!memo.has(key)) memo.set(key, make());
  return memo.get(key);
};

// The same precautions as checkpoints: no inherited GIT_*, no lock, no filters or external programs.
function git(root, args, timeout = BUDGET_MS) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^GIT_/i.test(key)) env[key] = value;
  env.GIT_TERMINAL_PROMPT = '0';
  const program = which('git', root);
  if (!program) return null;
  const ran = spawnSync(program, ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 20 * 1024 * 1024, windowsHide: true });
  return ran.status === 0 ? ran.stdout : null;
}
const nul = (text) => String(text || '').split('\0').filter(Boolean);
const isDir = (file) => { try { return fs.statSync(file).isDirectory(); } catch (e) { return false; } };

// A relative path that stays inside the folder, links included.
function within(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 1024 || rel.includes('\0') || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return false;
  try {
    const inside = path.relative(fs.realpathSync(root), fs.realpathSync(path.join(root, rel)));
    return !inside.startsWith('..') && !path.isAbsolute(inside);
  } catch (e) { return true; } // missing: nothing to follow
}

function walk(root, rel, out, deadline) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries) {
    if (out.length > LISTED || Date.now() > deadline) return;
    const name = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(root, name, out, deadline); }
    else if (e.isFile()) out.push(name);
  }
}

// Everything git would list, or a plain walk where there is no repository.
function tree(root, under, deadline, memo) {
  const listed = once(memo, 'ls|' + root + '|' + under, () => git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', under || '.']));
  if (listed !== null) return nul(listed);
  const out = [];
  walk(root, under && under !== '.' ? under : '', out, deadline);
  return out;
}

// null: no commit to diff against. 'failed': git did not answer, which is not a clean tree.
function changedInGit(root) {
  if (git(root, ['rev-parse', '--verify', '-q', 'HEAD']) === null) return null;
  const diff = git(root, ['diff', '-z', '--name-only', '--relative', '--no-ext-diff', 'HEAD']);
  const others = git(root, ['ls-files', '-z', '--others', '--exclude-standard']);
  return diff === null || others === null ? 'failed' : [...nul(diff), ...nul(others)];
}

// The files a scope covers. `files` is what an inspect or build run read and edited.
function scopeFiles(root, scopeKey, files, deadline, memo) {
  if (wholeTree(scopeKey)) return tree(root, '.', deadline, memo);
  if (scopeKey === 'review:diff') return changedInGit(root) ?? tree(root, '.', deadline, memo);
  if (kindOf(scopeKey) === 'guide') return [];
  const out = [];
  // Grep and Glob name folders.
  for (const rel of files || []) {
    if (!within(root, rel) && rel !== '.') continue;
    if (rel === '.' || isDir(path.join(root, rel))) out.push(...tree(root, rel, deadline, memo));
    else out.push(rel);
  }
  return out;
}

const tidy = (files) => [...new Set(files)]
  .filter((f) => !isSecretFile(f) && !f.split('/').some((part) => SKIP_DIR.has(part))).sort();

function hashOf(root, rel, byContent) {
  const file = path.join(root, rel);
  let stat;
  try { stat = fs.lstatSync(file); } catch (e) { return { hash: 'gone', at: 0 }; }
  try {
    if (stat.isSymbolicLink()) return { hash: 'link:' + sha(fs.readlinkSync(file)), at: stat.mtimeMs };
    if (!stat.isFile()) return { hash: 'other', at: stat.mtimeMs };
    // tradeoff: size and time stand in for content past the caps, hash more if a touch ever costs too many reruns.
    if (!byContent || stat.size > BIG) return { hash: `s${stat.size}t${Math.round(stat.mtimeMs)}`, at: stat.mtimeMs };
    return { hash: sha(fs.readFileSync(file)), at: stat.mtimeMs };
  } catch (e) { return { hash: 'unreadable', at: stat.mtimeMs }; }
}

// { head, branch, files: {path: hash}, digest, count, truncated, newest: {path: mtime} }
function snapshot(root, scopeKey, files, { deadline = Date.now() + BUDGET_MS, memo } = {}) {
  if (!root || !isDir(root)) return null;
  const found = scopeFiles(root, scopeKey, files, deadline, memo);
  const all = found === 'failed' ? [] : tidy(found);
  const listed = all.slice(0, LISTED);
  const hashes = {};
  const times = {};
  const digest = createHash('sha256');
  let truncated = found === 'failed' || all.length > LISTED;
  listed.forEach((rel, i) => {
    if (Date.now() > deadline) { truncated = true; return; }
    const { hash, at } = once(memo, 'f|' + (i < HASHED) + root + '|' + rel, () => hashOf(root, rel, i < HASHED));
    if (i < HASHED) hashes[rel] = hash;
    times[rel] = at;
    digest.update(rel + '\0' + hash + '\n');
  });
  const head = once(memo, 'head|' + root, () => git(root, ['rev-parse', '--verify', '-q', 'HEAD']))?.trim() || null;
  // Staged content can differ from the working copy a review also reads.
  if (scopeKey === 'review:diff') {
    const staged = git(root, ['diff', '--cached', '--raw', '--no-ext-diff']);
    if (staged === null && fs.existsSync(path.join(root, '.git'))) truncated = true;
    digest.update(String(staged || ''));
  }
  return {
    head, branch: once(memo, 'branch|' + root, () => git(root, ['symbolic-ref', '--short', '-q', 'HEAD']))?.trim() || null,
    files: hashes, digest: digest.digest('hex').slice(0, 16), count: listed.length, truncated, times,
  };
}

// The definition and skill a result was written under: a change to either makes it old.
function rulesHash(agentType, scopeKey) {
  const at = (...p) => { try { return fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/\r\n/g, '\n'); } catch (e) { return ''; } };
  const name = shortName(agentType);
  const def = /^[a-z0-9-]+$/.test(name) ? at('agents', name + '.md') : '';
  const kind = kindOf(scopeKey);
  const skill = ['review', 'debt', 'audit'].includes(kind) ? at('skills', 'bandana-' + kind, 'SKILL.md') : '';
  return def || skill ? sha(def + '\0' + skill) : '';
}

// What a run looked at. One that searched the whole project, or had a shell, looked at all of it.
const pathsOf = (run) => [...(run.broad ? ['.'] : []), ...(run.filesRead || []), ...(run.filesEdited || [])];

// What is stored when a run stops. A file written while it ran may not be what the agent saw.
function fingerprint(root, run) {
  const scopeKey = scopeOf(run);
  const edited = new Set(run.filesEdited || []);
  const now = snapshot(root, scopeKey, pathsOf(run));
  if (!now) return null;
  const { times, ...kept } = now;
  const since = run.startedAt || Date.now();
  const written = Object.keys(times).filter((f) => times[f] > since && !edited.has(f));
  const dirty = written.slice(0, NAMEABLE);
  // A file written mid-run that is not tracked one by one cannot be named later: the run is then never reused.
  const unseen = written.length > dirty.length || written.some((f) => !(f in kept.files));
  const committed = Number(git(root, ['log', '-1', '--format=%ct']) || 0) * 1000;
  return {
    scopeKey, fp: {
      ...kept, dirty, unseen, unstable: committed > since && !edited.size, agentName: shortName(run.agentType),
      model: run.model || '', rulesHash: rulesHash(run.agentType, scopeKey),
    },
  };
}

// ---- the decision ----

const out = (decision, reason, changed = [], unchanged = []) => ({ decision, reason, changedFiles: changed.slice(0, 50), unchangedFiles: unchanged.slice(0, 50), changedCount: changed.length, total: changed.length + unchanged.length });

// reuse | delta | rerun, for one finished run against the folder as it is now. `seen` caches snapshots.
function assess(run, { now = Date.now(), ttlMs, force = false, seen = new Map(), deadline } = {}) {
  if (force) return out('rerun', 'a fresh run was asked for');
  if (run.status === 'running') return out('rerun', 'still running');
  if (run.status !== 'done') return out('rerun', 'the last run did not finish cleanly');
  const scopeKey = run.scopeKey;
  const age = now - (run.endedAt || run.startedAt || 0);
  if (scopeKey === 'guide:general') return out('rerun', 'the question was not recorded');
  if (kindOf(scopeKey) === 'guide') {
    const ttl = ttlMs ?? GUIDE_TTL_MS;
    return age <= ttl ? out('reuse', 'a lookup within its time limit') : out('rerun', 'the time limit has passed');
  }
  if (ttlMs !== undefined && age > ttlMs) return out('rerun', 'the time limit has passed');
  if (!run.root || !isDir(run.root)) return out('rerun', 'the project folder is not on record or is gone');
  // What the run's own record already settles, before the folder is read: that is the slow part.
  const fp = run.fp;
  if (!fp && (kindOf(scopeKey) !== 'inspect' || run.broad)) return out('rerun', 'no fingerprint was recorded for this run');
  if (fp) {
    if (fp.rulesHash !== rulesHash(run.agentType, scopeKey)) return out('rerun', 'the agent rules have changed');
    if (fp.unstable) return out('rerun', 'a commit landed while it ran');
    if (fp.truncated) return out('rerun', 'the files could not all be checked');
    if (fp.unseen) return out('rerun', 'files changed while it ran');
  }
  const touched = pathsOf(run);
  const key = 'snap|' + run.root + '|' + scopeKey + '|' + touched.join(',') + '|' + (run.fp ? Object.keys(run.fp.files).join(',') : '');
  const paths = run.fp && kindOf(scopeKey) !== 'review' ? [...Object.keys(run.fp.files), ...touched] : touched;
  let current = seen.get(key);
  if (current === undefined) seen.set(key, (current = snapshot(run.root, scopeKey, paths, { memo: seen, deadline: deadline ?? Date.now() + BUDGET_MS })));
  if (!current) return out('rerun', 'the project folder could not be read');

  if (!fp) {
    // Recorded after the fact: file times are the only evidence, and only for named files.
    if (!current.count || current.truncated) return out('rerun', 'no fingerprint was recorded for this run');
    const newer = Object.keys(current.times).filter((f) => current.times[f] > run.startedAt);
    const gone = Object.keys(current.files).filter((f) => current.files[f] === 'gone');
    return newer.length || gone.length ? out('rerun', 'files changed and no fingerprint was recorded', [...newer, ...gone])
      : out('reuse', 'no file it read has been written since (file times only)', [], Object.keys(current.times));
  }
  if (current.truncated) return out('rerun', 'the files could not all be checked');
  // Past the hashed files only the digest speaks, and it cannot say which file.
  const tail = fp.count > Object.keys(fp.files).length || current.count > Object.keys(current.files).length;
  if (tail && current.digest !== fp.digest) return out('rerun', 'something changed among too many files to name');
  if (scopeKey === 'review:diff' && fp.head !== current.head) return out('rerun', 'HEAD has moved since the review');
  if (!fp.count && !(scopeKey === 'review:diff' && fp.head)) return out('rerun', 'no files were recorded for this run');
  const union = [...new Set([...Object.keys(fp.files), ...Object.keys(current.files)])].sort();
  const dirty = new Set(fp.dirty || []);
  const changed = union.filter((f) => dirty.has(f) || fp.files[f] !== current.files[f]);
  const unchanged = union.filter((f) => !changed.includes(f));
  if (!changed.length) {
    return current.digest === fp.digest ? out('reuse', 'files and agent rules are unchanged', [], unchanged)
      : out('rerun', 'something outside the hashed files changed', [], unchanged);
  }
  if (changed.length > union.length * DELTA_SHARE) return out('rerun', 'most of the files changed', changed, unchanged);
  if (changed.length > NAMEABLE) return out('rerun', 'too many files changed to list', changed, unchanged);
  return out('delta', `${changed.length} of ${union.length} files changed`, changed, unchanged);
}

module.exports = { BIG, GUIDE_TTL_MS, HASHED, LIST_BUDGET_MS, SCOPE, assess, fingerprint, kindOf, question, rulesHash, scopeOf, shortName, slug, snapshot, within };
