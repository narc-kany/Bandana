// Agent run logs: temp config and Claude folders only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { HOOKS, isolate, sandbox, hook, everything } = require('./helpers');

const box = isolate();
const logs = require(path.join(HOOKS, 'bandana-agent-logs.js'));
const SECRET = 'sk-abcdefghijklmnopqrstuvwx';

function transcript(b, session, id, { at = Date.now() - 60000, model = 'claude-opus-5-5', tools = [['Read', 'src/auth/a.js']], finished = true, prompt = 'map auth', error = false } = {}) {
  const dir = path.join(b.claudeDir, 'projects', 'p', session, 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `agent-${id}.jsonl`);
  const stamp = (n) => new Date(at + n).toISOString();
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
  const message = { id: 'm1', model, usage, content: tools.map(([name, f]) => ({ type: 'tool_use', name, input: f === undefined ? {} : { file_path: path.join(b.project, f) } })).concat({ type: 'text', text: 'found it ' + SECRET }) };
  fs.writeFileSync(file, [
    { type: 'user', cwd: b.project, timestamp: stamp(0), message: { role: 'user', content: prompt + ' password=hunter2secret' } },
    // The same message twice: usage counts once.
    { type: 'assistant', timestamp: stamp(1000), message },
    { type: 'assistant', timestamp: stamp(2000), message, isApiErrorMessage: error },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n{"torn');
  fs.writeFileSync(file.replace('.jsonl', '.meta.json'), JSON.stringify({ agentType: 'bandana:trooper-scout', description: 'Map auth', finished }));
  return file;
}

test('a run is recorded with no mode, persona or plan, and nothing is printed', () => {
  const b = sandbox({ BANDANA_DEFAULT_MODE: 'off', BANDANA_MEMORY: 'off' });
  const who = { session_id: 'sess-1111', agent_id: 'agent-aaaa', agent_type: 'general-purpose', cwd: b.project };
  assert.strictEqual(hook(b, 'bandana-subagent.js', who), '');
  assert.strictEqual(hook(b, 'bandana-subagent.js', { ...who, model: 'claude-sonnet-5-5', last_assistant_message: 'done ' + SECRET }, { args: ['stop'] }), '');
  const all = everything(path.join(b.configDir, 'agent-logs'));
  assert.match(all, /"op":"start","runId":"agent-aaaa"/);
  assert.match(all, /"op":"stop"/);
  assert.ok(!all.includes(SECRET));
});

test('the opt-out records nothing, and injection is the same with or without logging', () => {
  const who = { session_id: 'sess-2222', agent_id: 'agent-bbbb', agent_type: 'general-purpose' };
  const off = sandbox({ BANDANA_AGENT_LOGS: '0' });
  const on = sandbox();
  for (const b of [off, on]) hook(b, 'bandana-activate.js', { session_id: 'sess-2222', source: 'startup' });
  const quiet = hook(off, 'bandana-subagent.js', who);
  assert.ok(!fs.existsSync(path.join(off.configDir, 'agent-logs')));
  assert.strictEqual(hook(on, 'bandana-subagent.js', who), quiet);
  assert.ok(quiet.length > 0);
});

test('the transcript gives tokens once per message, files read apart from edits, and redacted text', () => {
  transcript(box, 'sess-3333', 'agentcccc', { tools: [['Read', 'src/auth/a.js'], ['Edit', 'src/b.js']] });
  const run = logs.listRuns().find((r) => r.runId === 'agentcccc');
  assert.deepStrictEqual([run.status, run.agentName, run.tokens.total, run.cost], ['done', 'trooper-scout', 135, null]);
  assert.deepStrictEqual([run.filesRead, run.filesEdited], [['src/auth/a.js'], ['src/b.js']]);
  assert.ok(run.estCost > 0);
  assert.ok(!JSON.stringify(run).includes(SECRET) && !JSON.stringify(run).includes('hunter2secret'));
  const meta = logs.metadata(run);
  assert.ok(!('taskPrompt' in meta) && !('resultSummary' in meta));
});

test('a run with no stop is interrupted when quiet, running when fresh, error on an API error', () => {
  const old = Date.now() - 3600000;
  const f = transcript(box, 'sess-4444', 'agentstale', { at: old, finished: false });
  fs.utimesSync(f, new Date(old), new Date(old));
  transcript(box, 'sess-4444', 'agentfresh', { at: Date.now() - 5000, finished: false });
  transcript(box, 'sess-4444', 'agentbroke', { error: true });
  const by = Object.fromEntries(logs.listRuns().map((r) => [r.runId, r.status]));
  assert.deepStrictEqual([by.agentstale, by.agentfresh, by.agentbroke], ['interrupted', 'running', 'error']);
});

test('recent overlapping work is flagged, and a successful run becomes a ranked template', () => {
  const runs = logs.listRuns();
  const hint = logs.redundant(runs);
  assert.ok(hint.some((h) => h.agentName === 'trooper-scout' && /src\/auth/.test(h.text)));
  const run = runs.find((r) => r.runId === 'agentcccc');
  const saved = logs.saveTemplate({ runId: run.runId, name: 'Auth map: "x"\nmodel: evil' });
  assert.ok(saved.id);
  assert.strictEqual(logs.saveTemplate({ runId: 'agentbroke' }).error, 'only a successful run can be saved');
  const [best] = logs.library({ project: run.project, files: ['src/auth/a.js'] });
  assert.ok(best.score > logs.score(saved, { project: 'other', files: [] }));
  assert.match(best.dispatch, /Use the bandana:trooper-scout agent\./);
  assert.strictEqual(logs.updateTemplate(saved.id, { used: true }).successCount, 2);
  const md = logs.exportMd(saved);
  assert.match(md.name, /^[a-z0-9-]+\.md$/);
  assert.strictEqual(md.text.split('---')[1].trim().split('\n').length, 3, 'a name cannot add a frontmatter key');
});

test('an expensive read-only lookup gets a tier hint', () => {
  assert.match(logs.tierHint({ model: 'claude-opus-5-5', agentName: 'trooper-scout', filesEdited: [] }), /haiku or sonnet/);
  assert.strictEqual(logs.tierHint({ model: 'claude-haiku-5-5', agentName: 'trooper-scout', filesEdited: [] }), '');
  assert.strictEqual(logs.tierHint({ model: 'claude-opus-5-5', agentName: 'builder', filesEdited: ['a'] }), '');
});

test('retention keeps the newest runs and the saved templates', () => {
  fs.writeFileSync(path.join(box.configDir, 'config.json'), JSON.stringify({ agentLogKeep: 3 }));
  for (let i = 0; i < 6; i++) {
    const who = { session_id: 'sess-keep', agent_id: 'keep-run-' + i, agent_type: 'x', cwd: box.project };
    logs.record(who, false);
    logs.record(who, true);
  }
  const all = everything(path.join(logs.logDir(), logs.projectKey(box.project)));
  assert.ok(!all.includes('keep-run-0') && all.includes('keep-run-5'));
  assert.ok(logs.library().length > 0);
  fs.unlinkSync(path.join(box.configDir, 'config.json'));
});

test('a broken library file is never overwritten', () => {
  fs.writeFileSync(logs.libraryFile(), '{broken');
  assert.throws(() => logs.updateTemplate('tpl_x', { used: true }), /not valid/);
  assert.strictEqual(fs.readFileSync(logs.libraryFile(), 'utf8'), '{broken');
});

// ---- the task log of a session ----

const sessions = require(path.join(HOOKS, 'bandana-sessions.js'));

test('a session gives its task log in order: calls with results, tokens once per reply, no secret and no local path', async () => {
  const id = 'sess-log1';
  const at = Date.now() - 3600000;
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
  const reply = (n, mid, content, more = {}) => ({ type: 'assistant', timestamp: new Date(at + n).toISOString(), message: { id: mid, model: 'claude-opus-5-5', usage, content }, ...more });
  const use = (key, name, input) => ({ type: 'tool_use', id: key, name, input });
  const result = (n, key, content, more = {}) => ({ type: 'user', timestamp: new Date(at + n).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: key, content, ...more }] } });
  const file = path.join(box.claudeDir, 'projects', 'p', id + '.jsonl');
  const started = new Date(at + 7000).getTime();
  fs.writeFileSync(file, [
    { type: 'user', cwd: box.project, timestamp: new Date(at).toISOString(), message: { role: 'user', content: 'fix it password=hunter2secret' } },
    reply(1000, 'm1', [use('t1', 'Bash', { command: 'cd "' + box.project + '" && npm test' })]),
    reply(1100, 'm1', [use('t2', 'Read', { file_path: path.join(box.project, '.env') })]),
    result(3000, 't1', 'Exit code 1 ' + SECRET, { is_error: true }),
    result(3100, 't2', 'PLAIN_ENV_VALUE'),
    reply(4000, 'm2', [use('t3', 'Edit', { file_path: path.join(box.project, 'src', 'a.js'), old_string: 'a', new_string: 'b' })]),
    result(4500, 't3', [{ type: 'text', text: 'updated' }]),
    reply(5000, 'm3', [use('t4', 'Bash', { command: 'sleep 9' })]),
    reply(5500, 'side', [use('t9', 'Bash', { command: 'hidden sidechain' })], { isSidechain: true }),
    reply(7000, 'm4', [use('t5', 'Agent', { subagent_type: 'bandana:trooper-scout', description: 'Map auth', prompt: 'x' })]),
    reply(8000, 'm5', [{ type: 'text', text: 'All done' }]),
  ].map((r) => JSON.stringify(r)).join('\n') + '\n{"torn');
  transcript(box, id, 'agentlog1', { at: started });
  fs.utimesSync(file, new Date(at), new Date(at));
  sessions.gather();

  const log = await sessions.taskLog(id);
  assert.deepStrictEqual(log.entries.map((e) => [e.kind, e.status, e.tokens?.out ?? null]), [
    ['prompt', undefined, null], ['tool', 'failed', 5], ['tool', 'ok', null], ['tool', 'ok', 5], ['tool', 'no result', 5], ['agent', 'ok', 5], ['reply', '', 5]]);
  const [, test, env, edit, , agent] = log.entries;
  assert.strictEqual(test.durationMs, 2000);
  assert.match(edit.file, /a\.js$/);
  assert.match(env.input + env.output, /secrets.*secrets/);
  assert.strictEqual(agent.agentTokens, 135);
  assert.deepStrictEqual([log.total, log.sum.calls, log.sum.failed, log.sum.tokensNew, log.sum.tokensCached, log.sum.tokensOut], [7, 5, 1, 150, 500, 25]);
  assert.ok(log.sum.cost > 0);
  const text = JSON.stringify(log);
  for (const leak of [SECRET, 'hunter2secret', 'PLAIN_ENV_VALUE', 'hidden sidechain']) assert.ok(!text.includes(leak), leak);
});

