// bandana — what the Sessions page shows: one entry per Claude Code session, put together from the files
// bandana already keeps (task ledger, checkpoints, ReCAP and memory logs, loop log) and, for one opened
// session, its transcript. Reads only, except sessions.json: summaries the offline board.html can show.
//
// The band writes <ledger dir>/sessions/<id>.json (project root, transcript). It is the only source of a
// session's folder besides its own checkpoints: nothing here takes a folder from a browser.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const { getConfigDir, writeFileAtomic } = require('./bandana-config');
const { redact, redactValue } = require('./bandana-redact');
const { trooperRole } = require('./bandana-troopers');
const { sessionName } = require('./bandana-mem-jsonl');
const { replyCost, replyCosts } = require('./bandana-band-import');
const { isSecretFile } = require('./bandana-secret-files');
const kg = require('./bandana-kg');
const mem = require('./bandana-mem');
const checkpoints = require('./bandana-checkpoints');
const git = require('./bandana-git');
const agentLogs = require('./bandana-agent-logs');
const pipeline = require('./bandana-pr-pipeline');

const ACTIVE_MS = 30 * 60 * 1000;
const PROMPT_CHARS = 160;
const PROMPT_LIMIT = 200;
const FILE_LIMIT = 200;
const LOG_LIMIT = 2000;
const LOG_CHARS = 600;
const TRANSCRIPTS_KEPT = 6;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// The loop log also holds wasted reads, bloated output and corrections: those are not loops.
const LOOPS = new Set(['retry-loop', 'rework']);
// Blocks the IDE and the harness put around their own words.
const HARNESS = /<(ide_[\w-]+|system-reminder|task-notification|(?:local-)?command-[\w-]+)\b[^>]*>[\s\S]*?<\/\1>/gi;

// The same folder as ledgerDir() in band/register.tsx.
const dataDir = () => path.join(
  process.env.XDG_CONFIG_HOME ?? path.join(process.env.HOME ?? process.env.USERPROFILE ?? os.homedir(), '.config'),
  'bandana', 'band');
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

const read = (file) => {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
};
const names = (dir) => {
  try { return fs.readdirSync(dir); } catch (e) { return []; }
};
const mtime = (file) => {
  try { return fs.statSync(file).mtimeMs; } catch (e) { return 0; }
};
const parse = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch (e) { return null; }
};
const jsonLines = (file) => read(file).split('\n').filter(Boolean).map(parse).filter(Boolean);
const short = (text, n = PROMPT_CHARS) => {
  const s = redact(String(text ?? '')).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
// A ledger key is the session's first 8 characters and its start time.
const prefixOf = (key) => String(key).slice(0, String(key).lastIndexOf('-'));
// "2026-12-26 02:59" as the ledger writes it, local time.
const startedMs = (text) => Date.parse(String(text).replace(' ', 'T')) || 0;

// ---- the sources ----

function records() {
  const dir = path.join(dataDir(), 'sessions');
  const out = new Map();
  for (const name of names(dir)) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    const r = parse(read(file));
    if (!r || !checkpoints.ID.test(String(r.session))) continue;
    out.set(r.session, { ...r, seen: mtime(file) });
  }
  return out;
}

function ledgerRows(board) {
  return names(dataDir()).filter((f) => f.endsWith('.csv'))
    .flatMap((f) => board.tasksFrom(read(path.join(dataDir(), f))));
}

// The loop log of every project, by session: a log is named by a hash of the path as it was spelled.
// A loop that keeps going is logged at every turn, so one type and target is one entry.
function loops() {
  const dir = path.join(getConfigDir(), 'groundhog');
  const out = new Map();
  for (const name of names(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    for (const e of jsonLines(path.join(dir, name))) {
      if (!e.session_id) continue;
      if (!out.has(e.session_id)) out.set(e.session_id, new Map());
      const key = e.type + ' ' + e.target;
      if (!out.get(e.session_id).has(key)) out.get(e.session_id).set(key, e);
    }
  }
  return out;
}
const eventsOf = (bySession, id) => [...(bySession.get(id)?.values() ?? [])];

// Session ids that have a ReCAP log.
function planned() {
  const root = path.join(getConfigDir(), 'mem', 'sessions');
  return names(root).flatMap((project) => names(path.join(root, project))).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6));
}

