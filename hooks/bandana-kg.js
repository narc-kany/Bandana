// The knowledge graph of one project: what was edited, run, broken and fixed, and how the files depend on each other.
//
// Built from hook events and from reading imports and definitions. No model call, no service, no dependency.
//   record()  one tool call as one redacted line in <base>.kg.pending.jsonl (bandana-kg-capture.js)
//   fold()    turns the waiting lines into nodes and edges; every reader does this first
//   rank()    BM25 finds where to start, Personalized PageRank finds what matters around it
//   slice()   the best of it as plain facts, inside a token budget
//
// Storage is openGraph() of the two memory backends. The switch is the one of memory, plus BANDANA_KG=0 or
// config.json "mem": {"kg": false} for the graph alone.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const mem = require('./bandana-mem');
const jsonl = require('./bandana-mem-jsonl');
const { getMemSettings, isShellSafe, readConfigState, writeFileAtomic } = require('./bandana-config');
const { listFiles, symbolsIn, SKIP_DIR, SRC } = require('./bandana-map');
const { redact } = require('./bandana-redact');
const { isSecretFile } = require('./bandana-secret-files');

const DAY = 86400000;
const MAX_CHARS = 7500; // Claude Code cuts additionalContext at 10,000
const MAX_BUDGET = 1800;
const DEFAULT_BUDGET = 650;
const MAX_ACTIVE = 5000; // nodes ranked
const MAX_FILES = 3000; // files indexed
const MAX_SYMBOLS = 4000; // of a whole project; a file that was edited always gets its own
const FILE_SYMBOLS = 60;
const MAX_READ = 512 * 1024;
const REINDEX_MS = 6 * 60 * 60 * 1000;

const WEIGHTS = {
  fixed_by: 1, failed_with: 0.95, rejected_because: 0.9, edited: 0.85, covers: 0.8, imports: 0.75, targets: 0.7,
  defines: 0.65, calls_or_refs: 0.6, mentions: 0.6, ran: 0.5, checkpointed: 0.5, read: 0.25,
};
const STATIC = new Set(['imports', 'defines', 'covers', 'calls_or_refs']);
const LONG_LIVED = new Set(['fixed_by', 'rejected_because']);
const HALF_LIFE = { long: 45, short: 14 }; // days

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const estimate = (text) => Math.ceil(text.length / 4);
const slashed = (file) => file.replace(/\\/g, '/');
const oneLine = (text) => redact(String(text ?? '')).replace(/\s+/g, ' ').trim();
const exists = (file) => fs.existsSync(file);

