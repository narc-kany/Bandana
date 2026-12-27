// bandana — groundhog: spots the turns that repeat themselves and turns them into project guardrails.
//
// Deterministic, no model call. The Stop hook (bandana-mem-capture.js) hands it each turn's transcript
// records; it runs whether bandana-mem is on or off and keeps its own files under <config dir>:
//   groundhog/<sha256(project)>.jsonl       waste events, one JSON per line
//   groundhog/<sha256(project)>.state.json  per-session detector state (newest 5 sessions)
//   groundhog/<sha256(project)>.nudge       a one-shot loop warning the next prompt picks up
//   guardrails/<sha256(project)>.md         rules saved by /bandana groundhog guardrails apply
//
// BANDANA_GROUNDHOG=on|off|nudge > config.json "groundhog" > on.
//   on: log waste and nudge on a live loop. nudge: nudge only, keep no log. off: nothing.
// Token figures are estimates (4 characters per token), like everywhere else in bandana.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { getConfigDir, getConfigPath, writeFileAtomic } = require('./bandana-config');
const { memoryState, openTree, projectDir, queueContext, redact, withStore } = require('./bandana-mem');
const recap = require('./bandana-recap');
const { formatPersonaSpec, resolvePersona } = require('./bandana-persona');
const { readMode, readPersonaState } = require('./bandana-runtime');
const { PROFILES, shrinkState, shrinkText } = require('./bandana-shrink');

const SETTINGS = ['on', 'off', 'nudge'];
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const BLOAT_CHARS = 12000;
// A correction of the last reply: "no, …", "wrong", "not what I asked", "still broken", "try again", "revert that".
const CORRECTION = /^\s*(?:no|nope|wrong|instead)\b|\b(?:not what i|that'?s (?:wrong|not right)|still (?:broken|failing|wrong|not working)|try again|you missed|you forgot|(?:didn'?t|doesn'?t) work|revert (?:that|it|this|the)|undo (?:that|it|this|the))\b/i;
const REVERT = /\bgit\s+(?:checkout|restore|revert|reset|stash)\b/;
const tokens = (chars) => Math.max(0, Math.round(chars / 4));

function setting() {
  const pick = (v) => (typeof v === 'string' && SETTINGS.includes(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null);
  const env = pick(process.env.BANDANA_GROUNDHOG);
  if (env) return env;
  try {
    return pick(JSON.parse(fs.readFileSync(getConfigPath(), 'utf8').replace(/^﻿/, '')).groundhog) || 'on';
  } catch (e) { return 'on'; }
}

const projectKey = () => createHash('sha256').update(projectDir()).digest('hex');
function paths() {
  const base = path.join(getConfigDir(), 'groundhog', projectKey());
  return { log: base + '.jsonl', state: base + '.state.json', nudge: base + '.nudge', fails: base + '.fails.json', guardrails: path.join(getConfigDir(), 'guardrails', projectKey() + '.md') };
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || fallback; } catch (e) { return fallback; }
}
const writeFile = writeFileAtomic;

const contentText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '');
// A prompt the user typed (same test as hooks/bandana-band-import.js), not a slash command or its echo.
const human = (r) => r && r.type === 'user' && !r.isMeta && !r.isSidechain && (r.turnOrigin === 'human' || (r.origin && r.origin.kind === 'human'));
const typed = (text) => text && !/^\s*(?:\/|<(?:command|local-command))/.test(text);
// Redacted before the cut. The state file keeps only hashes of the command and its error.
const norm = (cmd) => redact(cmd).split('\n')[0].trim().replace(/\s+/g, ' ').slice(0, 200);
const short = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const FAIL_KEY = /^[0-9a-f]{16}:[0-9a-f]{16}$/;