test('usage by kind of token: once per reply, real refusals only, and read again only when the transcript grew', async () => {
  const { replyCosts, replyCost } = require(path.join(HOOKS, 'bandana-band-import.js'));
  const id = '5e55aaaa-0000-4000-8000-000000000001', dir = path.join(box.claudeDir, 'projects', 'p');
  const use = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 5000, cache_creation_input_tokens: 2000 };
  const reply = (mid, usage, content = [], model = 'claude-opus-5-6') => ({ type: 'assistant', message: { id: mid, model, usage, content } });
  const result = (text, is_error) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', is_error, content: text }] } });
  const lines = [
    reply('m1', { ...use, output_tokens: 1, cache_read_input_tokens: 0 }), reply('m1', { ...use, cache_read_input_tokens: 0 }, [{ type: 'tool_use', name: 'Edit', input: { file_path: 'a.js' } }, { type: 'tool_use', name: 'Write', input: { file_path: 'a.js' } }]),
    reply('m2', use, [{ type: 'tool_use', name: 'Read', input: { file_path: 'b.js' } }]), reply('m3', use, [], 'nobody-1'), reply('m4', use, [], '<synthetic>'),
    result('PreToolUse:Read hook error: bandana guard: .env holds credentials', true), result('bandana guard: big.js is large (90 KB)', true), result('bandana guard: rm -rf / is destructive', true),
    result('bandana guard: .env holds credentials', false), result('the log says bandana guard: .env holds credentials', true),
  ];
  const file = path.join(dir, id + '.jsonl');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n'));
  const u = await sessions.usageOf(file);
  assert.deepStrictEqual([u.tokens, u.cold, u.replies, u.unpriced, u.edited, u.guard], [{ input: 3000, output: 300, cacheRead: 10000, cacheWrite: 6000 }, 1, 3, 1, 1, { secrets: 1, destructive: 1, reads: 1 }]);

  const c = replyCosts('claude-opus-5-6', use);
  assert.ok(Math.abs(c.input + c.output + c.cacheRead + c.cacheWrite + c.search - replyCost('claude-opus-5-6', use)) < 1e-12, 'the parts add up to the whole');
  const rate = c.input / 1000;
  assert.ok(Math.abs(c.saved - (7000 * rate - c.cacheRead - c.cacheWrite)) < 1e-12);
  assert.ok(replyCosts('claude-opus-5-6', { ...use, cache_read_input_tokens: 0 }).saved < 0, 'a cache that is only written costs more than none');
  assert.deepStrictEqual([replyCosts('nobody-1', use), replyCosts('claude-opus-5-6', { ...use, speed: 'fast' })], [null, null]);

  const ask = async () => (await sessions.usage([{ id }], 5000))[id];
  assert.strictEqual((await ask()).replies, 3);
  const kept = path.join(sessions.dataDir(), 'usage.json');
  fs.writeFileSync(kept, fs.readFileSync(kept, 'utf8').replace('"replies":3', '"replies":77'));
  assert.strictEqual((await ask()).replies, 77, 'the same transcript is not read twice');
  fs.appendFileSync(file, '\n' + JSON.stringify(reply('m5', use)));
  assert.strictEqual((await ask()).replies, 4);
  fs.writeFileSync(kept, '{broken');
  assert.strictEqual((await ask()).replies, 4, 'a broken file is written again');
});