// One memory log replayed: nodes with their updates applied, and the edges.
function replay(file) {
  const nodes = new Map();
  const edges = [];
  for (const line of jsonLines(file)) {
    if (line.op === 'node') nodes.set(line.id, { ...line });
    else if (line.op === 'edge') edges.push(line);
    else if (line.op === 'update' && nodes.has(line.id)) {
      const node = nodes.get(line.id);
      Object.assign(node, line.set);
      if (line.set && line.set.status) node.closedAt = line.at ?? null;
    } else if (line.op === 'supersede' && nodes.has(line.id)) nodes.get(line.id).superseded_by = line.by;
  }
  return { nodes, edges };
}

// The session's ReCAP log and its project's memory log: the same hash names both.
function memoryFiles(session) {
  const root = path.join(getConfigDir(), 'mem', 'sessions');
  const name = sessionName(session) + '.jsonl';
  for (const project of names(root)) {
    const file = path.join(root, project, name);
    if (fs.existsSync(file)) return { tree: file, notes: path.join(getConfigDir(), 'mem', project + '.jsonl') };
  }
  return null;
}

const tagged = (node, tag) => (node.tags || []).includes(tag);

function progress(session) {
  const files = memoryFiles(session);
  if (!files) return null;
  const steps = [...replay(files.tree).nodes.values()]
    .filter((n) => n.type === 'task' && !n.superseded_by && !n.forgotten_at && !tagged(n, 'subagent'));
  return steps.length ? { done: steps.filter((n) => n.status === 'done').length, total: steps.length } : null;
}

function findTranscript(session) {
  const projects = path.join(claudeDir(), 'projects');
  for (const dir of names(projects)) {
    const found = names(path.join(projects, dir)).find((f) => f.endsWith('.jsonl') && f.startsWith(session));
    if (found) return path.join(projects, dir, found);
  }
  return '';
}

// Line by line: a long session's transcript can pass 500 MB.
async function eachRecord(file, wanted, onRecord) {
  if (!file.endsWith('.jsonl') || !fs.existsSync(file)) return;
  const lines = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!wanted(line)) continue;
    const record = parse(line);
    if (record) onRecord(record);
  }
}

const titleCache = new Map();
// Claude Code writes both the user's rename and its own title into the transcript.
async function transcriptTitles(file) {
  const key = file + ':' + mtime(file);
  if (titleCache.has(key)) return titleCache.get(key);
  const found = { custom: '', ai: '' };
  await eachRecord(file, (l) => l.includes('-title"'), (r) => {
    if (r.type === 'custom-title' && typeof r.customTitle === 'string') found.custom = r.customTitle;
    if (r.type === 'ai-title' && typeof r.aiTitle === 'string') found.ai = r.aiTitle;
  });
  titleCache.set(key, found);
  return found;
}

// ---- the list ----

async function titleOf(board, { record, rows, session, project }) {
  const name = rows.map((r) => r.name).filter(Boolean).pop() || '';
  let found = { custom: record?.customTitle || '', ai: record?.aiTitle || '' };
  // An old row with no record and a title nobody would recognise: ask the transcript.
  if (!found.custom && !found.ai && !board.meaningfulTitle(name)) {
    const file = record?.transcript || findTranscript(session);
    if (file) found = await transcriptTitles(file);
  }
  return board.cleanTitle([found.custom, found.ai, name, record?.firstPrompt], project, session);
}

// What the output filter kept out of a session's context (tokens are its own estimate), or null when it has no record.
function shrunkOf(id) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dataDir(), 'shrink', id + '.json'), 'utf8'));
    return { tokens: Number(s.tokens) || 0, calls: Number(s.calls) || 0, kinds: s.kinds || {} };
  } catch (e) { return null; }
}

// Whether a session's folder lies in the repository a conflict was recorded in. No git is run for this.
const folder = (p) => path.resolve(String(p)).replace(/\\/g, '/').toLowerCase();
const inside = (root, top) => Boolean(root && top) && (folder(root) + '/').startsWith(folder(top) + '/');

// ---- tokens by kind and guard refusals, from the transcript ----