// Records -> turns: each human prompt opens one; records before the first belong to the open turn.
function turns(records) {
  const out = [{ prompt: '', uses: [], chars: 0 }];
  const byId = new Map();
  for (const r of records) {
    const content = r && r.message && r.message.content;
    if (human(r) && !(Array.isArray(content) && content.some((b) => b && b.type === 'tool_result'))) {
      const text = contentText(content);
      out.push({ prompt: typed(text) ? text : '', uses: [], chars: 0, opened: true });
      continue;
    }
    if (!Array.isArray(content)) continue;
    const turn = out[out.length - 1];
    for (const b of content) {
      if (!b) continue;
      if (r.type === 'assistant' && b.type === 'tool_use') {
        const use = { name: b.name, input: b.input || {}, result: null };
        byId.set(b.id, use);
        turn.uses.push(use);
        turn.chars += JSON.stringify(use.input).length;
      }
      if (r.type === 'assistant' && b.type === 'text') turn.chars += String(b.text).length;
      if (r.type === 'user' && b.type === 'tool_result' && byId.has(b.tool_use_id)) {
        byId.get(b.tool_use_id).result = { error: b.is_error === true, text: contentText(b.content) };
      }
    }
  }
  return out.filter((t, i) => i > 0 || t.uses.length);
}

function relFile(file) {
  if (typeof file !== 'string' || !file) return null;
  const rel = path.relative(projectDir(), path.resolve(projectDir(), file));
  return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? null : rel.split(path.sep).join('/');
}

