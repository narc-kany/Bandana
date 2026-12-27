// bandana-mem — the `/bandana mem` verbs beyond the seven text ones in bandana-mem.js: status, on,
// off, list, show, pin, unpin, link, unlink, neighbors, compact, export, migrate-sqlite, purge, and
// the ReCAP verbs plan, push, pop, refine, tree, context. Required only when one of them is used.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const mem = require('./bandana-mem');
const recap = require('./bandana-recap');
const jsonl = require('./bandana-mem-jsonl');
const kg = require('./bandana-kg');
const { getMemSettings, updateConfig, writeFileAtomic } = require('./bandana-config');
const { redact, redactValue } = require('./bandana-redact');

const { RELATIONS, isSessionId, toId } = jsonl;

const USAGE = {
  status: 'status',
  on: 'on',
  off: 'off',
  list: 'list [--type T] [--status open|done|all] [--pinned] [--limit N]',
  show: 'show <id>',
  pin: 'pin <id>',
  unpin: 'unpin <id>',
  link: 'link <from> <' + RELATIONS.join('|') + '> <to>',
  unlink: 'unlink <from> <REL> <to>',
  neighbors: 'neighbors <id> [--depth 1|2]',
  compact: 'compact',
  export: 'export [--format json|md] [--out <path>] [--force]',
  'migrate-sqlite': 'migrate-sqlite [path]',
  purge: 'purge --session|--project|--all [--confirm]',
  plan: 'plan <goal> --steps "s1|s2|s3" [--think "why"]',
  push: 'push <subtask> [--think "why"] [--steps "a|b"]',
  pop: 'pop [--outcome done|fail] [--obs "what you saw"] [--resolve-for <failId>]',
  refine: 'refine <taskId> --steps "r1|r2" [--think "why"]',
  tree: 'tree [rootId]',
  context: 'context [--budget N]',
  kg: kg.USAGE,
};
const TEXT_VERBS = 'remember, recall, super recall, supersede, forget, timeline, expand';

const usage = (name) => 'BANDANA MEMORY: usage /bandana mem ' + USAGE[name] + '. Nothing changed. Tell the user.';
const reply = (text) => 'BANDANA MEMORY: ' + text;
const show = (title, lines) => title + ' Show the user:\n' + lines.join('\n');

// ---- Arguments ----

const VALUE_FLAGS = ['think', 'steps', 'obs', 'outcome', 'resolve-for', 'type', 'status', 'limit', 'depth', 'out', 'budget', 'format'];
const BOOL_FLAGS = ['pinned', 'force', 'confirm', 'session', 'project', 'all'];

// Words and "quoted strings"; --flag takes one quoted string, or the words up to the next flag.
// null when a flag is unknown or lacks its value.
function parseArgs(text, values = VALUE_FLAGS, switches = BOOL_FLAGS) {
  const tokens = [...String(text).matchAll(/"((?:\\"|[^"])*)"(?=\s|$)|'([^']*)'(?=\s|$)|(\S+)/g)].map((m) => (
    m[3] !== undefined ? { value: m[3], quoted: false } : { value: (m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2]), quoted: true }));
  const positional = [];
  const flags = {};
  const isFlag = (t) => t && !t.quoted && t.value.startsWith('--');
  for (let i = 0; i < tokens.length; i++) {
    if (!isFlag(tokens[i])) { positional.push(tokens[i].value); continue; }
    const [name, ...inline] = tokens[i].value.slice(2).split('=');
    const key = name.toLowerCase();
    if (switches.includes(key) && !inline.length) { flags[key] = true; continue; }
    if (!values.includes(key)) return null;
    let value = inline.join('=');
    if (!inline.length) {
      const words = [];
      while (tokens[i + 1] && !isFlag(tokens[i + 1])) {
        words.push(tokens[++i].value);
        if (tokens[i].quoted) break;
      }
      if (!words.length) return null;
      value = words.join(' ');
    }
    flags[key] = value;
  }
  return { positional, flags };
}

const ID = /^#?s?\d+$/i;
const stepList = (text) => String(text || '').split('|').map((s) => s.trim()).filter(Boolean);

// ---- Stores ----

// The session's tree and the project's notes; one object for the JSONL backend.
function withStores(sessionId, fn, write = false) {
  const backend = mem.configuredBackend();
  const tree = mem.openTree(sessionId);
  let notes = backend && backend !== 'jsonl' ? mem.openStore({ sessionId, readOnly: !write }) : tree;
  // A SQLite choice that fell back to JSONL is the same store as the tree.
  if (notes !== tree && notes.backend === 'jsonl') {
    tree.notice = notes.notice;
    notes = tree;
  }
  try { return fn(tree, notes); } finally { if (notes !== tree) notes.close(); }
}
const storeFor = (id, tree, notes) => (isSessionId(id) ? tree : notes);
const liveNode = (n) => Boolean(n) && !n.superseded_by && !n.forgotten_at;
const supports = (store, method) => typeof store[method] === 'function';
const unsupported = (name) => reply('the configured memory backend does not support ' + name + '. Nothing changed. Tell the user.');

