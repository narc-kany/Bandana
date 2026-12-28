// bandana-mem — the default store: a zero-dependency ReCAP graph kept as append-only JSONL,
// read whole on open, BM25 in JS with FTS5's own formula so both backends rank alike.
//
//   <base>.jsonl                        project log, numeric ids
//   <base>.snapshot.json                compacted copy, used if the log is gone
//   <dir>/sessions/<hash>/<sid>.jsonl   one tree per session, ids s1, s2, …
//   <base>.lock                         held for every write, so ids never collide
//
// Lines: {op:"node",id,type,label,metadata,created_at,…} | {op:"edge",source_id,target_id,relation,weight,created_at}
//        | {op:"update",id,set} | {op:"unedge",source_id,target_id,relation} | {op:"supersede",id,by}
//        | {op:"meta",next_id} ; forget rewrites the node's line to a tombstone.
// tradeoff: every open reads every line; compaction keeps that small, add an index if it ever is not.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { getMemSettings, writeFileAtomic } = require('./bandana-config');
const { redact, redactValue } = require('./bandana-redact');

const tokenize = (text) => String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

const STATUSES = ['open', 'active', 'blocked', 'done', 'failed', 'superseded'];
const RELATIONS = ['DECOMPOSES_INTO', 'BLOCKED_BY', 'RESOLVED_BY', 'INFORMS', 'SUPERSEDES', 'RELATED_TO'];
const ACYCLIC = new Set(['DECOMPOSES_INTO', 'SUPERSEDES']);
const RECAP_TYPES = new Set(['goal', 'task', 'action', 'failure', 'tradeoff', 'decision', 'fact']);
const TEXT_CAPS = { think: 600, summary: 600, obs: 600, marker: 40, errorSig: 160 };
const LIST_CAPS = { files: 20, tags: 12, subtasks: 20 };
const TEXT_FIELDS = ['think', 'summary', 'obs', 'subtasks', 'files', 'tags', 'marker', 'errorSig'];
const LOCK_STALE_MS = 5000;
const LOCK_WAIT_MS = 3000;

const isSessionId = (id) => typeof id === 'string' && /^s\d+$/.test(id);
const toId = (value) => (/^#?s\d+$/i.test(value) ? String(value).replace('#', '').toLowerCase() : Number(String(value).replace('#', '')));
const num = (id) => Number(String(id).replace(/^s/, ''));
const edgeKey = (e) => e.source_id + ' ' + e.target_id + ' ' + e.relation;

// A session id becomes a file name; one that had to be changed also gets a hash, so two never share.
function sessionName(sessionId) {
  const raw = String(sessionId || 'default');
  const safe = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return safe === raw ? safe : safe.slice(0, 48) + '-' + createHash('sha256').update(raw).digest('hex').slice(0, 8);
}

// Redacted first, then collapsed and capped: a cut secret no longer matches its own pattern.
const cleanText = (value, cap) => redact(value).replace(/\s+/g, ' ').trim().slice(0, cap);
const labelCap = (type) => (RECAP_TYPES.has(type) ? 180 : 2000);

function cleanFields(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (value === null) out[key] = null;
    else if (TEXT_CAPS[key]) out[key] = cleanText(value, TEXT_CAPS[key]);
    else if (LIST_CAPS[key]) out[key] = (Array.isArray(value) ? value : [value]).map((v) => cleanText(v, 180)).filter(Boolean).slice(0, LIST_CAPS[key]);
    else if (key === 'status') { if (STATUSES.includes(value)) out.status = value; }
    else out[key] = redactValue(value);
  }
  return out;
}