// A refused call comes back as an error that opens with the guard's words. Anything that only quotes them is not one.
const REFUSAL = /^(?:PreToolUse:\w+ hook error: )?bandana guard: /;
const refusal = (text) => (!REFUSAL.test(text) ? '' : /holds? credentials/.test(text) ? 'secrets' : / is large \(/.test(text) ? 'reads' : 'destructive');

async function usageOf(file) {
  const messages = new Map();
  const edited = new Set();
  const guard = { secrets: 0, destructive: 0, reads: 0 };
  await eachRecord(file, (l) => l.includes('"usage"') || l.includes('bandana guard: '), (r) => {
    const content = Array.isArray(r.message?.content) ? r.message.content : [];
    if (r.type === 'assistant' && r.message.usage) {
      // One reply is several lines with one id; the last has its final count.
      messages.set(r.message.id || r.uuid, { model: String(r.message.model || ''), usage: r.message.usage });
      for (const b of content) if (b?.type === 'tool_use' && EDIT_TOOLS.has(b.name)) edited.add(b.input?.file_path || b.input?.notebook_path);
    }
    if (r.type === 'user') for (const b of content) if (b?.type === 'tool_result' && b.is_error) {
      const kind = refusal(resultText(b.content));
      if (kind) guard[kind]++;
    }
  });
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, saved: 0 };
  let cold = 0, replies = 0, unpriced = 0;
  for (const { model, usage } of messages.values()) {
    if (model === '<synthetic>') continue;
    replies++;
    const read = usage.cache_read_input_tokens || 0, write = usage.cache_creation_input_tokens || 0;
    tokens.input += usage.input_tokens || 0; tokens.output += usage.output_tokens || 0; tokens.cacheRead += read; tokens.cacheWrite += write;
    if (!read && write) cold++;
    const price = replyCosts(model, usage);
    if (price) for (const key of Object.keys(cost)) cost[key] += price[key];
    else unpriced++;
  }
  for (const key of Object.keys(cost)) cost[key] = +cost[key].toFixed(4);
  edited.delete(undefined);
  return { tokens, cost, cold, replies, unpriced, edited: edited.size, guard };
}

// Kept on file by size and time of the transcript: only a session that went on is read again.
const usageFile = () => path.join(dataDir(), 'usage.json');
const USAGE_VERSION = 1;
const USAGE_MS = 700;
let scanning = null;
async function scanUsage(sessions) {
  const kept = parse(read(usageFile()));
  const known = kept?.version === USAGE_VERSION && kept.sessions ? kept.sessions : {};
  const root = path.join(claudeDir(), 'projects');
  const files = new Map(names(root).flatMap((dir) => names(path.join(root, dir)).filter((f) => f.endsWith('.jsonl')).map((f) => [f.slice(0, -6), path.join(root, dir, f)])));
  const byRecord = records();
  const save = () => { try { writeFileAtomic(usageFile(), JSON.stringify({ version: USAGE_VERSION, sessions: known })); } catch (e) { /* read again next time */ } };
  let saved = Date.now(), changed = false;
  for (const { id } of sessions) {
    // A ledger row alone has the first 8 characters of the id.
    const file = byRecord.get(id)?.transcript || files.get(id) || (id.length === 8 ? [...files].find(([name]) => name.startsWith(id))?.[1] : '');
    let stat;
    try { stat = fs.statSync(file); } catch (e) { continue; }
    const stamp = stat.size + ':' + Math.round(stat.mtimeMs);
    if (known[id]?.stamp === stamp) continue;
    try { known[id] = { stamp, ...await usageOf(file) }; changed = true; } catch (e) { continue; }
    if (Date.now() - saved > 2000) { save(); saved = Date.now(); }
  }
  if (changed) save();
}
// The page never waits for long transcripts: what is not read in time is there on the next load.
async function usage(sessions, wait = USAGE_MS) {
  scanning ??= scanUsage(sessions).catch(() => {}).finally(() => { scanning = null; });
  let timer;
  await Promise.race([scanning, new Promise((done) => { timer = setTimeout(done, wait); })]);
  clearTimeout(timer);
  const kept = parse(read(usageFile()));
  return kept?.version === USAGE_VERSION && kept.sessions ? kept.sessions : {};
}

// Every session there is something on file for, newest first.
const agentRuns = () => {
  try { return agentLogs.listRuns(); } catch (e) { return []; }
};