// ---- Switches and status ----

function setMemory(value) {
  const written = updateConfig((config) => { config.memory = value; });
  if (!written.ok) return reply(written.path + ' is not valid JSON, so it was left as it is and memory is unchanged. Tell the user to fix it.');
  const env = String(process.env.BANDANA_MEMORY || '').trim().toLowerCase();
  const override = /^(on|off)$/.test(env) && env !== value ? ' BANDANA_MEMORY=' + env + ' still overrides it in this environment.' : '';
  return reply('turned ' + value + ' ("memory": "' + value + '" in ' + written.path + ').' + override + ' Confirm in one short line.');
}

function diskUsage(files) {
  let bytes = 0;
  for (const file of files) try { bytes += fs.statSync(file).size; } catch (e) { /* gone */ }
  return bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB';
}

function status(sessionId) {
  const state = mem.memoryState();
  const backend = mem.configuredBackend() || 'jsonl';
  const settings = getMemSettings();
  const mode = require('./bandana-runtime').readMode() || 'off';
  const lines = [
    'bandana mode: ' + mode,
    'memory: ' + (state.on ? 'on' : 'off') + ' (' + state.reason + ')',
    'backend: ' + backend,
    'context budget: ' + settings.budgetChars + ' characters',
  ];
  const present = mem.hasStore() || fs.existsSync(mem.sessionDir());
  if (!present) lines.push('store: nothing saved for this project yet');
  else {
    withStores(sessionId, (tree, notes) => {
      const stats = tree.stats();
      const counts = { ...stats.byType };
      let edges = stats.edges;
      if (notes !== tree && supports(notes, 'all')) {
        for (const n of notes.all().filter(liveNode)) counts[n.type] = (counts[n.type] || 0) + 1;
        edges += notes.edges().length;
      }
      if (notes.notice) lines.push(notes.notice);
      lines.push('nodes: ' + (Object.entries(counts).map(([t, n]) => t + ' ' + n).join(', ') || 'none'),
        'edges: ' + edges,
        'active plan depth: ' + Math.max(0, recap.activePath(tree).length - 1) + ' of ' + settings.maxDepth,
        'skipped lines: ' + stats.skippedLines,
        'snapshot: ' + (stats.snapshotAt ? Math.round((Date.now() - stats.snapshotAt) / 60000) + ' minutes old' : 'none'));
    });
    lines.push('disk: ' + diskUsage(projectFiles()));
  }
  const notice = mem.sqliteNotice();
  if (notice) lines.push(notice);
  return show('BANDANA MEMORY STATUS (nothing changed).', lines);
}

// ---- Reading and linking ----

function list(tree, notes, { flags }) {
  const want = flags.status || 'live';
  if (!['live', 'open', 'done', 'all'].includes(want)) return usage('list');
  const limit = flags.limit === undefined ? 30 : Number(flags.limit);
  if (!Number.isInteger(limit) || limit < 1) return usage('list');
  if (!supports(notes, 'all')) return unsupported('list');
  const closed = (n) => ['done', 'failed', 'superseded'].includes(n.status);
  const nodes = [...new Map([...tree.all(), ...notes.all()].map((n) => [n.id, n])).values()]
    .filter((n) => !n.forgotten_at)
    .filter((n) => want === 'all' || !n.superseded_by)
    .filter((n) => (want === 'open' ? !closed(n) : want === 'done' ? n.status === 'done' || n.status === 'failed' : true))
    // "shortcut" is the older name of a tradeoff: list them together.
    .filter((n) => !flags.type || n.type === flags.type || (flags.type === 'tradeoff' && n.type === 'shortcut'))
    .filter((n) => !flags.pinned || n.pinned)
    .sort((a, b) => b.created_at - a.created_at || String(b.id).localeCompare(String(a.id), 'en', { numeric: true }));
  if (!nodes.length) return reply('nothing matches. Tell the user in one short line.');
  return show('BANDANA MEMORY LIST (' + Math.min(limit, nodes.length) + ' of ' + nodes.length + '; ' + mem.NOTES + ').',
    nodes.slice(0, limit).map((n) => mem.nodeLine(n, 120) + (n.status ? ' [' + n.status + ']' : '') + (n.pinned ? ' [pinned]' : '') +
      (n.superseded_by ? ' [superseded by #' + n.superseded_by + ']' : '')));
}