// An id never carries what the redactor would hide, and always fits on a command line.
const idOf = (kind, text) => kind + ':' + (/^[\w.@/+-]{1,200}$/.test(text) && redact(text) === text ? text : hash(text));
const fileId = (rel) => idOf('file', rel);
const symbolId = (rel, name) => (fileId(rel) + ':' + (/^[\w.$#-]{1,80}$/.test(name) ? name : hash(name))).replace(/^file:/, 'sym:');
const sessionId = (session) => idOf('sess', String(session));
const commandId = (command) => 'cmd:' + hash(oneLine(command));

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec)\/|(?:^|\/)test_[^/]*$|(?:_test|\.(?:test|spec))\.[a-z]+$/;
const isTest = (rel) => SRC.test(rel) && TEST_FILE.test(rel);

// ---- on or off, and where ----

function enabled() {
  if (process.env.BANDANA_KG === '0' || (readConfigState().config.mem || {}).kg === false) return false;
  return mem.memoryState().on;
}

const pendingFile = (base) => base + '.kg.pending.jsonl';
const usesSqlite = () => mem.configuredBackend() === 'sqlite';
const hasGraph = (base = mem.storeBase()) => ['.kg.jsonl', '.kg.pending.jsonl', '.kg.folding.jsonl'].some((ext) => exists(base + ext)) || (usesSqlite() && exists(base + '.db'));

function openGraph(base) {
  if (usesSqlite()) {
    try { return require('./bandana-mem-sqlite').openGraph(base + '.db'); } catch (e) { if (!mem.sqliteMissing(e)) throw e; }
  }
  return jsonl.openGraph(base + '.kg.jsonl');
}

// fn(graph) with every waiting event folded in, or undefined when the graph is off or, unless create is set, not there.
function withGraph(fn, { base = mem.storeBase(), root = mem.projectDir(), create = false, deadline = Infinity } = {}) {
  if (!enabled() || (!create && !hasGraph(base))) return undefined;
  const graph = openGraph(base);
  try {
    fold(graph, { base, root, deadline });
    return fn(graph);
  } finally { graph.close(); }
}

// ---- events ----

// Appends one event. Everything in it is redacted before the write.
function record(event, base = mem.storeBase()) {
  const { redactValue } = require('./bandana-redact');
  fs.mkdirSync(path.dirname(base), { recursive: true });
  fs.appendFileSync(pendingFile(base), JSON.stringify(redactValue({ ts: Date.now(), ...event })) + '\n', { mode: 0o600 });
}

// For code that knows the project by its root, not by the environment. It never fails: the graph misses one event.
function recordFor(root, event) {
  try {
    if (!enabled()) return;
    const real = (dir) => { try { return fs.realpathSync.native(dir); } catch (e) { return path.resolve(dir); } };
    const base = real(root) === real(mem.projectDir()) ? mem.storeBase() : mem.storeBase(root);
    record(event, base);
  } catch (e) { /* not recorded */ }
}

// The path from the project's root, or '' for a file outside it.
function relative(root, file, cwd = root) {
  const rel = slashed(path.relative(root, path.resolve(cwd, String(file))));
  return rel && !rel.startsWith('../') && rel !== '..' && !path.isAbsolute(rel) ? rel : '';
}

const FILE_IN_TEXT = /(?:[A-Za-z]:)?(?:[\w.@~+-]*[\\/])*[\w.@+-]+\.[A-Za-z]\w{0,5}(?=$|[^\w])/g;
// Project files named in an error or a stack trace, nearest frame first.
function filesIn(text, root, cwd = root, limit = 8) {
  const out = new Set();
  let tries = 0;
  for (const [name] of String(text).slice(0, 20000).replace(/file:\/\/\/?/g, '').matchAll(FILE_IN_TEXT)) {
    if (out.size >= limit || ++tries > 200) break;
    const rel = relative(root, name, cwd) || relative(root, name);
    if (!rel || out.has(rel) || SKIP_DIR.test(rel.replace(TEST_FILE, ''))) continue;
    try { if (fs.statSync(path.join(root, rel)).isFile()) out.add(rel); } catch (e) { /* no such file */ }
  }
  return [...out];
}

// The line that says what went wrong: a named error first, then any failure, then the first line.
function errorLine(text) {
  const lines = redact(String(text)).split('\n').map((l) => l.trim()).filter((l) => l && !/^Exit code \d+$/i.test(l));
  return (lines.find((l) => /\b\w*(?:Error|Exception|Panic)\b[^\n]*:/.test(l)) || lines.find((l) => /\b(?:errors?|fail(?:ed|ure)?|fatal|panic|exception|not found|denied)\b/i.test(l)) || lines[0] || 'failed').slice(0, 200);
}

const TEST_COMMAND = /\b(?:test|tests|jest|vitest|pytest|mocha|tsc|lint|eslint|check|build)\b/i;
const HIDES_STATUS = /[|;]/; // a pipe, "||" or a later command may turn a failure into exit status 0

// ---- fold ----

const node = (graph, spec) => graph.upsertNode(spec);
function link(graph, from, rel, to, { session = '', ts = Date.now(), meta = {}, factor = 1 } = {}) {
  return graph.upsertEdge({ from, to, rel, sessionId: session, weight: WEIGHTS[rel] * factor, ts, meta });
}

function fileNode(graph, rel, { root, ...more } = {}) {
  let size = 0;
  if (root) try { size = fs.statSync(path.join(root, rel)).size; } catch (e) { /* gone */ }
  return node(graph, { id: fileId(rel), type: 'file', label: rel, path: rel, ...(size ? { estTokens: size / 4 } : {}), ...more });
}

const edgesOf = (graph, test) => [...graph.edges.values()].filter(test);

function applyEvent(graph, ev, root) {
  const { ts, s: session = '', k: kind } = ev;
  // A rejected finding comes from the pipeline, which runs outside any session.
  const sess = session && node(graph, { id: sessionId(session), type: 'session', label: 'session ' + String(session).slice(0, 8), sessionId: session, ts, status: kind === 'end' ? 'closed' : 'open' });
  const at = { session, ts };
  const openErrors = (test) => [...graph.nodes.values()].filter((n) => n.type === 'error' && n.status === 'open' && test(n));
  const editedSince = (since) => edgesOf(graph, (e) => e.rel === 'edited' && e.from === sess && e.ts >= since && e.ts <= ts).map((e) => e.to);
  const resolve = (error, files) => {
    for (const file of files) link(graph, error.id, 'fixed_by', file, at);
    node(graph, { id: error.id, type: 'error', status: 'resolved', ts, hit: false });
  };

  if (kind === 'edit' || kind === 'read') {
    const file = fileNode(graph, ev.f, { root, ts, sessionId: session });
    link(graph, sess, kind === 'edit' ? 'edited' : 'read', file, at);
    if (kind === 'edit') {
      refreshStatic(graph, root, ev.f);
      // An edit tool's own failure ("string not found") is over once an edit of that file goes through.
      for (const error of openErrors((n) => n.path === ev.f)) resolve(error, []);
    }
  } else if (kind === 'run' || kind === 'fail') {
    const error = kind === 'fail' && errorLine(ev.e);
    const files = ev.files || [];
    const command = ev.c && node(graph, { id: commandId(ev.c), type: 'command', label: oneLine(ev.c.split('\n')[0]), summary: ev.c, sessionId: session, ts });
    if (command) link(graph, sess, 'ran', command, at);
    if (error) {
      const id = 'err:' + hash(error.replace(/\d+/g, '#') + '\n' + (files[0] || ev.f || ''));
      node(graph, { id, type: 'error', label: error, summary: ev.e, status: 'open', sessionId: session, ts, ...(ev.f ? { path: ev.f } : {}) });
      link(graph, sess, 'failed_with', id, at);
      if (command) link(graph, command, 'failed_with', id, at);
      for (const rel of ev.f ? [ev.f, ...files] : files) link(graph, id, 'mentions', fileNode(graph, rel, { root, ts, hit: false }), at);
      return;
    }
    if (!command) return;
    const mine = new Set(edgesOf(graph, (e) => e.from === command && e.rel === 'failed_with').map((e) => e.to));
    for (const n of openErrors((x) => mine.has(x.id))) resolve(n, editedSince(n.lastSeenTs));
    // Another check passed after a file named in the error was edited: likely the fix, so it is kept as a candidate.
    if (!TEST_COMMAND.test(ev.c) || HIDES_STATUS.test(ev.c)) return;
    for (const n of openErrors((x) => x.sessionId === session)) {
      const named = new Set(edgesOf(graph, (e) => e.from === n.id && e.rel === 'mentions').map((e) => e.to));
      for (const file of editedSince(n.lastSeenTs)) if (named.has(file)) link(graph, n.id, 'fixed_by', file, { ...at, meta: { candidate: true }, factor: 0.5 });
    }
  } else if (kind === 'checkpoint') {
    const id = node(graph, { id: idOf('chk', String(ev.id)), type: 'checkpoint', label: ev.label || 'checkpoint ' + ev.id, summary: ev.note || '', status: 'closed', sessionId: session, ts });
    link(graph, sess, 'checkpointed', id, at);
    for (const rel of (ev.files || []).slice(0, 40)) link(graph, id, 'covers', fileNode(graph, rel, { root, ts, hit: false }), { ...at, meta: { snapshot: true } });
  } else if (kind === 'reopen') {
    graph.removeNodes(['dec:' + hash(ev.f + '\n' + ev.label)]);
  } else if (kind === 'reject') {
    const id = node(graph, { id: 'dec:' + hash(ev.f + '\n' + ev.label), type: 'decision', label: 'rejected: ' + ev.label, summary: ev.reason || '', path: ev.f || '', status: 'closed', sessionId: session, ts });
    if (ev.f) link(graph, id, 'rejected_because', fileNode(graph, ev.f, { root, ts, hit: false }), at);
  }
}

// Takes the waiting events. The fold lock is held until the file is gone, so no event is counted twice.
function fold(graph, { base, root, deadline = Infinity }) {
  const pending = pendingFile(base);
  const work = base + '.kg.folding.jsonl';
  if (!exists(pending) && !exists(work)) return 0;
  return jsonl.withLock(base + '.kg.fold.lock', () => {
    if (!exists(work)) {
      for (let attempt = 0; ; attempt++) {
        try { fs.renameSync(pending, work); break; } catch (e) {
          if (e.code === 'ENOENT' || attempt >= 20) return 0; // taken by another reader, or busy: the next one takes it
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        }
      }
    }
    const events = [];
    let left = [];
    for (const line of fs.readFileSync(work, 'utf8').split('\n')) {
      try { const ev = JSON.parse(line); if (ev && ev.k && (ev.s || ev.k === 'reject' || ev.k === 'reopen')) events.push(ev); } catch (e) { /* empty, or torn by a crash */ }
    }
    events.sort((a, b) => a.ts - b.ts);
    graph.batch(() => {
      if (!graph.meta.root) { graph.setMeta({ root: slashed(root), name: path.basename(root) }); seed(graph, root); }
      for (let i = 0; i < events.length; i++) {
        if (Date.now() > deadline) { left = events.slice(i); break; }
        applyEvent(graph, events[i], root);
      }
    });
    if (left.length) writeFileAtomic(work, left.map((ev) => JSON.stringify(ev) + '\n').join(''));
    else fs.unlinkSync(work);
    return events.length - left.length;
  });
}

// What the notes already recorded, copied once so that a project does not start empty. The notes are only read.
function seed(graph, root) {
  try {
    if (!mem.hasStore()) return;
    mem.withStore((store) => {
      if (!store.all || !store.edges) return;
      const known = new Map(store.all().filter((n) => !n.superseded_by && !n.forgotten_at).map((n) => [n.id, n]));
      const make = (n) => {
        const ts = n.created_at;
        if (n.type === 'session') return node(graph, { id: sessionId(n.metadata.session_id || n.label), type: 'session', label: n.label, sessionId: n.metadata.session_id || '', status: 'closed', ts });
        if (n.type === 'file') return fileNode(graph, n.label, { root, ts });
        if (n.type === 'command') return node(graph, { id: commandId(n.label), type: 'command', label: n.label, summary: n.label, ts });
        // Whether it was ever fixed is not known, so it is not shown as open.
        return node(graph, { id: 'err:' + hash(n.label.replace(/\d+/g, '#') + '\n'), type: 'error', label: n.label, status: 'closed', ts });
      };
      const rels = { touched: 'edited', ran: 'ran', failed_with: 'failed_with' };
      const types = new Set(['session', 'file', 'command', 'error']);
      for (const e of store.edges()) {
        const [a, b] = [known.get(e.source_id), known.get(e.target_id)];
        if (!rels[e.relation] || !a || !b || !types.has(a.type) || !types.has(b.type)) continue;
        link(graph, make(a), rels[e.relation], make(b), { session: a.metadata.session_id || '', ts: e.created_at });
      }
    }, { readOnly: true });
  } catch (e) { /* the graph starts empty */ }
}

// The session's plan, when there is one: steps, the files they name, and recorded fixes.
function addPlan(graph, session) {
  if (!exists(path.join(mem.sessionDir(), jsonl.sessionName(session) + '.jsonl'))) return;
  const tree = mem.openTree(session);
  const live = new Map(tree.all().filter((n) => !n.superseded_by && !n.forgotten_at).map((n) => [n.id, n]));
  graph.batch(() => {
    for (const n of live.values()) {
      if (!jsonl.isSessionId(n.id) || !['goal', 'task'].includes(n.type) || (n.tags || []).includes('subagent')) continue;
      const id = node(graph, { id: idOf('step', jsonl.sessionName(session) + '/' + n.id), type: 'recap_step', label: n.label, summary: n.summary || '', sessionId: session, status: n.status === 'done' ? 'closed' : 'open', ts: n.created_at, hit: false });
      for (const file of new Set([...(n.files || []), ...mem.mentionedFiles(n.label)])) if (graph.nodes.has(fileId(file))) link(graph, id, 'targets', fileId(file), { session, ts: n.created_at });
    }
    for (const e of tree.edges()) {
      if (e.relation !== 'RESOLVED_BY' || !live.has(e.source_id) || !live.has(e.target_id)) continue;
      const [failure, fix] = [live.get(e.source_id), live.get(e.target_id)];
      const from = node(graph, { id: 'err:' + hash(failure.label), type: 'error', label: failure.label, status: 'resolved', sessionId: session, ts: failure.created_at, hit: false });
      const to = node(graph, { id: 'fix:' + hash(fix.label), type: 'fix', label: fix.label, summary: fix.summary || '', status: 'closed', sessionId: session, ts: fix.created_at, hit: false });
      link(graph, from, 'fixed_by', to, { session, ts: e.created_at });
    }
  });
}

// ---- imports, definitions and tests ----

const JS_EXT = ['', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '/index.js', '/index.ts', '/index.tsx'];
const JS_FROM = /(?:^|[\n;])\s*(?:import|export)\b([^'"`;]*?)\bfrom\s*['"]([^'"\n]+)['"]/g;
const JS_BARE = /(?:^|[\n;])\s*import\s*['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g;
const JS_REQUIRE = /(?:(?:const|let|var)\s*\{([^}]*)\}\s*=\s*)?\brequire\(\s*['"]([^'"\n]+)['"]\s*\)/g;
const JS_JOINED = /\bpath\.(?:join|resolve)\(\s*__dirname\s*((?:,\s*['"][^'"\n]+['"]\s*)+)\)/g;
const PY_FROM = /^[ \t]*from\s+(\.*)([\w.]*)\s+import\s+(\([^)]*\)|[^\n#]+)/gm;
const PY_IMPORT = /^[ \t]*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)/gm;

const listed = (text) => String(text || '').replace(/[(){}]/g, ' ').split(',').map((s) => s.trim().split(/\s+as\s+|\s*:\s*/)[0].replace(/^type\s+/, '').trim()).filter((s) => /^[\w$]+$/.test(s));

// [{ file, names }] for every import that lands on a file of the project. has(rel) says whether a file is there.
function importsOf(rel, text, has) {
  const found = new Map();
  const add = (file, names = []) => {
    if (!file || file === rel) return;
    found.set(file, [...new Set([...(found.get(file) || []), ...names])]);
  };
  const dir = path.posix.dirname(rel);
  if (/\.py$/.test(rel)) {
    const module = (base, dotted) => {
      const at = path.posix.normalize(path.posix.join(base, dotted.replace(/\./g, '/')));
      return [at + '.py', at + '/__init__.py'].find((f) => has(f));
    };
    // An absolute import starts at the root, at src/, or at any folder above this file.
    const bases = ['.', 'src'];
    for (let up = dir; up !== '.' && up !== '/'; up = path.posix.dirname(up)) bases.push(up);
    const absolute = (dotted) => bases.map((base) => module(base, dotted)).find(Boolean);
    for (const [, dots, dotted, names] of text.matchAll(PY_FROM)) {
      const base = dots ? path.posix.join(dir, ...Array(dots.length - 1).fill('..')) : '';
      const items = listed(names);
      add(dotted ? (dots ? module(base, dotted) : absolute(dotted)) : undefined, items);
      for (const item of items) add(dots ? module(base, (dotted ? dotted + '.' : '') + item) : dotted ? absolute(dotted + '.' + item) : undefined);
    }
    for (const [, names] of text.matchAll(PY_IMPORT)) for (const name of names.split(',')) add(absolute(name.trim().split(/\s+/)[0]));
    return [...found].map(([file, names]) => ({ file, names }));
  }
  const local = (spec) => {
    const at = path.posix.normalize(path.posix.join(dir, spec));
    if (at.startsWith('../')) return undefined;
    // TypeScript writes "./x.js" for x.ts.
    return JS_EXT.map((ext) => at + ext).find((f) => has(f)) || ['.ts', '.tsx'].map((ext) => at.replace(/\.jsx?$/, ext)).find((f) => has(f));
  };
  const relativeTo = (spec, names) => { if (/^\.{1,2}(?:\/|$)/.test(spec)) add(local(spec), names); };
  for (const [, names, spec] of text.matchAll(JS_FROM)) relativeTo(spec, listed(/\{([^}]*)\}/.exec(names)?.[1]));
  for (const [, a, b] of text.matchAll(JS_BARE)) relativeTo(a || b, []);
  for (const [, names, spec] of text.matchAll(JS_REQUIRE)) relativeTo(spec, listed(names));
  for (const [, parts] of text.matchAll(JS_JOINED)) {
    const joined = [...parts.matchAll(/['"]([^'"\n]+)['"]/g)].map((m) => m[1]).join('/');
    if (SRC.test(joined)) add(local(joined));
  }
  return [...found].map(([file, names]) => ({ file, names }));
}

// foo.test.js, foo_test.py and test_foo.py are about foo, wherever the one source file of that name is.
function testedByName(rel, sources) {
  const name = path.posix.basename(rel).replace(/\.[a-z]+$/, '').replace(/^test_|(?:_test|\.(?:test|spec))$/g, '');
  const same = sources.filter((f) => path.posix.basename(f).replace(/\.[a-z]+$/, '') === name && !isTest(f));
  return same.length === 1 ? same[0] : '';
}

const parsable = (rel) => /\.(?:[cm]?[jt]sx?|py)$/.test(rel);
const isStatic = (e) => STATIC.has(e.rel) && !e.meta.snapshot;

function readSource(root, rel) {
  if (!SRC.test(rel) || isSecretFile(rel)) return null;
  try {
    const file = path.join(root, rel);
    const stat = fs.lstatSync(file);
    return stat.isFile() && stat.size <= MAX_READ ? fs.readFileSync(file, 'utf8') : null;
  } catch (e) { return null; }
}

// One file's own part of the static graph: its definitions, then its imports. Skipped while its hash is the same.
function indexFile(graph, root, rel, { limit = FILE_SYMBOLS, sources = null } = {}) {
  const id = fileId(rel);
  const old = graph.nodes.get(id);
  const text = readSource(root, rel);
  if (text === null) {
    if (old && old.fileHash && !exists(path.join(root, rel))) dropStatic(graph, id, rel);
    return null;
  }
  // The limit is part of the hash: a file that gets edited is read again for its full list of definitions.
  const fileHash = hash(limit + '\n' + text);
  if (old && old.fileHash === fileHash) return null;
  const defined = symbolsIn(rel, text).filter(([name]) => !/^_/.test(name)).slice(0, limit);
  const wanted = new Set(defined.map(([name]) => symbolId(rel, name)));
  graph.removeNodes([...graph.nodes.values()].filter((n) => n.type === 'symbol' && n.path === rel && !wanted.has(n.id)).map((n) => n.id));
  graph.removeEdges((e) => e.from === id && isStatic(e));
  fileNode(graph, rel, { hit: false, estTokens: text.length / 4, fileHash });
  for (const [name, signature, first, last] of defined) {
    const symbol = node(graph, { id: symbolId(rel, name), type: 'symbol', label: name, path: rel, summary: rel + ':' + first + (last > first ? '-' + last : '') + ' ' + signature, estTokens: (last - first + 1) * 10, hit: false });
    link(graph, id, 'defines', symbol);
  }
  return () => {
    if (!parsable(rel)) return;
    const covered = new Set();
    for (const { file, names } of importsOf(rel, text, (f) => exists(path.join(root, f)) && !SKIP_DIR.test(f.replace(TEST_FILE, '')))) {
      const target = fileNode(graph, file, { root, hit: false });
      link(graph, id, 'imports', target);
      for (const name of names) if (graph.nodes.has(symbolId(file, name))) link(graph, id, 'calls_or_refs', symbolId(file, name));
      if (isTest(rel) && !isTest(file)) covered.add(target);
    }
    const byName = isTest(rel) && testedByName(rel, sources || [...graph.nodes.values()].filter((n) => n.type === 'file').map((n) => n.path));
    if (byName) covered.add(fileNode(graph, byName, { root, hit: false }));
    for (const target of covered) link(graph, id, 'covers', target);
  };
}

function dropStatic(graph, id, rel) {
  graph.removeNodes([...graph.nodes.values()].filter((n) => n.type === 'symbol' && n.path === rel).map((n) => n.id));
  graph.removeEdges((e) => isStatic(e) && (e.from === id || e.to === id));
  node(graph, { id, type: 'file', status: 'closed', fileHash: '', hit: false });
}

// After an edit: that file, and what it imports when that was never read.
function refreshStatic(graph, root, rel) {
  const connect = indexFile(graph, root, rel);
  if (!connect) return;
  connect();
  for (const e of edgesOf(graph, (x) => x.from === fileId(rel) && x.rel === 'imports')) {
    const target = graph.nodes.get(e.to);
    if (target && !target.fileHash) indexFile(graph, root, target.path)?.();
  }
  // The names were not known the first time, so the references are added now.
  graph.upsertNode({ id: fileId(rel), type: 'file', fileHash: '', hit: false });
  indexFile(graph, root, rel)?.();
}

// The whole project: definitions of every file first, so that references find them.
function rebuildStatic(graph, root) {
  const files = listFiles(root).map(slashed).filter((f) => SRC.test(f) && !SKIP_DIR.test(f.replace(TEST_FILE, '')) && !isSecretFile(f)).slice(0, MAX_FILES);
  const edited = new Set(edgesOf(graph, (e) => e.rel === 'edited').map((e) => e.to));
  const limit = Math.min(FILE_SYMBOLS, Math.floor(MAX_SYMBOLS / Math.max(1, files.length)));
  const known = new Set(files);
  graph.batch(() => {
    if (!graph.meta.root) graph.setMeta({ root: slashed(root), name: path.basename(root) });
    for (const n of [...graph.nodes.values()]) if (n.type === 'file' && n.fileHash && !known.has(n.path) && !exists(path.join(root, n.path))) dropStatic(graph, n.id, n.path);
    const connect = files.map((rel) => indexFile(graph, root, rel, { limit: edited.has(fileId(rel)) ? FILE_SYMBOLS : limit, sources: files }));
    for (const finish of connect) finish?.();
    graph.setMeta({ indexedAt: Date.now() });
  });
  return { files: files.length, nodes: graph.nodes.size, edges: graph.edges.size };
}

// Whether the index is due. The marker is written first, so parallel hooks do not all start one.
function claimIndex(base) {
  const marker = base + '.kg.index';
  try { if (Date.now() - fs.statSync(marker).mtimeMs < REINDEX_MS) return false; } catch (e) { /* never indexed */ }
  fs.writeFileSync(marker, String(Date.now()));
  return true;
}

// ---- prune ----

// Old, finished history goes, with its edges. Pinned nodes, open errors, recent fixes and files on disk stay.
function prune(graph, { now = Date.now(), days = getMemSettings().closedActionTtlDays } = {}) {
  const limit = now - days * DAY;
  const longLimit = now - Math.max(days * 3, 90) * DAY;
  const before = { nodes: graph.nodes.size, edges: graph.edges.size };
  graph.batch(() => {
    const keep = new Set();
    for (const e of graph.edges.values()) {
      const [from, to] = [graph.nodes.get(e.from), graph.nodes.get(e.to)];
      if (!from || !to) continue;
      if (from.type === 'error' && from.status === 'open') keep.add(to.id);
      if (to.type === 'error' && to.status === 'open') keep.add(from.id);
      if (e.rel === 'fixed_by' && e.ts >= longLimit) { keep.add(from.id); keep.add(to.id); }
    }
    const old = (n) => {
      if (n.pinned || keep.has(n.id) || (n.type === 'error' && n.status === 'open')) return false;
      if (n.type === 'file' || n.type === 'symbol') return n.type === 'file' && n.lastSeenTs < limit && !exists(path.join(graph.meta.root || '', n.path));
      return n.lastSeenTs < (n.type === 'fix' || n.type === 'decision' ? longLimit : limit);
    };
    const gone = [...graph.nodes.values()].filter(old);
    const files = new Set(gone.filter((n) => n.type === 'file').map((n) => n.path));
    graph.removeNodes([...gone, ...[...graph.nodes.values()].filter((n) => n.type === 'symbol' && files.has(n.path))].map((n) => n.id));
    graph.removeEdges((e) => (e.rel === 'read' && e.ts < limit) || !graph.nodes.has(e.from) || !graph.nodes.has(e.to));
  });
  return { nodes: before.nodes - graph.nodes.size, edges: before.edges - graph.edges.size };
}

// Removes what carries exactly this text, and what hangs on it.
const forget = (label) => quietly(() => withGraph((graph) => graph.removeNodes([...graph.nodes.values()].filter((n) => n.label === label || n.path === label).map((n) => n.id))));

// ---- rank ----

// Words of a name: camelCase, snake_case, kebab-case and paths come apart, and the whole word stays too.
function tokenize(text) {
  const out = [];
  for (const word of String(text).match(/[\p{L}\p{N}]+/gu) || []) {
    const parts = word.replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').toLowerCase().split(' ');
    out.push(...parts);
    if (parts.length > 1) out.push(word.toLowerCase());
  }
  return out;
}

const COMMON = new Set('the a an and or of to in on for is it this that with from by as at be are was not no do does did can i we you my our me fix add make why how what when please file error test js ts'.split(' '));
const textOf = (n) => n.label + ' ' + (n.path === n.label ? '' : n.path) + ' ' + n.summary;

// Map(id -> { score, terms }) for the nodes that share a word with the query.
function bm25(nodes, query, { k1 = 1.5, b = 0.75 } = {}) {
  const terms = [...new Set(tokenize(query))].slice(0, 48);
  const hits = new Map();
  if (!terms.length || !nodes.length) return hits;
  const wanted = new Set(terms);
  const count = new Map();
  let total = 0;
  const docs = nodes.map((n) => {
    const words = tokenize(textOf(n));
    const tf = new Map();
    for (const w of words) if (wanted.has(w)) tf.set(w, (tf.get(w) || 0) + 1);
    for (const w of tf.keys()) count.set(w, (count.get(w) || 0) + 1);
    total += words.length;
    return { n, tf, size: words.length };
  });
  const average = total / docs.length || 1;
  for (const { n, tf, size } of docs) {
    if (!tf.size) continue;
    let score = 0;
    for (const [w, f] of tf) {
      const idf = Math.log(1 + (docs.length - count.get(w) + 0.5) / (count.get(w) + 0.5));
      score += (COMMON.has(w) ? 0.1 : 1) * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * size / average));
    }
    hits.set(n.id, { score, terms: [...tf.keys()].filter((w) => !COMMON.has(w)) });
  }
  return hits;
}

