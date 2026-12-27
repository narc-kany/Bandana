#!/usr/bin/env node
// bandana — shrink: a PostToolUse hook that trims long Bash and PowerShell stdout before Claude reads it.
// Deterministic, no model call, no dependencies. It filters tool output only (input tokens),
// never prompts or replies, so it is independent of the persona's voice.
//
// Nothing is lost: whenever it trims, the redacted full output is saved under
// <config dir>/shrink-cache (24 h, 20 MB) and the last line names that file.
//
// On/off: session `/bandana shrink on|off|auto` > BANDANA_SHRINK > config.json "shrink" > auto.
// auto is on in lite, full and ultra, or when the active persona/level declares "shrink": {"auto": true}.
// Profile: the mode's (Lite, Standard, Ultra; caps tighten in that order), overridden by persona.json
// "shrink", overridden again by levels.<level>.shrink. No persona name appears in this file.
//
// Claude Code replaces the output with hookSpecificOutput.updatedToolOutput; a value that does not
// match the tool's output shape is ignored and the original is used, so every doubt prints nothing.
// Only what Claude sees changes: the command already ran and telemetry keeps the original.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { getConfigDir, getConfigPath } = require('./bandana-config');
const { findPersona, resolvePersona } = require('./bandana-persona');
const { redact } = require('./bandana-redact');
const { readMode, readPersonaState, readShrinkState } = require('./bandana-runtime');
const { runHook, startedAsHook } = require('./bandana-stdin');

const PROFILES = {
  LITE: { threshold: 20000, head: 100, tail: 100, errors: 60 },
  STANDARD: { threshold: 12000, head: 60, tail: 60, errors: 40 },
  ULTRA: { threshold: 6000, head: 25, tail: 25, errors: 30 },
};
const MODE_PROFILE = { lite: 'LITE', ultra: 'ULTRA' };
const CACHE_BYTES = 20 * 1024 * 1024;
const CACHE_MS = 24 * 60 * 60 * 1000;
const ENDS = 20; // lines kept at each end of a repetitive log; every later request pays for the rest again
const PROTECTED_LINES = 1000; // failure blocks are kept whole up to here; the saved log has the rest
const SETTINGS = ['on', 'off', 'auto'];
const MAX_LINE = 500;
const DIFF_LIMIT = 40000;
// Suffix match on purpose: TypeError, AssertionError, RuntimeException are the lines that matter.
const ERROR = /(?:error|exception)s?\b|\b(?:fail|failed|failure|failing|warn|warning|traceback|panic|fatal)\b/i;
const SUMMARY = /^\s*(?:tests?:|test suites:|suites?:|duration\b|time:|ℹ (?:tests|pass|fail)\b)|\b\d+ (?:passed|failed|passing|failing|skipped)\b/i;
// git diff / show / stash show, with any options before them, in the same command segment; or diff/patch.
const DIFF_CMD = /\bgit\b[^|;&\n]*?\s(?:diff|show)\b|(?:^|[\s;&|(])(?:diff|patch)\s/;

// Source and docs asked for by name (cat, sed -n, Get-Content): trimmed only past the diff limit.
const READ_CMD = /^(?:cat|sed -n|Get-Content)\s[^>]*\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|php|swift|cs|md|sh|ps1|toml|ya?ml)\b/;
const QUIET_CMD = /^(?:cd|pushd|popd|echo|printf|pwd|true|set|export|Set-Location|Write-(?:Output|Host))(?:\s|$)/;
// Only when that is all the command prints: with a build or a log beside it, the filter stays on.
function onlyReads(command) {
  const steps = command.replace(/"[^"]*"|'[^']*'/g, (q) => q.replace(/[;&|\n]/g, ' ')).split(/&&|\|\||[;\n]|(?<![>&])&(?![>&\d])/).map((s) => s.trim()).filter(Boolean);
  return steps.some((s) => READ_CMD.test(s)) && steps.every((s) => READ_CMD.test(s) || QUIET_CMD.test(s));
}