// Feed one Stop's records through the five detectors. Returns the events; logs and nudges per the setting.
function observe(records, sessionId) {
  const mode = setting();
  if (mode === 'off') return [];
  const p = paths();
  const all = readJson(p.state, { sessions: {} });
  // Older versions keyed failures by the raw command and output: those keys leave the disk.
  for (const s of Object.values(all.sessions)) for (const key of Object.keys(s.fails || {})) if (!FAIL_KEY.test(key)) delete s.fails[key];
  const st = all.sessions[sessionId] || { turn: 0, edits: {}, fails: {}, reads: {}, reverted: [], lastChars: 0 };
  const spec = resolvePersona(readPersonaState());
  const context = { active_mode: readMode() || 'off', active_persona: spec ? formatPersonaSpec(spec) : 'none' };
  const shrinkOn = shrinkState().active;
  const events = [];
  const trips = [];
  const failures = [];
  const add = (type, target, span, chars) => events.push({
    timestamp: new Date().toISOString(), session_id: sessionId, type, target: redact(target).slice(0, 200),
    turn_span: span, estimated_wasted_tokens: tokens(chars), ...context,
  });

  for (const turn of turns(records)) {
    if (turn.opened || st.turn === 0) st.turn++;
    const t = st.turn;
    // Tag blocks the IDE or harness attaches (<ide_opened_file>…) are not the user's words, and a
    // correction leads its message: phrases deep inside a long brief are not one.
    const said = redact(turn.prompt).replace(/<([a-z][\w-]*)>[\s\S]*?<\/\1>/gi, '').trim().slice(0, 200);
    if (turn.opened && said && t > 1 && CORRECTION.test(said)) add('reprompt', said.replace(/\s+/g, ' ').slice(0, 120), [t - 1, t], st.lastChars);
    for (const use of turn.uses) {
      const ok = use.result && !use.result.error;
      const file = relFile(use.input.file_path || use.input.notebook_path);
      if (EDIT_TOOLS.has(use.name)) {
        if (!ok || !file) continue; // a blocked or failed edit changed nothing
        st.fails = {};
        delete st.reads[file];
        const size = JSON.stringify(use.input).length;
        if (st.reverted.includes(file)) {
          add('rework', file, [t, t], size);
          st.reverted = st.reverted.filter((f) => f !== file);
        }
        const edits = (st.edits[file] || []).filter((e) => e.turn > t - 5);
        const same = edits.find((e) => e.turn === t);
        if (same) same.chars += size;
        else edits.push({ turn: t, chars: size });
        st.edits[file] = edits;
        continue;
      }
      if ((use.name === 'Bash' || use.name === 'PowerShell') && typeof use.input.command === 'string' && use.result) {
        const cmd = norm(use.input.command);
        const out = use.result.text;
        if (REVERT.test(cmd)) for (const word of cmd.split(' ')) { const f = relFile(word); if (f && /\.\w+$/.test(f)) st.reverted.push(f); }
        if (use.result.error) {
          const error = recap.errorSig(out);
          const sig = short(cmd) + ':' + short(error);
          st.fails[sig] = (st.fails[sig] || 0) + 1;
          if (st.fails[sig] >= 2) add('retry-loop', cmd, [t, t], cmd.length + out.length);
          if (st.fails[sig] === 3) {
            trips.push({ text: '`' + cmd + '` failed 3x in a row with the same error', type: 'retry-loop' });
            failures.push({ cmd, error });
          }
        } else {
          const passed = short(cmd) + ':';
          for (const sig of Object.keys(st.fails)) if (sig.startsWith(passed)) delete st.fails[sig];
          if (!shrinkOn && out.length > BLOAT_CHARS) {
            const shrunk = shrinkText(out, { ...PROFILES.STANDARD, label: 'STANDARD' }, use.input.command);
            if (shrunk) add('bloat', cmd, [t, t], shrunk.saved * 4);
          }
        }
        continue;
      }
      if (use.name === 'Read' && file && ok && use.input.offset == null && use.input.limit == null) {
        let mtime = null;
        try { mtime = fs.statSync(path.resolve(projectDir(), file)).mtimeMs; } catch (e) { /* gone */ }
        if (mtime !== null && st.reads[file] === mtime) add('dup-read', file, [t, t], use.result.text.length);
        st.reads[file] = mtime;
      }
    }
    // Rework: edited in 3 distinct turns within 5. The live nudge trips at 3 within 4.
    for (const [file, edits] of Object.entries(st.edits)) {
      if (edits.length < 3 || edits[edits.length - 1].turn !== t) continue;
      add('rework', file, [edits[0].turn, t], edits.slice(0, -1).reduce((s, e) => s + e.chars, 0));
      if (t - edits[0].turn <= 3) trips.push({ text: file + ' edited in ' + edits.length + ' turns out of ' + (t - edits[0].turn + 1), type: 'rework' });
      st.edits[file] = [];
    }
    st.lastChars = turn.chars;
  }
  st.reverted = st.reverted.slice(-20);

  all.sessions[sessionId] = st;
  const keep = Object.keys(all.sessions).slice(-5);
  all.sessions = Object.fromEntries(keep.map((k) => [k, all.sessions[k]]));
  writeFile(p.state, JSON.stringify(all));
  if (mode === 'on' && events.length) {
    fs.mkdirSync(path.dirname(p.log), { recursive: true });
    fs.appendFileSync(p.log, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
  if (failures.length && memoryState().on) {
    try { recordFailures(failures, sessionId); } catch (e) { /* the nudge below still goes out */ }
  }
  if (trips.length) {
    const wasted = events.filter((e) => e.type === trips[0].type).reduce((s, e) => s + e.estimated_wasted_tokens, 0);
    writeFile(p.nudge, JSON.stringify({
      session: sessionId,
      text: '[GROUNDHOG] Loop detected: ' + redact(trips[0].text) + ' (~' + wasted.toLocaleString('en-US') + ' wasted tokens, est.). ' +
        'Consider /bandana persona senator to lock requirements or /bandana persona jev to isolate root cause.',
    }));
  }
  return events;
}

// One failed command, while the turn still runs (PostToolUseFailure). The Stop pass above logs the waste, once;
// this only warns, on the second and the fourth time the same command ends in the same output.
function failed(payload) {
  const command = payload && payload.tool_input && payload.tool_input.command;
  if (setting() === 'off' || typeof command !== 'string' || payload.is_interrupt || !payload.session_id) return '';
  const p = paths();
  const all = readJson(p.fails, {});
  const session = String(payload.session_id).slice(0, 64);
  const mine = all[session] || {};
  // The whole output, not its first line: every failed `npm test` starts the same way. Numbers vary from run to run.
  const key = short(norm(command) + '\n' + redact(String(payload.error || '')).replace(/\d+/g, '#'));
  mine[key] = (mine[key] || 0) + 1;
  delete all[session];
  all[session] = Object.fromEntries(Object.entries(mine).slice(-50));
  writeFile(p.fails, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-5))));
  if (mine[key] !== 2 && mine[key] !== 4) return '';
  return '[GROUNDHOG] This command has now failed ' + mine[key] + ' times with the same output. Running it again will not help: ' +
    'find the cause in the output you have, change something that addresses it, or stop and report what blocks you.';
}

