#!/usr/bin/env node
// Brings the Claude Code sessions from before the band into its task ledger, so the board can compare them.
// `/bandana band import` starts it in the background, and it can be run by hand. What the ledger already
// has stays as it is, apart from a cost that was unknown at the time.
//
// Each transcript line becomes a small event (eventOf), and one pass over the events gives the numbers.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { StringDecoder } = require('string_decoder');
const { getClaudeDir, readConfigState, writeFileAtomic } = require('./bandana-config');
const { CSV_HEADER, locked, readLedger } = require('./bandana-ledger');
const { redact } = require('./bandana-redact');
const { which } = require('./bandana-which');

// ---- prices ----

// USD for a million tokens, from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-26.
// Per model: input, cache read, output. A 5-minute cache write costs 1.25 times the input price and a
// 1-hour one twice the input price, for every model listed. An unlisted model stays "unpriced".
const LIST = {
  fable: { '5-2': [8, 0.2, 40], '5-1': [10, 0.25, 50], 5: [10, 1, 50] },
  opus: {
    '5-6': [4, 0.2, 20], '5-5': [4, 0.2, 20],
    5: [5, 0.5, 25], '4-8': [5, 0.5, 25], '4-7': [5, 0.5, 25], '4-6': [5, 0.5, 25], '4-5': [5, 0.5, 25],
  },
  sonnet: { '5-6': [2, 0.1, 10], '5-5': [2, 0.1, 10], 5: [2, 0.2, 10], '4-6': [3, 0.3, 15], '4-5': [3, 0.3, 15] },
  haiku: { '5-5': [0.1, 0.01, 0.5], '4-5': [1, 0.1, 5] },
};
// The five prices a reply is billed by: input, 5-minute write, 1-hour write, cache read, output.
const rates = ([input, read, output]) => [input, input * 1.25, input * 2, read, output];
const PRICES = {};
for (const [family, versions] of Object.entries(LIST)) {
  for (const [version, price] of Object.entries(versions)) PRICES['claude-' + family + '-' + version] = rates(price);
}
// Haiku 5.5 has a second price for a request with more than this many prompt tokens, cached ones included.
const LONG_PROMPT = { model: 'claude-haiku-5-5', over: 100000, rates: rates([0.5, 0.05, 2.5]) };
const SEARCH_USD = 0.01; // one web search

// 'claude-x-20260101[1m]' is billed as 'claude-x'.
const billedAs = (model) => model.replace(/\[.*\]$/, '').replace(/-\d{8}$/, '');

// "prices" in config.json adds a model or replaces its price, with the same five numbers:
// {"prices": {"claude-new-1": [4, 5, 8, 0.2, 20]}}. Anything but five numbers from zero up is ignored.
const isPrice = (list) => Array.isArray(list) && list.length === 5 && list.every((n) => Number.isFinite(n) && n >= 0);
let own = { at: -Infinity, prices: new Map() };
function ownPrices() {
  if (Date.now() - own.at > 5000) { // the dashboard server runs on while the file is edited
    const set = readConfigState().config.prices;
    const usable = Object.entries(set && typeof set === 'object' ? set : {}).filter(([, list]) => isPrice(list));
    own = { at: Date.now(), prices: new Map(usable.map(([model, list]) => [billedAs(model), list])) };
  }
  return own.prices;
}

// Tokens of one reply, in the order of the five prices.
function tokenCounts(usage) {
  const byAge = usage.cache_creation || {};
  const short = byAge.ephemeral_5m_input_tokens;
  const long = byAge.ephemeral_1h_input_tokens;
  // Older transcripts only have the total, and then every write was a 5-minute one.
  const writes = short === undefined && long === undefined ? [usage.cache_creation_input_tokens, 0] : [short, long];
  return [usage.input_tokens, ...writes, usage.cache_read_input_tokens, usage.output_tokens].map((n) => n || 0);
}

// USD for one reply by kind of token, or null when nobody can say: an unlisted model, or fast mode.
// saved: what the cache took off the bill, its reads at a discount less what its writes cost above plain input.
function replyCosts(model, usage) {
  const name = billedAs(model);
  const counts = tokenCounts(usage);
  const mine = ownPrices().get(name);
  const promptTokens = counts.slice(0, 4).reduce((sum, n) => sum + n, 0);
  const isLong = name === LONG_PROMPT.model && promptTokens > LONG_PROMPT.over;
  const price = mine || (isLong ? LONG_PROMPT.rates : PRICES[name]);
  if (!price || usage.speed === 'fast') return null;
  const searches = (usage.server_tool_use && usage.server_tool_use.web_search_requests) || 0;
  const [input, short, long, read, output] = counts.map((n, i) => (n * price[i]) / 1e6);
  const plain = ((counts[1] + counts[2] + counts[3]) * price[0]) / 1e6;
  return { input, output, cacheRead: read, cacheWrite: short + long, search: searches * SEARCH_USD, saved: plain - short - long - read };
}
function replyCost(model, usage) {
  const c = replyCosts(model, usage);
  return c && c.input + c.output + c.cacheRead + c.cacheWrite + c.search;
}