async function gather(board, runs = agentRuns()) {
  const byRecord = records();
  const rows = ledgerRows(board);
  const saved = checkpoints.listCheckpoints();
  const loopsBy = loops();

  // Ledger keys carry only the first 8 characters of an id: the full one comes from any file that has it.
  const ids = new Set([...byRecord.keys(), ...saved.map((c) => c.sessionId).filter((s) => checkpoints.ID.test(String(s)))]);
  const elsewhere = [...loopsBy.keys(), ...planned()].filter((s) => checkpoints.ID.test(String(s)));
  const known = new Map([...elsewhere, ...ids].map((id) => [id.slice(0, 8), id]));
  const groups = new Map([...ids].map((id) => [id, []]));
  for (const row of rows) {
    const prefix = prefixOf(row.key);
    const id = known.get(prefix) || prefix;
    if (!checkpoints.ID.test(id)) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }

  const out = [];
  const folders = new Map();
  for (const [id, mine] of groups) {
    const record = byRecord.get(id);
    const own = saved.filter((c) => c.sessionId === id);
    const project = record?.project || own[0]?.project || mine[0]?.project || 'unknown';
    const starts = [record?.startedAt, ...mine.map((r) => startedMs(r.started)), ...own.map((c) => c.ts)].filter(Boolean);
    const started = starts.length ? Math.min(...starts) : 0;
    const lastActive = Math.max(started, record?.seen || 0, ...own.map((c) => c.ts), ...mine.map((r) => startedMs(r.started)));
    const sum = (key) => mine.reduce((total, row) => total + row[key], 0);
    const root = record?.root || own[0]?.rootPath;
    out.push({
      id,
      shortId: id.slice(0, 8),
      project: short(project, 80),
      title: short(await titleOf(board, { record, rows: mine, session: id, project }), 100),
      started,
      lastActive,
      active: Date.now() - (record?.seen || 0) < ACTIVE_MS,
      turns: sum('turns'),
      cost: !mine.length || mine.some((r) => r.unpriced) ? null : +sum('cost').toFixed(2),
      tokens: sum('tokens'),
      agentMinutes: +sum('agentMinutes').toFixed(1),
      estimated: mine.some((r) => r.level === 'import'),
      level: mine.map((r) => r.level).pop() || '',
      model: mine.map((r) => r.model).pop() || '',
      checkpoints: own.length,
      screenshots: own.filter((c) => c.screenshot?.captured).length,
      loops: eventsOf(loopsBy, id).filter((e) => LOOPS.has(e.type)).length,
      steps: progress(id),
      shrunk: shrunkOf(id),
      agents: runs.filter((r) => r.sessionId === id || r.sessionId.slice(0, 8) === id).slice(0, 12).reverse()
        .map((r) => ({ runId: r.runId, agentName: r.agentName, status: r.status, durationMs: r.durationMs })),
      // Whether a checkpoint can be taken from the page.
      live: typeof root === 'string' && path.isAbsolute(root) && fs.existsSync(root),
      conflicts: 0,
    });
    folders.set(id, root);
  }
  out.sort((a, b) => b.lastActive - a.lastActive);
  // tradeoff: an open conflict is known once the Git panel has seen it; one made in a terminal shows after that.
  const marked = new Set();
  for (const snapshot of git.allSnapshots().filter((s) => s.status === 'open')) {
    const session = marked.has(snapshot.projectHash) ? null : out.find((s) => inside(folders.get(s.id), snapshot.top));
    if (session) session.conflicts += snapshot.files.length;
    marked.add(snapshot.projectHash);
  }
  return out;
}

// The folder a new checkpoint of this session is taken in, or null.
function rootOf(id) {
  const root = records().get(id)?.root || checkpoints.listCheckpoints().find((c) => c.sessionId === id)?.rootPath;
  return typeof root === 'string' && path.isAbsolute(root) && fs.existsSync(root) ? root : null;
}

// Every folder a session is on record for, for the Git panel: never sent to the page.
function roots() {
  const seen = [...records()].map(([session, r]) => ({ session, root: r.root, seen: r.seen }))
    .concat(checkpoints.listCheckpoints().map((c) => ({ session: c.sessionId, root: c.rootPath, seen: c.ts })));
  return seen.filter((r) => typeof r.root === 'string' && path.isAbsolute(r.root) && checkpoints.ID.test(String(r.session)));
}

// ---- one session ----

// Named fields only: the project's path and file hashes stay on disk.
const publicCheckpoint = (m) => redactValue({
  id: m.id, shortId: m.shortId, ts: m.ts, sessionId: m.sessionId, project: m.project, label: m.label, note: m.note,
  pinned: m.pinned === true, kind: m.kind, mode: m.mode, persona: m.persona, backend: m.backend, branch: m.branch,
  headSha: m.headSha, filesChanged: (m.filesChanged || []).slice(0, FILE_LIMIT), changedCount: (m.filesChanged || []).length,
  added: m.added, deleted: m.deleted, screenshot: Boolean(m.screenshot?.captured), screenshotReason: m.screenshot?.reason ?? null,
  skipped: (m.skipped || []).length,
});