// What is left of an edge's weight at this time, from 0 to 1.
function decay(graph, e, now) {
  if (STATIC.has(e.rel) && !e.meta.snapshot) return 1;
  const [from, to] = [graph.nodes.get(e.from), graph.nodes.get(e.to)];
  if (from.pinned || to.pinned || (from.type === 'error' && from.status === 'open') || (to.type === 'error' && to.status === 'open')) return 1;
  const life = LONG_LIVED.has(e.rel) ? HALF_LIFE.long : HALF_LIFE.short;
  return Math.exp(-Math.LN2 * Math.max(0, now - e.ts) / DAY / life);
}

const REVERSE = 0.65;
const ALPHA = 0.25;
const STEPS = 15;
const HUB = 8; // edges into a node before it counts as a hub

// Personalized PageRank. seeds: Map(id -> mass). Every node shares out its rank by edge weight, over the weight its
// edges had when new: what decay and hub damping take away goes back to the seeds, so an old edge stays weak even
// when it is a node's only one.
function pagerank(graph, active, seeds, now) {
  const index = new Map(active.map((n, i) => [n.id, i]));
  const size = active.length;
  const from = [];
  const to = [];
  const weight = [];
  const base = new Float64Array(size);
  const degree = new Float64Array(size);
  const add = (a, b, full, left) => { from.push(a); to.push(b); weight.push(full * left); base[a] += full; degree[b]++; };
  for (const e of graph.edges.values()) {
    const [a, b] = [index.get(e.from), index.get(e.to)];
    if (a === undefined || b === undefined) continue;
    const left = decay(graph, e, now);
    add(a, b, e.weight, left);
    add(b, a, e.weight * REVERSE, left);
  }
  for (let i = 0; i < from.length; i++) {
    weight[i] /= base[from[i]];
    if (degree[to[i]] > HUB) weight[i] *= Math.sqrt(HUB / degree[to[i]]);
  }
  const p = new Float64Array(size);
  let mass = 0;
  for (const [id, m] of seeds) if (index.has(id)) { p[index.get(id)] += m; mass += m; }
  if (!mass) return new Map();
  for (let i = 0; i < size; i++) p[i] /= mass;
  let r = Float64Array.from(p);
  for (let step = 0; step < STEPS; step++) {
    const next = new Float64Array(size);
    for (let i = 0; i < from.length; i++) next[to[i]] += r[from[i]] * weight[i];
    let kept = 0;
    for (let i = 0; i < size; i++) kept += next[i] *= 1 - ALPHA;
    let delta = 0;
    for (let i = 0; i < size; i++) { next[i] += (1 - kept) * p[i]; delta += Math.abs(next[i] - r[i]); }
    r = next;
    if (delta < 1e-4) break;
  }
  return new Map(active.map((n, i) => [n.id, r[i]]));
}