// ---- transcripts ----

const TEXT_KEPT = 500;
const firstText = (content) => {
  if (typeof content === 'string') return content;
  const block = Array.isArray(content) && content.find((b) => b && b.type === 'text');
  return (block && block.text) || '';
};

// What the numbers need from one record. A transcript can be larger than memory, so nothing else is kept.
//   assistant: { id, model, usage }          user: { typed, opens, result, text }
//   cost: { session, usd }, the running total Claude Code writes      title: { text }
function eventOf(record) {
  const message = record.message || {};
  const event = { kind: record.type, at: record.timestamp ? Date.parse(record.timestamp) : NaN };
  if (record.type === 'assistant') return Object.assign(event, { id: message.id, model: message.model, usage: message.usage });
  if (record.type === 'cost-state') return Object.assign(event, { kind: 'cost', session: record.sessionId, usd: record.totalCostUSD });
  if (record.type === 'custom-title') return Object.assign(event, { kind: 'title', text: typeof record.customTitle === 'string' ? record.customTitle.trim() : '' });
  if (record.type !== 'user') return event;
  const typed = record.turnOrigin === 'human' || Boolean(record.origin && record.origin.kind === 'human');
  const result = record.toolResult === undefined
    ? Array.isArray(message.content) && message.content.some((b) => b && b.type === 'tool_result')
    : Boolean(record.toolResult);
  return Object.assign(event, {
    typed,
    result,
    opens: !result && !record.isMeta,
    text: typed ? redact(firstText(message.content)).slice(0, TEXT_KEPT).trim() : '', // redacted before the cut, which could halve a secret
  });
}

// The events of a .jsonl file, read in pieces: one string cannot hold more than 512 MB.
function readEvents(file) {
  const events = [];
  const decoder = new StringDecoder('utf8');
  const piece = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  let tail = '';
  const feed = (text, atEnd) => {
    const lines = (tail + text).split('\n');
    tail = atEnd ? '' : lines.pop();
    for (const line of lines) {
      if (line[0] !== '{') continue;
      try { events.push(eventOf(JSON.parse(line))); } catch (e) { /* half a line, from a session cut off */ }
    }
  };
  try {
    let size;
    while ((size = fs.readSync(fd, piece, 0, piece.length, null))) feed(decoder.write(piece.subarray(0, size)), false);
    feed(decoder.end(), true);
  } finally {
    fs.closeSync(fd);
  }
  return events;
}

// ---- one session ----

const LONGEST_STEP = 30 * 60 * 1000;

// Time the agent worked. A turn opens with any new message, whether typed, a command or a notification, and
// lasts to the last reply or tool result before the next one, so waiting for the person is not counted.
// tradeoff: a step over LONGEST_STEP is taken for an unanswered permission prompt, raise it if long builds go missing.
class Turns {
  constructor() { this.count = 0; this.ms = 0; this.open = null; }
  add(event) {
    if (event.opens) {
      this.close();
      this.open = { clock: event.at, ms: 0, answered: false };
    } else if (this.open && (event.kind === 'assistant' || event.result)) {
      const turn = this.open;
      if (event.kind === 'assistant') turn.answered = true;
      if (!Number.isFinite(event.at)) return;
      const step = event.at - turn.clock; // NaN when the message had no time
      if (step > 0 && step <= LONGEST_STEP) turn.ms += step;
      if (!(step <= 0)) turn.clock = event.at;
    }
  }
  close() {
    if (this.open && this.open.answered) { this.count++; this.ms += this.open.ms; }
    this.open = null;
  }
}

