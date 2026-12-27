#!/usr/bin/env node
// bandana — audit helper: the mechanical half of /bandana-audit, so the model judges instead of scans.
//
//   node hooks/bandana-audit.js [dir] [--json]
//
// Read-only. Name-based findings are only "possible": a regex cannot see dynamic use.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { getClaudeDir } = require('./bandana-config');
const { listFiles, symbolsIn, SKIP_DIR, SKIP_FILE, SRC } = require('./bandana-map');
const { redact } = require('./bandana-redact');
const { resolveGitBin } = require('./bandana-which');

const MAX_SCAN = 2000; // source files
const BIG_FILE = 500; // lines
const BIG_FUNCTION = 80;
const BIG_BYTES = 200 * 1024;
const CONTEXT_TOKENS = 2000;
const STALE_MS = 90 * 24 * 60 * 60 * 1000;
const BINARY = /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|mp4|mov|woff2?|ttf|exe|dll|so|wasm|db|sqlite)$/i;
// A secret is a value written out: a long quoted string or a known key shape, not `tokens: number`.
const LITERAL = /(['"`])[^'"`\s${]{12,}\1|\b(?:sk-|ghp_|gho_|AKIA|xox[abp]-|eyJ)[A-Za-z0-9_-]{8,}|BEGIN [A-Z ]*PRIVATE KEY/;
const EACH = 8; // findings listed per check; the rest are counted

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; } };
const json = (file) => { try { return JSON.parse(read(file).replace(/^\uFEFF/, '')); } catch (e) { return null; } };
const finding = (check, severity, file, line, note) => ({ check, severity, file, line, note });

