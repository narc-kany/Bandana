#!/usr/bin/env node
// bandana — test gate: a Stop hook. When a turn adds risky logic that no passing test names, Claude goes on once: it
// adds a focused test, or says why none is needed. Deterministic, no model call.
//
// On in Guard (full) and Strict (ultra); "guards": {"testGate": false} or BANDANA_GUARD_TESTGATE=0 turns it off.
// It never blocks twice in a row, when the user limited the scope, in a project without tests, or on any doubt.
// tradeoff: lines and names, not a parser and not coverage; a test that names the symbol may still miss the case. Run mutation tests if that matters.

const fs = require('fs');
const path = require('path');
const { enabled } = require('./bandana-guard');
const { listFiles, symbolsIn, SKIP_FILE, SRC } = require('./bandana-map');
const { runHook, startedAsHook } = require('./bandana-stdin');

const TAIL = 8 * 1024 * 1024; // transcript bytes read, from the end
const EDITS = new Set(['Edit', 'Write', 'MultiEdit']);
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec)\//;
const OTHER = /(?:^|\/)(?:node_modules|dist|build|vendor|migrations|fixtures|examples?|docs)\/|\.(?:config|conf|d|min|gen|stories)\.[a-z]+$/;
const TEST_CMD = /\b(?:npm (?:--?[\w-]+[= ](?:"[^"]*"|\S+) )*(?:run )?test|pnpm (?:run )?test|yarn (?:run )?test|bun test|jest|vitest|mocha|pytest|python -m unittest|go test|cargo test|node --test|deno test|rspec|phpunit|dotnet test|mvn\b[^|;&]*\btest|gradlew?\b[^|;&]*\btest)\b/;
const NOT_RUN = /requires? approval|permission to use|doesn['’]t want to proceed/i; // refused, so it says nothing about the tests
// Exit codes are lost behind a pipe to tail, so a failure is read from the output too.
const TEST_FAILED = /^ℹ fail [1-9]|^# fail [1-9]|^\s*not ok\b|\b[1-9]\d* (?:failed|failing|failures?)\b|^FAIL(?:ED)?\b|^--- FAIL/m;
// The user said where to stop, or wants no tests.
const LIMITED = /\b(?:change|touch|edit|modify|alter|do) nothing else\b|\bnothing else\b|\bread[- ]only\b|\b(?:prototype|spike|throwaway|quick hack)\b/i;
const NO_TESTS = /\bno (?:new |unit |extra )*tests?\b|\b(?:don['’]?t|do not|without|skip)\s+(?:\w+\s+){0,3}tests?\b/i;

const RISKS = [
  ['money or rounding', /\bMath\.(?:round|floor|ceil|trunc)\b|\.toFixed\(|\bDecimal\b|\bround\(|\b\w*(?:price|cents|amount|tax|discount|refund|balance)\w*\s*[*\/]|[*\/]\s*\w*(?:price|cents|amount|tax|discount|refund|balance)/i],
  ['access or crypto', /\b\w*(?:authori[sz]e|authenticate|permission|isAdmin|hasRole|verifyToken|verifySignature|password|createHmac|createHash|createCipher|timingSafeEqual|jwt)\w*\s*[(.]/i],
  ['retries or concurrency', /\b(?:retry|retries|attempts?|backoff|mutex|semaphore)\b|\bPromise\.(?:race|any)\b/i],
  ['parsing', /\bnew RegExp\(|\.(?:match|matchAll|exec)\(|\bJSON\.parse\(|\bparse(?:Int|Float)\(|\bre\.(?:match|search|compile|findall|sub)\(|\.replace\(\s*\//],
  ['SQL, shell or file removal', /\b(?:SELECT\b.+\bFROM|INSERT\s+INTO|UPDATE\b.+\bSET|DELETE\s+FROM)\b|\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)\(|\bsubprocess\.|\bos\.system\(|\b(?:unlink|unlinkSync|rmSync|rmtree)\(/],
  ['a boundary', /[\w)\]]\s(?:<=?|>=?)\s[\w(-]/],
];
const BRANCH = /\b(?:if|elif|while|for|case|catch|except|unless)\b|\?\s[^:]+\s:\s/;
const BRANCHES = 3; // this many new branches count as risky without any of the above

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '');

// The last prompt, every prompt, and what was done since the last one, oldest first.
function lastTurn(records) {
  const prompts = [];
  let uses = [];
  const byId = new Map();
  for (const r of records) {
    if (!r || r.isSidechain || !r.message) continue;
    const content = r.message.content;
    const blocks = Array.isArray(content) ? content.filter(Boolean) : [];
    if (r.type === 'user' && !r.isMeta && !blocks.some((b) => b.type === 'tool_result')) {
      const text = textOf(content);
      if (!text.trim() || /^\s*(?:Stop hook feedback|<(?:local-command|task-notification|system-reminder))/.test(text)) continue;
      prompts.push(text);
      uses = [];
    }
    for (const b of blocks) {
      if (r.type === 'assistant' && b.type === 'tool_use') { const use = { name: b.name, input: b.input || {}, ok: null, text: '' }; byId.set(b.id, use); uses.push(use); }
      if (b.type === 'tool_result' && byId.has(b.tool_use_id)) Object.assign(byId.get(b.tool_use_id), { ok: b.is_error !== true, text: textOf(b.content) });
    }
  }
  return { prompts, uses };
}

// Files a shell command writes from a heredoc: cat > f <<'EOF', cat <<EOF >> f, tee f <<EOF.
function heredocs(command) {
  const out = [];
  for (const m of String(command || '').matchAll(/([^\n]*)<<-?\s*(['"]?)(\w+)\2([^\n]*)\n([\s\S]*?)\n[ \t]*\3\b/g)) {
    const to = /(?:>>?|\btee(?:\s+-a)?)\s*(["']?)([^\s"'<>|&;]+)\1/.exec(m[1].split(/&&|;/).pop() + ' ' + m[4]);
    if (to) out.push([to[2], m[5]]);
  }
  return out;
}

// { file: added lines } for the turn. A line that was only moved or kept is not an addition.
function additions(uses, cwd, root) {
  const out = new Map();
  const add = (file, before, after) => {
    const rel = path.relative(root, path.resolve(cwd, String(file || ''))).split(path.sep).join('/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
    const had = new Map();
    for (const l of String(before || '').split('\n')) had.set(l.trim(), (had.get(l.trim()) || 0) + 1);
    const fresh = String(after || '').split('\n').filter((l) => { const n = had.get(l.trim()) || 0; if (n) had.set(l.trim(), n - 1); return !n; });
    out.set(rel, [...(out.get(rel) || []), ...fresh]);
  };
  for (const use of uses) {
    if (use.ok === false) continue;
    if (EDITS.has(use.name)) for (const e of use.input.edits || [use.input]) add(use.input.file_path, e.old_string, e.new_string ?? e.content);
    else if (use.name === 'Bash') for (const [file, body] of heredocs(use.input.command)) add(file, '', body);
  }
  return out;
}

// Code only: strings and comments mention risky words all the time. A regex literal's body goes too.
const bare = (line) => line.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, "''").replace(/(?:^|\s)(?:\/\/|#(?!\w+\()).*$/, '').replace(/^\s*(?:\*|\/\*|<!--).*$/, '');

// [first line, last line, reasons, symbols] of the risky lines still in the file, or null.
function risky(file, text, added) {
  const wanted = new Set(added.map((l) => l.trim()).filter(Boolean));
  const reasons = new Set();
  const at = [];
  const branches = [];
  text.split('\n').forEach((raw, i) => {
    if (!wanted.has(raw.trim())) return;
    const line = bare(raw);
    // SQL lives in strings, so that one check reads the line as written.
    const hits = RISKS.filter(([name, re]) => re.test(name.startsWith('SQL') ? raw.replace(/^\s*(?:\/\/|#|\*).*$/, '') : line));
    hits.forEach(([name]) => reasons.add(name));
    if (hits.length) at.push(i + 1);
    if (BRANCH.test(line)) branches.push(i + 1);
  });
  if (branches.length >= BRANCHES) { reasons.add('branches'); at.push(...branches); }
  if (!at.length) return null;
  at.sort((a, b) => a - b);
  const symbols = new Set();
  for (const [name, , from, to] of symbolsIn(file, text)) if (at.some((n) => n >= from && n <= to)) symbols.add(name.split('.').pop());
  return { from: at[0], to: at[at.length - 1], reasons: [...reasons], symbols: [...symbols] };
}

const read = (file) => { try { return fs.statSync(file).size > 1024 * 1024 ? '' : fs.readFileSync(file, 'utf8'); } catch (e) { return ''; } };
const isTest = (f) => SRC.test(f) && (SKIP_FILE.test(f) || TEST_PATH.test(f)) && !OTHER.test(f);
const word = (name) => new RegExp('(?<![\\w$])' + name.replace(/[$.*+?^{}()|[\]\\/-]/g, '\\$&') + '(?![\\w$])');

// Where the test would go, in the style of the tests that are there.
function suggest(file, tests) {
  const stem = path.basename(file).replace(/\.\w+$/, '');
  const like = tests.find((t) => path.extname(t) === path.extname(file)) || tests[0];
  const name = path.basename(like);
  return path.posix.join(path.dirname(like), /^test_/.test(name) ? 'test_' + stem + path.extname(name) : stem + (/([._-](?:test|spec))?(\.\w+)$/.exec(name)[0]));
}

// The two lines Claude is sent, or ''.
function judge({ records, cwd, root, answer = '' }) {
  const { prompts, uses } = lastTurn(records);
  if (LIMITED.test(prompts[prompts.length - 1] || '') || prompts.some((p) => NO_TESTS.test(p))) return '';
  if (/\?\s*$/.test(answer)) return ''; // Claude is waiting for the user
  const changed = additions(uses, cwd, root);
  const found = [];
  for (const [file, added] of changed) {
    if (!SRC.test(file) || isTest(file) || OTHER.test(file)) continue;
    const hit = risky(file, read(path.join(root, file)), added);
    if (hit) found.push({ file, ...hit });
  }
  if (!found.length) return '';
  const tests = [...new Set([...listFiles(root), ...changed.keys()])].filter((f) => isTest(f) && fs.existsSync(path.join(root, f)));
  if (!tests.length) return '';
  const tried = uses.filter((u) => (u.name === 'Bash' || u.name === 'PowerShell') && TEST_CMD.test(String(u.input.command || '')));
  const run = tried.filter((u) => !(u.ok === false && NOT_RUN.test(u.text))).pop();
  const passed = Boolean(run) && run.ok === true && !TEST_FAILED.test(run.text);
  const texts = tests.map((t) => [t, read(path.join(root, t))]);
  const named = (f) => texts.some(([t, text]) => f.symbols.some((s) => word(s).test(text)) || (changed.has(t) && word(path.basename(f.file).replace(/\.\w+$/, '')).test(text)));
  // Every test command was refused: asking for another run would only be refused again.
  const barred = tried.length > 0 && !run;
  const gaps = found.filter((f) => (!passed && !barred) || !named(f));
  if (!gaps.length) return '';
  const say = (f) => f.file + ':' + f.from + (f.to > f.from ? '-' + f.to : '') + (f.symbols.length ? ' (' + f.symbols.slice(0, 3).join(', ') + ')' : '') + ': ' + f.reasons.slice(0, 3).join(', ');
  const untested = gaps.filter((f) => !named(f));
  const list = (untested.length ? untested : gaps).slice(0, 3).map(say).join('; ');
  if (!untested.length) return 'bandana test gate: risky logic changed in ' + list + ', and ' + (run ? 'the last test run did not pass.' : 'the tests were not run after it.') +
    '\nRun them and fix what fails, or say in one line why that is not possible.';
  return 'bandana test gate: new risky logic without a test in ' + list + '.\nAdd a short test for each, in ' + suggest(untested[0].file, tests) +
    ' or the matching file, that fails if the logic breaks (both sides of a limit, the error path), and run it. If none is needed, say why in one line. Change nothing else.';
}

function handle(payload) {
  if (!payload || payload.stop_hook_active || (payload.background_tasks || []).length || !enabled('testGate')) return '';
  const cwd = payload.cwd || process.cwd();
  const root = (process.env.CLAUDE_PROJECT_DIR || '').trim() || cwd;
  const size = fs.statSync(payload.transcript_path).size;
  const buf = Buffer.alloc(Math.min(size, TAIL));
  const fd = fs.openSync(payload.transcript_path, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, size - buf.length); } finally { fs.closeSync(fd); }
  const records = buf.toString('utf8').split('\n').map((l) => { try { return JSON.parse(l); } catch (e) { return null; } });
  const reason = judge({ records, cwd, root, answer: String(payload.last_assistant_message || '') });
  return reason ? JSON.stringify({ decision: 'block', reason }) : '';
}

module.exports = { handle, heredocs, judge, risky };

// Any doubt lets the turn end.
if (startedAsHook(module)) {
  runHook((payload) => {
    const out = handle(payload);
    if (out) fs.writeSync(1, out);
  });
}
