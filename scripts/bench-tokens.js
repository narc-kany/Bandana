#!/usr/bin/env node
// bandana — paired benchmark: one small task without Bandana and the same task with it.
//
//   node scripts/bench-tokens.js --yes [--model haiku]   spends tokens; never run by tests or CI
//   node scripts/bench-tokens.js --show                  free: what has been measured and estimated
//
// Both arms skip user settings (so an installed Bandana stays out of the first) and MCP servers, and
// differ only in --plugin-dir. Not --bare, which would also change the system prompt and skip hooks.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { getConfigDir, writeFileAtomic } = require('../hooks/bandana-config');

const REPO = path.join(__dirname, '..');
const TASK = 'The test in cart.test.js fails. Fix the bug in cart.js, then run `node --test` to check.';
const FILES = {
  'cart.js': "// Price of a cart: items are { price, qty }.\nfunction total(items, taxRate) {\n  let sum = 0;\n  for (const item of items) sum += item.price;\n  return Math.round(sum * (1 + taxRate) * 100) / 100;\n}\n\nmodule.exports = { total };\n",
  'cart.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\nconst { total } = require('./cart');\n\ntest('counts quantity', () => {\n  assert.strictEqual(total([{ price: 2, qty: 3 }, { price: 1, qty: 1 }], 0.1), 7.7);\n});\n",
};
const FIELDS = [['input', 'input tokens'], ['output', 'output tokens'], ['cacheWrite', 'cache write'], ['cacheRead', 'cache read'],
  ['turns', 'turns'], ['seconds', 'wall time (s)'], ['cost', 'list cost ($)']];

const resultsFile = () => path.join(getConfigDir(), 'bench.json');
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };

// One `claude -p --output-format json` answer as numbers; a figure it did not report stays null.
function parseRun(stdout) {
  const parsed = JSON.parse(stdout);
  const out = Array.isArray(parsed) ? parsed.find((m) => m.type === 'result') : parsed;
  const usage = (out && out.usage) || {};
  const num = (v) => (typeof v === 'number' ? v : null);
  return {
    ok: Boolean(out) && !out.is_error,
    input: num(usage.input_tokens), output: num(usage.output_tokens),
    cacheWrite: num(usage.cache_creation_input_tokens), cacheRead: num(usage.cache_read_input_tokens),
    turns: num(out && out.num_turns), cost: num(out && out.total_cost_usd),
  };
}

// Shrink's own running totals, one file per session: an estimate, never a comparison.
function estimated() {
  const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bandana', 'band', 'shrink');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch (e) { return null; }
  const all = names.map((n) => readJson(path.join(dir, n), null)).filter(Boolean);
  const sum = (key) => all.reduce((n, s) => n + (Number(s[key]) || 0), 0);
  return all.length ? { sessions: all.length, calls: sum('calls'), tokens: sum('tokens') } : null;
}

const table = (run) => [
  '  ' + 'figure'.padEnd(16) + 'without'.padStart(12) + 'with bandana'.padStart(14),
  ...FIELDS.map(([key, label]) => '  ' + label.padEnd(16) + String(run.without[key] ?? 'n/a').padStart(12) + String(run.with[key] ?? 'n/a').padStart(14)),
].join('\n');

function report() {
  const runs = readJson(resultsFile(), []);
  const last = Array.isArray(runs) && runs[runs.length - 1];
  const shrink = estimated();
  return [
    'Measured',
    last ? '  ' + last.date + ' · model ' + last.model + ' · ' + runs.length + ' pair(s) on file; latest:\n' + table(last) +
      (last.without.ok && last.with.ok ? '' : '\n  A run ended in an error: do not compare these figures.') +
      '\n  One pair is not proof: runs of the same task vary.'
      : '  not measured yet (node scripts/bench-tokens.js --yes spends tokens to measure)',
    'Estimated',
    shrink ? '  output filter: ~' + shrink.tokens + ' tokens kept out of context, ' + shrink.calls + ' calls in ' + shrink.sessions + ' session(s) (characters / 4)'
      : '  nothing recorded yet',
  ].join('\n');
}

function runArm(model, plugin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bandana-bench-'));
  try {
    for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(dir, name), text);
    const args = ['-p', '--output-format', 'json', '--model', model, '--setting-sources', 'project,local', '--strict-mcp-config',
      '--permission-mode', 'acceptEdits', '--allowedTools', '"Read,Edit,Grep,Glob,Bash(node --test:*)"'];
    if (plugin) args.push('--plugin-dir', '"' + REPO + '"');
    const start = Date.now();
    // A shell, because `claude` is a .cmd shim on Windows; every argument here is fixed or checked, and the task goes on stdin.
    const run = spawnSync(['claude', ...args].join(' '), {
      cwd: dir, input: TASK, encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024,
      shell: true, env: { ...process.env, BANDANA_QUIET_STARTUP: '1' },
    });
    if (!run.stdout) throw new Error('claude gave no answer: ' + String(run.stderr || run.error).slice(0, 300));
    return { ...parseRun(run.stdout), seconds: Math.round((Date.now() - start) / 100) / 10 };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { estimated, parseRun, report };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--show')) process.stdout.write(report() + '\n');
  else if (!args.includes('--yes')) {
    process.stdout.write('This runs Claude twice on a small task and spends tokens. Add --yes to go ahead, or --show to see saved figures.\n');
    process.exitCode = 1;
  } else {
    const at = args.indexOf('--model');
    const model = at >= 0 && /^[\w.-]+$/.test(args[at + 1] || '') ? args[at + 1] : 'haiku';
    const run = { date: new Date().toISOString().slice(0, 10), model, without: runArm(model, false), with: runArm(model, true) };
    const runs = readJson(resultsFile(), []);
    writeFileAtomic(resultsFile(), JSON.stringify([...(Array.isArray(runs) ? runs : []), run].slice(-20), null, 1));
    process.stdout.write(report() + '\n');
  }
}