const pickSetting = (v) => (typeof v === 'string' && SETTINGS.includes(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null);

// Where the setting comes from, first match wins.
function shrinkSetting() {
  const session = pickSetting(readShrinkState());
  if (session) return { value: session, from: 'session' };
  const env = pickSetting(process.env.BANDANA_SHRINK);
  if (env) return { value: env, from: 'BANDANA_SHRINK' };
  try {
    const config = pickSetting(JSON.parse(fs.readFileSync(getConfigPath(), 'utf8').replace(/^﻿/, '')).shrink);
    if (config) return { value: config, from: 'config.json' };
  } catch (e) { /* no config */ }
  return { value: 'auto', from: 'default' };
}

// Only non-negative integers override (a threshold must be positive); anything else is ignored.
function overrides(block) {
  const out = {};
  if (!block || typeof block !== 'object') return out;
  for (const key of ['threshold', 'head', 'tail', 'errors']) {
    if (Number.isInteger(block[key]) && block[key] >= 0) out[key] = block[key];
  }
  if (out.threshold === 0) delete out.threshold;
  if (typeof block.auto === 'boolean') out.auto = block.auto;
  return out;
}

// The profile for a mode and a persona spec ({id, level} or null).
function resolveProfile(mode, persona, dir) {
  const on = mode === 'lite' || mode === 'full' || mode === 'ultra';
  let label = MODE_PROFILE[mode] || 'STANDARD';
  let profile = { ...PROFILES[label], auto: on };
  const found = persona && findPersona(persona.id, dir);
  if (found) {
    const root = overrides(found.manifest.shrink);
    const level = overrides((found.manifest.levels[persona.level] || {}).shrink);
    if (Object.keys(root).length || Object.keys(level).length) {
      const declared = level.auto !== undefined ? level.auto : root.auto;
      profile = { ...profile, ...root, ...level, auto: declared === undefined || mode === 'off' ? on || declared === true : declared };
      label = (persona.level === found.defaultLevel ? persona.id : persona.id + ':' + persona.level).toUpperCase();
    }
  }
  return { ...profile, label };
}

// The live state: is shrink on, with which profile, and why.
function shrinkState() {
  const setting = shrinkSetting();
  const profile = resolveProfile(readMode(), resolvePersona(readPersonaState()));
  const active = setting.value === 'on' || (setting.value === 'auto' && profile.auto);
  return { setting, profile, active };
}

function describeShrink(state = shrinkState()) {
  const p = state.profile;
  const keeps = (p.head ? 'first ' + p.head + ' + ' : '') + 'last ' + p.tail + ' lines, up to ' + p.errors + ' error blocks, every test failure and full stderr, and save the full output to a file';
  return 'shrink is ' + (state.active ? 'ON' : 'OFF') + ' (setting "' + state.setting.value + '" from ' + state.setting.from +
    (state.setting.value === 'auto' ? '; auto is on in lite, full and ultra, or with a persona that declares it' : '') + '). ' +
    'Profile ' + p.label + ' (a shrink profile, not a mode): shell output over ' + p.threshold.toLocaleString('en-US') + ' characters keeps the ' + keeps + '.';
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const TEST_CMD = /\b(?:npm (?:run )?test|pnpm (?:run )?test|yarn test|bun test|jest|vitest|pytest|go test|cargo test|node --test|deno test)\b/;
const TEST_OUT = /^ℹ (?:tests|pass) \d|=+ test session starts =+|^test result: |^Tests:\s+\d/m;
const PASS = /^\s*(?:✔|✓|√)\s|^\s*ok \d+\b(?!.*# (?:TODO|SKIP))|::\S+ PASSED\b|^test \S.* \.\.\. ok$|^\s*PASS\s+\S|^\S+\.py \.+(?:\s+\[\s*\d+%\])?$|^\s*--- PASS:|^=== (?:RUN|PAUSE|CONT)\b/;
const FAIL = /[✖✗✕●]\s|^\s*not ok\b|^\s*--- FAIL|^FAIL(?:ED)?\b|\bFAILED\b|^=+ (?:FAILURES|ERRORS) =+|^---- .+ stdout ----|panicked at|^failures:/;
const STATUS_CMD = /\bgit\b[^|;&\n]*?\sstatus\b/;
const GENERATED = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|uv\.lock|poetry\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum|bun\.lockb?)$|\.min\.(?:js|css)$|\.(?:js|css)\.map$/;
const INDENT_MATTERS = /\.(?:py|ya?ml)$|(?:^|\/)Makefile$/;

// Test output without its passing lines: each run of them becomes "… N passed".
function collapsePasses(lines) {
  const out = [];
  let passed = 0;
  const flush = () => { if (passed) out.push('… ' + passed + ' passed'); passed = 0; };
  for (let i = 0; i < lines.length; i++) {
    if (PASS.test(lines[i])) {
      if (!/^=== /.test(lines[i])) passed++;
      if (/^\s*---$/.test(lines[i + 1] || '')) while (i + 1 < lines.length && !/^\s*\.\.\.$/.test(lines[++i])); // TAP detail of a pass
      continue;
    }
    if (/^\s+at .*\bnode:internal\b/.test(lines[i])) continue;
    flush();
    out.push(lines[i]);
  }
  flush();
  return out;
}

// The rows of every failure block, so no cap can cut one in half.
function failureRows(rows) {
  const keep = new Set();
  for (let i = 0; i < rows.length && keep.size < PROTECTED_LINES; i++) {
    const head = rows[i].text;
    if (!FAIL.test(head)) continue;
    const section = /^=+ (?:FAILURES|ERRORS) =+/.test(head);
    const cargo = /^---- /.test(head);
    keep.add(i);
    for (let j = i + 1; j < rows.length && keep.size < PROTECTED_LINES; j++) {
      const line = rows[j].text;
      if (section ? /^=+ .*(?:short test summary|passed|failed).*=+$/.test(line)
        : cargo ? /^(?:---- |failures:|test result:)/.test(line)
          : line !== '' && !/^\s/.test(line)) {
        if (section) keep.add(j);
        break;
      }
      keep.add(j);
    }
  }
  return keep;
}

// A diff with lockfiles, generated files and whitespace-only hunks cut to one line each.
function compactDiff(text) {
  return text.split(/^(?=diff --git )/m).map((section) => {
    const name = /^diff --git a\/.+? b\/(.+)$/m.exec(section);
    if (!name) return section;
    const lines = section.split('\n');
    if (GENERATED.test(name[1])) {
      const count = (sign) => lines.filter((l) => l[0] === sign && !l.startsWith(sign.repeat(3))).length;
      return name[1] + ': +' + count('+') + ' -' + count('-') + ' (lockfile or generated file, diff left out)\n';
    }
    if (INDENT_MATTERS.test(name[1])) return section;
    return section.split(/^(?=@@ )/m).map((hunk) => {
      if (!hunk.startsWith('@@ ')) return hunk;
      const rows = hunk.split('\n');
      const side = (sign) => rows.filter((l) => l[0] === sign).map((l) => l.slice(1)).join('').replace(/\s+/g, '');
      const changed = rows.some((l) => l[0] === '+' || l[0] === '-');
      return changed && side('+') === side('-') ? rows[0] + ' (whitespace only, left out)\n' : hunk;
    }).join('');
  }).join('');
}

// git status with its file lists grouped by state and folder.
function groupStatus(lines) {
  const out = [];
  const groups = new Map();
  let at = -1;
  let section = '';
  for (const line of lines) {
    if (/^(?:Changes|Untracked|Unmerged)/.test(line)) section = line.split(' ')[0].toLowerCase();
    const m = /^\s+(modified|deleted|new file|renamed|both modified):\s+(.+)$/.exec(line) ||
      /^([ MADRCU?!]{2}) (.+)$/.exec(line) || (section === 'untracked' && /^\t()(.+)$/.exec(line));
    if (!m) { out.push(line); continue; }
    if (at < 0) at = out.length;
    const file = m[2].replace(/\\/g, '/');
    const cut = file.lastIndexOf('/', file.length - 2) + 1;
    const key = (m[1].trim() || section) + ' ' + (file.slice(0, cut) || './');
    groups.set(key, [...(groups.get(key) || []), file.slice(cut)]);
  }
  const rows = [...groups].map(([key, names]) => key + ' (' + names.length + '): ' +
    names.slice(0, 12).join(', ') + (names.length > 12 ? ', +' + (names.length - 12) + ' more' : ''));
  if (at >= 0) out.splice(at, 0, ...rows);
  return out;
}

// JSON as its shape: every key, the first and last items, and the items that report a problem.
function shape(value, errors, depth = 0) {
  if (typeof value === 'string') return value.length > 120 ? value.slice(0, 120) + '… [+' + (value.length - 120) + ' chars]' : value;
  if (!value || typeof value !== 'object') return value;
  if (depth > 6) return Array.isArray(value) ? '[' + value.length + ' items]' : '{…}';
  if (Array.isArray(value)) {
    if (value.length <= 5) return value.map((v) => shape(v, errors, depth + 1));
    const bad = value.slice(3, -1).filter((v) => ERROR.test(JSON.stringify(v))).slice(0, errors);
    return [...value.slice(0, 3).map((v) => shape(v, errors, depth + 1)),
      '… ' + (value.length - 4 - bad.length) + ' more items (' + value.length + ' total)',
      ...bad.map((v) => shape(v, errors, depth + 1)), shape(value[value.length - 1], errors, depth + 1)];
  }
  const keys = Object.keys(value);
  const out = {};
  for (const key of keys.slice(0, 60)) out[key] = shape(value[key], errors, depth + 1);
  if (keys.length > 60) out['…'] = (keys.length - 60) + ' more keys';
  return out;
}

function jsonShape(text, errors) {
  if (!/^\s*[[{]/.test(text)) return '';
  // A number past 2^53 would come back rounded, so it is read as text. A rewrite that breaks the JSON falls through.
  const exact = text.replace(/([:[,]\s*)(-?\d{16,})(?=\s*[,\]}])/g, '$1"$2"');
  try { return JSON.stringify(shape(JSON.parse(exact), errors), null, 1); } catch (e) { return ''; }
}

// A line's form without its numbers and values: rows of one kind share it.
const formOf = (line) => line.replace(/=(?:"[^"]*"|\S+)/g, '=*').replace(/\b[0-9a-f]{7,}\b|\d+/gi, '#');
const RARE = { each: 3, total: 40 };

// The few lines of a repetitive log that are unlike the rest (a limit printed once among 200 order rows) are what
// it was read for. A log with many of them is not repetitive, and gets no such lines.
function rareRows(rows, keep) {
  const forms = new Map();
  rows.forEach((row, i) => { const form = formOf(row.text); forms.set(form, [...(forms.get(form) || []), i]); });
  const rare = [...forms.values()].filter((at) => at.length <= RARE.each).flat().filter((i) => !keep.has(i) && !rows[i].again && rows[i].text.trim());
  return rare.length <= RARE.total ? rare : [];
}

function mostlyOne(rows) {
  const forms = new Map();
  for (const r of rows) forms.set(formOf(r.text), (forms.get(formOf(r.text)) || 0) + 1);
  return Math.max(0, ...forms.values()) > rows.length / 2;
}

const tooLong = (line) => (line.length > MAX_LINE ? line.slice(0, MAX_LINE) + '… [+' + (line.length - MAX_LINE) + ' chars]' : line);

// Head, tail, error blocks and summaries of the lines; `protect` rows are always kept.
function select(lines, profile, { protect, dedupe }) {
  const rows = [];
  for (const line of lines) {
    const last = rows[rows.length - 1];
    if (last && last.text === line) last.count++;
    else rows.push({ text: line, count: 1 });
  }
  if (dedupe) {
    const first = new Map();
    for (const row of rows) {
      if (row.text.length < 20 || /^\s/.test(row.text)) continue; // stack frames stay with their error
      const seen = first.get(row.text);
      if (seen) { seen.count += row.count; row.again = true; } else first.set(row.text, row);
    }
  }
  // Mostly one kind of row: a few of them show it, and rareRows() keeps the ones that differ.
  if (dedupe && mostlyOne(rows)) profile = { ...profile, head: Math.min(profile.head, ENDS), tail: Math.min(profile.tail, ENDS) };
  const keep = protect ? failureRows(rows) : new Set();
  for (let i = 0; i < Math.min(profile.head, rows.length); i++) keep.add(i);
  for (let i = Math.max(0, rows.length - profile.tail); i < rows.length; i++) keep.add(i);
  let blocks = 0;
  let summaries = 0;
  for (let i = 0; i < rows.length; i++) {
    if (ERROR.test(rows[i].text) && !rows[i].again && blocks < profile.errors) {
      blocks++;
      // 1 line before, 4 after: Expected/Received and the first stack frames stay with the error.
      for (let j = Math.max(0, i - 1); j <= Math.min(rows.length - 1, i + 4); j++) keep.add(j);
    } else if (SUMMARY.test(rows[i].text) && summaries < 20) {
      summaries++;
      keep.add(i);
    }
  }
  if (dedupe) for (const i of rareRows(rows, keep)) keep.add(i);

  const out = [];
  const left = [];
  let gap = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.again) continue; // counted on its first line
    if (!keep.has(i)) { gap += row.count; left.push(row); continue; }
    if (gap) out.push('… [' + gap + ' lines omitted]');
    gap = 0;
    out.push(row.text + (row.count > 1 ? ' (×' + row.count + ')' : ''));
  }
  if (gap) out.push('… [' + gap + ' lines omitted]');
  return { out, note: leftOut(left) };
}

// What the omitted rows were, so nobody has to open the full log to find out.
function leftOut(rows) {
  if (!rows.length) return '';
  const count = (list) => list.reduce((n, r) => n + r.count, 0);
  const forms = new Map();
  for (const r of rows) forms.set(formOf(r.text), (forms.get(formOf(r.text)) || 0) + r.count);
  const [form, most] = [...forms].sort((a, b) => b[1] - a[1])[0];
  const total = count(rows);
  const bad = count(rows.filter((r) => ERROR.test(r.text)));
  return 'left out ' + total + (most > total / 2 ? ', ' + (most === total ? 'all' : most) + ' like "' + form.trim().slice(0, 100) + '"' : '') +
    (bad ? '; ' + bad + ' of them mention a warning or error' : '; no warning or error among them');
}

// The shrunk stdout with its numbers, or null when it should pass through untouched.
function shrinkText(stdout, profile, command = '') {
  if (typeof stdout !== 'string' || stdout.length <= profile.threshold) return null;
  const raw = stdout.split('\n');
  if (raw[raw.length - 1] === '') raw.pop();
  // Clean colour codes and progress bars (which keep their last state).
  let lines = raw.map((l) => l.replace(ANSI, '').split('\r').filter(Boolean).pop() || '');
  let kind = 'log';
  let out = null;
  let note = '';

  if (onlyReads(command) && stdout.length <= DIFF_LIMIT) return null;
  if (DIFF_CMD.test(command)) {
    kind = 'diff';
    const compact = compactDiff(lines.join('\n'));
    // A review needs every hunk, so a diff of real code stays whole up to the limit.
    if (compact.length <= DIFF_LIMIT) out = compact.replace(/\n$/, '').split('\n').map(tooLong);
    else lines = compact.split('\n');
  } else if (TEST_CMD.test(command) || TEST_OUT.test(stdout)) {
    kind = 'test';
    lines = collapsePasses(lines);
    if (lines.join('\n').length <= profile.threshold) out = lines.map(tooLong);
  } else if (STATUS_CMD.test(command)) {
    kind = 'git';
    lines = groupStatus(lines);
    if (lines.join('\n').length <= profile.threshold) out = lines.map(tooLong);
  } else {
    const json = jsonShape(stdout, profile.errors);
    if (json && json.length <= profile.threshold * 2) { kind = 'json'; out = json.split('\n'); }
  }
  if (!out) ({ out, note } = select(lines.map(tooLong), profile, { protect: kind === 'test', dedupe: kind === 'log' }));

  const body = out.join('\n') + '\n';
  const saved = Math.round((stdout.length - body.length) / 4);
  const shown = out.filter((l) => !/^… /.test(l)).length;
  // A small cut is not worth a saved file and a pointer.
  if (saved <= 0 || (raw.length - shown <= 20 && stdout.length - body.length <= 2048)) return null;
  return { stdout: body, note, saved, lines: raw.length, shown, kind, before: Buffer.byteLength(stdout), after: Buffer.byteLength(body) };
}

// The full output, redacted, where the model can Read it again. '' when it cannot be saved.
function saveLog(text) {
  try {
    const dir = path.join(getConfigDir(), 'shrink-cache');
    const body = redact(text);
    if (Buffer.byteLength(body) > CACHE_BYTES) return '';
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, createHash('sha256').update(body).digest('hex').slice(0, 16) + '.txt');
    fs.writeFileSync(file, body, { mode: 0o600 });
    prune(dir, file);
    return file.replace(/\\/g, '/');
  } catch (e) { return ''; }
}

// Older than a day goes; past the size cap the oldest go first. The file just written stays.
function prune(dir, keep, now = Date.now()) {
  const files = [];
  for (const name of fs.readdirSync(dir)) {
    if (!/^[0-9a-f]{16}\.txt$/.test(name)) continue;
    const file = path.join(dir, name);
    try { const st = fs.statSync(file); files.push({ file, at: st.mtimeMs, size: st.size }); } catch (e) { /* gone */ }
  }
  let total = 0;
  for (const f of files.sort((a, b) => (b.file === keep) - (a.file === keep) || b.at - a.at)) {
    total += f.size;
    if (f.file !== keep && (now - f.at > CACHE_MS || total > CACHE_BYTES)) try { fs.unlinkSync(f.file); } catch (e) { /* gone */ }
  }
}

// The band (hooks/band) adds this session's savings to its token metrics, and the board shows them by kind.
function recordSavings(session, result) {
  if (!/^[\w-]{1,80}$/.test(String(session || '')) || result.saved <= 0) return;
  const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bandana', 'band', 'shrink');
  const file = path.join(dir, session + '.json');
  let total = { tokens: 0, calls: 0, kinds: {} };
  try { total = { ...total, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { /* first one */ }
  const kinds = total.kinds && typeof total.kinds === 'object' ? total.kinds : {};
  const kind = kinds[result.kind] || { calls: 0, before: 0, after: 0 };
  kinds[result.kind] = { calls: kind.calls + 1, before: kind.before + result.before, after: kind.after + result.after };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ tokens: (Number(total.tokens) || 0) + result.saved, calls: (Number(total.calls) || 0) + 1, kinds }));
}