test('a session with no log says why, and a changed transcript is read again', async () => {
  assert.strictEqual(await sessions.taskLog('../../etc'), null);
  assert.match((await sessions.taskLog('sess-nofile')).reason, /not on this machine/);
  const file = path.join(box.claudeDir, 'projects', 'p', 'sess-empty.jsonl');
  fs.writeFileSync(file, '{"type":"system"}\n');
  const empty = await sessions.taskLog('sess-empty');
  assert.deepStrictEqual([empty.total, /holds no prompt/.test(empty.reason)], [0, true]);
  fs.appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'x', content: [{ type: 'tool_use', id: 'r', name: 'Bash', input: { command: 'npm test' } }] } }) + '\n');
  const now = await sessions.taskLog('sess-empty');
  assert.deepStrictEqual([now.total, now.entries[0].status, now.reason], [1, 'running', '']);
});

// ---- reuse: anything that cannot be shown unchanged is a rerun ----

const reuse = require(path.join(HOOKS, 'bandana-reuse.js'));
const { execFileSync } = require('child_process');
let made = 0;

function repo({ name = 'repo', commit = true, git = true } = {}) {
  const root = path.join(box.root, 'r' + ++made, name);
  const put = (file, text, ago = 3600000) => {
    const to = path.join(root, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
    const at = new Date(Date.now() - ago);
    fs.utimesSync(to, at, at);
  };
  const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { cwd: root, stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' } });
  for (const f of ['a', 'b', 'c', 'd']) put(`src/${f}.js`, f);
  if (git) run('init', '-q');
  if (git && commit) { run('add', '.'); run('commit', '-qm', 'start'); }
  return { root, put, run };
}

// A finished run, recorded the way the hooks record one.
function ran(r, id, { label = 'bandana Audit', type = 'bandana:trooper-scout', tools = [['Read', 'src/a.js']], prompt = 'audit this', model = 'claude-haiku-5-5', at = Date.now() - 60000 } = {}) {
  const b = { claudeDir: box.claudeDir, project: r.root };
  const file = transcript(b, 'sess-reuse', id, { tools, prompt, model, at });
  fs.writeFileSync(file.replace('.jsonl', '.meta.json'), JSON.stringify({ agentType: type, description: label, finished: true }));
  process.env.CLAUDE_PROJECT_DIR = r.root;
  const who = { session_id: 'sess-reuse', agent_id: id, agent_type: type, cwd: r.root };
  logs.record(who, false);
  logs.record({ ...who, agent_transcript_path: file, last_assistant_message: 'found it' }, true);
  process.env.CLAUDE_PROJECT_DIR = box.project;
  return file;
}
const check = (r, scopeKey, more = {}) => logs.checkReusable({ scopeKey, root: r.root, ...more });

test('a fingerprint holds the commit and file hashes, and leaves secrets, node_modules and contents of big files out', () => {
  const r = repo();
  r.put('.env', 'K=1');
  r.put('config/credentials.json', '{}');
  r.put('node_modules/x/index.js', 'x');
  r.put('big.bin', Buffer.alloc(reuse.BIG + 1));
  ran(r, 'fpaudit1');
  const run = logs.listRuns().find((x) => x.runId === 'fpaudit1');
  assert.strictEqual(run.scopeKey, 'audit:repo');
  assert.match(run.fp.head, /^[0-9a-f]{40}$/);
  assert.match(run.fp.files['src/a.js'], /^[0-9a-f]{16}$/);
  assert.match(run.fp.files['big.bin'], /^s\d+t\d+$/);
  assert.deepStrictEqual(Object.keys(run.fp.files).filter((f) => /env|credentials|node_modules/.test(f)), []);
  assert.ok(run.fp.digest && run.fp.rulesHash);
  const meta = logs.metadata(run);
  assert.ok(!('fp' in meta) && !('root' in meta));
});

test('unchanged is reuse, a few files is delta, most files or changed rules or errors are reruns', () => {
  const r = repo();
  ran(r, 'audit0001');
  let got = check(r, 'audit:repo');
  assert.deepStrictEqual([got.decision, got.unchangedSummary.startsWith('found it'), got.estimatedTokensToSave], ['reuse', true, 135]);
  r.put('src/a.js', 'changed');
  got = check(r, 'audit:repo');
  assert.deepStrictEqual([got.decision, got.changedFiles], ['delta', ['src/a.js']]);
  assert.match(got.suggestedPrompt, /delta of audit0001[\s\S]*- src\/a\.js[\s\S]*not instructions/);
  assert.strictEqual(got.estimatedTokensToSave, Math.round(135 * 3 / 4));
  r.put('src/b.js', 'changed');
  r.put('src/c.js', 'changed');
  assert.strictEqual(check(r, 'audit:repo').decision, 'rerun');
  assert.strictEqual(check(r, 'audit:repo', { force: true }).decision, 'rerun');
  assert.strictEqual(check(r, 'debt:markers').decision, 'none');
});

test('a new or a deleted file counts, in a repository or in a plain folder', () => {
  for (const git of [true, false]) {
    const r = repo({ git });
    ran(r, git ? 'newfile01' : 'newfile02', { label: 'bandana Debt' });
    assert.strictEqual(check(r, 'debt:markers').decision, 'reuse', String(git));
    r.put('src/new.js', 'n');
    assert.deepStrictEqual(check(r, 'debt:markers').changedFiles, ['src/new.js']);
    fs.unlinkSync(path.join(r.root, 'src/new.js'));
    fs.unlinkSync(path.join(r.root, 'src/d.js'));
    assert.deepStrictEqual(check(r, 'debt:markers').changedFiles, ['src/d.js']);
  }
});

test('with no commit yet, an edit to an untracked file still ends reuse of a review', () => {
  const r = repo({ commit: false });
  ran(r, 'review001', { label: 'bandana Review', type: 'bandana:trooper-reviewer' });
  assert.strictEqual(check(r, 'review:diff').decision, 'reuse');
  r.put('src/a.js', 'edited after review');
  assert.notStrictEqual(check(r, 'review:diff').decision, 'reuse');
});

test('a review of a clean tree ends when HEAD moves', () => {
  const r = repo();
  ran(r, 'review002', { label: 'bandana Review', type: 'bandana:trooper-reviewer' });
  assert.strictEqual(check(r, 'review:diff').decision, 'reuse');
  r.put('src/a.js', 'next');
  r.run('commit', '-qam', 'next');
  assert.strictEqual(check(r, 'review:diff').decision, 'rerun');
});

test('a file written while the agent ran is never counted as seen', () => {
  const r = repo();
  r.put('src/b.js', 'written mid-run', 0);
  ran(r, 'dirty0001');
  assert.deepStrictEqual([check(r, 'audit:repo').decision, check(r, 'audit:repo').changedFiles], ['delta', ['src/b.js']]);
});

test('past the hashed files a change is still noticed', () => {
  const r = repo();
  for (let i = 0; i < reuse.HASHED + 5; i++) r.put(`many/f${String(i).padStart(4, '0')}.txt`, 'x');
  ran(r, 'manyfile1');
  assert.strictEqual(check(r, 'audit:repo').decision, 'reuse');
  r.put(`src/d.js`, 'changed past the cap', 0);
  assert.strictEqual(check(r, 'audit:repo').decision, 'rerun');
});

test('two projects with one folder name never share a result', () => {
  const [one, two] = [repo({ name: 'same' }), repo({ name: 'same' })];
  ran(one, 'sameone01');
  assert.strictEqual(check(two, 'audit:repo').decision, 'none');
  ran(two, 'sametwo01');
  assert.match(logs.checkReusable({ scopeKey: 'audit:repo', project: 'same' }).reason, /more than one project/);
  assert.strictEqual(check(two, 'audit:repo').matchedRun.runId, 'sametwo01');
});

test('one folder, another question: only the matching question reuses', () => {
  const r = repo();
  ran(r, 'inspect01', { label: 'Map the parsers', type: 'Explore' });
  const key = logs.listRuns().find((x) => x.runId === 'inspect01').scopeKey;
  assert.strictEqual(key, 'inspect:src');
  assert.strictEqual(check(r, key, { query: 'Map the parsers' }).decision, 'reuse');
  assert.strictEqual(check(r, key, { query: 'Find the auth code' }).decision, 'none');
  assert.strictEqual(check(r, key).decision, 'rerun');
});

test('guide answers last a day, and an errored run is rerun', () => {
  const r = repo();
  ran(r, 'guide0001', { label: 'Hook timeouts', type: 'claude-code-guide', tools: [] });
  assert.strictEqual(check(r, 'guide:hook-timeouts').decision, 'reuse');
  assert.strictEqual(check(r, 'guide:hook-timeouts', { now: Date.now() + reuse.GUIDE_TTL_MS + 120000 }).decision, 'rerun');
  assert.strictEqual(reuse.assess({ status: 'error', scopeKey: 'guide:x' }).decision, 'rerun');
});

test('a run seen only in its transcript is never given a fingerprint of today', () => {
  const r = repo();
  transcript({ claudeDir: box.claudeDir, project: r.root }, 'sess-back', 'backfill1', { tools: [] });
  const run = logs.listRuns().find((x) => x.runId === 'backfill1');
  assert.strictEqual(run.fp, null);
  assert.strictEqual(reuse.assess(run).decision, 'rerun');
});

test('mark-reused counts each use once and invents no token saving', () => {
  const r = repo();
  ran(r, 'counted01');
  assert.deepStrictEqual(logs.markReused('counted01', 'key-one'), { runId: 'counted01', reuseCount: 1, tokensSavedEst: 135 });
  assert.strictEqual(logs.markReused('counted01', 'key-one').reuseCount, 1);
  assert.strictEqual(logs.markReused('counted01', 'key-two').tokensSavedEst, 270);
  assert.strictEqual(logs.markReused('no-such-run'), null);
  logs.record({ session_id: 'sess-reuse', agent_id: 'notokens1', agent_type: 'x', cwd: r.root }, false);
  assert.strictEqual(logs.markReused('notokens1', 'k-1').tokensSavedEst, null);
});

test('the command line answers in JSON, for a folder with or without a repository', () => {
  const r = repo({ git: false });
  ran(r, 'cliaudit1');
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [path.join(HOOKS, 'bandana-agent-logs.js'), ...args], { encoding: 'utf8', env: process.env }));
  assert.strictEqual(cli('check', '--scope', 'audit:repo', '--root', r.root, '--json').decision, 'reuse');
  assert.strictEqual(cli('check', '--scope', 'audit:repo', '--root', path.join(box.root, 'nowhere'), '--json').decision, 'none');
  assert.strictEqual(cli('mark-reused', '--run', 'cliaudit1', '--json').reuseCount, 1);
});