function showNode(store, id) {
  const node = store.getNode(id);
  if (!node) return reply('there is no #' + id + '. Tell the user in one short line.');
  if (node.forgotten_at) return reply('#' + id + ' was forgotten. Tell the user in one short line.');
  const lines = Object.entries(redactValue(node))
    .filter(([key, v]) => key !== 'op' && v !== null && v !== '' && !(typeof v === 'object' && !Object.keys(v).length))
    .map(([key, v]) => key + ': ' + (key === 'created_at' ? new Date(v).toISOString() : typeof v === 'object' ? JSON.stringify(v) : v));
  const edgesOf = (at) => (supports(store, 'edgesOf') ? store.edgesOf(at) : []);
  for (const e of edgesOf(id)) lines.push('edge: #' + e.source_id + ' ' + e.relation + ' #' + e.target_id);
  // The SUPERSEDES chain: what replaced this, and what this replaced.
  const newer = [];
  for (let n = node; n && n.superseded_by && !newer.includes(n.superseded_by); n = store.getNode(n.superseded_by)) newer.push(n.superseded_by);
  const older = [];
  const queue = [id];
  while (queue.length) {
    const at = queue.shift();
    for (const e of edgesOf(at)) {
      if (e.source_id === at && e.relation.toUpperCase() === 'SUPERSEDES' && !older.includes(e.target_id)) { older.push(e.target_id); queue.push(e.target_id); }
    }
  }
  if (newer.length) lines.push('replaced by: ' + newer.map((n) => '#' + n).join(' -> '));
  if (older.length) lines.push('replaces: ' + older.map((n) => '#' + n).join(', '));
  return show('BANDANA MEMORY #' + id + ' (' + mem.NOTES + ').', lines);
}

function pin(store, id, value) {
  if (!supports(store, 'update')) return unsupported(value ? 'pin' : 'unpin');
  return liveNode(store.getNode(id)) && store.update(id, { pinned: value })
    ? reply('#' + id + (value ? ' pinned: it stays in the context and survives compaction.' : ' unpinned.') + ' Confirm in one short line.')
    : reply('#' + id + ' is not a current note. Nothing changed. Tell the user.');
}

// Same rule as the JSONL store's own guard, for any backend that lists its edges.
function cycle(store, from, relation, to) {
  if (!['SUPERSEDES', 'DECOMPOSES_INTO'].includes(relation)) return false;
  const queue = [to];
  const seen = new Set();
  while (queue.length) {
    const at = queue.pop();
    if (at === from) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const e of store.edgesOf(at)) if (e.source_id === at && e.relation.toUpperCase() === relation) queue.push(e.target_id);
  }
  return false;
}

function link(tree, notes, { positional }, undo) {
  const name = undo ? 'unlink' : 'link';
  const [a, rel, b] = positional;
  const relation = String(rel || '').toUpperCase().replace(/-/g, '_');
  if (positional.length !== 3 || !ID.test(a) || !ID.test(b) || !RELATIONS.includes(relation)) return usage(name);
  const from = toId(a);
  const to = toId(b);
  // An edge with a session end lives in the session tree; both ends must be in that store.
  const store = isSessionId(from) || isSessionId(to) ? tree : notes;
  if (!supports(store, 'edgesOf') || !supports(store, 'removeEdge')) return unsupported(name);
  if (!store.getNode(from) || !store.getNode(to)) return reply('both #' + from + ' and #' + to + ' must exist in the same store. Nothing changed. Tell the user.');
  if (undo) {
    if (!store.removeEdge(from, to, relation)) return reply('there is no #' + from + ' ' + relation + ' #' + to + '. Nothing changed. Tell the user.');
    if (relation === 'SUPERSEDES' && store.getNode(to).superseded_by === from) store.update(to, { superseded_by: null });
    return reply('unlinked #' + from + ' ' + relation + ' #' + to + '. Confirm in one short line.');
  }
  if (from === to) return reply('a node cannot link to itself. Nothing changed. Tell the user.');
  if (cycle(store, from, relation, to)) return reply('that ' + relation + ' edge would make a cycle. Nothing changed. Tell the user.');
  const problem = supports(store, 'edgeProblem') ? store.edgeProblem(from, to, relation) : null;
  if (problem) return reply(problem + '. Nothing changed. Tell the user.');
  if (store.saveEdge(from, to, relation) === false) return reply('#' + from + ' ' + relation + ' #' + to + ' is already there. Nothing changed. Tell the user.');
  if (relation === 'SUPERSEDES' && supports(store, 'markSuperseded')) store.markSuperseded(to, from);
  return reply('linked #' + from + ' ' + relation + ' #' + to + '. Confirm in one short line.');
}

