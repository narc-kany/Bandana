#!/usr/bin/env node
// Tells a session what the project already has, so that reusing something does not start with a search.
//
//   bandana-map.js [folder]                  names per file or folder, cut to BANDANA_MAP_CHARS characters
//   bandana-map.js --find <symbol> [folder]  where a definition is, as file:first-last
//   bandana-map.js --file <path> [folder]    the outline of one file
//
// Names are found with one set of patterns per language.
// tradeoff: nested and generated definitions are missed, use a real parser if the map has to be complete.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');
const { getConfigDir } = require('./bandana-config');
const { redact } = require('./bandana-redact');
const { resolveGitBin } = require('./bandana-which');

const BUDGET = Number(process.env.BANDANA_MAP_CHARS || 700);
const MAX_READ = 512 * 1024; // of one file
const MAX_FILES = 4000; // read for names
const MAX_LISTED = 5 * MAX_FILES;
const MAX_DEPTH = 6; // folders, without git
const SMALL = 25; // up to this many source files, each gets a line of its own

// Language of a file, by extension.
const LANG = Object.fromEntries(Object.entries({
  py: 'py', js: 'js jsx mjs cjs ts tsx', go: 'go', rs: 'rs', rb: 'rb', jvm: 'java kt swift cs php',
}).flatMap(([lang, extensions]) => extensions.split(' ').map((ext) => [ext, lang])));

const oneOf = (words) => '(?:' + words.join('|') + ')';
const SRC = new RegExp('\\.' + oneOf(Object.keys(LANG)) + '$');

// Folders and files that are tests, build output or someone else's code. Nobody means those by "what we have".
const TEST_DIRS = ['test', 'tests', '__tests__', 'spec'];
const TEST_DIR = new RegExp('^' + oneOf(TEST_DIRS) + '$');
const SKIP_DIR = new RegExp('(?:^|/)' + oneOf([
  'node_modules', 'vendor', 'venv', '\\.venv', '\\.git', '__pycache__',
  'dist', 'build', 'out', 'target', 'coverage', '\\.next',
  'migrations', 'versions', 'fixtures', ...TEST_DIRS,
]) + '(?:/|$)');
const SKIP_FILE = /(?:^|\/)(?:test_[^/]*|[^/]*(?:_test|\.(?:test|spec|gen|min|d))\.[a-z]+)$/;
const SAFE_PATH = /^[-\w.@+$()[\]/]+$/; // the path goes into a prompt
// Folder and file names that promise shared code. They come first when the map has to be cut.
const SHARED = /util|helper|lib|common|shared|service|component|hook|core|model|schema|api/i;

// What a file offers to others. Group 1 is a name, or for `export { ... }` a list of them.
const EXPORTS = {
  js: [
    /^export\s+(?:default\s+|async\s+){0,2}(?:function\*?|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    /^export\s*\{([^}]*)\}/gm,
  ],
  py: ['(?:async\\s+)?def', 'class'].map((word) => new RegExp('^' + word + '\\s+([A-Za-z]\\w*)', 'gm')),
  go: ['func\\s+(?:\\([^)]*\\)\\s*)?', 'type\\s+'].map((head) => new RegExp('^' + head + '([A-Z]\\w*)', 'gm')),
  rs: [/^pub\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+(\w+)/gm],
  rb: [/^\s*(?:module|class|def)\s+([A-Za-z][\w.]*)/gm],
  jvm: [/^\s*(?:public\s+)?(?:static\s+)?(?:final\s+)?(?:record|enum|interface|class)\s+(\w+)/gm],
};

const langOf = (file) => LANG[path.extname(file).slice(1)];

// The name one item of an export list gives away: "a", "type A" and "x as a", or '' for anything else.
function exportedAs(item) {
  const [name, ...before] = item.trim().split(/\s+/).reverse();
  const plain = !before.length || (before.length === 1 && before[0] === 'type') || (before[0] === 'as' && /^[\w$]+$/.test(before[1] || '') &&
    (before.length === 2 || (before.length === 3 && before[2] === 'type')));
  return plain && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?$/.test(name) ? name : '';
}

// Public names in one file, each once. A leading underscore marks a name as private.
function namesIn(file, text) {
  const lang = langOf(file);
  const found = (EXPORTS[lang] || []).flatMap((pattern) => [...text.matchAll(pattern)].flatMap((match) => match[1].split(',').map(exportedAs)));
  if (lang === 'js') found.push(...commonJsNames(text));
  return [...new Set(found)].filter((name) => name && !name.startsWith('_'));
}

// ---- which files ----