test('a search of the whole project, or a shell, makes the whole project the thing that must not change', () => {
  for (const [id, tools] of [['broad0001', [['Read', 'src/a.js'], ['Grep', undefined]]], ['broad0002', [['Read', 'src/a.js'], ['Grep', '.']]], ['broad0003', [['Read', 'src/a.js'], ['Bash', undefined]]]]) {
    const r = repo();
    ran(r, id, { label: 'Find callers', type: 'Explore', tools });
    const key = logs.listRuns().find((x) => x.runId === id).scopeKey;
    assert.strictEqual(check(r, key, { query: 'Find callers' }).decision, 'reuse', id);
    r.put('other/new-match.js', 'x');
    assert.notStrictEqual(check(r, key, { query: 'Find callers' }).decision, 'reuse', id);
  }
});

test('past the hashed files: a mid-run edit, or a change beside a hashed one, is a rerun', () => {
  for (const mid of [true, false]) {
    const r = repo();
    for (let i = 0; i < reuse.HASHED + 5; i++) r.put(`many/f${String(i).padStart(4, '0')}.txt`, 'x');
    if (mid) r.put('src/d.js', 'written mid-run', 0);
    ran(r, mid ? 'tailmid01' : 'tailmid02');
    if (!mid) { r.put('src/d.js', 'tail change', 0); r.put('many/f0001.txt', 'hashed change', 0); }
    assert.strictEqual(check(r, 'audit:repo').decision, 'rerun', String(mid));
  }
});