// The hook reply for one PostToolUse payload, or '' to leave the output alone.
function handle(payload) {
  if (!payload || (payload.tool_name !== 'Bash' && payload.tool_name !== 'PowerShell')) return '';
  const response = payload.tool_response;
  if (!response || typeof response !== 'object' || Array.isArray(response)) return ''; // a failed call is a string
  if (response.isImage || response.interrupted || typeof response.stdout !== 'string') return '';
  // Output the host already saved to a file reaches the model as the host's own short preview, whatever
  // a hook returns: nothing to trim, and a saving counted there would be false.
  if (response.persistedOutputPath) return '';
  const state = shrinkState();
  if (!state.active) return '';
  const command = payload.tool_input && typeof payload.tool_input.command === 'string' ? payload.tool_input.command : '';
  if (command.includes('shrink-cache')) return ''; // reading a saved log back must not trim it again
  const result = shrinkText(response.stdout, state.profile, command);
  if (!result) return '';
  const log = saveLog(response.stdout);
  if (!log) return ''; // nowhere to recover from: keep the original
  try { recordSavings(payload.session_id, result); } catch (e) { /* the band misses one; the output still shrinks */ }
  const stdout = result.stdout + '[bandana-shrink: kept ' + result.shown + '/' + result.lines + ' lines' + (result.note ? ' · ' + result.note : '') + ' · full log: ' + log + ']\n';
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...response, stdout } },
  });
}

module.exports = { PROFILES, describeShrink, handle, prune, resolveProfile, shrinkSetting, shrinkState, shrinkText };

// Nothing printed means the host keeps the original output.
if (startedAsHook(module)) {
  runHook((payload) => {
    const out = handle(payload);
    if (out) fs.writeSync(1, out);
  });
}