function neighbors(store, id, flags) {
  const depth = flags.depth === undefined ? 1 : Number(flags.depth);
  if (depth !== 1 && depth !== 2) return usage('neighbors');
  if (!store.getNode(id)) return reply('there is no #' + id + '. Tell the user in one short line.');
  const found = store.traverse(id, { hops: depth, limit: 40 });
  if (!found.length) return reply('#' + id + ' has no live neighbours. Tell the user in one short line.');
  return show('BANDANA MEMORY neighbours of #' + id + ' (depth ' + depth + '; ' + mem.NOTES + ').',
    found.map((n) => (n.hops === 2 ? '  via #' + n.via + ' ' : '') + n.relation + ' ↔ ' + mem.nodeLine(n.node, 100)));
}

// ---- Files: compact, export, migrate, purge ----

const GRAPH_FILES = ['.kg.jsonl', '.kg.pending.jsonl', '.kg.folding.jsonl', '.kg.index', '.kg.lock', '.kg.fold.lock'];
const RECOGNISED = /^[0-9a-f]{64}\.(?:kg\.(?:(?:pending\.|folding\.)?jsonl|index|(?:fold\.)?lock)|jsonl|db|db-wal|db-shm|db\.migrated|snapshot\.json|lock)$/;
const SESSION_FILE = /\.(?:jsonl|pending|count|hints)$/;
const exists = (file) => fs.existsSync(file);

function filesIn(dir, keep) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && keep.test(e.name)).map((e) => path.join(dir, e.name));
  } catch (e) { return []; }
}

// Every file of this project that exists.
function projectFiles() {
  const base = mem.storeBase();
  return [...['.jsonl', '.db', '.db-wal', '.db-shm', '.db.migrated', '.snapshot.json', ...GRAPH_FILES].map((ext) => base + ext).filter(exists),
    ...filesIn(mem.sessionDir(), SESSION_FILE)];
}

