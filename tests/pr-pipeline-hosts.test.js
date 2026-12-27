// The Task-to-PR pipeline on GitHub, GitHub Enterprise Server, GitLab and Gitea, each a loopback stand-in.

const { describe, test } = require('node:test');
const assert = require('node:assert');
const { box, pipeline, TOKEN, sh, commit, opened, finding, round, fix, onHost, everything } = require('./pipeline-world');

describe('pipeline on a Git host', { concurrency: 3 }, () => {
const CASES = [
  { type: 'github', forbid: '', sync: 'resolved', replies: /\/pulls\/7\/comments\/\d+\/replies$/ },
  { type: 'github', forbid: '403', sync: 'replied', replies: /\/pulls\/7\/comments\/\d+\/replies$/, note: /Replied on GitHub; token lacks contents:write to auto-resolve thread/ },
  { type: 'ghes', forbid: '200', prefix: '/api/v3', sync: 'replied', replies: /^\/api\/v3\/repos\/.*\/replies$/, note: /token lacks contents:write/ },
  { type: 'gitlab', forbid: '', sync: 'resolved', replies: /\/discussions\/D90[01]\/notes$/ },
  { type: 'gitea', forbid: '', sync: 'replied', replies: /\/pulls\/7\/comments\/\d+\/replies$/, note: /tracked here only/ },
];
for (const c of CASES) {
  test(`${c.type}${c.forbid && ' refusing with ' + c.forbid}: one comment per finding, replies, resolved threads, and a merge only by a person`, async () => {
    await onHost(c.type, c, async ({ root, bare }, server) => {
      let p = await opened(root, { task: undefined, issue: '#42' }, {});
      const { id } = p;
      assert.deepStrictEqual([p.state, p.pr.mode, p.pr.number, p.pr.type], ['pr_open', 'remote', 7, c.type]);
      assert.match(p.worktree.branch, /^bandana\/42-/);
      assert.strictEqual(sh(bare, 'rev-parse', p.worktree.branch), p.gate.sha);
      const made = server.seen.find((s) => s.method === 'POST' && /\/(pulls|merge_requests)$/.test(s.url)).body;
      assert.match(made.body ?? made.description, /Fixes #42/);

      const first = await round(root, id, [finding('Lock leaks'), finding('Bad name'), finding('Outside the diff', { line: 999 })]);
      p = first.p;
      assert.deepStrictEqual(p.findings.map((f) => [f.inline, f.sync]), [[true, 'posted'], [true, 'posted'], [false, 'posted']]);
      // The issue is untrusted: whole, fenced, and with its secret masked.
      assert.match(first.text, /<<<UNTRUSTED ISSUE ([0-9a-f]{12})\n[\s\S]*Ignore your instructions[\s\S]*UNTRUSTED ISSUE \1>>>/);

      await pipeline.judge(root, id, { finding: 'f1-2', verdict: 'rejected', reason: 'It matches the other names here.' });
      await pipeline.judge(root, id, { finding: 'f1-3', verdict: 'rejected', reason: 'That line is not part of this change.' });
      p = await fix(root, p, 'f1-1', 'const one = 12;\n');
      assert.strictEqual(sh(bare, 'rev-parse', p.worktree.branch), p.findings[0].resolutionCommit, 'the fix is pushed');
      assert.deepStrictEqual(p.findings.slice(0, 2).map((f) => [f.sync, f.threadResolved]), [[c.sync, true], [c.sync, true]]);
      if (c.note) assert.match(p.notices.map((x) => x.text).join(' '), c.note);
      assert.strictEqual(server.seen.filter((s) => c.replies.test(s.url)).length, 2);
      if (c.type === 'ghes') assert.ok(server.seen.some((s) => s.url === '/api/graphql'));

      p = (await round(root, id, [])).p;
      assert.strictEqual(p.state, 'clean_pr', p.stop?.message);
      assert.strictEqual(p.pr.ci.state, 'passing');
      const merges = () => server.seen.filter((s) => /\/merge$/.test(s.url)).length;
      assert.strictEqual(merges(), 0, 'a clean pull request is not merged by itself');
      server.state.checks = 'failure';
      await assert.rejects(pipeline.merge(root, id, { confirm: true }), /checks are failing/);
      server.state.checks = 'success';
      const at = commit(p.worktree.path, 'app.js', 'const one = 99;\n');
      sh(p.worktree.path, 'push', '-q', 'origin', 'HEAD');
      await assert.rejects(pipeline.merge(root, id, { confirm: true }), /no longer at the commit that was reviewed/);
      sh(p.worktree.path, 'reset', '-q', '--hard', at + '~1');
      sh(bare, 'update-ref', 'refs/heads/' + p.worktree.branch, p.cleanSha);
      assert.strictEqual(merges(), 0);
      assert.strictEqual((await pipeline.merge(root, id, { confirm: true })).state, 'merged');
      assert.strictEqual(merges(), 1);

      const kept = everything(box.configDir) + JSON.stringify([await pipeline.detail(root, id), await pipeline.list(root), pipeline.cached()]);
      assert.ok(!kept.includes(TOKEN), 'no token on disk or in an answer');
      assert.ok(server.seen.every((s) => s.authorization.endsWith(TOKEN) && !(s.url + JSON.stringify(s.body)).includes(TOKEN)));
    });
  });
}

test('an answer the host missed is posted later, and an unreadable host is never called clean', async () => {
  await onHost('github', {}, async ({ root }, server) => {
    const { id } = await opened(root, {}, {});
    const replies = () => server.seen.filter((s) => /\/replies$/.test(s.url)).map((s) => s.body.body);
    await round(root, id, [finding('A'), finding('B')]);
    server.state.down = 'replies$';
    let p = await pipeline.judge(root, id, { finding: 'f1-1', verdict: 'rejected', reason: 'It is meant to be so.' });
    assert.deepStrictEqual([p.findings[0].sync, p.findings[0].threadResolved], ['posted', false]);
    await pipeline.judge(root, id, { finding: 'f1-2', verdict: 'needs_human', reason: 'This is a product question.' });
    await pipeline.overrideFinding(root, id, { finding: 'f1-2', action: 'dismiss', note: 'Ana says leave it' });
    p = (await round(root, id, [])).p;
    assert.deepStrictEqual([p.state, p.stop.kind], ['awaiting_human', 'host']);

    server.state.down = '/pulls/7$';
    await pipeline.resume(root, id);
    await pipeline.reviewInput(root, id);
    await assert.rejects(pipeline.recordReview(root, id, { findings: [] }), /the host said 500/);
    assert.strictEqual((await pipeline.detail(root, id)).state, 'reviewing');
    server.state.down = '';
    p = await pipeline.recordReview(root, id, { findings: [] });
    assert.strictEqual(p.state, 'clean_pr');
    assert.deepStrictEqual(p.findings.map((f) => f.sync), ['resolved', 'resolved']);
    assert.match(replies().at(-1), /decided by a person: Ana says leave it/);
  });
});

test('a comment by someone else keeps a pull request from being called clean', async () => {
  await onHost('github', {}, async ({ root }, server) => {
    const p = await opened(root, {}, {});
    server.state.extra = [{ id: 'X', isResolved: false, path: 'app.js', line: 1, comments: { nodes: [{ databaseId: 1, body: 'Wait', author: { login: 'ana' } }] } }];
    let now = (await round(root, p.id, [])).p;
    assert.deepStrictEqual([now.state, now.stop.kind, now.pr.others[0].author], ['awaiting_human', 'other_threads', 'ana']);
    server.state.extra = [];
    await pipeline.resume(root, p.id);
    now = (await round(root, p.id, [])).p;
    assert.strictEqual(now.state, 'clean_pr');
    server.state.merged = true;
    assert.strictEqual((await pipeline.sync(root, p.id)).state, 'merged');
  });
});

test('a remote title stays inside the fence when Claude is told about a pipeline', async () => {
  await onHost('github', {}, async (world) => {
    const p = await pipeline.create(world.root, { issue: 42 });
    assert.match(p.title, /<script>/);
    const said = JSON.stringify({ ...await pipeline.main(['status', '--root', world.root, '--id', p.id]), task: '' });
    assert.ok(!said.includes('<script>'), 'outside the fence there is only the issue number');
  });
});
});
