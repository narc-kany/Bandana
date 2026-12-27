// Compaction: what PreCompact asks the summary to keep, and what session start gives back after it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { HOOKS, sandbox, node, hook } = require('./helpers');

const SESSION = 'sess-compact';

test('nothing to keep prints nothing', () => {
  const box = sandbox();
  assert.strictEqual(hook(box, 'bandana-precompact.js', { session_id: SESSION }), '');
});

test('the plan and last checkpoint are asked for, and come back within budget', () => {
  const box = sandbox({ BANDANA_QUIET_STARTUP: '1' });
  fs.writeFileSync(path.join(box.project, 'a.js'), 'x\n');
  node(box, [path.join(HOOKS, 'bandana-checkpoints.js'), 'create', '--session', SESSION, '--root', box.project, '--label', 'before refactor', '--no-screenshot']);
  node(box, [path.join(HOOKS, 'bandana-mem.js'), '--session', SESSION, '--project', box.project, 'plan', 'rewrite the parser ' + 'in small steps '.repeat(150)]);
  const kept = hook(box, 'bandana-precompact.js', { session_id: SESSION });
  assert.match(kept, /keep the current plan step[\s\S]*Last checkpoint: \S+ "before refactor"[\s\S]*rewrite the parser/);
  const resumed = hook(box, 'bandana-activate.js', { source: 'compact', session_id: SESSION, cwd: box.project });
  const block = resumed.slice(resumed.indexOf('Last checkpoint:')).split('\n\n')[0];
  assert.match(resumed, /Last checkpoint: [\s\S]*rewrite the parser/);
  assert.ok(block.length <= 1200, String(block.length));
  assert.ok(!hook(box, 'bandana-activate.js', { source: 'startup', session_id: SESSION, cwd: box.project }).includes('Last checkpoint:'));
});
