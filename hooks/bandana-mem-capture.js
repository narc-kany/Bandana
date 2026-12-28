#!/usr/bin/env node
// bandana-mem — Claude Code Stop hook: after each turn, file what the turn did into the memory
// graph. Deterministic, no model call, silent on stdout, always exits 0.
//
// Reads only the transcript bytes added since the last turn (a per-session byte cursor) and saves:
//   session --touched--> file (Edit/Write/MultiEdit/NotebookEdit), tradeoff --in_file--> file
//   tradeoff --INFORMS--> the current ReCAP step, when a plan is active
//   session --ran--> command --failed_with--> error (first line of a failed command's output)
//   risk --noted_in--> session (the reply's closing skipped/risk lines)
//   session --on_branch--> branch, session --at_commit--> commit, task --noted_in--> session (band ledger)
// Command text and error lines are redacted (before the cut) and capped; no other tool output is stored.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { getConfigDir, writeFileAtomic } = require('./bandana-config');
const { git, memoryState, projectDir, redact, saveNode, withStore } = require('./bandana-mem');
const { runHook } = require('./bandana-stdin');
const recap = require('./bandana-recap');
const groundhog = require('./bandana-groundhog');
const typed = require('./bandana-typed');
const kg = require('./bandana-kg');

const MAX_READ = 8 * 1024 * 1024;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CLOSING = /\bskip|\bnot (?:check|verif|test|run)|didn.t (?:check|verify|test|run)|\bunverified|\brisk/i;
// `// tradeoff: …`, and the older `shortcut:` and `bandana:`. The comment opener must start the line or
// follow a space, so a URL (https://…) never matches. Markdown is skipped: "# Bandana: …" is a title.
const MARKER = /(?:^|\s)(?:\/\/|#|--|\/\*|<!--)\s*(tradeoff|shortcut|bandana):\s+(.+?)\s*(?:\*\/|-->)?\s*$/i;
const NOT_CODE = /\.(?:md|mdx|markdown|txt|rst)$/i;
const NOTHING = /:\s*(?:none|nothing|n\/a)\W*$/i; // "Risk: none." is the ritual, not a risk

const firstLine = (text) => (redact(text).split('\n').map((l) => l.trim()).find(Boolean) || '').slice(0, 200);
const contentText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '');

// The whole JSONL lines added since `from`, and where the next turn starts.
function readTurn(file, from) {
  const size = fs.statSync(file).size;
  if (from > size) from = 0; // a rewritten transcript starts over
  const buf = Buffer.alloc(Math.min(size - from, MAX_READ));
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const cut = buf.lastIndexOf(10);
  // One line longer than MAX_READ (a pasted screenshot): skip past it, or the cursor never moves.
  if (cut < 0) return { records: [], end: buf.length === MAX_READ ? from + MAX_READ : from };
  const records = [];
  for (const line of buf.subarray(0, cut + 1).toString('utf8').split('\n')) {
    try { if (line) records.push(JSON.parse(line)); } catch (e) { /* not a record */ }
  }
  return { records, end: from + cut + 1 };
}

function extract(records) {
  const uses = new Map();
  const results = new Map();
  let closing = '';
  for (const r of records) {
    const content = r && r.message && r.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b) continue;
      if (r.type === 'assistant' && b.type === 'tool_use') uses.set(b.id, { name: b.name, input: b.input || {} });
      if (r.type === 'assistant' && b.type === 'text' && String(b.text).trim()) closing = String(b.text);
      if (r.type === 'user' && b.type === 'tool_result') results.set(b.tool_use_id, { error: b.is_error === true, text: contentText(b.content) });
    }
  }
  const edits = new Set();
  const commands = [];
  for (const [id, use] of uses) {
    const file = use.input.file_path || use.input.notebook_path;
    if (EDIT_TOOLS.has(use.name) && typeof file === 'string') edits.add(file);
    if (use.name === 'Bash' && typeof use.input.command === 'string') {
      const result = results.get(id);
      commands.push({ command: redact(use.input.command), error: result && result.error ? firstLine(result.text) : '' });
    }
  }
  const risks = closing.split('\n').map((l) => l.trim()).filter(Boolean).slice(-2).filter((l) => CLOSING.test(l) && !NOTHING.test(l));
  return { edits: [...edits], commands, risks };
}

// The band's row for this session (hooks/band/register.tsx writes it), if there is one.
function bandTask(session, root) {
  const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bandana', 'band');
  let csv = '';
  try { csv = fs.readFileSync(path.join(dir, path.basename(root).replace(/[^\w.-]/g, '_') + '.csv'), 'utf8'); } catch (e) { return null; }
  const rows = csv.split('\n').filter(Boolean).map((line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)]
    .map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')));
  const head = rows.shift() || [];
  const at = (row, col) => row[head.indexOf(col)] || '';
  const row = rows.reverse().find((r) => at(r, 'key').startsWith(session.slice(0, 8) + '-'));
  return row && at(row, 'name') ? { name: at(row, 'name'), cost_usd: at(row, 'cost_usd'), turns: at(row, 'turns') } : null;
}

