// bandana-mem — primary backend: a graph in Node's built-in SQLite, FTS5 for text.
// open() throws when node:sqlite or FTS5 is missing; bandana-mem.js then falls back to JSONL.

const fs = require('fs');
const path = require('path');
const { graphStore } = require('./bandana-mem-jsonl');
const { redact, redactValue } = require('./bandana-redact');

const LIVE = 'n.superseded_by IS NULL AND n.forgotten_at IS NULL';

function connect(file) {
  // node:sqlite is experimental on older Node; its warning would land on the hook's stderr.
  const emit = process.emitWarning;
  process.emitWarning = () => {};
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } finally { process.emitWarning = emit; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try { db.exec('PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL;'); } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

function open(file) {
  const db = connect(file);
  try {
    // FTS5 first: a build without it throws here, before any other table exists.
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(text);
      CREATE TABLE IF NOT EXISTS nodes(
        id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, label TEXT NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL,
        superseded_by INTEGER, forgotten_at INTEGER);
      CREATE INDEX IF NOT EXISTS nodes_type_label ON nodes(type, label);
      CREATE TABLE IF NOT EXISTS edges(
        source_id INTEGER NOT NULL, target_id INTEGER NOT NULL, relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
        PRIMARY KEY(source_id, target_id, relation));
      CREATE INDEX IF NOT EXISTS edges_target ON edges(target_id);`);
  } catch (e) {
    db.close();
    throw e;
  }

  const row = (r) => r && { ...r, metadata: JSON.parse(r.metadata || '{}') };

  function insert(type, label, metadata, now) {
    const id = Number(db.prepare('INSERT INTO nodes(type, label, metadata, created_at) VALUES (?, ?, ?, ?)')
      .run(type, label, JSON.stringify(metadata), now).lastInsertRowid);
    db.prepare('INSERT INTO nodes_fts(rowid, text) VALUES (?, ?)').run(id, label);
    return id;
  }

  // One live node per (type, label): files, branches and repeated notes are reused, unless unique is
  // false. The extra fields a JSONL node carries (status, obs, errorSig…) go into metadata.
  function saveNode({ type, label, metadata = {}, now = Date.now(), unique = true, scope, parentId, depth, ...fields }) {
    const text = redact(label);
    const found = unique && db.prepare(`SELECT id FROM nodes n WHERE type = ? AND label = ? AND ${LIVE}`).get(type, text);
    return found ? Number(found.id) : insert(type, text, redactValue({ ...fields, ...metadata }), now);
  }

  function saveEdge(source, target, relation, weight = 1) {
    if (!source || !target || source === target) return;
    db.prepare('INSERT OR IGNORE INTO edges VALUES (?, ?, ?, ?, ?)').run(source, target, relation, weight, Date.now());
  }

  // terms are plain word tokens from bandana-mem.js; quoting keeps FTS5 syntax (NEAR, :, *) inert.
  function searchText(terms, { limit = 20 } = {}) {
    if (!terms.length) return [];
    const match = terms.map((t) => '"' + t.replace(/"/g, '""') + '"').join(' OR ');
    return db.prepare(`SELECT n.*, -bm25(nodes_fts) AS score FROM nodes_fts JOIN nodes n ON n.id = nodes_fts.rowid
      WHERE nodes_fts MATCH ? AND ${LIVE} ORDER BY score DESC, n.id DESC LIMIT ?`)
      .all(match, limit).map((r) => ({ node: row(r), score: r.score }));
  }

  // Edges are walked both ways; dead (superseded or forgotten) nodes are never entered.
  function traverse(id, { hops = 1, limit = 20 } = {}) {
    return db.prepare(`WITH RECURSIVE walk(id, hops, relation, via) AS (
        SELECT ?, 0, NULL, NULL
        UNION
        SELECT CASE WHEN e.source_id = w.id THEN e.target_id ELSE e.source_id END, w.hops + 1, e.relation, w.id
        FROM walk w JOIN edges e ON w.id IN (e.source_id, e.target_id)
        JOIN nodes n ON n.id = CASE WHEN e.source_id = w.id THEN e.target_id ELSE e.source_id END
        WHERE w.hops < ? AND ${LIVE})
      SELECT n.*, MIN(w.hops) AS hops, w.relation, w.via FROM walk w JOIN nodes n ON n.id = w.id
      WHERE w.hops > 0 AND n.id != ? GROUP BY n.id ORDER BY hops, n.id LIMIT ?`)
      .all(id, Math.min(hops, 2), id, limit)
      .map((r) => ({ node: row(r), hops: r.hops, relation: r.relation, via: r.via }));
  }

  function getNode(id) {
    return row(db.prepare('SELECT * FROM nodes WHERE id = ?').get(id)) || null;
  }

  // Live nodes just before and after id, oldest first (ids are chronological).
  function around(id, before, after) {
    const prev = db.prepare(`SELECT * FROM nodes n WHERE id < ? AND ${LIVE} ORDER BY id DESC LIMIT ?`).all(id, before).reverse();
    const next = db.prepare(`SELECT * FROM nodes n WHERE id > ? AND ${LIVE} ORDER BY id LIMIT ?`).all(id, after);
    return [...prev, ...next].map(row);
  }

  function recent(types, limit) {
    return db.prepare(`SELECT * FROM nodes n WHERE ${LIVE} AND type IN (${types.map(() => '?').join(',')}) ORDER BY id DESC LIMIT ?`)
      .all(...types, limit).map(row);
  }

  function supersede(id, label) {
    const old = getNode(id);
    if (!old || old.superseded_by || old.forgotten_at) return null;
    const next = insert(old.type, label, old.metadata, Date.now());
    db.prepare('UPDATE nodes SET superseded_by = ? WHERE id = ?').run(next, id);
    saveEdge(next, id, 'supersedes');
    return next;
  }

  // A tombstone: the text leaves both tables, the id stays so edges and timelines stay readable.
  function forget(id) {
    const old = getNode(id);
    if (!old || old.forgotten_at) return false;
    db.prepare("UPDATE nodes SET label = '', metadata = '{}', forgotten_at = ? WHERE id = ?").run(Date.now(), id);
    db.prepare('DELETE FROM nodes_fts WHERE rowid = ?').run(id);
    return true;
  }

  // For list, show, pin and link. The fields JSONL keeps on a node live in metadata here.
  const flat = (n) => n && { ...n, status: n.metadata.status, errorSig: n.metadata.errorSig, pinned: n.metadata.pinned === true };
  const all = () => db.prepare('SELECT * FROM nodes ORDER BY id').all().map((r) => flat(row(r)));
  const edges = () => db.prepare('SELECT * FROM edges').all().map((e) => ({ ...e }));
  const edgesOf = (id) => db.prepare('SELECT * FROM edges WHERE source_id = ? OR target_id = ?').all(id, id).map((e) => ({ ...e }));
  function update(id, set) {
    const node = getNode(id);
    if (!node || node.forgotten_at) return false;
    const { superseded_by: by, ...fields } = set;
    if (by !== undefined) db.prepare('UPDATE nodes SET superseded_by = ? WHERE id = ?').run(by, id);
    db.prepare('UPDATE nodes SET metadata = ? WHERE id = ?').run(JSON.stringify({ ...node.metadata, ...redactValue(fields) }), id);
    return true;
  }
  const markSuperseded = (id, by) => Number(db.prepare(
    'UPDATE nodes SET superseded_by = ? WHERE id = ? AND superseded_by IS NULL AND forgotten_at IS NULL').run(by, id).changes) > 0;
  const removeEdge = (source, target, relation) => Number(db.prepare(
    'DELETE FROM edges WHERE source_id = ? AND target_id = ? AND upper(relation) = upper(?)').run(source, target, relation).changes) > 0;

  return {
    backend: 'sqlite', saveNode, saveEdge, searchText, traverse, getNode: (id) => flat(getNode(id)), around, recent, supersede, forget,
    close: () => db.close(), all, edges, edgesOf, update, markSuperseded, removeEdge,
  };
}

// ---- The knowledge graph's tables (see graphStore in bandana-mem-jsonl.js) ----

const NODE_COLS = [['id', 'id'], ['type', 'type'], ['label', 'label'], ['summary', 'summary'], ['path', 'path'], ['sessionId', 'session_id'], ['firstSeenTs', 'first_seen_ts'],
  ['lastSeenTs', 'last_seen_ts'], ['hitCount', 'hit_count'], ['estTokens', 'est_tokens'], ['pinned', 'pinned'], ['status', 'status'], ['fileHash', 'file_hash']];
const EDGE_COLS = [['id', 'id'], ['from', 'from_id'], ['to', 'to_id'], ['rel', 'rel'], ['sessionId', 'session_id'], ['weight', 'weight'], ['ts', 'ts'], ['meta', 'meta_json']];

function openGraph(file) {
  const db = connect(file);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS kg_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS kg_nodes(
        id TEXT PRIMARY KEY, type TEXT NOT NULL, label TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL DEFAULT '', first_seen_ts INTEGER NOT NULL, last_seen_ts INTEGER NOT NULL, hit_count INTEGER NOT NULL DEFAULT 0,
        est_tokens INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT '', file_hash TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS kg_edges(
        id TEXT PRIMARY KEY, from_id TEXT NOT NULL, to_id TEXT NOT NULL, rel TEXT NOT NULL, session_id TEXT NOT NULL DEFAULT '',
        weight REAL NOT NULL DEFAULT 1, ts INTEGER NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}');
      CREATE INDEX IF NOT EXISTS kg_edges_from ON kg_edges(from_id);
      CREATE INDEX IF NOT EXISTS kg_edges_to ON kg_edges(to_id);
      CREATE INDEX IF NOT EXISTS kg_edges_session ON kg_edges(session_id);
      CREATE INDEX IF NOT EXISTS kg_edges_rel ON kg_edges(rel);`);
  } catch (e) {
    db.close();
    throw e;
  }
  const save = (table, cols) => db.prepare('INSERT OR REPLACE INTO ' + table + '(' + cols.map((c) => c[1]).join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')');
  const read = (table, cols) => db.prepare('SELECT * FROM ' + table).all().map((r) => Object.fromEntries(cols.map(([key, col]) => [key, r[col]])));
  return graphStore({
    backend: 'sqlite',
    stamp: () => String(db.prepare("SELECT value FROM kg_meta WHERE key = 'version'").get()?.value || ''),
    transact(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        db.exec('COMMIT');
        return result;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    load: () => ({
      meta: JSON.parse(db.prepare("SELECT value FROM kg_meta WHERE key = 'meta'").get()?.value || '{}'),
      nodes: read('kg_nodes', NODE_COLS).map((n) => ({ ...n, pinned: n.pinned === 1 })),
      edges: read('kg_edges', EDGE_COLS).map((e) => ({ ...e, meta: JSON.parse(e.meta || '{}') })),
    }),
    write(graph, changed) {
      if (!changed.meta && !changed.drop.size && !changed.nodes.size && !changed.edges.size) return;
      const meta = db.prepare('INSERT OR REPLACE INTO kg_meta VALUES (?, ?)');
      if (changed.meta) meta.run('meta', JSON.stringify(graph.meta));
      const [dropNode, dropEdge] = ['kg_nodes', 'kg_edges'].map((table) => db.prepare('DELETE FROM ' + table + ' WHERE id = ?'));
      for (const id of changed.drop) { dropNode.run(id); dropEdge.run(id); }
      const node = save('kg_nodes', NODE_COLS);
      for (const id of changed.nodes) { const n = graph.nodes.get(id); node.run(...NODE_COLS.map(([key]) => (key === 'pinned' ? Number(n.pinned) : n[key]))); }
      const edge = save('kg_edges', EDGE_COLS);
      for (const id of changed.edges) { const e = graph.edges.get(id); edge.run(...EDGE_COLS.map(([key]) => (key === 'meta' ? JSON.stringify(e.meta) : e[key]))); }
      // Any other process sees by this that its copy is old.
      meta.run('version', process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8));
    },
    close: () => db.close(),
  });
}

module.exports = { open, openGraph };
