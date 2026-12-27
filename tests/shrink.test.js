// bandana-shrink: what each kind of output loses, what it must keep, and that the rest is recoverable.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { isolate, hook } = require('./helpers');

const box = isolate();
const { PROFILES, prune, resolveProfile, shrinkText } = require('../hooks/bandana-shrink');

const STD = PROFILES.STANDARD;
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n') + '\n';

function testRun() {
  const lines = Array.from({ length: 400 }, (_, i) => '✔ adds item number ' + i + ' to the cart (0.12ms)');
  lines.splice(200, 0, '✖ totals the invoice (1.2ms)', '  AssertionError: Expected values to be strictly equal:',
    '      at TestContext.<anonymous> (billing.test.js:42:10)', '  {', '    actual: 10,', '    expected: 11,', '  }');
  return lines.join('\n') + '\nℹ tests 401\nℹ pass 400\nℹ fail 1\n';
}

test('a failing test keeps its whole block; passes become a count', () => {
  const r = shrinkText(testRun(), STD, 'node --test');
  assert.strictEqual(r.kind, 'test');
  for (const text of ['✖ totals the invoice', 'billing.test.js:42:10', 'actual: 10', 'expected: 11', 'ℹ fail 1', '… 200 passed']) {
    assert.ok(r.stdout.includes(text), text);
  }
  assert.ok(r.stdout.length < 700, String(r.stdout.length));
});

test('pytest failure sections survive whole', () => {
  const out = rows(600, (i) => 'tests/t.py::test_' + i + ' PASSED') +
    '=================================== FAILURES ===================================\n' +
    '______ test_total ______\n\n    def test_total():\n>       assert total() == 11\nE       assert 10 == 11\n\n' +
    'tests/t.py:9: AssertionError\n=========== 1 failed, 600 passed in 2.1s ===========\n';
  const r = shrinkText(out, STD, 'pytest -v');
  for (const text of ['assert total() == 11', 'E       assert 10 == 11', 'tests/t.py:9', '1 failed, 600 passed']) assert.ok(r.stdout.includes(text), text);
});

test('a diff keeps real code and drops lockfile and whitespace-only hunks', () => {
  const lock = 'diff --git a/package-lock.json b/package-lock.json\n@@ -1 +1 @@\n' + rows(900, (i) => '+    "resolved": "x' + i + '",');
  const space = 'diff --git a/src/a.js b/src/a.js\n@@ -1,300 +1,300 @@\n' + rows(300, (i) => '-const a' + i + '=1;\n+const a' + i + ' = 1;');
  const real = 'diff --git a/src/b.js b/src/b.js\n@@ -1 +1 @@\n-return total;\n+return total + tax;\n';
  const python = 'diff --git a/c.py b/c.py\n@@ -1 +1 @@\n-  return x\n+    return x\n';
  const r = shrinkText(lock + space + real + python, STD, 'git diff');
  assert.match(r.stdout, /package-lock\.json: \+900 -0 \(lockfile/);
  assert.match(r.stdout, /whitespace only/);
  assert.ok(r.stdout.includes('+return total + tax;'));
  assert.ok(r.stdout.includes('+    return x'), 'indentation is meaning in Python');
});

test('git status groups files by state and folder', () => {
  const out = 'On branch main\nChanges not staged for commit:\n' + rows(400, (i) => '\tmodified:   src/ui/file' + i + '.js');
  const r = shrinkText(out, STD, 'git status');
  assert.match(r.stdout, /modified src\/ui\/ \(400\): file0\.js.*\+388 more/);
});

test('JSON keeps its keys, ends, count and failing items', () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ id: i, status: i === 250 ? 'error: disk full' : 'ok', note: 'n'.repeat(20) }));
  const r = shrinkText(JSON.stringify({ total: 500, items }), STD, 'curl -s x');
  assert.strictEqual(r.kind, 'json');
  for (const text of ['"total": 500', '"id": 0', '"id": 499', '500 total', 'disk full']) assert.ok(r.stdout.includes(text), text);
});

test('repeated log lines are counted once', () => {
  const r = shrinkText(rows(900, (i) => (i % 2 ? 'WARN connection pool is exhausted, retrying' : 'GET /health 200 in 3 milliseconds')), STD, 'docker logs api');
  assert.match(r.stdout, /pool is exhausted, retrying \(×450\)/);
  assert.ok(r.stdout.length < 500);
});

