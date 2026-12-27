// bandana-audit: each check on a small invented project, with the secret never printed.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { HOOKS, sandbox, node } = require('./helpers');

test('the helper reports context and code problems with file:line, and changes nothing', () => {
  const box = sandbox();
  const secret = 'sk-ant-api03-' + 'a1B2c3D4'.repeat(5);
  const files = {
    'CLAUDE.md': '# Rules\n' + 'x'.repeat(9000),
    '.claudeignore': 'data/\n',
    'package.json': '{"scripts":{"test":"node --test"}}',
    'src/a.js': 'export function orphanThing() {}\nexport function formatTotal() {}\n// TODO: later\nconst API_KEY = "' + secret + '"\n',
    'src/b.js': 'export function formatTotal() {\n' + '  step()\n'.repeat(90) + '}\nformatTotal()\n',
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(box.project, name)), { recursive: true });
    fs.writeFileSync(path.join(box.project, name), text);
  }
  const run = (...args) => node(box, [path.join(HOOKS, 'bandana-audit.js'), box.project, ...args], { env: { GIT_CEILING_DIRECTORIES: box.root } }).stdout;
  const table = run();
  for (const re of [/instructions \| CLAUDE\.md:1 \| ~\d+ tokens/, /no compact instructions/, /Read\(\.\/data\/\*\*\)/, /possible secret \| src\/a\.js:4/,
    /big function \| src\/b\.js:1 \| formatTotal is 92 lines/, /possibly unused export \| src\/a\.js:1 \| orphanThing/, /possible duplicate \| src\/a\.js:2 \| formatTotal/,
    /1 TODO\/FIXME\/HACK markers/, /no lint, type check script/, /Top 5 Actions:\n {2}1\. Check it, rotate it/]) assert.match(table, re);
  const data = JSON.parse(run('--json'));
  assert.strictEqual(data.actions.length, 5);
  assert.ok(!table.includes(secret) && !JSON.stringify(data).includes(secret));
  assert.strictEqual(fs.readdirSync(box.project).length, 4);
});

test('delta: fixed, unchanged, stale and new points are told apart without a model', () => {
  const { delta } = require(path.join(HOOKS, 'bandana-audit.js'));
  const row = (check, file, line, note, severity = 3) => ({ check, severity, file, line, note });
  const secret = row('possible secret', 'src/key.js', 2, "const KEY = '[REDACTED]'", 0);
  const big = row('big file', 'src/big.js', 1, '612 lines');
  const twins = [row('possible secret', 'src/two.js', 1, 'a = [REDACTED]', 0), row('possible secret', 'src/two.js', 9, 'b = [REDACTED]', 0)];
  const text = (rows) => 'Context:\n  nothing found\nCode:\n' + rows.map((r) => '  ' + r.check + ' | ' + r.file + ':' + r.line + ' | ' + r.note).join('\n');
  const report = ['Top 5', '1. **Rotate the key**, src/key.js:2, high', '   - why: it is live', '2. Split src/big.js:1, medium', '3. Unclear naming in src/key.js:40, low', '4. Dead helper at src/other.js:7, low', '5. Move the key in src/two.js:1', '', 'Verdict: fix 1.'].join('\n');
  const run = (now, changed) => delta({ report, before: text([secret, big, ...twins]), after: { context: [], code: now }, changed });
  const out = run([{ ...big, note: '640 lines' }, twins[1], row('markers', 'src/new.js', 3, '1 TODO')], ['src/key.js', 'src/two.js', 'src/new.js']);
  assert.match(out, /^1\. Split src\/big\.js:1, medium\n2\. Dead helper at src\/other\.js:7, low\n/);
  assert.match(out, /Stale:[^\n]*\n- Unclear naming in src\/key\.js:40/);
  assert.match(out, /New since that report:\n- src\/new\.js:3 markers: 1 TODO/);
  assert.match(out, /- fixed: src\/key\.js:2 \(possible secret\)\n- fixed: src\/two\.js:1/);
  assert.ok(!out.includes('Rotate the key'));
  assert.ok(!out.includes('Still in the scan'), 'every finding has a point');
  const ranked = report.split('\n').filter((l) => !l.includes('src/big.js')).join('\n');
  const short = delta({ report: ranked, before: text([secret, big, ...twins]), after: { context: [], code: [big, ...twins] }, changed: ['src/key.js'] });
  assert.match(short, /Still in the scan[^\n]*\n- src\/big\.js:1 /);
  // The line was only rewritten: a key is still there, so nothing says fixed.
  const renamed = run([{ ...secret, note: "let KEY2 = '[REDACTED]'" }, big, ...twins], ['src/key.js']);
  assert.match(renamed, /Stale:[\s\S]*Rotate the key/);
  assert.ok(!renamed.includes('fixed:'));
  assert.strictEqual(delta({ report: 'No issues.', before: text([big]), after: { context: [], code: [] }, changed: [] }), null);
});