// Root .gitignore only, for the walk. tradeoff: no "!" rules or nested files; git handles those
// whenever the project is a repository.
function ignored(root) {
  let text = '';
  try { text = fs.readFileSync(path.join(root, '.gitignore'), 'utf8'); } catch (e) { return () => false; }
  const rules = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('!')).map((line) => {
    const dirOnly = line.endsWith('/');
    let glob = line.replace(/\/+$/, '');
    const anchored = glob.includes('/');
    glob = glob.replace(/^\//, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\?/g, '[^/]')
      .replace(/\*+/g, (stars) => (stars.length > 1 ? '.*' : '[^/]*'));
    return { dirOnly, re: new RegExp((anchored ? '^' : '(^|/)') + glob + '$') };
  });
  return (rel, isDir) => rules.some((r) => (isDir || !r.dirOnly) && r.re.test(rel));
}

// Tracked and new files, as git sees them. Empty without a repository, and in a folder that a repository above ignores.
function gitFiles(root) {
  try {
    const out = execFileSync(resolveGitBin(root), ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: root, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 1 << 26, // Node stops at 1 MiB by default, which a large repository's list passes
    });
    return out.split('\n').filter(Boolean);
  } catch (e) { return []; }
}

function* walk(root, skip, folder = '', depth = 0) {
  let entries = [];
  try { entries = fs.readdirSync(path.resolve(root, folder), { withFileTypes: true }); } catch (e) { /* unreadable: nothing in it is listed */ }
  for (const entry of entries) {
    const rel = folder + entry.name;
    const isFolder = entry.isDirectory();
    if (entry.name.startsWith('.') || skip(rel, isFolder)) continue;
    if (!isFolder) yield rel;
    // Test folders are listed, as git lists them. A caller that wants source only leaves them out with SKIP_DIR.
    else if (depth < MAX_DEPTH && (TEST_DIR.test(entry.name) || !SKIP_DIR.test(entry.name))) yield* walk(root, skip, rel + '/', depth + 1);
  }
}

function listFiles(root) {
  const files = gitFiles(root);
  if (files.length) return files.slice(0, MAX_LISTED);
  for (const file of walk(root, ignored(root))) if (files.push(file) >= MAX_LISTED) break;
  return files;
}

// ---- symbols with line ranges (--find, --file, and the large-read guard) ----