// Files changed in the working tree, as ids of this graph.
function gitChanged(graph, root) {
  const out = new Set();
  for (const line of mem.git(['-c', 'core.quotepath=off', 'status', '--porcelain'], root).split('\n').slice(0, 200)) {
    let file = (/^\s*\S{1,2}\s+(?:.* -> )?"?(.+?)"?$/.exec(line) || [])[1];
    // git names files from the top of the repository, which may be above the project.
    while (file && !graph.nodes.has(fileId(file))) file = file.includes('/') ? file.slice(file.indexOf('/') + 1) : '';
    if (file) out.add(fileId(file));
    if (out.size >= 40) break;
  }
  return [...out];
}

// Where the walk starts: each kind of evidence has a fixed share, split over its nodes, so many small ones never drown one.
function seedsFor(graph, active, { session, query, file, changed = [], now }) {
  const seeds = new Map();
  const share = (mass, entries) => {
    const total = entries.reduce((sum, [, m]) => sum + m, 0);
    if (total > 0) for (const [id, m] of entries) seeds.set(id, (seeds.get(id) || 0) + mass * m / total);
  };
  const sess = session && sessionId(session);
  const hits = query ? bm25(active, query) : new Map();
  const best = Math.max(0, ...[...hits.values()].map((h) => h.score));
  share(1, [...hits].filter(([, h]) => h.score >= best * 0.25).map(([id, h]) => [id, h.score]));
  if (file) share(1, [[fileId(file), 1]]);
  const open = active.filter((n) => n.type === 'error' && n.status === 'open' && (!sess || n.sessionId === session));
  const direct = sess ? edgesOf(graph, (e) => e.from === sess && (e.rel === 'edited' || e.rel === 'read')) : [];
  const anchors = query || file ? 0.35 : 1; // a question comes before what the session happens to be doing
  share(0.4 * anchors, open.map((n) => [n.id, 1]));
  share(0.35 * anchors, direct.filter((e) => e.rel === 'edited').map((e) => [e.to, decay(graph, e, now)]));
  share(0.05 * anchors, direct.filter((e) => e.rel === 'read').map((e) => [e.to, decay(graph, e, now)]));
  share(0.2 * anchors, changed.map((id) => [id, 1]));
  // Nothing to go by: start from the latest activity.
  if (!seeds.size) share(1, active.filter((n) => !['file', 'symbol'].includes(n.type) || n.hitCount).sort((a, b) => b.lastSeenTs - a.lastSeenTs).slice(0, 12).map((n) => [n.id, 1]));
  return { seeds, hits };
}

