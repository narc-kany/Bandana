// The loop warning inside a turn, and the cache behind typed report commands.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { sandbox, hook, everything } = require('./helpers');

const SECRET = 'sk-ant-api03-' + 'a1B2c3D4'.repeat(5);

test('the second identical failure is named, in either shell; other failures are not', () => {
  const box = sandbox();
  const fail = (command, error, more = {}) => hook(box, 'bandana-loop.js', { session_id: 's-1', tool_name: 'PowerShell', tool_input: { command }, error, ...more });
  assert.strictEqual(fail('npm test', 'Exit code 1\n> app test\nexpected 1 ' + SECRET), '');
  assert.strictEqual(fail('npm test', 'Exit code 1\n> app test\nanother reason'), '', 'same first line, different failure');
  const said = JSON.parse(fail('npm test', 'Exit code 1\n> app test\nexpected 27 ' + SECRET)).hookSpecificOutput;
  assert.strictEqual(said.hookEventName, 'PostToolUseFailure');
  assert.match(said.additionalContext, /failed 2 times with the same output/);
  assert.strictEqual(fail('npm test', 'Exit code 1\n> app test\nexpected 3 ' + SECRET), '', 'said once, not every time');
  assert.strictEqual(fail('npm test', 'Exit code 1\n> app test\nexpected 1 ' + SECRET, { session_id: 's-2' }), '');
  for (let i = 0; i < 3; i++) assert.strictEqual(fail('sleep 9', 'stopped', { is_interrupt: true }), '');
  assert.ok(!everything(box.configDir).includes(SECRET));
  const off = sandbox({ BANDANA_GROUNDHOG: 'off' });
  for (let i = 0; i < 3; i++) assert.strictEqual(hook(off, 'bandana-loop.js', { session_id: 's', tool_name: 'Bash', tool_input: { command: 'x' }, error: 'y' }), '');
});

const REPORT = '1. Rotate the key in src/a.js:1, high. ' + SECRET + '\n2. Trim CLAUDE.md:1, it loads every session and is too long to be useful.\nVerdict: not ready.';
const typist = (box) => ({
  ask: (prompt, session = 's-1') => hook(box, 'bandana-mode-tracker.js', { session_id: session, prompt }),
  answer: (text = REPORT, more = {}) => hook(box, 'bandana-mem-capture.js', { session_id: 's-1', last_assistant_message: text, ...more }),
});
const put = (box, name, text) => {
  const f = path.join(box.project, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  // Written before the command was typed.
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(f, past, past);
};

test('a typed report is offered again until a file changes, and never holds a secret', () => {
  const box = sandbox();
  for (const n of ['a', 'b', 'c']) put(box, 'src/' + n + '.js', n);
  const { ask, answer } = typist(box);
  assert.ok(!ask('/bandana-audit').includes('CACHED'));
  answer();
  const again = ask('/bandana:bandana-audit', 's-2');
  assert.match(again, /BANDANA CACHED REPORT[\s\S]*a minute ago[\s\S]*Rotate the key in src\/a\.js:1/);
  assert.ok(!again.includes(SECRET) && !everything(box.configDir).includes(SECRET));
  for (const other of ['/bandana-audit fresh', '/bandana-audit src', '/bandana-review', 'audit this']) assert.ok(!ask(other, 's-3').includes('CACHED'), other);
  put(box, 'src/a.js', 'edited');
  assert.ok(!ask('/bandana-audit').includes('CACHED'));
});

test('only the answer to the command itself is kept', () => {
  for (const spoil of [(t) => t.ask('something else'), (t) => t.answer('Which folder?'), (t) => t.answer(REPORT, { background_tasks: [{ id: 1 }] })]) {
    const box = sandbox();
    put(box, 'src/a.js', 'a');
    const t = typist(box);
    t.ask('/bandana-debt');
    spoil(t);
    if (spoil.toString().includes('something else')) t.answer();
    assert.ok(!t.ask('/bandana-debt', 's-9').includes('CACHED'), spoil.toString());
  }
  const off = sandbox({ BANDANA_AGENT_LOGS: '0' });
  put(off, 'src/a.js', 'a');
  const t = typist(off);
  t.ask('/bandana-audit');
  t.answer();
  assert.ok(!t.ask('/bandana-audit').includes('CACHED'));
});