const SYMBOLS = {
  js: [/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b\*?\s*([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+?)?=>|[A-Za-z_$][\w$]*\s*=>|\($)/,
    /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
    /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
    /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/],
  py: [/^\s*(?:async\s+)?def\s+(\w+)/, /^\s*class\s+(\w+)/],
  go: [/^func\s+(?:\([^)]*\)\s*)?(\w+)/, /^type\s+(\w+)/],
  rs: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait)\s+(\w+)/],
  rb: [/^\s*(?:def|class|module)\s+([A-Za-z][\w.]*)/],
  jvm: EXPORTS.jvm.map((re) => new RegExp(re.source)),
};
const METHOD = /^\s+(?:(?:public|private|protected|static|async|get|set|override|readonly)\s+)*\*?\s*(#?[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^;]*(?:\{\s*\}?|\(|,)\s*$/;
const KEYWORD = /^(?:if|for|while|switch|catch|return|function|else|do|with)$/;
const ROUTE = /(?:\b(?:app|router|server|api)\.|^\s*@\w+\.)(get|post|put|patch|delete|route)\(\s*['"`](\/[\w\/:.{}<>*-]*)['"`]/i;

const indentOf = (line) => line.length - line.trimStart().length;
const depth = (line) => (line.match(/[([{]/g) || []).length - (line.match(/[)\]}]/g) || []).length;

// The last line of the block that starts at `from`, judged by indentation.
// tradeoff: a closer at the same column inside a multi-line string ends the block early; a parser fixes that.
function endOf(lines, from) {
  const first = lines[from].replace(/\s+$/, '');
  if (depth(first) === 0 && !/(?:=>|[=:&|+,({\[])$/.test(first) && !(indentOf(lines[from + 1] || '') > indentOf(first) && (lines[from + 1] || '').trim())) return from;
  const base = indentOf(first);
  let last = from;
  for (let i = from + 1; i < lines.length; i++) {
    const text = lines[i].trim();
    if (!text) continue;
    if (indentOf(lines[i]) <= base) {
      if (!/^(?:[)\]}]|end\b)/.test(text)) return last;
      if (!/[([{:]$/.test(text)) return i;
    }
    last = i;
  }
  return last;
}

// [name, signature, first line, last line] for every definition and route in one file.
function symbolsIn(file, text) {
  const lang = langOf(file);
  if (!lang) return [];
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const out = [];
  const add = (name, i, end, label = name) => {
    const params = new RegExp(name.split('.').pop().replace(/[$#]/g, '\\$&') + '\\b[^(]{0,80}(\\([^()]{0,80}\\))').exec(lines[i]);
    out.push([name, label + (params && label === name ? params[1] : ''), i + 1, end + 1]);
  };
  let owner = null; // the enclosing class: { name, end, indent }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.length > 400) continue;
    if (owner && i > owner.end) owner = null;
    const route = ROUTE.exec(line);
    if (route) {
      const label = route[1].toUpperCase() + ' ' + route[2];
      let at = i;
      while (/^\s*@/.test(lines[at] || '')) at++;
      out.push([label, label, i + 1, endOf(lines, Math.min(at, lines.length - 1)) + 1]);
      continue;
    }
    let found = null;
    for (const re of SYMBOLS[lang] || []) if ((found = re.exec(line))) break;
    if (found) {
      const name = owner && /^\s/.test(line) ? owner.name + '.' + found[1] : found[1];
      const end = endOf(lines, i);
      add(name, i, end);
      if (/^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\b/.test(line)) owner = { name: found[1], end, indent: 0 };
      continue;
    }
    if (lang === 'js' && owner && i < owner.end) {
      const method = METHOD.exec(line);
      if (!method || KEYWORD.test(method[1])) continue;
      if (!owner.indent) owner.indent = indentOf(line);
      if (indentOf(line) === owner.indent) add(owner.name + '.' + method[1], i, endOf(lines, i));
    }
  }
  return out;
}

// The names a CommonJS module hands out, which the export patterns above do not see.
function commonJsNames(text) {
  const names = [];
  for (const m of text.matchAll(/^module\.exports\s*=\s*\{([^}]*)\}/gm)) {
    names.push(...m[1].replace(/\/\/.*$/gm, '').split(',').map((s) => s.split(':')[0].trim()));
  }
  for (const m of text.matchAll(/^(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=|^module\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/gm)) names.push(m[1] || m[2]);
  return names.filter((n) => /^[A-Za-z$][\w$]*$/.test(n));
}

const HITS = 20;
const show = (file, s) => redact(file + ':' + s[2] + (s[3] > s[2] ? '-' + s[3] : '') + ' ' + s[1]);

// `--find <symbol>`: exact names first, then names containing it.
function find(query, root = process.cwd()) {
  buildMap(root);
  const files = (readCache(root) || { files: {} }).files;
  const want = String(query || '').toLowerCase();
  if (!want) return 'usage: bandana-map.js --find <symbol>';
  const exact = [];
  const partial = [];
  for (const [file, entry] of Object.entries(files)) {
    for (const s of entry[3] || []) {
      const name = s[0].toLowerCase();
      if (name === want || name.endsWith('.' + want)) exact.push(show(file, s));
      else if (name.includes(want)) partial.push(show(file, s));
    }
  }
  const hits = [...exact, ...partial];
  if (!hits.length) return 'no definition named like "' + query + '" (grep for uses or dynamic names)';
  return hits.slice(0, HITS).join('\n') + (hits.length > HITS ? '\n(' + (hits.length - HITS) + ' more; narrow the name)' : '');
}

// `--file <path>`: the outline of one file.
function outline(target, root = process.cwd(), limit = 80) {
  const wanted = String(target || '').replace(/\\/g, '/');
  let file = path.resolve(root, wanted);
  let text;
  try { text = fs.readFileSync(file, 'utf8').slice(0, MAX_READ); } catch (e) { return 'cannot read ' + wanted; }
  const rel = path.relative(root, file).replace(/\\/g, '/');
  const all = symbolsIn(file, text);
  if (!all.length) return 'no definitions found in ' + rel;
  return all.slice(0, limit).map((s) => show(rel, s)).join('\n') + (all.length > limit ? '\n(' + (all.length - limit) + ' more)' : '');
}

// Per-project cache in <config dir>/cache/<sha256(project dir)>.json: each file's names keyed by
// its mtime and size, plus the last map. A checkout, pull or edit rewrites a file and so changes its
// stat; only those files are read again, and the file list itself is re-listed on every run.
const cachePath = (root) => path.join(getConfigDir(), 'cache', createHash('sha256').update(path.resolve(root)).digest('hex') + '.json');

function readCache(root) {
  try {
    const cache = JSON.parse(fs.readFileSync(cachePath(root), 'utf8'));
    return cache && cache.version === 2 && cache.files ? cache : null;
  } catch (e) { return null; }
}

// The last map built for this project, for when building a fresh one runs out of time.
function cachedMap(root = process.cwd()) {
  const cache = readCache(root);
  return cache && typeof cache.map === 'string' ? cache.map : '';
}

function writeCache(root, cache) {
  try {
    const file = cachePath(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.' + process.pid, JSON.stringify(cache));
    fs.renameSync(file + '.' + process.pid, file);
  } catch (e) { /* a read-only config dir costs the cache, never the map */ }
}

// How the project is run, and where its tests are: what a session otherwise spends its first requests on.
function runLines(root, all) {
  const out = [];
  try {
    const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, '')).scripts || {};
    const rows = Object.entries(scripts).filter(([name, run]) => /^[\w:.-]{1,40}$/.test(name) && typeof run === 'string')
      .map(([name, run]) => name + ' = ' + redact(run).replace(/[\s\x00-\x1f]+/g, ' ').slice(0, 60));
    if (rows.length) out.push('npm scripts: ' + rows.slice(0, 8).join('; ') + (rows.length > 8 ? '; +' + (rows.length - 8) + ' more' : ''));
  } catch (e) { /* no package.json, or not JSON */ }
  const tests = all.filter((f) => SAFE_PATH.test(f) && SRC.test(f) && SKIP_FILE.test(f) && !/(?:^|\/)(?:node_modules|dist|build|vendor)\/|\.(?:gen|min|d)\.[a-z]+$/.test(f)).sort();
  if (tests.length) out.push('tests: ' + tests.slice(0, 12).join(', ') + (tests.length > 12 ? ', +' + (tests.length - 12) + ' more' : ''));
  return out;
}

// [mtime, size, names, symbols] of one file, from the cache while its stat is the same. null when it is no plain file.
function inspect(root, file, before) {
  const stat = fs.lstatSync(path.join(root, file));
  if (!stat.isFile()) return null;
  if (before && before[0] === stat.mtimeMs && before[1] === stat.size) return before;
  const text = fs.readFileSync(path.join(root, file), 'utf8').slice(0, MAX_READ);
  const symbols = symbolsIn(file, text);
  const names = namesIn(file, text);
  // A script that exports nothing is still known by its top-level definitions.
  return [stat.mtimeMs, stat.size, names.length ? names : symbols.map(([name]) => name).filter((name) => /^[A-Za-z$][\w$]*$/.test(name)), symbols];
}

// One line for a file, or for a folder: there every file adds its first names, and in a crowded folder just one.
function describe(place, files, single) {
  const each = single ? 8 : files.length > 8 ? 1 : 3;
  const names = [...new Set(files.flatMap((of) => of.slice(0, each)))];
  return place + ': ' + names.slice(0, 30).join(', ') + (names.length > 30 ? ', ...' : '');
}

function buildMap(root = process.cwd()) {
  const cache = readCache(root);
  const before = cache ? cache.files : {};
  const all = listFiles(root);
  const sources = all.filter((file) => SRC.test(file) && SAFE_PATH.test(file) && !SKIP_DIR.test(file) && !SKIP_FILE.test(file)).slice(0, MAX_FILES);
  const shared = (file) => (SHARED.test(file) ? 0 : 1);
  sources.sort((a, b) => shared(a) - shared(b) || a.localeCompare(b));
  const single = sources.length <= SMALL;

  const files = {};
  const places = new Map();
  for (const file of sources) {
    try { files[file] = inspect(root, file, before[file]); } catch (e) { /* gone or unreadable */ }
    if (!files[file]) { delete files[file]; continue; }
    const names = files[file][2];
    if (!names.length) continue;
    const place = single ? file : path.dirname(file) + '/';
    if (!places.has(place)) places.set(place, []);
    places.get(place).push(names);
  }

  const lines = runLines(root, all);
  let left = BUDGET - lines.join('\n').length;
  let unlisted = 0;
  for (const [place, names] of places) {
    const line = describe(place, names, single);
    if (line.length > left) { unlisted++; continue; }
    lines.push(line);
    left -= line.length + 1;
  }
  if (unlisted) lines.push('(' + unlisted + ' more ' + (single ? 'files' : 'folders') + ' not listed)');
  const map = lines.length ? [
    'Codebase map (what already exists; reuse it, read a file only when you need its details).',
    'Line ranges: node "' + __filename.replace(/\\/g, '/') + '" --find <symbol> | --file <path>',
    ...lines,
  ].join('\n') : '';

  const known = Object.keys(files);
  const same = cache && cache.map === map && known.length === Object.keys(before).length && known.every((file) => files[file] === before[file]);
  if (!same) writeCache(root, { version: 2, files, map });
  return map;
}

module.exports = { buildMap, cachedMap, cachePath, find, listFiles, outline, symbolsIn, SKIP_DIR, SKIP_FILE, SRC };

if (require.main === module) {
  const [first = process.cwd(), value, root] = process.argv.slice(2);
  const modes = { '--find': () => find(value, root), '--file': () => outline(value, root) };
  console.log(modes[first] ? modes[first]() : buildMap(first));
}