function capture(input) {
  const session = String(input.session_id || '').slice(0, 64);
  const transcript = input.transcript_path;
  if (session) try {
    typed.onStop({ session, root: projectDir(), answer: input.last_assistant_message, busy: (input.background_tasks || []).length > 0 });
  } catch (e) { /* the report is not kept */ }
  if (session) kg.onStop(session);
  if (!session || typeof transcript !== 'string') return;
  // Two readers share this one pass over the turn: memory and groundhog, each with its own switch.
  const memoryOn = memoryState().on;
  const groundhogOn = groundhog.setting() !== 'off';
  if (!memoryOn && !groundhogOn) return;
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();

  // Outside mem/ so that memory off creates no memory files.
  const cursorFile = path.join(getConfigDir(), 'stop-cursors.json');
  let cursors = {};
  try { cursors = JSON.parse(fs.readFileSync(cursorFile, 'utf8')) || {}; } catch (e) { /* first turn */ }
  const { records, end } = readTurn(transcript, Number(cursors[session]) || 0);
  if (groundhogOn) try { groundhog.observe(records, session); } catch (e) { /* waste tracking never costs the turn or memory */ }
  if (memoryOn) try { captureMemory(records, session, cwd); } catch (e) { /* the cursor still moves on */ }

  delete cursors[session]; // re-added last, so the trim below keeps the active sessions
  cursors[session] = end;
  const keep = Object.keys(cursors).slice(-50); // the newest 50 sessions keep their cursor
  writeFileAtomic(cursorFile, JSON.stringify(Object.fromEntries(keep.map((k) => [k, cursors[k]]))));
}

// The marker comments of one edited file, once each.
function markers(abs, name) {
  const out = new Map();
  try {
    if (NOT_CODE.test(name) || fs.statSync(abs).size > 1024 * 1024) return [];
    for (const line of redact(fs.readFileSync(abs, 'utf8')).split('\n')) {
      const m = line.match(MARKER);
      if (m) out.set(name + ': ' + m[2], m[1].toLowerCase());
    }
  } catch (e) { /* deleted or unreadable: the file node is enough */ }
  return [...out];
}

function captureMemory(records, session, cwd) {
  const turn = extract(records);
  // git and the source files are read before the store is locked.
  const root = git(['rev-parse', '--show-toplevel'], cwd) || cwd;
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  const commit = git(['log', '-1', '--format=%h %s'], cwd);
  const edits = [];
  for (const file of turn.edits) {
    const abs = path.resolve(cwd, file);
    const rel = path.relative(root, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue; // scratch files elsewhere are not this project's
    const name = rel.split(path.sep).join('/');
    edits.push({ name, markers: markers(abs, name) });
  }
  const task = bandTask(session, root);

  withStore((store) => {
    const write = () => {
      const sid = saveNode(store, 'session', 'session ' + session.slice(0, 8), { session_id: session });
      if (branch) store.saveEdge(sid, saveNode(store, 'branch', branch), 'on_branch');
      if (commit) store.saveEdge(sid, saveNode(store, 'commit', commit), 'at_commit');

      const step = store.childEdges ? recap.activePath(store).pop() : null;
      for (const { name, markers: found } of edits) {
        const fid = saveNode(store, 'file', name);
        store.saveEdge(sid, fid, 'touched');
        for (const [text, marker] of found) {
          const hash = createHash('sha256').update(text).digest('hex').slice(0, 24);
          // A note saved under the older type keeps its id instead of being filed twice.
          const old = store.all && store.all().find((n) => n.type === 'shortcut' && n.label === text && !n.superseded_by && !n.forgotten_at);
          const id = old ? old.id : saveNode(store, 'tradeoff', text, { hash, marker });
          store.saveEdge(id, fid, 'in_file');
          if (step) store.saveEdge(id, step.id, 'INFORMS');
        }
      }
      for (const { command, error } of turn.commands) {
        // '' for a command that only moved around: its error then hangs on the session.
        const said = kg.commandOf(command, root).split('\n')[0].slice(0, 200);
        const cid = said ? saveNode(store, 'command', said) : sid;
        if (said) store.saveEdge(sid, cid, 'ran');
        if (error) store.saveEdge(cid, saveNode(store, 'error', error), 'failed_with');
      }
      for (const risk of turn.risks) store.saveEdge(saveNode(store, 'risk', risk), sid, 'noted_in');
      if (task) store.saveEdge(saveNode(store, 'task', task.name, { cost_usd: task.cost_usd, turns: task.turns }), sid, 'noted_in');
    };
    if (store.batch) store.batch(write);
    else write();
    if (store.maybeCompact) store.maybeCompact();
  }, { sessionId: session });
}

runHook((payload) => { if (payload) capture(payload); });