const human = (r) => r.type === 'user' && !r.isMeta && !r.isSidechain && !r.isCompactSummary &&
  (r.turnOrigin ? r.turnOrigin === 'human' : !r.origin || r.origin.kind === 'human');
const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) && !content.some((b) => b?.type === 'tool_result')
    ? content.filter((b) => b?.type === 'text').map((b) => b.text).join(' ') : '');

// Redacted before the cut that shows. The first cut is far past it, so half a secret there is never on screen.
const clip = (text, root) => {
  const s = kg.localPaths(redact(String(text ?? '').slice(0, 8 * LOG_CHARS)), root).trim();
  return s.length > LOG_CHARS ? s.slice(0, LOG_CHARS - 1) + '…' : s;
};
const resultText = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? b.text : b?.type ? '[' + b.type + ']' : '')).join('\n') : '');

// The task log: prompts, replies and tool calls in order, each call with its result, time and the tokens of its reply.
const HIDDEN = 'Not shown: this kind of file usually holds secrets.';
function taskLogger(root) {
  const entries = [];
  const calls = new Map();
  const replies = new Map();
  const push = (entry) => { entries.push(entry); return entry; };
  const relative = (target) => (root && kg.relative(root, target)) || path.basename(target);

  function call(b, ts) {
    const input = b.input && typeof b.input === 'object' ? b.input : {};
    const target = input.file_path || input.notebook_path || input.path;
    const secret = typeof target === 'string' && isSecretFile(target);
    const agent = b.name === 'Agent' || b.name === 'Task';
    const about = typeof input.command === 'string' ? kg.commandOf(redact(input.command), root || '') || kg.localPaths(redact(input.command), root)
      : typeof target === 'string' ? relative(target) + (input.pattern ? ': ' + input.pattern : '')
        : agent ? (input.subagent_type || 'agent') + ': ' + (input.description || '')
          : [input.pattern, input.query, input.url, input.skill, input.description, input.subject].find((v) => typeof v === 'string') || '';
    return push({
      ts, kind: agent ? 'agent' : 'tool', tool: short(b.name, 60), title: short(about) || short(b.name, 60),
      ...(typeof target === 'string' ? { file: redact(relative(target)) } : {}), ...(agent ? { label: redact(String(input.description || '')).trim().slice(0, 160) } : {}),
      status: '', input: secret ? HIDDEN : clip(typeof input.command === 'string' ? input.command : JSON.stringify(input, (k, v) => (typeof v === 'string' ? kg.localPaths(v.slice(0, 8 * LOG_CHARS), root) : v), 1), root), output: '',
      secret,
    });
  }

  function add(r, ts) {
    if (r.isSidechain) return;
    const content = r.message?.content;
    if (r.type === 'user') {
      if (r.isCompactSummary) push({ ts, kind: 'compact', title: 'The conversation was compacted' });
      for (const b of Array.isArray(content) ? content : []) {
        const entry = b?.type === 'tool_result' && calls.get(b.tool_use_id);
        if (!entry) continue;
        entry.status = b.is_error === true ? 'failed' : 'ok';
        if (ts && entry.ts) entry.durationMs = Math.max(0, ts - entry.ts);
        entry.output = entry.secret ? HIDDEN : clip(resultText(b.content), root);
      }
      return;
    }
    if (r.type !== 'assistant' || !Array.isArray(content)) return;
    // One reply is written as several records, each with the reply's usage so far: it counts once.
    const id = r.message.id || r.uuid || entries.length;
    if (!replies.has(id)) replies.set(id, { entry: null, usage: null, model: '' });
    const reply = replies.get(id);
    if (r.message.usage) Object.assign(reply, { usage: r.message.usage, model: r.message.model });
    for (const b of content) {
      let entry = null;
      if (b?.type === 'text' && String(b.text).trim()) entry = push({ ts, kind: 'reply', title: short(b.text), status: r.isApiErrorMessage ? 'failed' : '', output: String(b.text).length > PROMPT_CHARS ? clip(b.text, root) : '' });
      if (b?.type === 'tool_use' && !calls.has(b.id)) calls.set(b.id ?? {}, (entry = call(b, ts)));
      reply.entry ||= entry;
    }
  }

  function done() {
    const sum = { calls: calls.size, failed: 0, tokensNew: 0, tokensCached: 0, tokensOut: 0, cost: 0 };
    for (const { entry, usage, model } of replies.values()) {
      if (!usage || model === '<synthetic>') continue; // written by Claude Code itself, not a paid reply
      const count = (key) => Number(usage[key]) || 0;
      const tokens = { fresh: count('input_tokens') + count('cache_creation_input_tokens'), cached: count('cache_read_input_tokens'), out: count('output_tokens') };
      const cost = replyCost(String(model || ''), usage);
      if (entry) Object.assign(entry, { tokens, cost });
      sum.tokensNew += tokens.fresh; sum.tokensCached += tokens.cached; sum.tokensOut += tokens.out;
      sum.cost = cost === null || sum.cost === null ? null : sum.cost + cost;
    }
    for (const e of entries) { delete e.secret; if (e.kind === 'tool' && e.status === 'failed') sum.failed++; }
    return { entries: entries.slice(-LOG_LIMIT), total: entries.length, sum };
  }
  return { add, push, done };
}

