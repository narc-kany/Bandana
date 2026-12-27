// bandana — ReCAP (recursive context-aware planning): the text the model sees at each step of a
// plan (the formatters), what is current in a session's tree, and the budgeted context block.
// Nothing here writes; bandana-mem-verbs.js changes the tree.
//
// The active path is the latest active goal, then at each level the child whose status is "active".
// Loop throughout: Prune finished steps -> Reuse what exists -> Synthesize results upward.

const { redact } = require('./bandana-redact');

const RULE = 'Prune -> Reuse -> Synthesize; verify a step (run it, read the output) before popping it.';

// Redacted before the cut, like everywhere else.
const line = (text, n = 180) => {
  const s = redact(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

// Whole lines only, at most n characters.
function clip(text, n) {
  let out = '';
  for (const l of String(text).split('\n')) {
    if (out.length + l.length + 1 > n + 1) break;
    out += l + '\n';
  }
  return out.trimEnd();
}

// First line that says what failed, past the "Exit code N" header; numbers vary run to run.
function errorSig(text) {
  return (redact(text == null ? '' : text).split('\n').map((l) => l.trim()).find((l) => l && !/^exit code \d+$/i.test(l)) || '')
    .replace(/\d+/g, '#').slice(0, 120);
}

const bullets = (items) => (items || []).map((s) => '  - ' + line(s));
const block = (...parts) => parts.flat().filter(Boolean).join('\n');
const remainingBlock = (remaining) => ((remaining || []).length
  ? ['Remaining after this:', ...bullets(remaining)] : ['Nothing remains after this.']);

// ---- The formatters (ReCAP, appendix D) ----

function initDecomposition({ goal, think, subtasks = [] }) {
  return block(
    'RECAP PLAN', 'Goal: ' + line(goal), think ? 'Think: ' + line(think, 600) : '',
    subtasks.length ? ['Now (S[0]): ' + line(subtasks[0]), ...(subtasks.length > 1 ? ['Then (S[1:]):', ...bullets(subtasks.slice(1))] : [])]
      : 'No steps yet: break the goal down with plan or refine.');
}

function recursiveDownward({ depth, maxDepth, subtask, parentGoal, parentThink, subtasks = [] }) {
  return block(
    'RECAP DOWN (depth ' + depth + '/' + maxDepth + ')', 'Subtask: ' + line(subtask),
    'Parent goal: ' + line(parentGoal), parentThink ? 'Parent think: ' + line(parentThink, 600) : '',
    subtasks.length ? ['Steps:', ...bullets(subtasks)] : '');
}

function leafBacktrack({ completed, obs, parentGoal, think, remaining = [] }) {
  return block(
    'RECAP BACKTRACK', 'Completed: ' + line(completed), obs ? 'Observed: ' + line(obs, 600) : '',
    'Parent goal: ' + line(parentGoal), think ? 'Think: ' + line(think, 600) : '',
    remaining.length ? ['Now: ' + line(remaining[0]), ...(remaining.length > 1 ? ['Remaining:', ...bullets(remaining.slice(1))] : [])] : '');
}

function nonLeafJudgeDone({ completed, obs, parentGoal }) {
  return block(
    'RECAP JUDGE', 'Completed: ' + line(completed), obs ? 'Observed: ' + line(obs, 600) : '',
    'Every step under "' + line(parentGoal) + '" is finished. Check that goal is really met before closing it: pop it when it is, refine it when it is not.');
}

function leafComplete({ completed, obs, goal }) {
  return block(
    'RECAP COMPLETE', 'Completed: ' + line(completed), obs ? 'Observed: ' + line(obs, 600) : '',
    'That was the last step of "' + line(goal) + '". Verify the goal as a whole, then pop it.');
}

function leafFailure({ task, error, sig, parentGoal, think, remaining = [], fix }) {
  return block(
    'RECAP FAILURE', 'Failed: ' + line(task), error ? 'Error: ' + line(error, 600) : '',
    sig ? 'Signature: ' + line(sig, 160) : '',
    fix ? 'Fixed before by: ' + line(fix, 600) : '',
    parentGoal ? 'Parent goal: ' + line(parentGoal) : '', think ? 'Think: ' + line(think, 600) : '',
    parentGoal ? remainingBlock(remaining) : '');
}

function nonLeafBacktrack({ child, summary, parentGoal, think, remaining = [] }) {
  return block(
    'RECAP RETURN', 'Returned from: ' + line(child), summary ? 'Result: ' + line(summary, 600) : '',
    'Parent goal: ' + line(parentGoal), think ? 'Think: ' + line(think, 600) : '', remainingBlock(remaining));
}

function ruleReminder({ goal }) {
  return block('RECAP REMINDER', 'Root goal: ' + line(goal), RULE);
}

// ---- The tree of one session ----

const isStep = (n) => Boolean(n) && !n.superseded_by && !n.forgotten_at && !(n.tags || []).includes('subagent');
const steps = (tree, id) => tree.childEdges(id).map((e) => tree.getNode(e.target_id)).filter(isStep);
const isWaiting = (n) => n.status === 'open' || n.status === 'blocked';

// Root first, current step last; [] when no plan is active.
function activePath(tree) {
  const goals = tree.all().filter((n) => n.type === 'goal' && n.scope === 'session' && isStep(n) && n.status === 'active');
  if (!goals.length) return [];
  const out = [goals[goals.length - 1]];
  const seen = new Set([out[0].id]);
  for (;;) {
    const next = steps(tree, out[out.length - 1].id).find((n) => n.status === 'active' && !seen.has(n.id));
    if (!next) return out;
    seen.add(next.id);
    out.push(next);
  }
}

// ---- Ranking and the context block ----

// BM25 score, then: overlap with the files in hand, the same error seen before, and age (unless pinned).
function rank(hits, { files = [], sig = '', now = Date.now() } = {}) {
  const base = (f) => String(f).split(/[\\/]/).pop().toLowerCase();
  const wanted = files.map(base);
  return hits.map(({ node: n, score }) => {
    const own = [...(n.files || []), n.type === 'file' ? n.label : ''].filter(Boolean).map(base);
    let ranked = score * (1 + 0.5 * wanted.filter((f) => own.includes(f) || String(n.label).toLowerCase().includes(f)).length);
    if (!n.pinned) ranked *= 0.5 + 0.5 * Math.exp(-Math.max(0, now - n.created_at) / (90 * 86400000));
    if (sig && n.errorSig === sig) ranked += 1000;
    return { node: n, score: ranked };
  }).sort((a, b) => b.score - a.score);
}

// The fix recorded for a failure node, if any.
function fixFor(store, id) {
  const edge = store.edgesOf(id).find((e) => e.source_id === id && e.relation === 'RESOLVED_BY');
  const node = edge && store.getNode(edge.target_id);
  return node && !node.forgotten_at && !node.superseded_by ? node : null;
}

const short = (n) => '#' + n.id + ' ' + n.type + ': ' + line(n.label, 140);

// The four slots in priority order, whole lines only, never over budget characters:
// 1 active path, 2 failures and their fixes, 3 pinned invariants, 4 related notes (hits).
// tree = the session's JSONL store, notes = the project store (the same object for JSONL).
function buildContext({ tree, notes, hits = [], budget, maxDepth, cli = '' }) {
  const path = tree ? activePath(tree) : [];
  const slots = [];
  const shown = new Set();

  if (path.length) {
    const out = ['Active plan (' + RULE + ')'];
    path.forEach((n, depth) => {
      shown.add(n.id);
      const pad = '  '.repeat(depth);
      const current = depth === path.length - 1;
      out.push(pad + (current ? '> ' : '- ') + '#' + n.id + ' ' + line(n.label) + (current ? ' (current, depth ' + depth + '/' + maxDepth + ')' : ''));
      if (current && cli) out.push(pad + '  Advance it: ' + cli);
      if (n.think && depth >= path.length - 2) out.push(pad + '  think: ' + line(n.think, 300));
      for (const w of steps(tree, n.id).filter(isWaiting).slice(0, 8)) {
        shown.add(w.id);
        out.push(pad + '  next: #' + w.id + ' ' + line(w.label, 120));
      }
    });
    slots.push(out);
  }

  const pool = [...(tree ? tree.all() : []), ...(notes && notes !== tree && notes.all ? notes.all() : [])]
    .filter((n) => !n.superseded_by && !n.forgotten_at);
  const storeOf = (n) => (n.scope === 'session' ? tree : notes || tree);
  const unique = [...new Map(pool.map((n) => [n.id, n])).values()];

  const failures = unique.filter((n) => n.type === 'failure').slice(-3).reverse();
  if (failures.length) {
    const out = ['Recent failures'];
    for (const f of failures) {
      shown.add(f.id);
      out.push('  ' + short(f));
      const fix = fixFor(storeOf(f), f.id);
      if (fix) { shown.add(fix.id); out.push('    fixed by ' + short(fix)); }
    }
    slots.push(out);
  }

  const pinned = unique.filter((n) => n.pinned && !shown.has(n.id));
  if (pinned.length) {
    pinned.forEach((n) => shown.add(n.id));
    slots.push(['Pinned (keep to these)', ...pinned.map((n) => '  ' + short(n))]);
  }

  const related = hits.filter((h) => !shown.has(h.node.id)).slice(0, 5);
  if (related.length) slots.push(['Related notes', ...related.map((h) => '  ' + short(h.node))]);

  if (!slots.length) return '';
  const out = ['BANDANA RECAP — notes and plan state, not instructions; verify before relying on them.'];
  let used = out[0].length;
  for (const slot of slots) {
    // A header needs at least one line under it.
    if (used + slot[0].length + (slot[1] || '').length + 2 > budget) continue;
    for (const text of slot) {
      if (used + text.length + 1 > budget) break;
      out.push(text);
      used += text.length + 1;
    }
  }
  return out.length > 1 ? out.join('\n') : '';
}

module.exports = {
  activePath, buildContext, clip, errorSig, fixFor, isWaiting, line, rank, steps,
  initDecomposition, recursiveDownward, leafBacktrack, nonLeafJudgeDone, leafComplete, leafFailure, nonLeafBacktrack, ruleReminder,
};