function allFiles() {
  const dir = mem.memDir();
  let sessions = [];
  try {
    sessions = fs.readdirSync(path.join(dir, 'sessions'), { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^[0-9a-f]{64}$/.test(e.name)).map((e) => path.join(dir, 'sessions', e.name));
  } catch (e) { /* no sessions */ }
  return [...filesIn(dir, RECOGNISED), ...sessions.flatMap((d) => filesIn(d, SESSION_FILE))];
}

function purge(sessionId, { flags }) {
  const scopes = ['session', 'project', 'all'].filter((s) => flags[s]);
  if (scopes.length !== 1) return usage('purge');
  const scope = scopes[0];
  if (scope === 'session' && !sessionId) return reply('no session is known here. Nothing changed. Tell the user.');
  const files = scope === 'all' ? allFiles() : scope === 'project' ? projectFiles()
    : ['.jsonl', '.pending', '.count', '.hints'].map((ext) => path.join(mem.sessionDir(), jsonl.sessionName(sessionId) + ext)).filter(exists);
  if (!files.length) return reply('nothing to purge for --' + scope + '. Tell the user in one short line.');
  if (!flags.confirm) {
    return show('BANDANA MEMORY PURGE, dry run: ' + files.length + ' files (' + diskUsage(files) + ') would be deleted. Nothing was deleted. ' +
      'The same command with --confirm deletes them.', files);
  }
  let deleted = 0;
  const failed = [];
  for (const file of files) try { fs.unlinkSync(file); deleted++; } catch (e) { failed.push(file + ' (' + e.code + ')'); }
  for (const dir of new Set(files.map((f) => path.dirname(f)).filter((d) => path.basename(path.dirname(d)) === 'sessions'))) {
    try { fs.rmdirSync(dir); } catch (e) { /* not empty */ }
  }
  return reply('deleted ' + deleted + ' files.' + (failed.length ? ' Could not delete: ' + failed.join(', ') + '.' : '') + ' Confirm in one short line.');
}

function exportData(sessionId, { flags }) {
  const format = flags.format || 'json';
  if (format !== 'json' && format !== 'md') return usage('export');
  return withStores(sessionId, (tree, notes) => {
    if (!supports(notes, 'all')) return unsupported('export');
    const nodes = [...new Map([...tree.all(), ...notes.all()].map((n) => [n.id, n])).values()]
      .filter((n) => !n.forgotten_at).map((n) => redactValue(n));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = [...tree.edges(), ...(notes === tree ? [] : notes.edges())].filter((e) => ids.has(e.source_id) && ids.has(e.target_id));
    // Already redacted in its own store, and redacted again like the notes.
    const graph = kg.withGraph((g) => redactValue({ nodes: [...g.nodes.values()], edges: [...g.edges.values()] }));
    const body = format === 'json'
      ? JSON.stringify({ project: mem.projectDir(), exportedAt: new Date().toISOString(), nodes, edges, ...(graph ? { graph } : {}) }, null, 2) + '\n'
      : ['# Bandana memory: ' + path.basename(mem.projectDir()), '', ...nodes.map((n) => '- #' + n.id + ' **' + n.type + '** ' + n.label +
        (n.status ? ' _' + n.status + '_' : '') + (n.superseded_by ? ' (superseded by #' + n.superseded_by + ')' : '')),
      '', '## Edges', '', ...edges.map((e) => '- #' + e.source_id + ' ' + e.relation + ' #' + e.target_id)].join('\n') + '\n';
    if (!flags.out) {
      const budget = getMemSettings().budgetChars;
      return show('BANDANA MEMORY EXPORT (' + nodes.length + ' nodes' + (body.length > budget ? ', cut to ' + budget + ' characters; --out <path> writes it all' : '') + ').',
        [body.slice(0, budget)]);
    }
    const target = path.resolve(mem.projectDir(), flags.out);
    if (exists(target) && !flags.force) return reply(target + ' exists. Nothing was written; --force overwrites it. Tell the user.');
    writeFileAtomic(target, body);
    return reply('exported ' + nodes.length + ' nodes and ' + edges.length + ' edges to ' + target + '. Confirm in one short line.');
  });
}

// Copies a SQLite store into the JSONL store. The .db is only read, never changed or deleted.
function migrate({ positional }) {
  if (positional.length > 1) return usage('migrate-sqlite');
  const own = mem.storeBase() + '.db';
  const source = positional[0] ? path.resolve(mem.projectDir(), positional[0]) : own;
  if (!exists(source)) return reply('there is no SQLite store at ' + source + '. Nothing changed. Tell the user.');
  let rows;
  let links;
  const emit = process.emitWarning;
  try {
    process.emitWarning = () => {};
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      rows = db.prepare('SELECT * FROM nodes ORDER BY id').all();
      links = db.prepare('SELECT * FROM edges').all();
    } finally { db.close(); }
  } catch (e) {
    return reply('could not read ' + source + ' (' + redact(String(e.message).split('\n')[0]) + '). Nothing changed. ' +
      'migrate-sqlite needs a Node with node:sqlite. Tell the user.');
  } finally { process.emitWarning = emit; }

  const store = mem.openTree();
  let added = 0;
  store.batch(() => {
    const done = new Map(store.all().filter((n) => n.metadata && n.metadata.migrated).map((n) => [n.metadata.migrated, n.id]));
    const ids = new Map();
    for (const r of rows) {
      if (r.forgotten_at) continue;
      // Same source row, same hash: running this twice adds nothing.
      const key = createHash('sha256').update([r.id, r.type, r.label, r.created_at].join('\0')).digest('hex').slice(0, 24);
      let id = done.get(key);
      if (id === undefined) {
        let metadata = {};
        try { metadata = JSON.parse(r.metadata || '{}'); } catch (e) { /* keep the note without it */ }
        id = store.saveNode({ type: r.type, label: r.label, metadata: { ...metadata, migrated: key }, now: Number(r.created_at), unique: false });
        if (id !== null) added++;
      }
      ids.set(Number(r.id), id);
    }
    for (const r of rows) {
      const [from, to] = [ids.get(Number(r.id)), ids.get(Number(r.superseded_by))];
      if (r.superseded_by && from !== undefined && to !== undefined) store.markSuperseded(from, to);
    }
    for (const e of links) {
      const from = ids.get(Number(e.source_id));
      const to = ids.get(Number(e.target_id));
      if (from !== undefined && to !== undefined) store.saveEdge(from, to, e.relation, e.weight);
    }
  });
  if (source === own) writeFileAtomic(own + '.migrated', new Date().toISOString() + '\n');
  return reply('migrated ' + added + ' notes from ' + source + ' (' + (rows.length - added) + ' skipped as forgotten or already there). ' +
    'The .db file is untouched. Confirm in one short line.');
}

// ---- ReCAP ----

const setStatus = (tree, id, value) => tree.update(id, { status: value });

function addSteps(tree, parent, titles) {
  return titles.map((title, i) => {
    const id = tree.saveNode({
      type: 'task', label: title, scope: 'session', status: i === 0 ? 'active' : 'open', unique: false,
      depth: tree.depthOf(parent) + 1, parentId: parent,
    });
    tree.saveEdge(parent, id, 'DECOMPOSES_INTO', 1, { order: tree.childEdges(parent).length });
    return id;
  });
}