// A transcript is read once for each state it is in: the page asks for a session's summary and its log together.
const transcriptCache = new Map();
function fromTranscript(file, root) {
  let stat;
  try { stat = fs.statSync(file); } catch (e) { stat = { mtimeMs: 0, size: 0 }; }
  const key = [stat.mtimeMs, stat.size, root].join('|');
  const kept = transcriptCache.get(file);
  transcriptCache.delete(file); // added again last, so the oldest unused one goes first
  const found = kept?.key === key ? kept : { key, value: readTranscript(file, root) };
  transcriptCache.set(file, found);
  found.value.catch(() => transcriptCache.delete(file));
  if (transcriptCache.size > TRANSCRIPTS_KEPT) transcriptCache.delete(transcriptCache.keys().next().value);
  return found.value;
}

async function readTranscript(file, root) {
  const log = taskLogger(root);
  const prompts = [];
  const touched = new Set();
  let total = 0;
  let last = 0;
  const agents = [];
  await eachRecord(file, (l) => l.includes('"type":"user"') || l.includes('"type":"assistant"'), (r) => {
    const ts = Date.parse(r.timestamp) || null;
    if (ts) last = Math.max(last, ts);
    log.add(r, ts);
    if (human(r)) {
      // Redacted first, so removing a block cannot split a secret. What was pasted is kept, without its tags.
      const said = redact(textOf(r.message?.content)).replace(HARNESS, '').replace(/<\/?pasted_content\b[^>]*>/gi, '').trim();
      if (!said || /^(?:\/|\[Request interrupted|This session is being continued)/.test(said)) return;
      total++;
      prompts.push({ ts, kind: 'prompt', title: short(said) });
      log.push({ ts, kind: 'prompt', title: short(kg.localPaths(said, root)), input: said.length > PROMPT_CHARS ? clip(said, root) : '' });
      if (prompts.length > PROMPT_LIMIT) prompts.shift();
      return;
    }
    if (r.type !== 'assistant' || !Array.isArray(r.message?.content)) return;
    for (const b of r.message.content) {
      const role = b?.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') ? trooperRole(b.input?.subagent_type) : null;
      if (role) {
        agents.push({ ts, kind: 'subagent', title: short(redact(`trooper-${role}: ${b.input.description || ''}`)) });
        if (agents.length > PROMPT_LIMIT) agents.shift();
      }
      if (b?.type !== 'tool_use' || !EDIT_TOOLS.has(b.name)) continue;
      const target = b.input?.file_path || b.input?.notebook_path;
      if (typeof target !== 'string') continue;
      const rel = root ? path.relative(root, target) : path.basename(target);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) touched.add(rel.split(path.sep).join('/'));
    }
  });
  return { prompts, agents, total, last, files: [...touched].slice(0, FILE_LIMIT).map((f) => redact(f)), log: log.done() };
}

const transcriptOf = (id) => {
  const known = records().get(id)?.transcript;
  return known && fs.existsSync(known) ? known : findTranscript(id);
};