function activeNodes(graph) {
  const all = [...graph.nodes.values()].filter((n) => !(n.type === 'file' && n.status === 'closed' && !n.hitCount));
  if (all.length <= MAX_ACTIVE) return all;
  return all.sort((a, b) => (a.type === 'symbol') - (b.type === 'symbol') || b.hitCount - a.hitCount || b.lastSeenTs - a.lastSeenTs).slice(0, MAX_ACTIVE);
}

// { ids, score, hits, seeds }: every reached node, best first. Scores are relative to the best one.
function rank(graph, options = {}) {
  const now = options.now || Date.now();
  const active = activeNodes(graph);
  const { seeds, hits } = seedsFor(graph, active, { ...options, now });
  const raw = pagerank(graph, active, seeds, now);
  const top = Math.max(0, ...raw.values()) || 1;
  const score = new Map([...raw].filter(([, r]) => r > 0).map(([id, r]) => [id, r / top]));
  return { ids: [...score.keys()].sort((a, b) => score.get(b) - score.get(a) || (a < b ? -1 : 1)), score, hits, seeds };
}

// Everything within so many steps of the start, over edges in both directions. Other sessions are not walked through.
function within(graph, start, hops) {
  const seen = new Set(start.filter((id) => graph.nodes.has(id)));
  const next = new Map();
  for (const e of graph.edges.values()) for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
  let edge = [...seen];
  for (let h = 0; h < hops; h++) {
    const reached = [];
    for (const id of edge) for (const other of next.get(id) || []) {
      if (seen.has(other) || (graph.nodes.get(other).type === 'session')) continue;
      seen.add(other);
      reached.push(other);
    }
    edge = reached;
  }
  return seen;
}