// Tokens and estimated cost. One message spans several records that all repeat its usage, so an id counts once.
class Bill {
  constructor() { this.ids = new Set(); this.tokens = 0; this.output = 0; this.usd = 0; }
  add({ id, model, usage }) {
    if (!id || !usage || this.ids.has(id)) return;
    this.ids.add(id);
    this.output += usage.output_tokens || 0;
    for (const part of ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']) this.tokens += usage[part] || 0;
    const usd = this.usd === null ? null : replyCost(model, usage);
    this.usd = usd === null ? null : this.usd + usd;
  }
}

const byModel = (event) => event.kind === 'assistant' && event.model && event.model !== '<synthetic>';

// null for a session without a typed prompt (a script, a benchmark, `claude -p`) or without an answer.
function statsOf(events, subagentEvents, sessionId) {
  const turns = new Turns();
  const bill = new Bill();
  const replies = new Map();
  let typed = false;
  let prompt = '';
  let title = '';
  let total = null; // Claude Code's own total, when it was written after the last reply
  for (const event of events) {
    turns.add(event);
    if (event.kind === 'assistant') total = null;
    if (event.kind === 'cost' && (!sessionId || event.session === sessionId)) total = event.usd;
    if (event.kind === 'title' && event.text) title = event.text;
    if (event.typed) {
      typed = true;
      if (!prompt && !/^[</]/.test(event.text)) prompt = event.text; // not a command or its echo
    }
    if (byModel(event)) {
      replies.set(event.model, (replies.get(event.model) || 0) + 1);
      bill.add(event);
    }
  }
  turns.close();
  if (!typed || !replies.size || !turns.count) return null;
  subagentEvents.filter(byModel).forEach((event) => bill.add(event));

  // Each figure can only be too low. Claude Code's total restarts when a session is reopened, and the
  // transcript lacks background calls such as titles and compaction. So the higher one is kept.
  // tradeoff: with no total the estimate is up to 15% low, use it alone until transcripts log every call.
  const figures = [total, bill.usd].filter((usd) => Number.isFinite(usd) && usd > 0);
  const cost = figures.length ? Math.max(...figures) : null;
  const first = events.find((event) => Number.isFinite(event.at));
  return {
    startedMs: first && first.at,
    name: redact(title || prompt.split('\n')[0]).slice(0, 60),
    model: [...replies].reduce((most, entry) => (entry[1] > most[1] ? entry : most))[0],
    cost,
    unpriced: cost === null && bill.usd === null,
    own: total,
    estimate: bill.usd,
    turns: turns.count,
    agentMs: turns.ms,
    tokens: bill.tokens,
    output: bill.output,
  };
}

const sessionStats = (records, subagentRecords = [], sessionId = '') => statsOf(records.map(eventOf), subagentRecords.map(eventOf), sessionId);

// ---- ledger rows ----

// The band writes its rows the same way (hooks/band/metrics.ts), so the board reads both.
function cell(value) {
  let text = String(value ?? '');
  const isNumber = /^-?\d+(\.\d+)?$/.test(text);
  if (!isNumber && '=+-@\t\r'.includes(text[0] || ' ')) text = "'" + text; // a spreadsheet would run it
  return /["\r\n,]/.test(text) ? '"' + text.split('"').join('""') + '"' : text;
}

function localMinute(ms) {
  const at = new Date(ms);
  return new Date(ms - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ');
}

function csvRow(sessionId, project, stats) {
  const row = {
    key: sessionId.slice(0, 8) + '-' + stats.startedMs,
    started: localMinute(stats.startedMs),
    project,
    name: stats.name,
    cost_usd: stats.cost !== null ? stats.cost.toFixed(2) : stats.unpriced ? 'unpriced' : '',
    turns: stats.turns,
    agent_minutes: (stats.agentMs / 60000).toFixed(1),
    tokens_total: stats.tokens,
    tokens_output: stats.output,
    level: 'import',
    model: stats.model,
  };
  return CSV_HEADER.split(',').map((column) => cell(row[column])).join(',');
}

// Both the band and this file start a row's key with the first 8 characters of the session id.
const sessionKey = (row) => row.slice(0, 9);
const rowsOf = (text) => text.split('\n').filter((line) => line && !line.startsWith('key,'));

// Adds the rows of sessions the ledger does not have, below its own rows and under the current header.
function mergeRows(existing, rows, have = new Set()) {
  const present = rowsOf(existing);
  const taken = new Set([...have, ...present.map(sessionKey)]);
  const fresh = rows.filter((row) => !taken.has(sessionKey(row)));
  return { text: [CSV_HEADER, ...present, ...fresh, ''].join('\n'), added: fresh.length };
}

// A session imported before its model had a price gets the cost once there is one. Only that cell changes.
const NO_COST = /^((?:(?:"(?:[^"]|"")*"|[^,"]*),){4})(?:unpriced)?(?=,)/;
function fillCosts(text, rows) {
  const priced = new Map(rows.map(r => [sessionKey(r), /^(?:(?:"(?:[^"]|"")*"|[^,"]*),){4}(\d+\.\d+),/.exec(r)?.[1]]).filter(([, cost]) => cost));
  let filled = 0;
  const lines = text.split('\n').map(l => {
    const cost = /,import,[^,]*$/.test(l) && priced.get(sessionKey(l));
    return cost && NO_COST.test(l) ? (filled++, l.replace(NO_COST, (m, head) => head + cost)) : l;
  });
  return { text: lines.join('\n'), filled };
}

