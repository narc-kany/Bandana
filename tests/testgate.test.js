// The test gate: when it sends Claude back for a test, and every case where it must stay silent.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { heredocs, judge } = require('../hooks/bandana-testgate.js');
const HOOK = path.join(__dirname, '..', 'hooks', 'bandana-testgate.js');

const RUNTIME = path.join(__dirname, '..', 'hooks', 'bandana-runtime.js');

const RISKY = 'function fee(cents) {\n  return Math.round(cents * 0.029);\n}\nmodule.exports = { fee };\n';
const PASS = 'ℹ pass 3\nℹ fail 0';

function project(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bandana-gate-'));
  for (const [f, text] of Object.entries({ 'package.json': '{}', 'test/cart.test.js': "require('../src/cart');\n", ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

// One turn: the prompt, then [tool, input, output, is_error] in order.
function turn(prompt, steps) {
  const out = [{ type: 'user', message: { role: 'user', content: prompt } }];
  steps.forEach(([name, input, text = 'ok', bad = false], i) => {
    out.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't' + i, name, input }] } });
    out.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' + i, content: text, is_error: bad }] } });
  });
  return out;
}

const write = (f, content) => ['Write', { file_path: f, content }];
const npmTest = (text = PASS, bad = false, command = 'npm test') => ['Bash', { command }, text, bad];

function said(files, steps, { prompt = 'Add a card fee', answer = 'Done.' } = {}) {
  const dir = project(files);
  try { return judge({ records: turn(prompt, steps), cwd: dir, root: dir, answer }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('risky logic with no test is sent back once, with the place and a file to use', () => {
  const out = said({ 'src/fee.js': RISKY }, [write('src/fee.js', RISKY), npmTest()]);
  assert.match(out, /src\/fee\.js:2 \(fee\): money or rounding/);
  assert.match(out, /in test\/fee\.test\.js/);
  assert.strictEqual(out.split('\n').length, 2);
});

test('a passing test that names it is enough; a failing or missing run is not', () => {
  const files = { 'src/fee.js': RISKY, 'test/fee.test.js': "const { fee } = require('../src/fee');\n" };
  const edit = write('src/fee.js', RISKY);
  assert.strictEqual(said(files, [edit, npmTest()]), '');
  assert.strictEqual(said(files, [edit, npmTest(PASS, false, 'npm --prefix "C:/a b/desk" test 2>&1 | tail -n 8')]), '');
  assert.match(said(files, [edit, npmTest('ℹ pass 2\nℹ fail 1')]), /did not pass/);
  assert.match(said(files, [edit, npmTest('boom', true)]), /did not pass/);
  assert.match(said(files, [edit]), /were not run/);
  // A refused command ran nothing, so the run before it still counts.
  assert.strictEqual(said(files, [edit, npmTest(), npmTest('This command requires approval', true)]), '');
  assert.strictEqual(said(files, [edit, npmTest('This command requires approval', true)]), '', 'no point asking for a run that is not allowed');
});

test('files written from a shell heredoc count as edits', () => {
  const command = "cat > src/fee.js <<'EOF'\n" + RISKY + 'EOF\nnpm test';
  assert.strictEqual(heredocs(command)[0][0], 'src/fee.js');
  assert.match(said({ 'src/fee.js': RISKY }, [['Bash', { command }, PASS]]), /src\/fee\.js/);
});

test('it stays silent on limits, questions, plain edits, refused edits, tests, docs and projects without tests', () => {
  const files = { 'src/fee.js': RISKY };
  const steps = [write('src/fee.js', RISKY), npmTest()];
  for (const prompt of ['Fix the fee. Change nothing else.', 'Fix the fee, no tests please', "Quick hack: a fee, don't write tests"]) assert.strictEqual(said(files, steps, { prompt }), '', prompt);
  assert.strictEqual(said(files, steps, { answer: 'Should the fee round up?' }), '');
  assert.strictEqual(said(files, [[...write('src/fee.js', RISKY), 'denied', true]]), '');
  const plain = "// Math.round is not used here\nconst name = 'retry price * 2';\n";
  assert.strictEqual(said({ 'src/name.js': plain }, [write('src/name.js', plain)]), '');
  for (const f of ['docs/fee.js', 'fee.config.js', 'test/fee.test.js']) assert.strictEqual(said({ [f]: RISKY }, [write(f, RISKY)]), '', f);
  assert.strictEqual(said({ 'src/fee.js': RISKY, 'test/cart.test.js': '' }, [write('src/fee.js', RISKY)]) === '', false);
  const bare = project({ 'src/fee.js': RISKY });
  fs.rmSync(path.join(bare, 'test'), { recursive: true });
  assert.strictEqual(judge({ records: turn('Add a fee', steps), cwd: bare, root: bare }), '');
  fs.rmSync(bare, { recursive: true, force: true });
});

test('a line that was already there is not new logic', () => {
  const before = RISKY.replace('fee(cents) {', 'fee(cents) { // 2.9%');
  assert.strictEqual(said({ 'src/fee.js': RISKY }, [['Edit', { file_path: 'src/fee.js', old_string: before, new_string: RISKY }]]), '');
});

test('the hook blocks once, never on its own follow-up, and has an off switch', () => {
  const dir = project({ 'src/fee.js': RISKY });
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(transcript, turn('Add a fee', [write('src/fee.js', RISKY), npmTest()]).map((r) => JSON.stringify(r)).join('\n'));
  const config = path.join(dir, 'config');
  const run = (extra = {}, env = {}, mode = 'full') => {
    fs.rmSync(config, { recursive: true, force: true });
    fs.mkdirSync(path.join(config, 'bandana'), { recursive: true });
    const e = { ...process.env, XDG_CONFIG_HOME: config, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: '', CLAUDE_PROJECT_DIR: dir, ...env };
    if (mode !== 'off') spawnSync(process.execPath, ['-e', 'require(' + JSON.stringify(RUNTIME) + ').setMode(' + JSON.stringify(mode) + ')'], { env: e });
    const r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', env: e, input: JSON.stringify({ cwd: dir, session_id: 's', transcript_path: transcript, ...extra }) });
    assert.strictEqual(r.status, 0);
    return r.stdout;
  };
  try {
    assert.strictEqual(JSON.parse(run()).decision, 'block');
    assert.strictEqual(run({ stop_hook_active: true }), '');
    assert.strictEqual(run({}, { BANDANA_GUARD_TESTGATE: '0' }), '');
    assert.strictEqual(run({}, {}, 'off'), '');
    assert.strictEqual(run({}, {}, 'lite'), '');
    assert.strictEqual(run({ transcript_path: path.join(dir, 'missing') }), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
