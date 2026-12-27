// The Task-to-PR pipeline on this machine only: approval, worktrees, the gate, the loop and the command line.
// Its hosts are in pr-pipeline-hosts.test.js, which runs beside this file.

const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { box, slash, pipeline, HOOKS, TOKEN, STRIPE, PLAN, sh, write, commit, stateFile, project, planned, started, opened, finding, round, fix, everything } = require('./pipeline-world');

describe('pipeline on this machine', { concurrency: 3 }, () => {
test('nothing in the repository changes before a person approves this exact plan', async () => {
  const { root } = project();
  const before = sh(root, 'for-each-ref') + sh(root, 'status', '--porcelain');
  const draft = await pipeline.create(root, { task: 'Fix lock retry' });
  assert.strictEqual(draft.state, 'draft');
  const steps = { createWorktree: {}, preGate: {}, openPr: { local: true }, reviewInput: {}, recordReview: { findings: [] }, judge: { finding: 'f1-1', verdict: 'fixed' }, merge: { confirm: true } };
  const p = await pipeline.savePlan(root, draft.id, PLAN);
  assert.strictEqual(p.state, 'awaiting_go');
  for (const [name, input] of Object.entries(steps)) await assert.rejects(pipeline[name](root, p.id, input), (e) => e.status === 409, name);
  await assert.rejects(pipeline.createWorktree(root, p.id), (e) => e.extra.needsGo === true);
  await assert.rejects(pipeline.approve(root, p.id, { planHash: 'a'.repeat(64) }), /plan changed/);
  await assert.rejects(pipeline.approve(root, p.id, { planHash: p.planHash, via: 'chat' }), /words the person used/);

  // A plan edited after the go needs a new one, also when the file itself was changed.
  await pipeline.approve(root, p.id, { planHash: p.planHash });
  const again = await pipeline.savePlan(root, p.id, { ...PLAN, goal: 'Something else' });
  assert.strictEqual(again.goApprovedAt, null);
  await assert.rejects(pipeline.createWorktree(root, p.id), /nobody has said go/);
  await pipeline.approve(root, p.id, { planHash: again.planHash });
  const stored = JSON.parse(fs.readFileSync(stateFile(p), 'utf8'));
  stored.plan.testCommand = 'node evil.js';
  fs.writeFileSync(stateFile(p), JSON.stringify(stored));
  await assert.rejects(pipeline.createWorktree(root, p.id), /plan changed after it was approved/);
  assert.strictEqual(sh(root, 'for-each-ref') + sh(root, 'status', '--porcelain'), before);
  assert.ok(!fs.existsSync(path.join(root, '.claude')));
});

test('bad input is refused: ids, limits, plan paths, test commands and review answers', async () => {
  const { root } = project({ remote: false });
  for (const bad of [{ maxRounds: 0 }, { maxRounds: 11 }, { maxRounds: 1.5 }, { maxBudgetUsd: 0 }, { maxBudgetUsd: 'x' }, { maxTokens: 5 }, { severityFloor: 'low' }, { severityFloor: 'toString' }, { base: '--force' }, { base: 'nowhere' }, { issue: '3/../x' }, { task: ' ' }]) {
    await assert.rejects(pipeline.create(root, { task: 'x', ...bad }), (e) => e.status >= 400, JSON.stringify(bad));
  }
  const p = await pipeline.create(root, { task: 'x', maxRounds: 10, maxBudgetUsd: '0.5', severityFloor: 'all' });
  assert.deepStrictEqual(p.limits, { maxRounds: 10, maxBudgetUsd: 0.5, maxTokens: null, severityFloor: 'all' });
  for (const id of ['../x', 'pl-x', '', null]) await assert.rejects(pipeline.detail(root, id), /not a pipeline id/);
  for (const files of [[], ['../x'], ['/etc/passwd'], ['C:\\x'], ['a/../../b']]) await assert.rejects(pipeline.savePlan(root, p.id, { ...PLAN, files }), undefined, JSON.stringify(files));
  for (const testCommand of ['npm test && calc', 'a | b', 'echo $HOME', 'x > y', 'run `id`', '"open']) await assert.rejects(pipeline.savePlan(root, p.id, { ...PLAN, testCommand }), /without a shell/, testCommand);
  await assert.rejects(pipeline.savePlan(root, p.id, { ...PLAN, testCommand: '' }), /no test command/);
  assert.deepStrictEqual(pipeline.argv('node --test "a b.js" \'c d\''), ['node', '--test', 'a b.js', 'c d']);

  assert.deepStrictEqual(pipeline.parseReview('No issues.'), []);
  assert.deepStrictEqual(pipeline.parseReview('Here it is:\n```json\n[]\n```'), []);
  assert.strictEqual(pipeline.parseReview('Found [1] thing:\n[{"severity":"high"}]').length, 1);
  assert.deepStrictEqual(pipeline.parseReview('a.js:4: 🔴 bug: it breaks. Fix it.')[0], { severity: 'high', file: 'a.js', line: 4, title: 'it breaks', detail: 'it breaks. Fix it.' });
  assert.strictEqual(pipeline.parseReview('a.js:4: 🔴 bug: defaults to [] and drops rows. Fix it.')[0].title, 'defaults to [] and drops rows');
  const cut = '[{"severity":"high","file":"a.js","detail":"returns [] when';
  for (const bad of ['', 'Looks good to me!', 'I could not read the file, so I can\'t say []', '[broken', cut, cut + '\n[]', '🔴 something is wrong']) assert.throws(() => pipeline.parseReview(bad), /no review/, bad);
});

test('two pipelines work side by side, and a worktree with unsaved work is not removed unasked', async () => {
  const { root } = project();
  write(root, '.gitignore', 'local.cfg\n.env\nkeyed.cfg\n');
  write(root, '.worktreeinclude', 'local.cfg\n.env\nkeyed.cfg\nloose.txt\n');
  commit(root, 'app.js', 'const one = 1;\n// two\n', 'ignore');
  sh(root, 'push', '-q');
  write(root, 'local.cfg', 'port=1\n');
  write(root, '.env', 'A=1\n');
  write(root, 'keyed.cfg', 'key = ' + STRIPE + '\n');
  const plans = [await planned(root), await planned(root)];
  for (const p of plans) await pipeline.approve(root, p.id, { planHash: p.planHash });
  const [a, b] = await Promise.all(plans.map((p) => pipeline.createWorktree(root, p.id)));
  assert.notStrictEqual(a.worktree.path, b.worktree.path);
  assert.deepStrictEqual([a, b].map((p) => p.worktree.branch).sort(), ['bandana/fix-lock-retry', 'bandana/fix-lock-retry-2']);
  assert.ok(slash(a.worktree.path).includes('/.claude/worktrees/bandana-fix-lock-retry'));
  assert.strictEqual(sh(root, 'status', '--porcelain'), '', 'the worktrees stay out of git status');
  assert.strictEqual(sh(root, 'branch', '--show-current'), 'main');
  assert.ok(a.worktree.checkpoint);
  assert.match(fs.readFileSync(path.join(a.worktree.path, 'local.cfg'), 'utf8'), /port/);
  assert.ok(!fs.existsSync(path.join(a.worktree.path, '.env')) && !fs.existsSync(path.join(a.worktree.path, 'keyed.cfg')), 'credentials are not copied');
  assert.match(a.worktree.warnings.join(' '), /hold credentials: .*\.env/);

  commit(a.worktree.path, 'app.js', 'const a = 1;\n');
  commit(b.worktree.path, 'lib/b.js', 'b\n');
  await Promise.all([a, b].map((p) => pipeline.preGate(root, p.id)));
  assert.ok(!fs.existsSync(path.join(a.worktree.path, 'lib')));
  assert.doesNotMatch(fs.readFileSync(path.join(b.worktree.path, 'app.js'), 'utf8'), /const a/);
  assert.strictEqual((await pipeline.list(root)).total, 2);
  // Found from inside a worktree as well.
  assert.strictEqual((await pipeline.detail(a.worktree.path, b.id)).id, b.id);

  write(a.worktree.path, 'draft.txt', 'not saved\n');
  await assert.rejects(pipeline.cleanupWorktree(root, a.id), /abort it first/);
  await assert.rejects(pipeline.abort(root, a.id, {}), /confirm/);
  const mid = JSON.parse(fs.readFileSync(stateFile(a), 'utf8'));
  fs.writeFileSync(stateFile(a), JSON.stringify({ ...mid, busy: { step: 'open-pr', at: Date.now(), pid: process.pid, mark: 'x' } }));
  await assert.rejects(pipeline.abort(root, a.id, { confirm: true }), /open-pr is still running/);
  fs.writeFileSync(stateFile(a), JSON.stringify(mid));
  await pipeline.abort(root, a.id, { confirm: true });
  await assert.rejects(pipeline.cleanupWorktree(root, a.id), (e) => {
    assert.strictEqual(e.extra.needsConfirm, 'cleanup');
    assert.deepStrictEqual(e.extra.files, ['draft.txt']);
    assert.match(e.extra.commits[0], /change app\.js/);
    return true;
  });
  assert.ok(fs.existsSync(path.join(a.worktree.path, 'draft.txt')));
  const gone = await pipeline.cleanupWorktree(root, a.id, { confirm: true });
  assert.ok(gone.worktree.removedAt && !fs.existsSync(a.worktree.path));
  assert.ok(sh(root, 'rev-parse', a.worktree.branch), 'the branch and its commits stay');
  assert.ok(fs.existsSync(b.worktree.path));
});

test('the gate stops failing tests, secrets and uncommitted work, and flags files outside the plan', async () => {
  const { root } = project();
  const p = await started(root);
  const dir = p.worktree.path;
  const gate = async (input) => { const x = await pipeline.preGate(root, p.id, input); return { ...x.gate, state: x.state }; };
  let g = await gate();
  assert.match(g.problems.join(' '), /no commit/);

  commit(dir, 'app.js', 'BROKEN\n');
  g = await gate();
  assert.deepStrictEqual([g.passed, g.tests.status, g.tests.exitCode, g.state], [false, 'failed', 1, 'implementing']);
  await assert.rejects(pipeline.openPr(root, p.id, { local: true }), (e) => e.status === 409);

  write(dir, 'app.js', 'const one = 2;\n');
  g = await gate();
  assert.deepStrictEqual([g.passed, g.tests.status], [false, 'skipped'], 'uncommitted work is not what a reviewer would see');

  commit(dir, 'notes/extra.md', 'TODO: more\n');
  g = await gate();
  assert.deepStrictEqual([g.passed, g.state, g.scope.unexpected, g.stats.debt], [true, 'pre_review_gate', ['notes/extra.md'], 1]);

  for (const secret of [STRIPE, TOKEN]) {
    const clean = sh(dir, 'rev-parse', 'HEAD');
    const sha = commit(dir, 'app.js', 'const key = "' + secret + '";\n');
    g = await gate();
    assert.deepStrictEqual([g.passed, g.secrets.status, g.secrets.soft[0].path, g.state], [false, 'check', 'app.js', 'implementing']);
    await assert.rejects(pipeline.openPr(root, p.id, { local: true }), (e) => e.status === 409);
    // Taken out in a later commit, it is still in what a push would send.
    commit(dir, 'app.js', 'const one = 2;\n');
    assert.strictEqual((await gate()).passed, false);
    assert.strictEqual((await gate({ override: sha })).passed, false, 'a confirm counts for one commit only');
    sh(dir, 'reset', '-q', '--hard', clean);
  }
  commit(dir, '.env', 'A=1\n');
  g = await gate({ override: sh(dir, 'rev-parse', 'HEAD') });
  assert.deepStrictEqual([g.passed, g.secrets.status], [false, 'blocked'], 'a credential file has no override');
  const stored = everything(box.configDir);
  for (const secret of [STRIPE, TOKEN]) assert.ok(!stored.includes(secret));
});

test('a test command that hangs is ended with its children', async () => {
  const { root } = project({ remote: false });
  write(root, 'hang.js', 'require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "inherit" });\n');
  const ran = await pipeline.runTests({ testCommand: 'node hang.js' }, root, 1500);
  assert.strictEqual(ran.status, 'timed_out');
  assert.ok(ran.durationMs < 20000);
  assert.strictEqual((await pipeline.runTests({ testCommand: 'no-such-program-x' }, root)).status, 'failed');
});

test('npm test runs without a shell, and paths of this machine leave no trace', async () => {
  const { root } = project({ remote: false });
  write(root, 'package.json', JSON.stringify({ scripts: { test: 'node check.js' } }));
  assert.strictEqual(pipeline.detectTests(root), 'npm test');
  assert.strictEqual((await pipeline.runTests({ testCommand: 'npm test' }, root)).status, 'passed');
  write(root, 'app.js', 'BROKEN\n');
  assert.strictEqual((await pipeline.runTests({ testCommand: 'npm test' }, root)).status, 'failed');
  write(root, 'app.js', 'const one = 1;\n');
  sh(root, 'checkout', '-q', '--', 'app.js');

  write(root, 'check.js', "if (require('fs').readFileSync('app.js', 'utf8').includes('LITTER')) require('fs').writeFileSync('left.txt', ''); else throw new Error('at ' + __filename);\n");
  fs.rmSync(path.join(root, 'package.json'));
  commit(root, 'app.js', 'const one = 3;\n');
  let p = await started(root);
  commit(p.worktree.path, 'app.js', 'const one = 4;\n');
  p = await pipeline.preGate(root, p.id);
  assert.match(p.gate.tests.tail, /check\.js/);
  const shown = JSON.stringify(await pipeline.detail(root, p.id));
  for (const dir of [root, slash(root), JSON.stringify(root).slice(1, -1)]) assert.ok(!shown.toLowerCase().includes(dir.toLowerCase()), shown);
  commit(p.worktree.path, 'app.js', 'LITTER\n');
  assert.match((await pipeline.preGate(root, p.id)).gate.problems.join(' '), /leave files behind.*left\.txt/);
});

test('local loop: two findings, one fixed and one rejected, then a fresh reviewer sees the ledger and no chat', async () => {
  const { root, bare } = project();
  let p = await opened(root);
  const { id } = p;
  assert.strictEqual(p.pr.mode, 'local');
  const first = await round(root, id, [finding('Lock is never released'), finding('Name is unclear', { severity: 'medium', line: 2, file: path.join(p.worktree.path, 'app.js'), detail: 'See ' + p.worktree.path }), finding('Nit', { severity: 'low' })]);
  p = first.p;
  assert.strictEqual(p.state, 'judging');
  assert.deepStrictEqual(p.findings.map((f) => f.status), ['open', 'open', 'rejected'], 'below the floor is answered at once');
  assert.match(first.review.prompt, new RegExp(id));
  assert.deepStrictEqual([p.findings[1].file, p.findings[1].detail], ['app.js', 'See .']);

  await assert.rejects(pipeline.judge(root, id, { finding: 'f1-1', verdict: 'fixed', commit: p.rounds[0].sha }), /made on this branch after the review/);
  await assert.rejects(pipeline.judge(root, id, { finding: 'f1-2', verdict: 'rejected', reason: 'no' }), /concrete reason/);
  await pipeline.judge(root, id, { finding: 'f1-2', verdict: 'rejected', reason: 'The name follows the module next to it.' });
  const sha = commit(p.worktree.path, 'app.js', 'const one = 12;\n');
  await assert.rejects(pipeline.judge(root, id, { finding: 'f1-1', verdict: 'fixed', commit: sha }), /run pre-gate first/);
  await pipeline.preGate(root, id);
  p = await pipeline.judge(root, id, { finding: 'f1-1', verdict: 'fixed', commit: sha, reply: 'CHAT-MARKER-9' });
  assert.strictEqual(p.state, 'pre_review_gate');
  assert.strictEqual(p.findings[0].resolutionCommit, sha);

  const second = await round(root, id, []);
  assert.match(second.text, /Name is unclear/);
  assert.match(second.text, /The name follows the module next to it\./);
  assert.match(second.text, /\+const one = 12;/);
  assert.match(second.text, /never start another subagent/);
  assert.doesNotMatch(second.text, /CHAT-MARKER-9|Lock is never released/, 'only the four parts reach a reviewer');
  p = second.p;
  assert.strictEqual(p.state, 'clean_pr');
  assert.strictEqual(p.rounds.length, 2);
  assert.ok(!fs.existsSync(second.review.file));

  // Clean is where it stops: nothing was merged or pushed, and no command merges.
  assert.strictEqual(sh(root, 'log', '-1', '--format=%s', 'main'), 'first');
  assert.strictEqual(sh(bare, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main');
  await assert.rejects(pipeline.merge(root, id, {}), /confirm/);
  await assert.rejects(pipeline.merge(root, id, { confirm: true }), /merge .* yourself/);
  await assert.rejects(pipeline.main(['merge', '--root', root, '--id', id]), /commands:/);
  sh(root, 'merge', '-q', '--ff-only', p.worktree.branch);
  assert.strictEqual((await pipeline.sync(root, id)).state, 'merged');
});

test('a person can reopen a rejected finding, and the reviewer is told', async () => {
  const { root } = project({ remote: false });
  let p = await opened(root);
  await round(root, p.id, [finding('Lock is never released')]);
  await pipeline.judge(root, p.id, { finding: 'f1-1', verdict: 'rejected', reason: 'The process ends right after.' });
  p = (await round(root, p.id, [])).p;
  assert.strictEqual(p.state, 'clean_pr');
  p = await pipeline.overrideFinding(root, p.id, { finding: 'f1-1', note: 'Please fix it' });
  assert.deepStrictEqual([p.state, p.findings[0].status, p.ledger[0].overriddenByHuman], ['judging', 'open', true]);
  await assert.rejects(pipeline.judge(root, p.id, { finding: 'f1-1', verdict: 'rejected', reason: 'I still think it is fine.' }), /person reopened/);
  await fix(root, p, 'f1-1', 'const one = 13;\n');
  const next = await round(root, p.id, []);
  assert.match(next.text, /"overriddenByHuman": true/);
  assert.strictEqual(next.p.state, 'clean_pr');
});

test('the loop hands over to a person: rounds, budget, a repeated finding, an undone fix, an open question', async () => {
  const { root } = project({ remote: false });
  let p = await opened(root, { maxRounds: 1 });
  p = (await round(root, p.id, [finding('A')])).p;
  assert.deepStrictEqual([p.state, p.stop.kind], ['awaiting_human', 'round_cap']);
  assert.match(p.stop.message, /After round 1, 1 finding\(s\) still open/);
  await assert.rejects(pipeline.reviewInput(root, p.id), (e) => e.status === 409);
  await assert.rejects(pipeline.resume(root, p.id, {}), /allow more rounds/);
  assert.strictEqual((await pipeline.resume(root, p.id, { maxRounds: 3 })).state, 'judging');

  p = await opened(root, { maxBudgetUsd: 1 });
  p = (await round(root, p.id, [finding('A')], { usd: 0.99 })).p;
  assert.strictEqual(p.state, 'judging', 'just below the limit');
  await fix(root, p, 'f1-1', 'const one = 14;\n');
  p = (await round(root, p.id, [finding('B')], { usd: 0.01, tokens: 500 })).p;
  assert.deepStrictEqual([p.state, p.stop.kind, p.spend.tokens], ['awaiting_human', 'budget', 500]);

  p = await opened(root);
  p = (await round(root, p.id, [finding('The lock leaks!')])).p;
  await fix(root, p, 'f1-1', 'const one = 15;\n');
  p = (await round(root, p.id, [finding('the lock leaks')])).p;
  assert.deepStrictEqual([p.state, p.stop.kind], ['awaiting_human', 'oscillation']);
  p = await pipeline.resume(root, p.id);
  assert.strictEqual(p.state, 'judging');

  p = await opened(root);
  p = (await round(root, p.id, [finding('A')])).p;
  await fix(root, p, 'f1-1', 'const one = 16;\n');
  p = (await round(root, p.id, [finding('B')])).p;
  await fix(root, p, 'f2-1', 'const one = 11;\n');
  p = (await round(root, p.id, [finding('C')])).p;
  assert.deepStrictEqual([p.state, p.stop.kind], ['awaiting_human', 'oscillation']);
  assert.match(p.stop.message, /undid an earlier one/);

  p = await opened(root);
  p = (await round(root, p.id, [finding('A'), finding('B')])).p;
  p = await pipeline.judge(root, p.id, { finding: 'f1-1', verdict: 'needs_human', reason: 'This changes the public API.' });
  assert.deepStrictEqual([p.state, p.stop.kind], ['awaiting_human', 'needs_human']);
  await assert.rejects(pipeline.judge(root, p.id, { finding: 'f1-2', verdict: 'rejected', reason: 'A long enough reason.' }), (e) => e.status === 409);
  await assert.rejects(pipeline.resume(root, p.id), /wait for you/);
  p = await pipeline.overrideFinding(root, p.id, { finding: 'f1-1', action: 'dismiss', note: 'Leave it' });
  assert.deepStrictEqual([p.state, p.findings[0].status], ['judging', 'rejected']);
});

test('the command line takes JSON on stdin, answers in JSON and has no merge', async () => {
  const { root } = project({ remote: false });
  const cli = (args, input) => {
    const ran = spawnSync(process.execPath, [path.join(HOOKS, 'bandana-pr-pipeline.js'), ...args, '--root', root, ...(input ? ['--stdin'] : [])], { encoding: 'utf8', input: input ? JSON.stringify(input) : '', env: box.env });
    return { code: ran.status, ...JSON.parse(ran.stdout) };
  };
  const made = cli(['init'], { task: 'Fix "quotes" & $HOME; rm -rf /' });
  assert.deepStrictEqual([made.ok, made.state, made.task], [true, 'draft', 'Fix "quotes" & $HOME; rm -rf /']);
  const plan = cli(['save-plan', '--id', made.id], PLAN);
  assert.match(plan.next, /Only a person can say go/);
  assert.strictEqual(cli(['approve', '--id', made.id, '--plan-hash', plan.planHash]).ok, false);
  assert.strictEqual(cli(['create-worktree', '--id', made.id]).needsGo, true);
  assert.strictEqual(cli(['approve', '--id', made.id], { planHash: plan.planHash, said: 'go' }).approved, true);
  const tree = cli(['create-worktree', '--id', made.id]);
  assert.strictEqual(tree.state, 'worktree_ready');
  assert.deepStrictEqual([cli(['nonsense']).code, cli(['status', '--id', '../x']).code], [1, 1]);
  assert.strictEqual(cli(['list']).total, 1);
});

test('the address of the strip opens on the project it names, else on the newest pipeline', async () => {
  const [a, b] = [project({ remote: false }), project({ remote: false })];
  const first = await planned(a.root), second = await planned(b.root);
  const file = path.join(process.env.XDG_CONFIG_HOME, 'bandana', 'band', 'pr-pipeline-open.json');
  const ask = (root, at) => fs.writeFileSync(file, JSON.stringify({ root, at }));
  ask(a.root, Date.now());
  assert.strictEqual(pipeline.onShow().hash, first.projectHash);
  ask(b.root.replace(/\\/g, '/'), Date.now());
  assert.strictEqual(pipeline.onShow().hash, second.projectHash);
  // An old request, a folder without a pipeline and a broken file name nothing.
  for (const text of [JSON.stringify({ root: a.root, at: Date.now() - 6 * 60e3 }), JSON.stringify({ root: path.dirname(a.root), at: Date.now() }), 'null', '{']) {
    fs.writeFileSync(file, text);
    assert.notStrictEqual(pipeline.onShow(), null, text);
  }
  fs.rmSync(file);
});
});