// All of it under the ledger lock, and every ledger is read before one is written: if any cannot be read
// this throws and no file has changed, because its sessions would otherwise be added a second time.
function addRows(dir, byProject) {
  return locked(dir, () => {
    const texts = new Map(fs.readdirSync(dir).filter(f => f.endsWith('.csv')).map(f => [f, readLedger(path.join(dir, f))]));
    const have = new Set();
    for (const text of texts.values()) for (const row of rowsOf(text)) have.add(sessionKey(row));
    let added = 0;
    let priced = 0;
    for (const [project, rows] of byProject) {
      const name = `${project.replace(/[^\w.-]/g, '_')}.csv`;
      const merged = mergeRows(texts.get(name) || '', rows, have);
      const { text, filled } = fillCosts(merged.text, rows);
      if (merged.added + filled > 0) {
        writeFileAtomic(path.join(dir, name), text);
        texts.set(name, text); // two project names can share one file
      }
      added += merged.added;
      priced += filled;
    }
    return { added, priced };
  });
}

// ---- all sessions ----

// The last folder of a path. Both slashes count, so a project has one name on Windows and elsewhere.
const projectName = (root) => root.split(/[\\/]+/).filter(Boolean).pop() || root;

// Scratch folders are never someone's project.
const SCRATCH = ['/tmp/', '/var/folders/'].flatMap((folder) => [folder, '/private' + folder]).concat(os.tmpdir());
const isScratch = (cwd) => SCRATCH.some((folder) => (cwd + '/').startsWith(folder));

// Work in a git worktree belongs to the repository it came from. The desktop app keeps its worktrees in
// <repo>/.claude/worktrees, which still names the repository when the worktree itself is gone.
function repositoryOf(cwd) {
  const [root] = cwd.split(/[\\/]\.claude[\\/]worktrees[\\/]/);
  const git = fs.existsSync(root) && which('git', root);
  if (!git) return root;
  const { status, stdout } = spawnSync(git, ['-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  const shared = status === 0 ? stdout.trim() : '';
  return /[\\/]\.git$/.test(shared) ? path.dirname(shared) : root;
}

const namesIn = (folder) => { try { return fs.readdirSync(folder); } catch (e) { return []; } };
const eventsIn = (file) => { try { return readEvents(file); } catch (e) { return []; } };

// The folder a session ran in, or '' when it is not one to import. The start of the file is enough to tell,
// so on a machine that runs many scripts most transcripts are never read in full.
function sessionFolder(file) {
  const start = Buffer.alloc(64 * 1024);
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    try { text = start.toString('utf8', 0, fs.readSync(fd, start, 0, start.length, 0)); } finally { fs.closeSync(fd); }
  } catch (e) { return ''; }
  const [, quoted] = /"cwd":("(?:\\.|[^"\\])*")/.exec(text) || [];
  const cwd = quoted ? JSON.parse(quoted) : '';
  const scripted = text.includes('"type":"user"') && !/"(?:turnOrigin":|origin":\{"kind":)"human"/.test(text);
  return scripted || isScratch(cwd) ? '' : cwd;
}

function run() {
  const projects = path.join(getClaudeDir(), 'projects');
  const names = new Map(); // by folder: asking git is slow
  const rows = new Map();
  let sessions = 0;
  const transcripts = namesIn(projects).flatMap((folder) => namesIn(path.join(projects, folder))
    .filter((name) => name.endsWith('.jsonl')).map((name) => path.join(projects, folder, name)));
  for (const file of transcripts) {
    const cwd = sessionFolder(file);
    if (!cwd) continue;
    const id = path.basename(file, '.jsonl');
    const subagents = path.join(path.dirname(file), id, 'subagents');
    const helpers = namesIn(subagents).filter((name) => /^agent-.*\.jsonl$/.test(name)).flatMap((name) => eventsIn(path.join(subagents, name)));
    const stats = statsOf(eventsIn(file), helpers, id);
    if (!stats || !Number.isFinite(stats.startedMs)) continue;
    sessions++;
    if (!names.has(cwd)) names.set(cwd, projectName(repositoryOf(cwd)));
    const project = names.get(cwd);
    rows.set(project, [...(rows.get(project) || []), csvRow(id, project, stats)]);
  }
  // The band cannot call getConfigDir(), so its folder is always under ~/.config or XDG_CONFIG_HOME.
  const ledgers = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bandana', 'band');
  return { sessions, ...(sessions ? addRows(ledgers, rows) : { added: 0, priced: 0 }) };
}

module.exports = { CSV_HEADER, PRICES, replyCost, replyCosts, sessionStats, csvRow, addRows, mergeRows, run, projectName };

if (require.main === module) {
  try {
    const { sessions, added, priced } = run();
    const extra = priced ? ', ' + priced + ' older ones now priced' : '';
    process.stdout.write('bandana band import: ' + sessions + ' past sessions found, ' + added + ' new rows in the board' + extra + '.\n');
  } catch (e) {
    process.stderr.write('bandana band import: ' + e.message + '. Nothing was imported; run it again.\n');
    process.exitCode = 1;
  }
}