function withLock(lockFile, fn) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const token = process.pid + '.' + Math.random().toString(36).slice(2);
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try { fs.writeFileSync(lockFile, token, { flag: 'wx' }); break; } catch (e) {
      // Windows answers EPERM/EACCES/EBUSY while the previous holder's delete is still pending.
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      try { if (Date.now() - fs.statSync(lockFile).mtimeMs > LOCK_STALE_MS) fs.unlinkSync(lockFile); } catch (e2) { /* gone or busy */ }
      if (Date.now() > deadline) throw new Error('the store is locked by another process (' + lockFile + ')');
      Atomics.wait(sleep, 0, 0, 5 + Math.floor(Math.random() * 10));
    }
  }
  try { return fn(); } finally {
    try { if (fs.readFileSync(lockFile, 'utf8') === token) fs.unlinkSync(lockFile); } catch (e) { /* taken as stale */ }
  }
}

// One log file, parsed. meta carries what compaction needs to remember.
function parseLog(raw, into) {
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    let r;
    try { r = JSON.parse(lines[i]); } catch (e) { r = null; }
    if (!r || typeof r !== 'object') { if (lines[i].trim()) into.skipped++; continue; } // torn by a crash
    if (r.op !== 'meta') into.events++;
    if (r.op === 'node') into.nodes.set(r.id, { superseded_by: null, forgotten_at: null, metadata: {}, ...r, op: undefined });
    else if (r.op === 'edge') into.edges.set(edgeKey(r), r);
    else if (r.op === 'unedge') into.edges.delete(edgeKey(r));
    else if (r.op === 'update' && into.nodes.has(r.id)) Object.assign(into.nodes.get(r.id), r.set);
    else if (r.op === 'supersede' && into.nodes.has(r.id)) into.nodes.get(r.id).superseded_by = r.by;
    else if (r.op === 'meta') Object.assign(into.meta, r);
  }
  return into;
}

const emptyGraph = () => ({ nodes: new Map(), edges: new Map(), meta: {}, skipped: 0, events: 0 });
const stamp = (file) => { try { const s = fs.statSync(file); return s.size + ':' + s.mtimeMs; } catch (e) { return ''; } };

function readLog(file) {
  let raw = null;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return { ...parseLog(raw || '', emptyGraph()), exists: raw !== null, bytes: raw === null ? 0 : Buffer.byteLength(raw) };
}

function serialize(graph, nextId, extra = {}) {
  const lines = [{ op: 'meta', next_id: nextId, ...extra }];
  for (const n of graph.nodes.values()) lines.push({ op: 'node', ...n });
  for (const e of graph.edges.values()) lines.push(e);
  return lines.map((r) => JSON.stringify(r)).join('\n') + '\n';
}