// One session's task log for the page, or null for an id nothing is on record for. An empty one says why.
async function taskLog(id) {
  if (!checkpoints.ID.test(String(id))) return null;
  const file = transcriptOf(id);
  if (!file) return { ok: true, id, entries: [], total: 0, sum: null, reason: 'The transcript of this session is not on this machine, so there is no task log. Claude Code deletes a transcript after 30 days unless cleanupPeriodDays is set higher.' };
  const { log } = await fromTranscript(file, rootOf(id));
  if (!log.total) return { ok: true, id, entries: [], total: 0, sum: null, reason: 'The transcript holds no prompt, reply or tool call: the session was opened and nothing ran in it.' };
  const running = Date.now() - mtime(file) < ACTIVE_MS;
  const runs = agentRuns().filter((r) => r.sessionId === id).reverse();
  const entries = log.entries.map((e) => {
    const { label, ...entry } = e;
    if (e.kind === 'agent') {
      // The agent's own record is newer than the reply that started it.
      const at = runs.findIndex((r) => r.label === label && Math.abs(r.startedAt - (e.ts || 0)) < 5 * 60 * 1000);
      if (at >= 0) {
        const [r] = runs.splice(at, 1);
        Object.assign(entry, { status: r.status === 'done' ? 'ok' : r.status === 'error' ? 'failed' : r.status, durationMs: r.durationMs, agentTokens: r.tokens?.total ?? null, agentCost: r.estCost });
      }
    }
    if ((e.kind === 'tool' || e.kind === 'agent') && !entry.status) entry.status = running ? 'running' : 'no result';
    return entry;
  });
  return { ok: true, id, entries, total: log.total, sum: log.sum, reason: '' };
}

// A project's own notes from either store, as replay() gives them.
function notesOf(base) {
  try {
    if (mem.hasStore(base)) return mem.withStore((s) => ({ nodes: new Map((s.all ? s.all() : []).map((n) => [n.id, n])), edges: s.edges ? s.edges() : [] }), { readOnly: true, base });
  } catch (e) { /* unreadable: the timeline goes without them */ }
  return { nodes: new Map(), edges: [] };
}

function planEvents(files, root, session, from, to) {
  const events = [];
  for (const n of files ? replay(files.tree).nodes.values() : []) {
    if (n.forgotten_at) continue;
    const ts = n.created_at ?? null;
    if (n.type === 'goal') events.push({ ts, kind: 'plan', title: short(n.label) });
    else if (n.type === 'task' && tagged(n, 'subagent')) events.push({ ts, kind: 'subagent', title: short(n.label), detail: n.summary ? short(n.summary) : '' });
    else if (n.type === 'task') {
      events.push({ ts, kind: 'push', title: short(n.label) });
      if (n.status === 'done' || n.status === 'failed') {
        events.push({ ts: n.closedAt ?? null, kind: n.status === 'done' ? 'pop' : 'failed', title: short(n.label), detail: n.obs ? short(n.obs) : '' });
      }
      if (n.superseded_by) events.push({ ts: null, kind: 'refine', title: short(n.label) });
    }
  }

  // Without a plan there is no ReCAP log to name the project, so its folder does.
  const notes = files ? replay(files.notes) : root ? notesOf(mem.storeBase(root)) : notesOf('');
  const fix = (id) => notes.nodes.get(notes.edges.find((e) => e.source_id === id && e.relation === 'RESOLVED_BY')?.target_id);
  const mine = new Set([...notes.nodes.values()]
    .filter((n) => n.type === 'session' && n.metadata?.session_id === session).map((n) => n.id));
  for (const n of notes.nodes.values()) {
    if (n.forgotten_at) continue;
    const ts = n.created_at ?? null;
    if (n.type === 'failure' && n.metadata?.session === session) {
      const solved = fix(n.id);
      events.push({ ts, kind: 'loop', title: short(n.label), detail: solved ? short('RESOLVED_BY ' + solved.label) : '' });
    } else if ((n.type === 'tradeoff' || n.type === 'shortcut') && ts >= from && ts <= to) {
      // A marker note carries no session id: it is listed under the session it was written during.
      events.push({ ts, kind: 'marker', title: short((n.metadata?.marker || n.type) + ': ' + n.label) });
    } else if (n.type === 'risk' && notes.edges.some((e) => e.source_id === n.id && mine.has(e.target_id))) {
      events.push({ ts, kind: 'risk', title: short(n.label) });
    }
  }
  return events;
}

// A trooper started by a button of the band leaves no Agent call in the transcript: the agent log has it, under
// the name the band gave it.
const buttonRuns = (id) => agentRuns()
  .filter((r) => r.sessionId === id && /^bandana (?:Review|Debt|Audit)$/.test(r.label) && trooperRole(r.agentType))
  .map((r) => ({ ts: r.startedAt, kind: 'subagent', title: short(`trooper-${trooperRole(r.agentType)}: ${r.label}`) }));