// What is loaded into every session, and what was meant to keep things out of it.
function contextChecks(root, files) {
  const out = [];
  for (const name of ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md']) {
    const text = read(path.join(root, name));
    if (text === null) continue;
    const tokens = Math.ceil(text.length / 4);
    if (tokens > CONTEXT_TOKENS) out.push(finding('instructions', 2, name, 1, '~' + tokens + ' tokens (estimated) loaded every session; keep it under ' + CONTEXT_TOKENS));
    if (!/compact/i.test(text)) out.push(finding('instructions', 4, name, 1, 'no compact instructions: say what a summary must keep'));
  }
  const ignore = read(path.join(root, '.claudeignore'));
  if (ignore !== null) {
    const rules = ignore.split('\n').map((l) => l.trim()).filter((l) => l && !/^[#!]/.test(l))
      .map((l) => 'Read(./' + l.replace(/^\//, '').replace(/\/$/, '/**') + ')');
    out.push(finding('claudeignore', 2, '.claudeignore', 1, 'has no effect in Claude Code; use permissions.deny: ' + rules.slice(0, 10).join(', ')));
  }
  for (const file of files.filter((f) => !BINARY.test(f))) {
    let size = 0;
    try { size = fs.statSync(path.join(root, file)).size; } catch (e) { continue; }
    if (size > BIG_BYTES) out.push(finding('large file', 4, file, 1, Math.round(size / 1024) + ' KB tracked; one whole read costs ~' + Math.round(size / 4000) + 'k tokens (estimated)'));
  }
  const memory = path.join(getClaudeDir(), 'projects', path.resolve(root).replace(/[^a-zA-Z0-9]/g, '-'), 'memory');
  try {
    const old = fs.readdirSync(memory).filter((f) => f.endsWith('.md') && Date.now() - fs.statSync(path.join(memory, f)).mtimeMs > STALE_MS);
    if (old.length) out.push(finding('memory', 5, memory.replace(/\\/g, '/'), 1, old.length + ' memory notes untouched for 90 days'));
  } catch (e) { /* no memory folder */ }
  const settings = json(path.join(getClaudeDir(), 'settings.json')) || {};
  const plugins = Object.values(settings.enabledPlugins || {}).filter(Boolean).length;
  const servers = Object.keys((json(path.join(root, '.mcp.json')) || {}).mcpServers || {}).length;
  if (plugins > 5 || servers > 3) out.push(finding('footprint', 4, '~/.claude/settings.json', 1, plugins + ' plugins enabled, ' + servers + ' project MCP servers: each adds tools or skills to every session'));
  return out;
}

function markerAge(root, file, line) {
  try {
    const out = execFileSync(resolveGitBin(root), ['blame', '--porcelain', '-L', line + ',' + line, '--', file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
    const at = Number(/^author-time (\d+)/m.exec(out)[1]) * 1000;
    return Math.floor((Date.now() - at) / 86400000);
  } catch (e) { return null; }
}

function codeChecks(root, files) {
  const out = [];
  const source = files.filter((f) => SRC.test(f) && !SKIP_DIR.test(f) && !SKIP_FILE.test(f)).slice(0, MAX_SCAN);
  const texts = new Map();
  for (const f of source) {
    const text = read(path.join(root, f));
    if (text !== null && text.length <= 1024 * 1024) texts.set(f, text);
  }
  const defined = new Map(); // helper name -> places
  const exported = [];
  const markers = [];
  for (const [file, text] of texts) {
    const lines = text.split('\n');
    if (lines.length > BIG_FILE) out.push(finding('big file', 3, file, 1, lines.length + ' lines'));
    for (const [name, , start, end] of symbolsIn(file, text)) {
      if (end - start >= BIG_FUNCTION && !/^(?:class\b|[A-Z])/.test(name)) out.push(finding('big function', 3, file, start, name + ' is ' + (end - start + 1) + ' lines'));
      if (/^[a-z_$][\w$]{3,}$/.test(name)) defined.set(name, [...(defined.get(name) || []), [file, start]]);
    }
    lines.forEach((line, i) => {
      if (line.length < 2000 && /\b(?:TODO|FIXME|HACK|XXX)\b/.test(line)) markers.push([file, i + 1]);
      if (line.length < 500 && LITERAL.test(line)) {
        const clean = redact(line);
        const value = LITERAL.exec(line)[0];
        if (!clean.includes(value)) out.push(finding('possible secret', 0, file, i + 1, clean.trim().slice(0, 100)));
      }
      const name = /^export\s+(?:async\s+)?(?:function\*?|const|class)\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (name) exported.push([name[1], file, i + 1]);
    });
  }
  // Tests count as use, so they are searched too.
  const users = files.filter((f) => SRC.test(f)).slice(0, MAX_SCAN).map((f) => [f, texts.get(f) ?? read(path.join(root, f)) ?? '']);
  for (const [name, file, line] of exported) {
    const word = new RegExp('(?<![\\w$])' + name.replace(/\$/g, '\\$') + '(?![\\w$])');
    if (!users.some(([f, text]) => f !== file && word.test(text))) out.push(finding('possibly unused export', 4, file, line, name + ' is named in no other source file'));
  }
  for (const [name, places] of defined) {
    if (new Set(places.map(([f]) => f)).size < 2) continue;
    const [[file, line], ...rest] = places;
    out.push(finding('possible duplicate', 4, file, line, name + ' is also defined at ' + rest.slice(0, 3).map((p) => p.join(':')).join(', ')));
  }
  if (markers.length) {
    const aged = markers.slice(0, 30).map(([f, l]) => [f, l, markerAge(root, f, l)]).sort((a, b) => (b[2] ?? -1) - (a[2] ?? -1));
    const [file, line, days] = aged[0];
    out.push(finding('markers', 5, file, line, markers.length + ' TODO/FIXME/HACK markers' + (days === null ? '' : '; the oldest of ' + aged.length + ' checked is ' + days + ' days old')));
  }
  const manifest = json(path.join(root, 'package.json'));
  if (manifest) {
    const scripts = Object.keys(manifest.scripts || {}).join(' ');
    const missing = [['test', /test/], ['lint', /lint/], ['type check', /type|tsc|check/]].filter(([, re]) => !re.test(scripts)).map(([n]) => n);
    if (missing.length) out.push(finding('scripts', 3, 'package.json', 1, 'no ' + missing.join(', ') + ' script'));
  }
  return out;
}

const ACTIONS = {
  'possible secret': 'Check it, rotate it if real, and move it out of the code',
  instructions: 'Trim the instructions file and add compact instructions',
  claudeignore: 'Replace .claudeignore with permissions.deny rules',
  'big function': 'Split the function by responsibility',
  'big file': 'Split the file by responsibility',
  scripts: 'Add the missing package scripts',
  'large file': 'Deny Read on generated or data files',
  'possibly unused export': 'Grep for dynamic use, then delete',
  'possible duplicate': 'Compare, then keep one',
  footprint: 'Disable plugins and MCP servers this project does not use',
  markers: 'Fix or delete the oldest markers',
  memory: 'Review or delete stale memory notes',
};

function audit(root = process.cwd()) {
  const files = listFiles(root);
  const context = contextChecks(root, files);
  const code = codeChecks(root, files);
  const seen = new Set();
  const actions = [...context, ...code].sort((a, b) => a.severity - b.severity)
    .filter((f) => !seen.has(f.check) && seen.add(f.check)).slice(0, 5)
    .map((f) => ({ action: ACTIONS[f.check], at: f.file + ':' + f.line, why: f.check + ': ' + f.note }));
  return { files: files.length, context, code, actions };
}

function format(report) {
  const rows = [];
  for (const [title, list] of [['Context', report.context], ['Code', report.code]]) {
    rows.push(title + ':');
    const byCheck = new Map();
    for (const f of list) byCheck.set(f.check, [...(byCheck.get(f.check) || []), f]);
    if (!byCheck.size) rows.push('  nothing found');
    for (const [check, found] of byCheck) {
      for (const f of found.slice(0, EACH)) rows.push('  ' + check + ' | ' + f.file + ':' + f.line + ' | ' + f.note);
      if (found.length > EACH) rows.push('  ' + check + ' | +' + (found.length - EACH) + ' more (--json lists all)');
    }
  }
  rows.push('Top ' + report.actions.length + ' Actions:');
  report.actions.forEach((a, i) => rows.push('  ' + (i + 1) + '. ' + a.action + ' | ' + a.at + ' | ' + a.why));
  return rows.join('\n');
}

// ---- Delta: an earlier report against a new scan, with no model ----

// Notes carry counts and line numbers that move on their own; the scan sent to a trooper is cut at 240 characters.
const keyOf = (f) => (f.check + '|' + f.file + '|' + redact(f.note).replace(/\d+/g, '#').trim()).slice(0, 140);
const ROW = /^ {2}([a-z][a-z ]*?) \| (.+?):(\d+) \| (.*)$/;

// The findings in a scan's text, and the checks whose list was cut short (those cannot say what is new).
function parseScan(text) {
  const rows = [];
  const cut = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const m = ROW.exec(line);
    if (m) rows.push({ check: m[1], file: m[2], line: Number(m[3]), note: m[4] });
    else if (/^ {2}([a-z][a-z ]*?) \| \+\d+ more/.test(line)) cut.add(line.trim().split(' | ')[0]);
  }
  return { rows, cut };
}

// The numbered points of a report, each with the lines under it. The first path is what the point is about.
function points(report) {
  const out = [];
  for (const line of String(report).split(/\r?\n/)) {
    if (/^\s{0,3}(?:#+\s*)?(?:\*\*)?\d{1,2}[.)]\s/.test(line)) out.push(line.replace(/^\s{0,3}(#+\s*)?(\*\*)?\d{1,2}[.)]\s+/, '$2'));
    else if (out.length && /^\s+\S/.test(line)) out[out.length - 1] += '\n' + line;
  }
  return out;
}

// Points the scan can judge hold or are fixed; one about a changed file that it cannot judge is stale, never fresh.
// null when the report has no numbered points: the caller then asks a trooper.
function delta({ report, before, after, changed }) {
  const found = points(report);
  const old = parseScan(before);
  if (!found.length || !old.rows.length) return null;
  const now = [...after.context, ...after.code];
  const nowKeys = new Set(now.map(keyOf));
  const oldKeys = new Set(old.rows.map(keyOf));
  const many = (rows, r) => rows.filter((x) => x.check === r.check && x.file === r.file).length;
  const files = [...new Set([...old.rows.map((r) => r.file), ...changed])].sort((a, b) => b.length - a.length);
  const holds = [];
  const stale = [];
  const fixed = [];
  for (const point of found) {
    const named = files.map((f) => [point.indexOf(f), f]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0] || b[1].length - a[1].length);
    const file = named.length ? named[0][1] : '';
    const line = file ? Number((new RegExp('^:L?(\\d+)').exec(point.slice(named[0][0] + file.length)) || [])[1]) : 0;
    const here = old.rows.filter((r) => r.file === file);
    const exact = here.filter((r) => r.line === line);
    // A point with its own line is only the scan's when the lines agree: anything looser drops a finding nobody rechecked.
    const rows = exact.length ? exact : !line && new Set(here.map((r) => r.check)).size === 1 ? here : [];
    const gone = rows.filter((r) => !nowKeys.has(keyOf(r)) && many(now, r) < many(old.rows, r));
    if (rows.length && gone.length === rows.length) fixed.push(file + ':' + rows[0].line + ' (' + [...new Set(rows.map((r) => r.check))].join(', ') + ')');
    else if (rows.length && rows.every((r) => nowKeys.has(keyOf(r)))) holds.push(point);
    else if (named.some(([, f]) => changed.includes(f)) || rows.length || (!file && !/\.\w+:L?\d/.test(point))) stale.push(point);
    else holds.push(point);
  }
  const fresh = now.filter((f) => !oldKeys.has(keyOf(f)) && !old.cut.has(f.check) && many(now, f) > many(old.rows, f)).sort((a, b) => a.severity - b.severity);
  // The report ranks a few points and may leave the rest to a sentence, or out: name those, so none is lost here.
  const unranked = now.filter((f) => oldKeys.has(keyOf(f)) && !found.some((p) => p.includes(f.file))).sort((a, b) => a.severity - b.severity);
  const list = (title, rows, show) => (rows.length ? ['', title, ...rows.map(show)] : []);
  return [
    ...holds.map((p, i) => (i + 1) + '. ' + p),
    ...list('Stale: the file changed and the scan cannot judge these. Look before acting:', stale, (p) => '- ' + p),
    ...list('New since that report:', fresh.slice(0, EACH), (f) => '- ' + f.file + ':' + f.line + ' ' + f.check + ': ' + redact(f.note)),
    ...list('Still in the scan, not among the points of that report:', unranked.slice(0, EACH), (f) => '- ' + f.file + ':' + f.line + ' ' + f.check + ': ' + redact(f.note)),
    ...list('Fixed since that report:', [...new Set(fixed)], (f) => '- fixed: ' + f),
  ].join('\n').trim();
}

module.exports = { audit, delta, format };

if (require.main === module) {
  const args = process.argv.slice(2);
  const report = audit(path.resolve(args.find((a) => !a.startsWith('--')) || '.'));
  process.stdout.write((args.includes('--json') ? JSON.stringify(report, null, 1) : format(report)) + '\n');
}