// The CLI's answer after a move: one header, the parent's reasoning and what is left.
function short(tree, head, ...extra) {
  const at = recap.activePath(tree);
  const current = at[at.length - 1];
  const parent = at[at.length - 2];
  const rest = parent ? recap.steps(tree, parent.id).filter(recap.isWaiting) : [];
  // Failing the goal itself leaves no active step.
  if (!current) return [head + '. The plan is closed.', ...extra].filter(Boolean).join('\n');
  return [head + '. Now: #' + current.id + ' ' + recap.line(current.label),
    parent && parent.think ? 'Think: ' + recap.line(parent.think, 300) : '',
    rest.length ? 'Remaining:\n' + rest.map((n) => '  - #' + n.id + ' ' + recap.line(n.label, 100)).join('\n') : '',
    ...extra].filter(Boolean).join('\n');
}

function plan(tree, { positional, flags }, hint) {
  const goal = positional.join(' ').trim();
  const titles = stepList(flags.steps);
  if (!goal) return usage('plan');
  const settings = getMemSettings();
  if (titles.length > settings.maxSubtasks) return reply('at most ' + settings.maxSubtasks + ' steps (mem.maxSubtasks); group them. Nothing changed.');
  return tree.batch(() => {
    for (const old of tree.all().filter((n) => n.type === 'goal' && n.scope === 'session' && n.status === 'active' && liveNode(n))) setStatus(tree, old.id, 'superseded');
    const id = tree.saveNode({ type: 'goal', label: goal, think: flags.think, subtasks: titles, scope: 'session', status: 'active', unique: false, depth: 0 });
    if (id === null) return usage('plan');
    const ids = addSteps(tree, id, titles);
    return recap.initDecomposition({ goal, think: flags.think, subtasks: titles.map((t, i) => '#' + ids[i] + ' ' + t) }) +
      (hint ? '\nAdvance it: ' + hint + ' <verb> (push, pop, refine, tree)' : '');
  });
}

function push(tree, { positional, flags }, brief) {
  const title = positional.join(' ').trim();
  const titles = stepList(flags.steps);
  if (!title) return usage('push');
  return tree.batch(() => {
    const at = recap.activePath(tree);
    if (!at.length) return reply('no plan is active; start one with plan. Nothing changed.');
    const parent = at[at.length - 1];
    const settings = getMemSettings();
    const problem = tree.childLimit(parent.id, { height: titles.length ? 1 : 0 });
    if (problem) return reply(problem + '. Nothing changed.');
    if (titles.length > settings.maxSubtasks) return reply('at most ' + settings.maxSubtasks + ' steps. Nothing changed.');
    const [id] = addSteps(tree, parent.id, [title]);
    // The parent may have had a waiting step made active already: the pushed one is current now.
    for (const s of recap.steps(tree, parent.id)) if (s.id !== id && s.status === 'active') setStatus(tree, s.id, 'open');
    setStatus(tree, id, 'active');
    if (flags.think || titles.length) tree.update(id, { think: flags.think, subtasks: titles });
    addSteps(tree, id, titles);
    if (brief) return short(tree, 'RECAP DOWN (depth ' + at.length + '/' + settings.maxDepth + ') into #' + id);
    return recap.recursiveDownward({
      depth: at.length, maxDepth: settings.maxDepth, subtask: '#' + id + ' ' + title,
      parentGoal: parent.label, parentThink: parent.think, subtasks: titles,
    });
  });
}

// The failure a --resolve-for id means: a failure node, or the task that produced one.
function failureFor(tree, notes, id) {
  const node = storeFor(id, tree, notes).getNode(id);
  if (node && node.type === 'failure') return node;
  if (!node || !supports(notes, 'all')) return null;
  return notes.all().filter((n) => n.type === 'failure' && liveNode(n) && n.metadata.task === id).pop() || null;
}