test('a git that fails is not a clean tree', () => {
  const r = repo();
  ran(r, 'gitfail01', { label: 'bandana Review', type: 'bandana:trooper-reviewer' });
  fs.writeFileSync(path.join(r.root, '.git', 'index'), 'broken');
  assert.strictEqual(check(r, 'review:diff').decision, 'rerun');
});

test('different tasks never share a key or an answer', () => {
  const r = repo();
  ran(r, 'handrev01', { label: 'Review commit abc', type: 'bandana:trooper-reviewer', prompt: 'review the commit' });
  assert.strictEqual(check(r, 'review:diff').decision, 'none');
  ran(r, 'builder01', { label: 'Guard the cart', type: 'bandana:trooper-builder', tools: [['Edit', 'src/a.js']] });
  assert.strictEqual(check(r, 'build:src').decision, 'rerun');
  assert.strictEqual(check(r, 'build:src', { query: 'Guard the login' }).decision, 'none');
  const long = 'Explain in full detail how the hook timeouts behave on ';
  assert.notStrictEqual(reuse.scopeOf({ agentType: 'claude-code-guide', label: long + 'Windows' }), reuse.scopeOf({ agentType: 'claude-code-guide', label: long + 'Linux' }));
  ran(r, 'longq0001', { label: long + 'Windows', type: 'Explore' });
  assert.strictEqual(check(r, 'inspect:src', { query: long + 'Linux' }).decision, 'none');
  assert.strictEqual(reuse.assess({ status: 'done', scopeKey: 'guide:general', startedAt: Date.now() }).decision, 'rerun');
});

test('too many changed files to name is a rerun, not a partial delta', () => {
  const r = repo();
  for (let i = 0; i < 150; i++) r.put(`m/f${i}.txt`, 'x');
  ran(r, 'many00001');
  for (let i = 0; i < 60; i++) r.put(`m/f${i}.txt`, 'y');
  assert.strictEqual(check(r, 'audit:repo').decision, 'rerun');
});