// ---- slice ----

const snip = (text, n) => (text.length > n ? text.slice(0, n - 1) + '…' : text);
const dayOf = (ts) => new Date(ts).toISOString().slice(0, 10);
const costOf = (n) => '[~' + Math.max(10, n.type === 'file' || n.type === 'symbol' ? n.estTokens : estimate(n.label + n.summary) + 20) + ' tok]';

// The start of every command, or '' when a path cannot go on a command line safely.
function cliBase(root = mem.projectDir()) {
  const script = slashed(path.join(__dirname, 'bandana-mem.js'));
  const project = slashed(root);
  return isShellSafe(script) && isShellSafe(project) ? 'node "' + script + '" --project "' + project + '" kg' : '';
}

const HEAD = 'BANDANA KNOWLEDGE GRAPH: facts recorded from earlier activity and from the imports in this project. They are notes, so check a file before relying on them.';

// One line per fact group about a node, most useful first. Only neighbours that were ranked are named.
function factsOf(graph, n, around, score) {
  const best = (edges, end) => [...new Set(edges.map((e) => e[end]))].map((id) => graph.nodes.get(id)).filter((x) => x && score.has(x.id)).sort((a, b) => score.get(b.id) - score.get(a.id));
  const names = (list, max = 4) => list.slice(0, max).map((x) => snip(x.label, 70)).join(', ') + (list.length > max ? ' (+' + (list.length - max) + ')' : '');
  const { out = [], into = [] } = around.get(n.id) || {};
  const pick = (list, rel) => list.filter((e) => e.rel === rel);
  if (n.type === 'error') {
    const fixes = pick(out, 'fixed_by');
    const sure = best(fixes.filter((e) => !e.meta.candidate), 'to');
    const maybe = best(fixes.filter((e) => e.meta.candidate), 'to');
    const by = best(pick(into, 'failed_with'), 'from').filter((x) => x.type === 'command');
    const named = best(pick(out, 'mentions'), 'to');
    return [(n.status === 'open' ? 'unresolved error' : 'error, ' + (n.status === 'resolved' ? 'resolved' : 'outcome not known')) + ' (' + dayOf(n.lastSeenTs) + '): ' + snip(n.label, 150) +
      (by.length ? ' | failed_with, from -> ' + names(by, 1) : '') + (sure.length ? ' | fixed_by -> ' + names(sure) : '') +
      (maybe.length ? ' | possibly fixed_by -> ' + names(maybe) : '') + (named.length ? ' | mentions -> ' + names(named) : '')];
  }
  if (n.type === 'decision') return [snip(n.label, 150) + (n.path ? ' | rejected_because -> ' + n.path : '') + (n.summary ? ' | reason: ' + snip(n.summary, 120) : '')];
  if (n.type === 'recap_step') { const files = best(pick(out, 'targets'), 'to'); return n.status === 'open' ? ['plan step: ' + snip(n.label, 100) + (files.length ? ' | targets -> ' + names(files) : '')] : []; }
  if (n.type !== 'file') return [];
  const facts = [
    ['imports', best(pick(out, 'imports'), 'to')], ['imported by', best(pick(into, 'imports').filter((e) => !isTest(graph.nodes.get(e.from).path)), 'from')],
    ['covers', best(pick(out, 'covers'), 'to')], ['covered by', best(pick(into, 'covers').filter((e) => !e.meta.snapshot), 'from')],
  ].filter(([, list]) => list.length).map(([word, list]) => word + ' -> ' + names(list));
  const edits = pick(into, 'edited');
  if (edits.length) facts.unshift('edited ' + dayOf(Math.max(...edits.map((e) => e.ts))));
  return facts.length ? [n.path + ' | ' + facts.join(' | ')] : [];
}

// The context block. tokens is an estimate at four characters each. text is '' when there is nothing to say.
function slice(graph, { budget = DEFAULT_BUDGET, hops = 2, index = false, only, ...options } = {}) {
  const ranked = rank(graph, options);
  const scoped = options.session || options.query || options.file || only;
  const near = scoped ? within(graph, only || [...(options.session ? [sessionId(options.session)] : []), ...ranked.seeds.keys()], hops) : null;
  const ids = ranked.ids.filter((id) => !near || near.has(id));
  const empty = { text: '', tokens: 0, ids, ranked, used: [] };
  if (!ids.length) return empty;
  const limit = Math.min(MAX_CHARS, 4 * Math.min(MAX_BUDGET, Math.max(60, Math.floor(budget))));
  const around = new Map();
  const at = (id) => { if (!around.has(id)) around.set(id, { out: [], into: [] }); return around.get(id); };
  for (const e of graph.edges.values()) { at(e.from).out.push(e); at(e.to).into.push(e); }

  const command = cliBase(graph.meta.root);
  const foot = command ? 'Any id opens with: ' + command + ' node <id>' : '';
  const titles = ['Active dependency and causal slice:', 'More, by rank (id, about, estimated cost to read):'];
  let left = limit - HEAD.length - foot.length - titles.join('').length - 40;
  const take = (line, room) => { if (line.length + 1 > room) return false; left -= line.length + 1; return true; };
  const used = new Set();
  const facts = [];
  // Open errors, recorded fixes and rejections come before dependencies of the same rank class.
  const first = (n) => (n.type === 'error' && n.status === 'open' ? 0 : n.type === 'error' && (around.get(n.id)?.out || []).some((e) => e.rel === 'fixed_by') ? 1 : n.type === 'decision' ? 2 : 3);
  const top = ids.slice(0, 60).map((id) => graph.nodes.get(id));
  const causal = top.slice().sort((a, b) => first(a) - first(b)).filter((n) => first(n) < 3).slice(0, 6);
  const reserve = Math.floor(left * (index ? 0.6 : 0.3)); // kept for the index
  for (const n of [...causal, ...top.filter((x) => !causal.includes(x))]) {
    if (facts.length >= 24) break;
    for (const line of factsOf(graph, n, around, ranked.score)) if (take(line, left - reserve)) { facts.push(line); used.add(n.id); }
  }
  const more = [];
  // The index reaches past the slice: near ones first, then whatever else ranked.
  for (const id of new Set([...ids, ...ranked.ids])) {
    if (more.length >= 20) break;
    const n = graph.nodes.get(id);
    if (used.has(id) || n.type === 'session') continue;
    const line = n.id + (n.id.endsWith(':' + n.label) ? '' : ' ' + snip(n.label, 60)) + ' ' + costOf(n);
    if (take(line, left)) { more.push(line); used.add(id); }
  }
  if (!facts.length && !more.length) return empty;
  const text = [HEAD, ...(facts.length ? [titles[0], ...facts] : []), ...(more.length ? [titles[1], ...more] : []), foot].filter(Boolean).join('\n');
  return { text, tokens: estimate(text), ids, ranked, used: [...used] };
}

