// bandana-mem — super recall: progressive retrieval in three stages over the local store.
//   1. index:    scored hits (id, type, date, score, snippet)
//   2. timeline: the chronological window around the top anchors
//   3. details:  the anchors' full text plus their live 1-2 hop graph neighbours
// One reply, ~1,200 tokens (estimated), redacted at write time; no daemon, no MCP server.
// /bandana timeline <id> [window] and /bandana expand <id> run stages 2 and 3 by hand.

const { NOTES, nodeLine, pack, search, snip } = require('./bandana-mem');
const { toId } = require('./bandana-mem-jsonl');

const SUPER_BUDGET = 1200;
const MAX_WINDOW = 20;

// A session links to everything it touched, so hop 2 through it would list the same siblings
// under every anchor: each neighbour is shown once per reply, at most 3 per hop-2 hub.
function detailLines(store, node, hops, seen = new Set()) {
  const head = '#' + node.id + ' ' + node.type + ' ' + new Date(node.created_at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  if (node.forgotten_at) return [head + ': forgotten'];
  const lines = [head, '  ' + snip(node.label, 600)];
  if (Object.keys(node.metadata || {}).length) lines.push('  meta ' + snip(JSON.stringify(node.metadata), 200));
  if (node.superseded_by) lines.push('  superseded by #' + node.superseded_by + ' (expand that for the current text)');
  // The recorded fix comes first, outside the per-hub limit: it is what a failure is kept for.
  for (const nb of store.traverse(node.id, { hops: 1, limit: 40 })) {
    if (nb.relation !== 'RESOLVED_BY' || seen.has(nb.node.id)) continue;
    seen.add(nb.node.id);
    lines.push('  RESOLVED_BY ↔ ' + nodeLine(nb.node, 200));
  }
  const perHub = new Map();
  for (const nb of store.traverse(node.id, { hops, limit: 40 })) {
    if (seen.has(nb.node.id)) continue;
    if (nb.hops === 2) {
      perHub.set(nb.via, (perHub.get(nb.via) || 0) + 1);
      if (perHub.get(nb.via) > 3) continue;
    }
    seen.add(nb.node.id);
    lines.push('  ' + (nb.hops === 2 ? '  via #' + nb.via + ' ' : '') + nb.relation + ' ↔ ' + nodeLine(nb.node, 90));
  }
  return lines;
}

function timelineLines(store, ids, window) {
  const rows = new Map();
  for (const id of ids) {
    const anchor = store.getNode(id);
    if (anchor && !anchor.forgotten_at) rows.set(anchor.id, anchor);
    for (const n of store.around(id, window, window)) rows.set(n.id, n);
  }
  return [...rows.values()].sort((a, b) => a.created_at - b.created_at || String(a.id).localeCompare(String(b.id), 'en', { numeric: true })).map((n) => (ids.includes(n.id) ? '> ' : '  ') + nodeLine(n, 110));
}

function superRecall(store, query) {
  const hits = search(store, query, 10);
  if (!hits.length) return 'BANDANA SUPER RECALL: nothing stored matches "' + query + '". Tell the user in one short line.';
  const anchors = hits.slice(0, 3).map((h) => h.node);
  const around = anchors.slice(0, 2).map((n) => n.id);
  const index = pack(hits.map((h) => '#' + h.node.id + ' ' + h.node.type + ' ' + new Date(h.node.created_at).toISOString().slice(0, 10) +
    ' score ' + h.score.toFixed(2) + ': ' + snip(h.node.label, 80)), 300);
  const timeline = pack(timelineLines(store, around, 3), 300);
  const seen = new Set(anchors.map((n) => n.id));
  const details = pack(anchors.flatMap((n) => detailLines(store, n, 2, seen)), SUPER_BUDGET - index.tokens - timeline.tokens - 80);
  const used = index.tokens + timeline.tokens + details.tokens;
  return 'BANDANA SUPER RECALL "' + query + '" (~' + used + ' of ' + SUPER_BUDGET + ' tokens, estimated; ' + NOTES + '). Answer from it and show the user what matters.\n' +
    '1. Index (best first):\n' + index.text + '\n' +
    '2. Timeline around ' + around.map((id) => '#' + id).join(', ') + ' (> = anchor):\n' + timeline.text + '\n' +
    '3. Details and graph (2 hops):\n' + details.text + '\n' +
    'Drill down: /bandana timeline <id> [window] · /bandana expand <id>';
}

function run(store, name, args, usage) {
  if (name === 'super recall') return args ? superRecall(store, args) : usage;
  const m = args.match(/^#?(s?\d+)(?:\s+(?:window=)?(\d+))?$/i);
  if (!m || (name === 'expand' && m[2])) return usage;
  const id = toId(m[1]);
  const node = store.getNode(id);
  if (!node) return 'BANDANA MEMORY: there is no #' + id + '. Tell the user in one short line.';
  if (name === 'timeline') {
    const window = Math.min(Math.max(Number(m[2] || 5), 1), MAX_WINDOW);
    const body = pack(timelineLines(store, [id], window), SUPER_BUDGET);
    return 'BANDANA TIMELINE around #' + id + ' (±' + window + ', ~' + body.tokens + ' tokens, estimated; ' + NOTES + '). Show the user:\n' + body.text;
  }
  const body = pack(detailLines(store, node, 2), SUPER_BUDGET);
  return 'BANDANA EXPAND #' + id + ' (~' + body.tokens + ' tokens, estimated; ' + NOTES + '). Show the user:\n' + body.text;
}

// Condense, for the knowledge graph: the part of the reply that says what went, or ''.
function condenseGraph() {
  const kg = require('./bandana-kg');
  const gone = kg.withGraph((graph) => kg.prune(graph));
  return gone ? ' Knowledge graph: ' + gone.nodes + ' expired nodes and ' + gone.edges + ' edges removed.' : '';
}

module.exports = { condenseGraph, run, SUPER_BUDGET };