// A loop is a failure worth keeping: filed in memory, and raised at the next prompt with the fix
// recorded for the same error, if there is one.
function recordFailures(failures, sessionId) {
  const step = recap.activePath(openTree(sessionId));
  const current = step[step.length - 1];
  const parent = step[step.length - 2];
  withStore((store) => {
    for (const { cmd, error } of failures) {
      const known = store.all && store.edgesOf
        ? store.all().filter((n) => n.type === 'failure' && (n.errorSig || n.metadata.errorSig) === error && !n.superseded_by && !n.forgotten_at)
          .map((n) => recap.fixFor(store, n.id)).filter(Boolean).pop()
        : null;
      const id = store.saveNode({
        type: 'failure', label: (cmd + ': ' + error).slice(0, 180), errorSig: error, status: 'failed',
        metadata: { session: sessionId, errorSig: error },
      });
      queueContext(sessionId, recap.leafFailure({
        task: current ? current.label : cmd, error, sig: error, parentGoal: parent && parent.label,
        think: parent && parent.think, fix: known && known.label,
      }) + '\nRecorded as failure #' + id + '.');
    }
  }, { sessionId });
}

// The loop warning for this session's next prompt, once.
function takeNudge(sessionId) {
  const p = paths();
  const nudge = readJson(p.nudge, null);
  if (!nudge) return '';
  if (sessionId && nudge.session && nudge.session !== sessionId) return '';
  try { fs.unlinkSync(p.nudge); } catch (e) { /* already taken */ }
  return setting() === 'off' ? '' : String(nudge.text || '');
}