test('small output and small cuts pass through', () => {
  assert.strictEqual(shrinkText('hello\n', STD), null);
  // 130 lines of different kinds: head and tail cover all but 10 of them.
  assert.strictEqual(shrinkText(rows(130, (i) => 'x'.repeat(95) + String.fromCharCode(97 + i % 26, 97 + (i / 26 | 0))), STD), null);
});

test('auto is on in every mode but off, tighter from lite to ultra', () => {
  const [lite, full, ultra] = ['lite', 'full', 'ultra'].map((m) => resolveProfile(m, null));
  assert.ok(lite.auto && full.auto && ultra.auto);
  assert.ok(lite.threshold > full.threshold && full.threshold > ultra.threshold);
  assert.strictEqual(resolveProfile('off', null).auto, false);
});

const run = (tool, stdout, extra = {}) => {
  const out = hook(box, 'bandana-shrink.js', { tool_name: tool, session_id: 's1', tool_input: { command: 'npm run build' }, tool_response: { stdout, stderr: 'kept', ...extra } },
    { env: { BANDANA_SHRINK: 'on' } });
  return out ? JSON.parse(out).hookSpecificOutput.updatedToolOutput : null;
};
const noisy = 'API_KEY=sk-ant-api03-' + 'a1B2c3D4'.repeat(5) + '\n' + rows(600, (i) => 'compiled module number ' + i);

test('the hook saves the redacted full output, names it, and counts bytes by kind', () => {
  for (const tool of ['Bash', 'PowerShell']) {
    const updated = run(tool, noisy);
    assert.strictEqual(updated.stderr, 'kept');
    const log = /\[bandana-shrink: kept \d+\/601 lines(?: · left out .+?)? · full log: (.+)\]/.exec(updated.stdout)[1];
    const saved = fs.readFileSync(log, 'utf8');
    assert.ok(saved.includes('compiled module number 300') && !saved.includes('a1B2c3D4a1B2c3D4'));
  }
  const totals = JSON.parse(fs.readFileSync(path.join(box.env.XDG_CONFIG_HOME, 'bandana', 'band', 'shrink', 's1.json'), 'utf8'));
  assert.strictEqual(totals.calls, 2);
  assert.ok(totals.kinds.log.before > totals.kinds.log.after);
});

test('output the host already saved, and reading a saved log back, are left alone', () => {
  assert.strictEqual(run('Bash', noisy, { persistedOutputPath: '/host/out.txt' }), null);
  assert.strictEqual(hook(box, 'bandana-shrink.js', { tool_name: 'Bash', tool_input: { command: 'cat x/shrink-cache/a.txt' }, tool_response: { stdout: noisy } }, { env: { BANDANA_SHRINK: 'on' } }), '');
});

test('the output stays whole when it cannot be saved', () => {
  const dir = path.join(box.configDir, 'shrink-cache');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(box.configDir, { recursive: true });
  fs.writeFileSync(dir, 'in the way');
  assert.strictEqual(run('Bash', noisy), null);
  fs.unlinkSync(dir);
});

test('saved logs older than a day are removed', () => {
  const dir = path.join(box.configDir, 'shrink-cache');
  fs.mkdirSync(dir, { recursive: true });
  const old = path.join(dir, '0'.repeat(16) + '.txt');
  const other = path.join(dir, 'notes.md');
  fs.writeFileSync(old, 'x');
  fs.writeFileSync(other, 'mine');
  fs.utimesSync(old, new Date(0), new Date(0));
  prune(dir, '');
  assert.ok(!fs.existsSync(old) && fs.existsSync(other));
});

test('the board shows bytes by kind, and nothing when there are none', async () => {
  const { band } = require('./helpers');
  const { boardHtml } = await band('board');
  const history = { checkpoints: [], sessions: [{ shrunk: { kinds: { test: { calls: 2, before: 10240, after: 1024 } } } }, { shrunk: null }] };
  assert.match(boardHtml([], 0, '', history), /<td>Test runs<\/td><td>2<\/td><td>10\.0 KB<\/td><td>1\.0 KB<\/td><td>90%<\/td>/);
  assert.ok(!boardHtml([], 0, '', { checkpoints: [], sessions: [] }).includes('shrink-kinds'));
});