function open(file, { sessionId, limits } = {}) {
  const base = file.replace(/\.jsonl$/, '');
  const lockFile = base + '.lock';
  const snapshotFile = base + '.snapshot.json';
  const sessionDir = path.join(path.dirname(file), 'sessions', path.basename(base));
  const sessionFile = path.join(sessionDir, sessionName(sessionId) + '.jsonl');
  const settings = { ...getMemSettings(), ...limits };

  const nodes = new Map();
  const edges = new Map();
  let project;
  let session;
  let seen = '';
  let locked = false;
  const checked = new Set(); // files already checked for a missing final newline, this lock

  function load() {
    seen = stamp(file) + '|' + stamp(sessionFile);
    project = readLog(file);
    if (!project.exists) {
      try {
        const snap = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
        for (const n of snap.nodes) project.nodes.set(n.id, n);
        for (const e of snap.edges) project.edges.set(edgeKey(e), e);
        project.meta.next_id = snap.nextId;
        project.fromSnapshot = true;
      } catch (e) { /* no snapshot: a new store */ }
    }
    session = readLog(sessionFile);
    nodes.clear();
    edges.clear();
    for (const g of [project, session]) {
      for (const [k, v] of g.nodes) nodes.set(k, v);
      for (const [k, v] of g.edges) edges.set(k, v);
      g.nextId = Math.max(g.meta.next_id || 1, 1 + Math.max(0, ...[...g.nodes.keys()].map(num)));
    }
  }
  load();

  // Writes happen under one lock per project, on fresh data. batch() holds it across many writes.
  function batch(fn) {
    if (locked) return fn();
    return withLock(lockFile, () => {
      locked = true;
      checked.clear();
      try {
        if (stamp(file) + '|' + stamp(sessionFile) !== seen) load();
        return fn();
      } finally { locked = false; seen = stamp(file) + '|' + stamp(sessionFile); }
    });
  }

  function append(target, record) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (target === file && project.fromSnapshot) {
      writeFileAtomic(file, serialize(project, project.nextId));
      project.fromSnapshot = false;
      checked.add(file);
    }
    // A line torn by a crash must not swallow the record appended after it.
    let lead = '';
    if (!checked.has(target)) {
      checked.add(target);
      try {
        const size = fs.statSync(target).size;
        if (size) {
          const fd = fs.openSync(target, 'r');
          const last = Buffer.alloc(1);
          try { fs.readSync(fd, last, 0, 1, size - 1); } finally { fs.closeSync(fd); }
          if (last[0] !== 10) lead = '\n';
        }
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    fs.appendFileSync(target, lead + JSON.stringify(record) + '\n', { mode: 0o600 });
  }

  const fileOf = (...ids) => (ids.some(isSessionId) ? sessionFile : file);
  const graphOf = (...ids) => (ids.some(isSessionId) ? session : project);
  const live = (n) => Boolean(n) && !n.superseded_by && !n.forgotten_at;
  const copy = (n) => n && { ...n, op: undefined, metadata: { ...n.metadata } };
  const ordered = (a, b) => a.created_at - b.created_at || num(a.id) - num(b.id);

  function insert({ type, label, metadata = {}, now = Date.now(), scope, ...fields }) {
    const inSession = scope === 'session';
    const graph = inSession ? session : project;
    const id = inSession ? 's' + graph.nextId++ : graph.nextId++;
    const node = {
      id, type, label: cleanText(label, labelCap(type)), metadata: redactValue(metadata), created_at: now,
      ...cleanFields(fields), ...(inSession ? { scope } : {}),
    };
    append(fileOf(id), { op: 'node', ...node });
    const full = { superseded_by: null, forgotten_at: null, ...node };
    graph.nodes.set(id, full);
    nodes.set(id, full);
    return id;
  }

  // One live node per (type, label) and scope, unless unique is false (two tasks may share a title).
  function saveNode({ unique = true, ...spec }) {
    return batch(() => {
      const label = cleanText(spec.label, labelCap(spec.type));
      if (!label) return null;
      const inSession = spec.scope === 'session';
      if (unique) {
        for (const n of nodes.values()) if (live(n) && n.type === spec.type && n.label === label && isSessionId(n.id) === inSession) return n.id;
      }
      return insert({ ...spec, label });
    });
  }

  function update(id, set) {
    return batch(() => {
      const node = nodes.get(id);
      if (!node || node.forgotten_at) return false;
      const clean = cleanFields(set);
      if (typeof set.label === 'string') clean.label = cleanText(set.label, labelCap(node.type));
      // When a step was closed or reworded: the Sessions timeline reads it; replaying the log does not.
      append(fileOf(id), { op: 'update', id, set: clean, at: Date.now() });
      Object.assign(node, clean);
      return true;
    });
  }

  const same = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();
  const childEdges = (id) => [...edges.values()].filter((e) => e.source_id === id && same(e.relation, 'DECOMPOSES_INTO'))
    .sort((a, b) => (a.order || 0) - (b.order || 0) || a.created_at - b.created_at);
  const parentOf = (id) => {
    const e = [...edges.values()].find((x) => x.target_id === id && same(x.relation, 'DECOMPOSES_INTO'));
    return e ? e.source_id : null;
  };
  function depthOf(id) {
    let depth = 0;
    for (let at = parentOf(id), guard = new Set([id]); at !== null && !guard.has(at); at = parentOf(at)) { guard.add(at); depth++; }
    return depth;
  }
  function heightOf(id, guard = new Set()) {
    guard.add(id);
    return Math.max(0, ...childEdges(id).filter((e) => !guard.has(e.target_id)).map((e) => 1 + heightOf(e.target_id, guard)));
  }
  // Subagent nodes are bookkeeping, not steps of the plan: they do not use up maxSubtasks.
  const stepCount = (id) => childEdges(id).map((e) => nodes.get(e.target_id))
    .filter((n) => live(n) && !(n.tags || []).includes('subagent')).length;

  // Why parent cannot take another child (of this height), or null.
  function childLimit(parent, { height = 0, step = true } = {}) {
    if (step && stepCount(parent) >= settings.maxSubtasks) return 'maxSubtasks ' + settings.maxSubtasks + ' reached';
    if (depthOf(parent) + 1 + height > settings.maxDepth) return 'maxDepth ' + settings.maxDepth + ' reached';
    return null;
  }

  // Why this edge is not allowed, or null.
  function edgeProblem(source, target, relation) {
    if (source === null || target === null || source === undefined || target === undefined || source === target) return 'an edge needs two different nodes';
    const rel = String(relation).toUpperCase();
    if (ACYCLIC.has(rel)) {
      const queue = [target];
      const visited = new Set();
      while (queue.length) {
        const at = queue.pop();
        if (at === source) return 'that ' + rel + ' edge would make a cycle';
        if (visited.has(at)) continue;
        visited.add(at);
        for (const e of edges.values()) if (e.source_id === at && same(e.relation, rel)) queue.push(e.target_id);
      }
    }
    if (rel === 'DECOMPOSES_INTO') {
      const child = nodes.get(target);
      return childLimit(source, { height: heightOf(target), step: !(child && (child.tags || []).includes('subagent')) });
    }
    return null;
  }

  // true when the edge was written, false when it exists already or is not allowed.
  function saveEdge(source, target, relation, weight = 1, { order } = {}) {
    return batch(() => {
      const r = { op: 'edge', source_id: source, target_id: target, relation, weight, created_at: Date.now() };
      if (edges.has(edgeKey(r)) || edgeProblem(source, target, relation)) return false;
      if (order !== undefined) r.order = order;
      append(fileOf(source, target), r);
      graphOf(source, target).edges.set(edgeKey(r), r);
      edges.set(edgeKey(r), r);
      return true;
    });
  }

  function removeEdge(source, target, relation) {
    return batch(() => {
      let removed = false;
      for (const e of [...edges.values()]) {
        if (e.source_id !== source || e.target_id !== target || !same(e.relation, relation)) continue;
        append(fileOf(source, target), { op: 'unedge', source_id: source, target_id: target, relation: e.relation });
        edges.delete(edgeKey(e));
        graphOf(source, target).edges.delete(edgeKey(e));
        removed = true;
      }
      return removed;
    });
  }

  const searchable = (n) => [n.label, n.summary, n.obs, ...(n.files || []), ...(n.tags || [])].filter(Boolean).join(' ');

  // FTS5's bm25(): k1 1.2, b 0.75, idf floored at 1e-6, over every indexed (not forgotten) node.
  function searchText(terms, { limit = 20 } = {}) {
    const docs = [...nodes.values()].filter((n) => !n.forgotten_at).map((n) => ({ n, toks: tokenize(searchable(n)) }));
    if (!terms.length || !docs.length) return [];
    const avgdl = docs.reduce((s, d) => s + d.toks.length, 0) / docs.length || 1;
    const idf = {};
    for (const t of terms) {
      const df = docs.filter((d) => d.toks.includes(t)).length;
      idf[t] = Math.max(Math.log((docs.length - df + 0.5) / (df + 0.5)), 1e-6);
    }
    const hits = [];
    for (const { n, toks } of docs) {
      if (!live(n)) continue;
      let score = 0;
      for (const t of terms) {
        const tf = toks.filter((x) => x === t).length;
        if (tf) score += idf[t] * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * toks.length / avgdl));
      }
      if (score > 0) hits.push({ node: copy(n), score });
    }
    return hits.sort((a, b) => b.score - a.score || num(b.node.id) - num(a.node.id)).slice(0, limit);
  }

  function traverse(id, { hops = 1, limit = 20 } = {}) {
    const seenIds = new Set([id]);
    const out = [];
    let frontier = [id];
    for (let h = 1; h <= Math.min(hops, 2) && frontier.length; h++) {
      const next = [];
      for (const from of frontier) {
        for (const e of edges.values()) {
          const to = e.source_id === from ? e.target_id : e.target_id === from ? e.source_id : null;
          if (to === null || seenIds.has(to) || !live(nodes.get(to))) continue;
          seenIds.add(to);
          next.push(to);
          out.push({ node: copy(nodes.get(to)), hops: h, relation: e.relation, via: from });
        }
      }
      frontier = next;
    }
    return out.sort((a, b) => a.hops - b.hops || num(a.node.id) - num(b.node.id)).slice(0, limit);
  }

  const getNode = (id) => copy(nodes.get(id)) || null;
  // Every node, superseded and forgotten ones included, oldest first.
  const all = () => [...nodes.values()].sort(ordered).map(copy);
  const allEdges = () => [...edges.values()].map((e) => ({ ...e, op: undefined }));
  const edgesOf = (id) => allEdges().filter((e) => e.source_id === id || e.target_id === id);

  function around(id, before, after) {
    const list = [...nodes.values()].filter((n) => live(n) && isSessionId(n.id) === isSessionId(id)).sort((a, b) => num(a.id) - num(b.id));
    const prev = before ? list.filter((n) => num(n.id) < num(id)).slice(-before) : [];
    return [...prev, ...list.filter((n) => num(n.id) > num(id)).slice(0, after)].map(copy);
  }

  function recent(types, limit) {
    return [...nodes.values()].filter((n) => live(n) && types.includes(n.type))
      .sort((a, b) => ordered(b, a)).slice(0, limit).map(copy);
  }

  // Hide `id` from recall in favour of `by`; both stay readable by id.
  function markSuperseded(id, by) {
    return batch(() => {
      const old = nodes.get(id);
      if (!live(old)) return false;
      append(fileOf(id), { op: 'supersede', id, by });
      old.superseded_by = by;
      return true;
    });
  }

  function supersede(id, label) {
    return batch(() => {
      const old = nodes.get(id);
      if (!live(old)) return null;
      const next = insert({
        type: old.type, label, metadata: old.metadata, status: old.status, files: old.files, tags: old.tags,
        errorSig: old.errorSig, pinned: old.pinned, scope: isSessionId(id) ? 'session' : undefined,
      });
      markSuperseded(id, next);
      saveEdge(next, id, 'supersedes');
      return next;
    });
  }

  // The text must leave the disk, not just the index: the log is rewritten and the snapshot dropped.
  function forget(id) {
    return batch(() => {
      const old = nodes.get(id);
      if (!old || old.forgotten_at) return false;
      const at = Date.now();
      const scrub = (o) => {
        for (const key of TEXT_FIELDS) delete o[key];
        if ('label' in o) o.label = '';
        if ('metadata' in o) o.metadata = {};
        return o;
      };
      const target = fileOf(id);
      let raw = null;
      try { raw = fs.readFileSync(target, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      Object.assign(scrub(old), { label: '', metadata: {}, forgotten_at: at });
      if (raw === null) {
        writeFileAtomic(target, serialize(graphOf(id), graphOf(id).nextId));
        project.fromSnapshot = false;
      } else {
        writeFileAtomic(target, raw.split('\n').map((line) => {
          try {
            const r = JSON.parse(line);
            if (r.op === 'node' && r.id === id) return JSON.stringify(Object.assign(scrub(r), { forgotten_at: at }));
            if (r.op === 'update' && r.id === id) return JSON.stringify({ ...r, set: scrub(r.set) });
          } catch (e) { /* keep as is */ }
          return line;
        }).join('\n'));
      }
      try { fs.unlinkSync(snapshotFile); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      return true;
    });
  }

  // Expired or surplus closed actions go. Pinned ones and anything on a RESOLVED_BY chain stay;
  // tradeoffs, decisions and facts are not actions, so they are never candidates.
  function prunable(graph, now) {
    const resolved = new Set([...edges.values()].filter((e) => same(e.relation, 'RESOLVED_BY')).flatMap((e) => [e.source_id, e.target_id]));
    const closed = [...graph.nodes.values()].filter((n) => n.type === 'action' && !n.pinned && !resolved.has(n.id) &&
      (n.superseded_by || n.forgotten_at || ['done', 'failed', 'superseded'].includes(n.status)));
    const old = now - settings.closedActionTtlDays * 86400000;
    const gone = closed.filter((n) => n.created_at < old);
    const kept = closed.filter((n) => n.created_at >= old).sort(ordered);
    gone.push(...kept.slice(0, Math.max(0, kept.length - settings.maxClosedActions)));
    return new Set(gone.map((n) => n.id));
  }

  function compactGraph(graph, target, now) {
    const gone = prunable(graph, now);
    for (const id of gone) { graph.nodes.delete(id); nodes.delete(id); }
    for (const [key, e] of graph.edges) {
      if (gone.has(e.source_id) || gone.has(e.target_id)) { graph.edges.delete(key); edges.delete(key); }
    }
    // events/bytes record the size just after compaction, so growth is measured from here.
    const live = graph.nodes.size + graph.edges.size;
    const body = serialize(graph, graph.nextId, { events: live });
    const bytes = Buffer.byteLength(body);
    writeFileAtomic(target, serialize(graph, graph.nextId, { events: live, bytes }));
    return { removed: gone.size, bytes };
  }

  function compact({ now = Date.now() } = {}) {
    return batch(() => {
      if (!project.exists && !project.nodes.size && !session.nodes.size) return { removed: 0, before: 0, after: 0 };
      const before = project.bytes;
      const result = compactGraph(project, file, now);
      writeFileAtomic(snapshotFile, JSON.stringify({
        version: 1, at: now, nextId: project.nextId, nodes: [...project.nodes.values()], edges: [...project.edges.values()],
      }));
      let removed = result.removed;
      if (session.nodes.size) removed += compactGraph(session, sessionFile, now).removed;
      load();
      return { removed, before, after: result.bytes };
    });
  }

  // Compaction once the log has grown enough since the last one.
  function maybeCompact() {
    const now = readLog(file);
    if (!now.exists) return false;
    if (now.events - (now.meta.events || 0) < settings.compactAfterEvents &&
      now.bytes - (now.meta.bytes || 0) < settings.compactAfterBytes) return false;
    compact();
    return true;
  }

  function stats() {
    const byType = {};
    for (const n of nodes.values()) if (live(n)) byType[n.type] = (byType[n.type] || 0) + 1;
    let snapshotAt = null;
    try { snapshotAt = fs.statSync(snapshotFile).mtimeMs; } catch (e) { /* none yet */ }
    return { byType, nodes: nodes.size, edges: edges.size, skippedLines: project.skipped + session.skipped, snapshotAt };
  }

  return {
    backend: 'jsonl', saveNode, saveEdge, searchText, traverse, getNode, around, recent, supersede, forget, close() {},
    update, removeEdge, markSuperseded, all, edges: allEdges, edgesOf, childEdges, parentOf, depthOf, childLimit,
    edgeProblem, batch, compact, maybeCompact, stats,
  };
}

// ---- The knowledge graph's own store (bandana-kg.js) ----
//
// Kept apart from the notes: thousands of symbols would drown recall and slow every prompt.
//   <base>.kg.jsonl  {kind:"meta",…} | {kind:"node",id,…} | {kind:"edge",id,from,to,rel,sessionId,weight,ts,meta} | {kind:"drop",ids:[…]}
// The last line with an id wins, so an update is one appended line. SQLite has kg_nodes and kg_edges.

const GRAPH_TYPES = ['session', 'file', 'symbol', 'command', 'error', 'fix', 'checkpoint', 'decision', 'recap_step'];
const GRAPH_STATUSES = ['open', 'resolved', 'closed'];

// The graph in memory, over a driver: load() -> { meta, nodes, edges }, stamp(), transact(fn), write(changes), close().
// Every text is redacted here, so nothing reaches either backend another way.
function graphStore(driver) {
  const graph = { meta: {}, nodes: new Map(), edges: new Map() };
  let seen = '';
  let changed = null; // ids written in the open batch; null outside one

  function load() {
    const { meta, nodes, edges } = driver.load();
    graph.meta = meta;
    graph.nodes = new Map(nodes.map((n) => [n.id, n]));
    graph.edges = new Map(edges.map((e) => [e.id, e]));
    seen = driver.stamp();
    return graph;
  }

  // One lock or transaction for many writes. When fn throws, nothing of it is kept.
  function batch(fn) {
    if (changed) return fn();
    return driver.transact(() => {
      if (driver.stamp() !== seen) load();
      changed = { meta: false, nodes: new Set(), edges: new Set(), drop: new Set() };
      try {
        const result = fn();
        driver.write(graph, changed);
        seen = driver.stamp();
        return result;
      } catch (e) {
        seen = '?'; // read again before the next use
        throw e;
      } finally { changed = null; }
    });
  }

  const touch = (kind, id) => { changed[kind].add(id); changed.drop.delete(id); };

  // hit: false describes a node without counting a use of it (the static index does); a number counts that many.
  function upsertNode({ id, type, label, ts = Date.now(), hit = true, ...fields }) {
    if (!GRAPH_TYPES.includes(type)) throw new Error('no such node type: ' + type);
    return batch(() => {
      const old = graph.nodes.get(id);
      const text = (key, cap) => (fields[key] === undefined ? (old ? old[key] : '') : cleanText(fields[key], cap));
      const node = {
        id, type, label: cleanText(label === undefined && old ? old.label : label, 200), summary: text('summary', 240), path: text('path', 400),
        sessionId: text('sessionId', 80), firstSeenTs: old ? Math.min(old.firstSeenTs, ts) : ts, lastSeenTs: old ? (hit ? Math.max(old.lastSeenTs, ts) : old.lastSeenTs) : ts,
        hitCount: (old ? old.hitCount : 0) + Number(hit), estTokens: Math.max(0, Math.round(Number(fields.estTokens ?? (old && old.estTokens)) || 0)),
        pinned: Boolean(fields.pinned ?? (old && old.pinned)),
        status: GRAPH_STATUSES.includes(fields.status) ? fields.status : old ? old.status : '',
        fileHash: text('fileHash', 64),
      };
      if (old && JSON.stringify(old) === JSON.stringify(node)) return id;
      graph.nodes.set(id, node);
      touch('nodes', id);
      return id;
    });
  }

  function upsertEdge({ from, to, rel, sessionId = '', weight = 1, ts = Date.now(), meta = {} }) {
    return batch(() => {
      if (from === to || !graph.nodes.has(from) || !graph.nodes.has(to)) return null;
      const id = from + '|' + rel + '|' + to;
      const old = graph.edges.get(id);
      const edge = { id, from, to, rel, sessionId: cleanText(sessionId, 80), weight, ts: old ? Math.max(old.ts, ts) : ts, meta: redactValue(meta) };
      if (old && JSON.stringify(old) === JSON.stringify(edge)) return id;
      graph.edges.set(id, edge);
      touch('edges', id);
      return id;
    });
  }

  function dropEdge(id) { if (graph.edges.delete(id)) { changed.edges.delete(id); changed.drop.add(id); } }
  const removeEdges = (test) => batch(() => { for (const e of [...graph.edges.values()]) if (test(e)) dropEdge(e.id); });
  // Nodes go with every edge that touches them.
  const removeNodes = (ids) => batch(() => {
    const gone = new Set(ids);
    if (!gone.size) return 0;
    let count = 0;
    for (const id of gone) if (graph.nodes.delete(id)) { count++; changed.nodes.delete(id); changed.drop.add(id); }
    for (const e of [...graph.edges.values()]) if (gone.has(e.from) || gone.has(e.to)) dropEdge(e.id);
    return count;
  });
  const setMeta = (set) => batch(() => { Object.assign(graph.meta, redactValue(set)); changed.meta = true; });

  load();
  return {
    backend: driver.backend, batch, load, upsertNode, upsertEdge, removeEdges, removeNodes, setMeta, close: driver.close,
    get meta() { return graph.meta; }, get nodes() { return graph.nodes; }, get edges() { return graph.edges; },
  };
}

function openGraph(file) {
  const lockFile = file.replace(/\.jsonl$/, '.lock');
  let lines = 0;
  let torn = false; // the file does not end in a newline
  const driver = {
    backend: 'jsonl',
    stamp: () => stamp(file),
    transact: (fn) => withLock(lockFile, fn),
    load() {
      let raw = '';
      try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const meta = {};
      const nodes = new Map();
      const edges = new Map();
      lines = 0;
      torn = raw !== '' && !raw.endsWith('\n');
      for (const line of raw.split('\n')) {
        if (!line) continue;
        lines++;
        let r;
        try { r = JSON.parse(line); } catch (e) { continue; } // torn by a crash
        if (!r || typeof r !== 'object') continue;
        const { kind, ...rest } = r;
        if (kind === 'node' && rest.id) nodes.set(rest.id, rest);
        else if (kind === 'edge' && rest.id) edges.set(rest.id, rest);
        else if (kind === 'drop') for (const id of rest.ids || []) { nodes.delete(id); edges.delete(id); }
        else if (kind === 'meta') Object.assign(meta, rest);
      }
      return { meta, nodes: [...nodes.values()], edges: [...edges.values()] };
    },
    write(graph, changed) {
      const out = [];
      if (changed.meta) out.push({ kind: 'meta', ...graph.meta });
      if (changed.drop.size) out.push({ kind: 'drop', ids: [...changed.drop] });
      for (const id of changed.nodes) out.push({ kind: 'node', ...graph.nodes.get(id) });
      for (const id of changed.edges) out.push({ kind: 'edge', ...graph.edges.get(id) });
      if (!out.length) return;
      const text = (records) => records.map((r) => JSON.stringify(r) + '\n').join('');
      const live = graph.nodes.size + graph.edges.size;
      if (lines + out.length > 2 * live + 1000) {
        const all = [{ kind: 'meta', ...graph.meta }, ...[...graph.nodes.values()].map((n) => ({ kind: 'node', ...n })), ...[...graph.edges.values()].map((e) => ({ kind: 'edge', ...e }))];
        writeFileAtomic(file, text(all));
        lines = all.length;
      } else {
        fs.appendFileSync(file, (torn ? '\n' : '') + text(out), { mode: 0o600 });
        lines += out.length;
      }
      torn = false;
    },
    close() {},
  };
  return graphStore(driver);
}

module.exports = { open, openGraph, graphStore, GRAPH_TYPES, tokenize, RELATIONS, STATUSES, isSessionId, sessionName, toId, withLock };