// ---- one node, figures, sessions ----

function describe(graph, id) {
  const n = graph.nodes.get(id) || [...graph.nodes.values()].find((x) => x.path === id && x.type === 'file');
  if (!n) return '';
  const now = Date.now();
  const lines = [n.id + ' (' + n.type + (n.status ? ', ' + n.status : '') + (n.pinned ? ', pinned' : '') + ')', '  ' + n.label];
  if (n.summary && n.summary !== n.label) lines.push('  ' + n.summary);
  if (n.path && n.path !== n.label) lines.push('  path ' + n.path);
  lines.push('  first seen ' + dayOf(n.firstSeenTs) + ', last seen ' + dayOf(n.lastSeenTs) + ', used ' + n.hitCount + ' times, ' + costOf(n));
  const rows = edgesOf(graph, (e) => e.from === n.id || e.to === n.id).sort((a, b) => b.weight * decay(graph, b, now) - a.weight * decay(graph, a, now));
  for (const e of rows.slice(0, 40)) {
    const other = graph.nodes.get(e.from === n.id ? e.to : e.from);
    lines.push('  ' + (e.from === n.id ? e.rel + ' -> ' : 'from ' + e.rel + ' <- ') + other.id + (other.id.endsWith(':' + other.label) ? '' : ' ' + snip(other.label, 90)) + (e.meta.candidate ? ' (candidate)' : ''));
  }
  if (rows.length > 40) lines.push('  (' + (rows.length - 40) + ' more edges)');
  return lines.join('\n');
}

function hubs(graph, count = 5) {
  const degree = new Map();
  for (const e of graph.edges.values()) for (const id of [e.from, e.to]) degree.set(id, (degree.get(id) || 0) + 1);
  return [...degree].sort((a, b) => b[1] - a[1]).slice(0, count).map(([id, edges]) => ({ id, label: graph.nodes.get(id)?.label || id, edges }));
}

function byType(nodes) {
  const out = Object.fromEntries(jsonl.GRAPH_TYPES.map((t) => [t, 0]));
  for (const n of nodes) out[n.type]++;
  return out;
}

function sessionsOf(graph) {
  const count = new Map();
  for (const e of graph.edges.values()) if (graph.nodes.get(e.from)?.type === 'session') count.set(e.from, (count.get(e.from) || 0) + 1);
  return [...graph.nodes.values()].filter((n) => n.type === 'session' && count.has(n.id)).sort((a, b) => b.lastSeenTs - a.lastSeenTs).slice(0, 200)
    .map((n) => ({ id: n.sessionId, title: n.label, nodes: 1 + count.get(n.id), edges: count.get(n.id), lastSeenTs: n.lastSeenTs }));
}

// What the dashboard draws. session is an id or 'all'; without one, the latest session that has any nodes.
function view(graph, { session, hops = 1, types = [], q = '', budget = DEFAULT_BUDGET, limit = 400, changed } = {}) {
  const now = Date.now();
  const availableSessions = sessionsOf(graph);
  const chosen = session === 'all' ? '' : session || availableSessions[0]?.id || '';
  const options = { session: chosen || undefined, query: q || undefined, changed, now };
  const cut = slice(graph, { ...options, budget, hops: Math.max(1, hops) });
  const near = chosen ? within(graph, [sessionId(chosen)], 1 + hops) : null;
  const { ids, score, hits } = cut.ranked;
  // Nodes the walk gave no rank are still part of the session.
  const all = [...new Set([...ids, ...(near || graph.nodes.keys())])].filter((id) => !near || near.has(id)).map((id) => graph.nodes.get(id)).filter(Boolean);
  const wanted = types.length ? all.filter((n) => types.includes(n.type)) : all;
  const nodes = wanted.slice(0, limit);
  const shown = new Set(nodes.map((n) => n.id));
  const edges = edgesOf(graph, (e) => shown.has(e.from) && shown.has(e.to)).map((e) => ({ ...e, decay: Number(decay(graph, e, now).toFixed(3)) }));
  const recency = new Map();
  for (const e of edges) for (const id of [e.from, e.to]) recency.set(id, Math.max(recency.get(id) || 0, e.decay));
  return {
    session: chosen || 'all', hops,
    nodes: nodes.map((n) => ({
      ...n, fileHash: undefined, test: n.type === 'file' && isTest(n.path), score: Number((score.get(n.id) || 0).toFixed(4)),
      decay: recency.get(n.id) ?? 1, ...(q ? { match: hits.has(n.id) } : {}),
    })),
    edges,
    stats: { nodes: all.length, edges: edges.length, graphNodes: graph.nodes.size, graphEdges: graph.edges.size, byType: byType(all), hubs: hubs(graph) },
    rankedIds: ids.slice(0, limit), contextSliceText: cut.text, contextSliceEstTokens: cut.tokens,
    truncatedCount: wanted.length - nodes.length, availableSessions, cli: cliBase(graph.meta.root),
  };
}

// ---- what the hooks add ----

const quietly = (work) => { try { return work() || ''; } catch (e) { return ''; } };

// Session start. A resumed or forked session keeps its cached prompt, so it gets nothing new.
const startContext = (source, session) => quietly(() => {
  if (!['compact', 'startup', 'clear'].includes(source)) return '';
  return withGraph((graph) => {
    if (graph.nodes.size < 3) return '';
    if (source === 'compact') return slice(graph, { session, budget: 750, changed: gitChanged(graph, mem.projectDir()) }).text;
    return slice(graph, { budget: 350, index: true }).text;
  });
});

// Before a compaction: where the session stands, kept as a node of its own.
const saveFrontier = (session) => quietly(() => withGraph((graph) => {
  const cut = slice(graph, { session, budget: 750 });
  if (!session || !cut.used.length || !graph.nodes.has(sessionId(session))) return;
  graph.batch(() => {
    const id = node(graph, { id: idOf('chk', 'compact-' + jsonl.sessionName(session)), type: 'checkpoint', label: 'before compaction of session ' + String(session).slice(0, 8), summary: cut.used.slice(0, 8).map((x) => graph.nodes.get(x).label).join('; '), status: 'closed', sessionId: session });
    link(graph, sessionId(session), 'checkpointed', id, { session });
    graph.removeEdges((e) => e.from === id);
    for (const file of cut.used.filter((x) => graph.nodes.get(x).type === 'file').slice(0, 20)) link(graph, id, 'covers', file, { session, meta: { snapshot: true } });
  });
}));

const subagentContext = (session) => quietly(() => withGraph((graph) => (graph.nodes.size < 3 ? '' : slice(graph, { session, budget: 500, hops: 2 }).text)));

