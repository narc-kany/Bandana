// The benchmark without spending anything: it refuses without --yes, and never mixes measured and estimated.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { REPO, sandbox, node } = require('./helpers');
const { parseRun } = require('../scripts/bench-tokens');

const SCRIPT = path.join(REPO, 'scripts', 'bench-tokens.js');

test('refuses to run without --yes', () => {
  const box = sandbox();
  const out = node(box, [SCRIPT]);
  assert.strictEqual(out.status, 1);
  assert.match(out.stdout, /spends tokens\. Add --yes/);
  assert.ok(!fs.existsSync(path.join(box.configDir, 'bench.json')));
});

test('--show says what is not measured, then shows each kind under its own heading', () => {
  const box = sandbox();
  const show = () => node(box, [SCRIPT, '--show']).stdout;
  assert.match(show(), /Measured\n {2}not measured yet[\s\S]*Estimated\n {2}nothing recorded yet/);
  const arm = { ok: true, input: 10, output: 20, cacheWrite: 30, cacheRead: 40, turns: 3, seconds: 9.5, cost: null };
  fs.mkdirSync(box.configDir, { recursive: true });
  fs.writeFileSync(path.join(box.configDir, 'bench.json'), JSON.stringify([{ date: '2026-01-01', model: 'haiku', without: arm, with: { ...arm, output: 15 } }]));
  const shrink = path.join(box.env.XDG_CONFIG_HOME, 'bandana', 'band', 'shrink');
  fs.mkdirSync(shrink, { recursive: true });
  fs.writeFileSync(path.join(shrink, 's1.json'), '{"tokens":500,"calls":2}');
  assert.match(show(), /output tokens\s+20\s+15[\s\S]*list cost \(\$\)\s+n\/a\s+n\/a[\s\S]*One pair is not proof[\s\S]*Estimated\n {2}output filter: ~500 tokens/);
});

test('a result is read as numbers, and a missing figure stays empty', () => {
  const run = parseRun(JSON.stringify({ type: 'result', is_error: false, total_cost_usd: 0.01, num_turns: 4, usage: { input_tokens: 5 } }));
  assert.deepStrictEqual(run, { ok: true, input: 5, output: null, cacheWrite: null, cacheRead: null, turns: 4, cost: 0.01 });
});