function readEvents() {
  try {
    return fs.readFileSync(paths().log, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  } catch (e) { return []; }
}

function tally(events, type) {
  const by = new Map();
  for (const e of events.filter((x) => !type || x.type === type)) {
    const k = type ? e.target : e.type + ' ' + e.target;
    const v = by.get(k) || { target: e.target, type: e.type, count: 0, tokens: 0 };
    v.count++;
    v.tokens += e.estimated_wasted_tokens || 0;
    by.set(k, v);
  }
  return [...by.values()].sort((a, b) => b.tokens - a.tokens || b.count - a.count);
}
const fmt = (n) => n.toLocaleString('en-US');

function report() {
  const events = readEvents();
  if (!events.length) return 'BANDANA GROUNDHOG: no waste recorded for this project yet (setting: ' + setting() + '). Tell the user in one short line.';
  const total = events.reduce((s, e) => s + (e.estimated_wasted_tokens || 0), 0);
  const types = ['rework', 'retry-loop', 'reprompt', 'dup-read', 'bloat'].map((type) => {
    const ev = events.filter((e) => e.type === type);
    return { type, count: ev.length, tokens: ev.reduce((s, e) => s + (e.estimated_wasted_tokens || 0), 0) };
  }).filter((r) => r.count).sort((a, b) => b.tokens - a.tokens);
  return ['BANDANA GROUNDHOG REPORT (' + events.length + ' events; ~' + fmt(total) + ' recoverable tokens, est.; nothing changed). Show it to the user:',
    'By category:', ...types.map((r) => '- ' + r.type + ': ' + r.count + ' events, ~' + fmt(r.tokens) + ' tokens'),
    'Hotspots:', ...tally(events).slice(0, 5).map((h) => '- `' + h.target.replace(/`/g, "'") + '` (' + h.type + ', ' + h.count + 'x, ~' + fmt(h.tokens) + ' tokens)'),
    'Next: /bandana groundhog guardrails previews project rules that target these.'].join('\n');
}

// Rules from recurring patterns. Thresholds: a command with 2+ retry loops, a file with 2+ rework
// events, 3+ reprompts, 5+ duplicate reads, 3+ bloated outputs. At most 8 rules.
function synthesize(events = readEvents()) {
  const tick = (s) => '`' + redact(s).replace(/`/g, "'").slice(0, 120) + '`';
  const rules = [];
  for (const c of tally(events, 'retry-loop').filter((c) => c.count >= 2).slice(0, 3)) {
    rules.push('Repeated failures of ' + tick(c.target) + ' (' + c.count + 'x): verify its prerequisites first, and run it with a targeted filter before the full run.');
  }
  for (const f of tally(events, 'rework').filter((f) => f.count >= 2).slice(0, 3)) {
    rules.push('High rework on ' + tick(f.target) + ' (' + f.count + 'x): read its tests and callers before editing; lock the spec with /bandana persona senator before a multi-edit change.');
  }
  const count = (type) => events.filter((e) => e.type === type).length;
  if (count('reprompt') >= 3) rules.push('Frequent corrections after replies (' + count('reprompt') + 'x): start ambiguous tasks with /bandana persona senator or /bandana ultra.');
  if (count('dup-read') >= 5) rules.push('Re-reads of unchanged files (' + count('dup-read') + 'x): keep the codebase map on, and do not read a file again in a session when it has not changed.');
  if (count('bloat') >= 3) rules.push('Large unshrunk command output (' + count('bloat') + 'x): run /bandana shrink on for noisy test and build commands.');
  return rules.slice(0, 8);
}

// The saved rules for session start, framed as the user's own (they ran `apply`).
function loadGuardrails() {
  if (setting() === 'off') return '';
  let text = '';
  try { text = fs.readFileSync(paths().guardrails, 'utf8'); } catch (e) { return ''; }
  const rules = text.split('\n').filter((l) => l.startsWith('- ')).slice(0, 8);
  return rules.length ? 'BANDANA PROJECT GUARDRAILS (the user saved these with /bandana groundhog guardrails apply; follow them in this project):\n' + rules.join('\n') : '';
}

function runCommand(args) {
  const [sub = 'report', more = ''] = args;
  const p = paths();
  if (sub === 'report' && !more) return report();
  if (sub === 'guardrails' && !more) {
    const rules = synthesize();
    return rules.length
      ? 'BANDANA GROUNDHOG GUARDRAILS (preview; nothing saved). Show them to the user; `/bandana groundhog guardrails apply` saves them for every new session:\n' + rules.map((r) => '- ' + r).join('\n')
      : 'BANDANA GROUNDHOG: not enough recurring waste for a guardrail yet. Tell the user in one short line.';
  }
  if (sub === 'guardrails' && more === 'apply') {
    const rules = synthesize();
    if (!rules.length) return 'BANDANA GROUNDHOG: no guardrails to save yet; nothing changed. Tell the user in one short line.';
    writeFile(p.guardrails, '# Project guardrails\n\nGenerated by /bandana groundhog from recorded waste in this project.\n\n' + rules.map((r) => '- ' + r).join('\n') + '\n');
    return 'BANDANA GROUNDHOG: saved ' + rules.length + ' guardrails to ' + p.guardrails + '; new sessions in this project start with them. Confirm in one short line.';
  }
  if (sub === 'reset' && !more) {
    for (const f of [p.log, p.state, p.nudge, p.fails, p.guardrails]) try { fs.unlinkSync(f); } catch (e) { /* not there */ }
    return 'BANDANA GROUNDHOG: waste history and saved guardrails for this project cleared. Confirm in one short line.';
  }
  return 'BANDANA GROUNDHOG: usage /bandana groundhog [report | guardrails [apply] | reset]. Nothing changed. Tell the user.';
}

module.exports = { failed, loadGuardrails, observe, runCommand, setting, synthesize, takeNudge, turns };