test('source asked for by name stays whole; a log read with cat still shrinks', () => {
  const text = rows(900, (i) => 'const value' + i + ' = ' + i + ';');
  assert.strictEqual(shrinkText(text, STD, 'cd x && cat src/a.js'), null);
  assert.strictEqual(shrinkText(text, STD, "sed -n '1,900p' a.tsx"), null);
  assert.strictEqual(shrinkText(text, STD, 'cat src/a.js | head -900'), null);
  assert.strictEqual(shrinkText(text, STD, 'cd "a; b" && echo --- && cat a.js; cat b.py'), null);
  assert.ok(shrinkText(text, STD, 'cat server.log'));
});

test('a source file read beside noisy output does not switch the filter off', () => {
  const text = rows(900, (i) => '2026-01-01 INFO step ' + i + ' depot ' + (i % 9) + ' lane ' + (i % 17));
  for (const command of ['npm run replay; cat src/a.js', 'cat src/a.js && npm run replay', 'npm run replay 2>&1 & cat README.md', "npm run replay\nsed -n '1,20p' src/a.js", "cat > a.js <<'E'\nx\nE\nnpm run replay"]) {
    const out = shrinkText(text, STD, command);
    assert.ok(out && out.after < out.before / 2, command);
  }
});

test('a repetitive log keeps the few lines unlike the rest; a mixed one gets no extra', () => {
  const order = (i) => '2026-03-04T06:' + i + ':11Z INFO  order=' + (48000 + i * 7) + ' step=' + ['picked', 'packed'][i % 2] + ' depot=' + (i % 9) + ' lane=' + (i * 13 % 17) + ' operator=op' + i;
  const table = (i) => 'INFO  carrier table loaded service=' + ['ECONOMY', 'PRIORITY', 'BULK'][i - 97] + ' parcelMaxGrams=' + (i * 186) + ' source=depot-7';
  const out = shrinkText(rows(900, (i) => (i >= 97 && i <= 99 ? table(i) : order(i))), STD, 'npm run replay');
  for (const i of [97, 98, 99]) assert.ok(out.stdout.includes(table(i)));
  assert.ok(out.shown <= 43, 'only those lines are added: ' + out.shown);
  const word = (i) => String.fromCharCode(97 + i % 26, 97 + (i / 26 | 0) % 26, 97 + (i / 676 | 0));
  assert.strictEqual(shrinkText(rows(900, (i) => 'note ' + word(i) + ' something else entirely happened in this part'), STD, 'x').shown, 120);
});

test('a log of one kind of line keeps a short sample, and the note says what went', () => {
  const order = (i) => '2026-03-04T06:00:11Z INFO  order=' + i + ' step=picked depot=' + (i % 9) + ' lane=' + (i % 17) + ' operator=op' + i;
  const quiet = shrinkText(rows(900, order), STD, 'npm run replay');
  assert.strictEqual(quiet.shown, 40);
  assert.match(quiet.note, /^left out 860, all like "#-#-#T#:#:#Z INFO {2}order=\* step=\*.*"; no warning or error among them$/);
  // More failures than the profile shows: the note must not say there are none.
  const loud = shrinkText(rows(2000, (i) => (i % 5 ? order(i) : 'step ' + i + ' ' + 'x'.repeat(i % 40) + ' failed')), { ...STD, errors: 5 }, 'npm run replay');
  assert.match(loud.note, /\d+ of them mention a warning or error/);
});

test('a persona that says auto off stays off, and long JSON ids keep every digit', () => {
  const dir = path.join(__dirname, '..', 'personas');
  assert.strictEqual(resolveProfile('full', { id: 'senator', level: 'senator' }, dir).auto, false);
  assert.strictEqual(resolveProfile('full', { id: 'ste100', level: 'cadet' }, dir).auto, false);
  assert.strictEqual(resolveProfile('lite', { id: 'ste100', level: 'sully' }, dir).auto, true);
  const ids = '[' + Array.from({ length: 900 }, () => '{"id":1234567890123456789}').join(',') + ']';
  assert.ok(shrinkText(ids, STD, 'curl x').stdout.includes('1234567890123456789'));
});