async function detail(board, id) {
  if (!checkpoints.ID.test(String(id))) return null;
  const summary = (await gather(board)).find((s) => s.id === id);
  if (!summary) return null;
  const saved = checkpoints.listCheckpoints().filter((c) => c.sessionId === id);
  const transcript = transcriptOf(id);
  const root = rootOf(id);
  const said = transcript ? await fromTranscript(transcript, root) : { prompts: [], agents: [], total: 0, last: 0, files: [] };
  const ended = Math.max(said.last, summary.lastActive);

  const planned = planEvents(memoryFiles(id), root, id, summary.started, ended + 60 * 60 * 1000);
  // A retry loop is also filed in memory as a failure, which carries the fix: list it once.
  const failures = planned.filter((e) => e.kind === 'loop').map((e) => e.title);
  const logged = eventsOf(loops(), id)
    .filter((e) => !(e.type === 'retry-loop' && failures.some((title) => title.startsWith(short(e.target)))))
    .map((e) => ({ ts: Date.parse(e.timestamp) || null, kind: LOOPS.has(e.type) ? 'loop' : 'waste', title: short(e.type + ': ' + e.target) }));
  const events = [
    { ts: summary.started, kind: 'start', title: 'Session started' },
    ...said.prompts,
    ...planned,
    // A ReCAP plan already lists its subagents; without one the transcript is where troopers show.
    ...(planned.some((e) => e.kind === 'subagent') ? [] : [...said.agents, ...buttonRuns(id)]),
    ...logged,
    ...git.allSnapshots()
      .filter((s) => inside(root, s.top) && s.createdAt >= summary.started && s.createdAt <= ended + 60 * 60 * 1000)
      .map((s) => ({ ts: s.createdAt, kind: 'conflict', title: short(`${s.operation} conflict: ${s.files.length} file(s), ${s.status}`), detail: short(redact(s.files.map((f) => f.path).join(', '))) })),
    ...saved.map((c) => ({
      ts: c.ts, kind: c.kind === 'auto-pre-rollback' ? 'rollback' : 'checkpoint', title: short(c.label || c.shortId),
      checkpoint: c.id, screenshot: Boolean(c.screenshot?.captured),
    })),
  ].sort((a, b) => (a.ts ?? Infinity) - (b.ts ?? Infinity));

  return {
    ...summary,
    elapsedMs: Math.max(0, ended - summary.started),
    promptCount: said.total,
    files: said.files,
    timeline: events,
    saved: saved.map(publicCheckpoint),
  };
}

// Ledger rows with a title worth reading, for the other tabs. The ledger files stay as written.
async function titled(board, tasks, list) {
  const byId = new Map((list || await gather(board)).map((s) => [s.shortId, s.title]));
  return tasks.map((t) => (board.meaningfulTitle(t.name) ? t
    : { ...t, name: byId.get(prefixOf(t.key)) || board.cleanTitle([t.name], t.project, String(t.key)) }));
}

// Summaries and checkpoint metadata, no prompts: what the offline board.html shows.
async function writeSummary(board) {
  const runs = agentRuns();
  const sessions = await gather(board, runs);
  const measured = await usage(sessions);
  let graph = null;
  try { graph = redactValue(kg.totals(roots().map(({ root, seen, session }) => ({ root, seen, session }))), 4); } catch (e) { /* the graph tab says why */ }
  const summary = {
    generatedAt: Date.now(),
    sessions: sessions.map((s) => { const { stamp: _, ...u } = measured[s.id] || {}; return { ...s, usage: u.tokens ? u : null }; }),
    graph,
    // Run metadata only: no prompts or results reach a file that leaves the live server.
    agents: {
      runs: runs.slice(0, 200).map(agentLogs.metadata),
      rollups: agentLogs.rollups(runs).map((r) => ({ ...r, failures: [] })),
      suggestions: agentLogs.redundant(runs),
      definitions: agentLogs.definitions(),
    },
    checkpoints: checkpoints.listCheckpoints().slice(0, 500).map(publicCheckpoint),
    // What the Git panel last saw: commit subjects and conflicted file names, no paths of this machine.
    git: git.cached().map(({ hash, ...entry }) => redactValue(entry, 4)),
    pipelines: redactValue(pipeline.cached(), 8),
  };
  // Only the offline page reads it: a file another program holds open is no reason to fail the request.
  try { writeFileAtomic(path.join(dataDir(), 'sessions.json'), JSON.stringify(summary)); } catch (e) { /* written next time */ }
  return summary;
}

module.exports = { dataDir, detail, gather, publicCheckpoint, rootOf, roots, taskLog, titled, usage, usageOf, writeSummary };