function pop(tree, notes, { flags }, sessionId, brief) {
  const outcome = flags.outcome || 'done';
  if (outcome !== 'done' && outcome !== 'fail') return usage('pop');
  const resolve = flags['resolve-for'];
  if (resolve !== undefined && (outcome !== 'done' || !ID.test(resolve))) return usage('pop');
  return tree.batch(() => {
    const at = recap.activePath(tree);
    if (!at.length) return reply('no plan is active. Nothing changed.');
    const current = at[at.length - 1];
    const parent = at[at.length - 2];
    const obs = flags.obs || '';
    const failure = resolve === undefined ? null : failureFor(tree, notes, toId(resolve));
    if (resolve !== undefined && !failure) return reply('#' + toId(resolve) + ' is not a recorded failure. Nothing changed.');

    tree.update(current.id, { status: outcome === 'done' ? 'done' : 'failed', obs: obs || undefined });
    let fixed = '';
    if (failure) {
      const fix = notes.saveNode({
        type: 'action', label: current.label + (obs ? ': ' + obs : ''), obs, status: 'done',
        metadata: { session: sessionId || '' }, unique: false,
      });
      notes.saveEdge(failure.id, fix, 'RESOLVED_BY');
      fixed = '\nRecorded as the fix for #' + failure.id + '.';
    }

    const rest = parent ? recap.steps(tree, parent.id).filter(recap.isWaiting) : [];
    if (rest.length) setStatus(tree, rest[0].id, 'active');
    const remaining = rest.map((n) => '#' + n.id + ' ' + n.label);

    if (outcome === 'fail') {
      const sig = recap.errorSig(obs || current.label);
      const known = supports(notes, 'all') && supports(notes, 'edgesOf')
        ? notes.all().filter((n) => n.type === 'failure' && n.errorSig === sig && liveNode(n)).map((n) => recap.fixFor(notes, n.id)).filter(Boolean).pop()
        : null;
      const id = notes.saveNode({
        type: 'failure', label: current.label + ': ' + sig, obs, errorSig: sig, status: 'failed',
        metadata: { task: current.id, session: sessionId || '' }, unique: false,
      });
      const recorded = 'Recorded as failure #' + id + '; after fixing it, pop the fixing step with --resolve-for ' + id + '.';
      if (brief) {
        return short(tree, 'RECAP FAILURE: #' + current.id + ' ' + recap.line(current.label, 80) + ' (' + sig + ')',
          known ? 'Fixed before by: ' + recap.line(known.label, 300) : '', recorded);
      }
      return recap.leafFailure({
        task: current.label, error: obs, sig, parentGoal: parent && parent.label, think: parent && parent.think,
        remaining, fix: known && known.label,
      }) + '\n' + recorded;
    }
    if (!parent) return 'RECAP COMPLETE\nPlan closed: ' + recap.line(current.label) + fixed;
    const hadSteps = recap.steps(tree, current.id).length > 0;
    if (brief) {
      const kind = rest.length ? (hadSteps ? 'RETURN' : 'BACKTRACK') : at.length === 2 ? 'COMPLETE' : 'JUDGE';
      return short(tree, 'RECAP ' + kind + ': done #' + current.id + ' ' + recap.line(current.label, 80),
        rest.length ? '' : 'Verify it is met, then pop it; refine it if not.') + fixed;
    }
    if (rest.length) {
      return (hadSteps
        ? recap.nonLeafBacktrack({ child: current.label, summary: obs, parentGoal: parent.label, think: parent.think, remaining })
        : recap.leafBacktrack({ completed: current.label, obs, parentGoal: parent.label, think: parent.think, remaining })) + fixed;
    }
    return (at.length === 2
      ? recap.leafComplete({ completed: current.label, obs, goal: parent.label })
      : recap.nonLeafJudgeDone({ completed: current.label, obs, parentGoal: parent.label })) + fixed;
  });
}

function refine(tree, { positional, flags }, brief) {
  const titles = stepList(flags.steps);
  if (positional.length !== 1 || !ID.test(positional[0]) || !titles.length) return usage('refine');
  const id = toId(positional[0]);
  return tree.batch(() => {
    const node = tree.getNode(id);
    if (!isSessionId(id) || !liveNode(node) || (node.type !== 'task' && node.type !== 'goal')) return reply('#' + id + ' is not a step of this session\'s plan. Nothing changed.');
    const settings = getMemSettings();
    const kept = recap.steps(tree, id).filter((n) => n.status === 'done');
    if (kept.length + titles.length > settings.maxSubtasks) return reply('at most ' + settings.maxSubtasks + ' steps (mem.maxSubtasks). Nothing changed.');
    if (tree.depthOf(id) + 1 > settings.maxDepth) return reply('maxDepth ' + settings.maxDepth + ' reached. Nothing changed.');
    for (const old of recap.steps(tree, id).filter((n) => n.status !== 'done')) {
      setStatus(tree, old.id, 'superseded');
      tree.markSuperseded(old.id, id);
    }
    // Make this step the current one: it and its ancestors active, their other steps waiting.
    for (let at = id; at !== null; at = tree.parentOf(at)) {
      const up = tree.parentOf(at);
      if (up !== null) for (const s of recap.steps(tree, up)) if (s.id !== at && s.status === 'active') setStatus(tree, s.id, 'open');
      setStatus(tree, at, 'active');
    }
    if (flags.think) tree.update(id, { think: flags.think });
    const ids = addSteps(tree, id, titles);
    if (brief) return short(tree, 'RECAP PLAN: refined #' + id);
    return recap.initDecomposition({ goal: node.label, think: flags.think || node.think, subtasks: titles.map((t, i) => '#' + ids[i] + ' ' + t) });
  });
}