const HINT_SCORE = 6;
// One earlier fix or rejection that clearly matches the prompt, once per session. Otherwise ''.
const promptHint = (session, prompt) => quietly(() => {
  if (!session || String(prompt).trim().length < 12) return '';
  return withGraph((graph) => {
    const fixed = new Set(edgesOf(graph, (e) => (e.rel === 'fixed_by' && !e.meta.candidate) || e.rel === 'rejected_because').map((e) => e.from));
    if (!fixed.size) return '';
    const told = path.join(mem.sessionDir(), jsonl.sessionName(session) + '.hints');
    let seen = [];
    try { seen = fs.readFileSync(told, 'utf8').split('\n'); } catch (e) { /* none yet */ }
    // Scored against the whole graph, so that a word every file uses counts for little.
    const [best] = [...bm25(activeNodes(graph), prompt)].filter(([id, h]) => fixed.has(id) && !seen.includes(id) && h.score >= HINT_SCORE && h.terms.length >= 2).sort((a, b) => b[1].score - a[1].score);
    if (!best) return '';
    const n = graph.nodes.get(best[0]);
    const around = new Map([[n.id, { out: edgesOf(graph, (e) => e.from === n.id), into: edgesOf(graph, (e) => e.to === n.id) }]]);
    const [line] = factsOf(graph, n, around, new Map([...graph.nodes.keys()].map((id) => [id, 1])));
    fs.mkdirSync(path.dirname(told), { recursive: true });
    fs.appendFileSync(told, n.id + '\n', { mode: 0o600 });
    return snip('BANDANA KNOWLEDGE GRAPH: recorded earlier in this project, and it may apply here: ' + line, 880);
  });
});

// ---- the dashboard's copy ----

// Every project's graph: { key, name, root, base }. The key is what a page may ask for; a path never is.
function projects() {
  let names = [];
  try { names = fs.readdirSync(mem.memDir()); } catch (e) { return []; }
  const ext = usesSqlite() ? '.db' : '.kg.jsonl';
  const out = [];
  for (const file of names.filter((f) => f.endsWith(ext) && /^[0-9a-f]{64}\./.test(f))) {
    const base = path.join(mem.memDir(), file.slice(0, -ext.length));
    try {
      const graph = openGraph(base);
      try { if (graph.meta.root) out.push({ key: path.basename(base).slice(0, 16), name: graph.meta.name, root: graph.meta.root, base, lastSeenTs: Math.max(0, ...[...graph.nodes.values()].filter((n) => n.type === 'session').map((n) => n.lastSeenTs)) }); } finally { graph.close(); }
    } catch (e) { /* unreadable: not offered */ }
  }
  return out.sort((a, b) => b.lastSeenTs - a.lastSeenTs);
}

const snapshotFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(require('os').homedir(), '.config'), 'bandana', 'band', 'kg.json');

// The latest session, small enough to be written into a saved page.
function saveSnapshot(graph, session) {
  const seen = view(graph, { session, hops: 2, limit: 80 });
  if (!seen.nodes.length) return;
  // A saved page may be passed on, so the folders of this machine stay out of it.
  const cli = 'node hooks/bandana-mem.js kg';
  const contextSliceText = seen.cli ? seen.contextSliceText.replace(seen.cli, cli) : seen.contextSliceText;
  writeFileAtomic(snapshotFile(), JSON.stringify({ ...seen, cli, contextSliceText, project: graph.meta.name || '', availableSessions: seen.availableSessions.filter((s) => s.id === seen.session), savedAt: Date.now() }));
}

// The end of a turn: fold, add the plan, refresh the copy for saved pages.
const onStop = (session, { deadline } = {}) => quietly(() => withGraph((graph) => {
  addPlan(graph, session);
  if (!deadline || Date.now() < deadline) saveSnapshot(graph, session);
}, { deadline }));

// ---- commands ----

const USAGE = 'kg slice [--session <id>] [--query <text>] [--file <path>] [--hops 1|2] [--budget 650] [--json] | kg node <id> | kg stats [--session <id>] | kg rebuild-static';

// The answer to one `kg` command, as plain text.
function run([verb, ...rest], flags = {}, session = '') {
  if (!enabled()) return 'The knowledge graph is off (memory is off, or BANDANA_KG=0 or "mem": {"kg": false} is set).';
  const usage = 'usage: ' + USAGE;
  if (verb === 'rebuild-static') {
    const done = withGraph((graph) => rebuildStatic(graph, mem.projectDir()), { create: true });
    return 'Indexed ' + done.files + ' files: ' + done.nodes + ' nodes and ' + done.edges + ' edges in the graph.';
  }
  const target = typeof flags.session === 'string' ? flags.session : session;
  const answer = {
    slice() {
      const [budget, hops] = [flags.budget === undefined ? DEFAULT_BUDGET : Number(flags.budget), flags.hops === undefined ? 2 : Number(flags.hops)];
      if (rest.length || !Number.isInteger(budget) || budget < 60 || ![1, 2].includes(hops)) return usage;
      return withGraph((graph) => {
        const file = flags.file && relative(mem.projectDir(), flags.file, mem.projectDir());
        if (flags.file && !graph.nodes.has(fileId(file))) return 'Nothing is recorded about ' + redact(flags.file) + '.';
        const cut = slice(graph, { session: target || undefined, query: flags.query, file, hops, budget, changed: gitChanged(graph, mem.projectDir()) });
        if (flags.json) return JSON.stringify({ text: cut.text, estTokens: cut.tokens, ids: cut.used });
        return cut.text || 'Nothing recorded matches.';
      });
    },
    node: () => (rest.length !== 1 ? usage : withGraph((graph) => describe(graph, rest[0]) || 'There is no node ' + redact(rest[0]) + '.')),
    stats: () => (rest.length ? usage : withGraph((graph) => {
      const cut = slice(graph, { session: target || undefined });
      const nodes = target ? [...within(graph, [sessionId(target)], 1)].map((id) => graph.nodes.get(id)) : [...graph.nodes.values()];
      return [(target ? 'session ' + target + ': ' : '') + nodes.length + ' nodes' + (target ? '' : ', ' + graph.edges.size + ' edges') + ' (' + graph.backend + ')',
        Object.entries(byType(nodes)).filter(([, n]) => n).map(([t, n]) => t + ' ' + n).join(', '),
        'slice at the default budget: ~' + cut.tokens + ' tokens, estimated',
        'most connected: ' + hubs(graph).map((h) => h.label + ' (' + h.edges + ')').join(', ')].join('\n');
    })),
  }[verb];
  return answer ? redact(answer() ?? 'No graph is recorded for this project yet. It fills in as files are edited and commands run; `kg rebuild-static` reads the imports now.') : usage;
}

// One answer for the dashboard. project is a key or a name from projects(), session an id, its first 8 or more
// characters, or 'all'. null when there is no such project or session.
function query({ project = '', session = '', ...options } = {}) {
  if (!enabled()) return { ok: true, off: true, projects: [] };
  const list = projects();
  const open = (one, fn) => withGraph(fn, { base: one.base, root: one.root });
  const find = (graph) => sessionsOf(graph).find((s) => s.id === session || (session.length >= 8 && s.id.startsWith(session)))?.id;
  let candidates = list.filter((one) => !project || one.key === project || one.name === project);
  if (session && session !== 'all') candidates = candidates.filter((one) => open(one, find));
  const [chosen] = candidates;
  const known = list.map(({ key, name }) => ({ key, name }));
  if (!chosen) return project || session ? null : { ok: true, projects: known };
  return open(chosen, (graph) => ({
    ok: true, project: chosen.key, projects: known,
    ...view(graph, { ...options, session: session && session !== 'all' ? find(graph) : session, changed: gitChanged(graph, chosen.root) }),
  }));
}

module.exports = {
  WEIGHTS, USAGE, addPlan, applyEvent, bm25, claimIndex, commandId, decay, describe, enabled, fileId, filesIn, fold, forget, gitChanged, hasGraph, importsOf, isTest,
  onStop, openGraph, pagerank, projects, promptHint, prune, query, rank, rebuildStatic, record, recordFor, relative, run, saveFrontier, saveSnapshot, sessionId, slice, snapshotFile,
  startContext, subagentContext, symbolId, tokenize, view, withGraph, within,
};