const GLYPH = { active: '[>]', open: '[ ]', done: '[x]', blocked: '[!]', failed: '[!]', superseded: '[-]' };

function showTree(tree, { positional }) {
  if (positional.length > 1 || (positional[0] && !ID.test(positional[0]))) return usage('tree');
  let root = positional[0] ? tree.getNode(toId(positional[0])) : null;
  if (positional[0] && !root) return reply('there is no #' + toId(positional[0]) + '.');
  if (!root) root = recap.activePath(tree)[0] || tree.all().filter((n) => n.type === 'goal' && n.scope === 'session' && liveNode(n)).pop();
  if (!root) return reply('this session has no plan yet. Tell the user in one short line.');
  const lines = [];
  const seen = new Set();
  (function walk(node, depth) {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    lines.push('  '.repeat(depth) + (GLYPH[node.status] || '[ ]') + ' #' + node.id + ' ' + recap.line(node.label, 100));
    for (const e of tree.childEdges(node.id)) {
      const child = tree.getNode(e.target_id);
      if (child && !child.forgotten_at) walk(child, depth + 1);
    }
  })(root, 0);
  return show('BANDANA RECAP TREE (nothing changed).', lines);
}

function context(sessionId, { flags }) {
  const budget = flags.budget === undefined ? undefined : Number(flags.budget);
  if (budget !== undefined && !(Number.isInteger(budget) && budget > 0)) return usage('context');
  return mem.recapContext({ sessionId, budget }) || reply('no plan, failure or pinned note to show. Tell the user in one short line.');
}

// ---- Router ----

function run(name, { sessionId, args, brief }) {
  if (!Object.hasOwn(USAGE, name)) {
    return reply('unknown command "' + redact(name).slice(0, 40) + '". Commands: ' + TEXT_VERBS + ', ' + Object.keys(USAGE).join(', ') + '. Nothing changed. Tell the user.');
  }
  // Here --session names one, instead of meaning the current one.
  const parsed = name === 'kg' ? parseArgs(args, ['session', 'query', 'file', 'hops', 'budget'], ['json']) : parseArgs(args);
  if (!parsed) return usage(name);
  const { positional, flags } = parsed;
  const one = positional.length === 1 && ID.test(positional[0]) ? toId(positional[0]) : null;

  if (name === 'status') return status(sessionId);
  if (name === 'on' || name === 'off') return positional.length ? usage(name) : setMemory(name);
  if (name === 'purge') return positional.length ? usage(name) : purge(sessionId, parsed);
  if (name === 'export') return positional.length ? usage(name) : exportData(sessionId, parsed);
  if (name === 'migrate-sqlite') return migrate(parsed);
  if (name === 'context') return context(sessionId, parsed);
  if (name === 'kg') return kg.run(positional, flags, sessionId);
  if (['show', 'pin', 'unpin', 'neighbors'].includes(name) && one === null) return usage(name);

  // Only these can write a project note; everything else must not create an empty SQLite file.
  const write = ['pin', 'unpin', 'link', 'unlink'].includes(name) ||
    (name === 'pop' && (flags.outcome === 'fail' || flags['resolve-for'] !== undefined));
  return withStores(sessionId, (tree, notes) => {
    if (name === 'list') return list(tree, notes, parsed);
    if (name === 'show') return showNode(storeFor(one, tree, notes), one);
    if (name === 'pin' || name === 'unpin') return pin(storeFor(one, tree, notes), one, name === 'pin');
    if (name === 'link' || name === 'unlink') return link(tree, notes, parsed, name === 'unlink');
    if (name === 'neighbors') return neighbors(storeFor(one, tree, notes), one, flags);
    if (name === 'compact') {
      const result = tree.compact();
      return reply('compacted: ' + result.removed + ' expired actions removed, ' + result.before + ' -> ' + result.after + ' bytes.' +
        (notes !== tree ? ' The ' + notes.backend + ' notes store is not compacted; this applies to JSONL.' : '') + require('./bandana-mem-super').condenseGraph() + ' Confirm in one short line.');
    }
    if (name === 'plan') return plan(tree, parsed, brief ? '' : mem.cliCommand(sessionId));
    if (name === 'push') return push(tree, parsed, brief);
    if (name === 'pop') return positional.length ? usage(name) : pop(tree, notes, parsed, sessionId, brief);
    if (name === 'refine') return refine(tree, parsed, brief);
    return showTree(tree, parsed);
  }, write);
}

module.exports = { run, parseArgs };
