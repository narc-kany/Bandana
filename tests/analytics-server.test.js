// The loopback board server: temp config folders only, --no-open everywhere, and every server started here is stopped.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');
const { HOOKS, hook, isolate, node } = require('./helpers');

const box = isolate();
const server = require(path.join(HOOKS, 'bandana-analytics-server.js'));
const SCRIPT = path.join(HOOKS, 'bandana-analytics-server.js');
const SECRET = 'sk-abcdefghijklmnopqrstuvwx';
const HOSTILE = '</script><script>alert(1)</script>';

const data = server.dataDir();
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(path.join(data, 'demo.csv'), [
  'key,started,project,name,cost_usd,turns,agent_minutes,tokens_total,tokens_output,reuse_pct,reused,new,callers_open,tests,level,model',
  `a-1,2026-12-25 10:00,demo,"${HOSTILE} password=hunter2secret ${SECRET}",0.42,3,5,100,10,,0,0,0,not run,full,m`,
  'b-2,2026-12-24 09:00,demo,old,unpriced,1,1,10,1,,0,0,0,not run,import,x',
].join('\n') + '\n');
fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({
  persona: 'jev:noul', memory: 'on', backend: 'jsonl', goal: HOSTILE + ' ' + SECRET, webhookToken: 'whtok-state-123456', prompt: 'raw prompt text',
  depth: 1, tree: [{ depth: 0, status: 'active', title: HOSTILE }], nodes: [],
}));
fs.mkdirSync(box.configDir, { recursive: true });
fs.writeFileSync(path.join(box.configDir, 'config.json'), JSON.stringify({ webhookToken: 'whtok-config-987654' }));

const get = (port, route, { method = 'GET', host = `127.0.0.1:${port}` } = {}) => new Promise((done, fail) => {
  const req = http.request({ host: '127.0.0.1', port, path: route, method, headers: { host }, agent: false }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => done({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on('error', fail);
  req.end();
});
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const lock = () => JSON.parse(fs.readFileSync(server.lockFile(), 'utf8'));

test('the data folder is the band\'s ledger folder', () => {
  assert.strictEqual(data, path.join(box.env.XDG_CONFIG_HOME, 'bandana', 'band'));
});

test('serves the board, health and data on loopback, read-only, to its own host names', async (t) => {
  const running = await server.start();
  t.after(() => running.close());
  const { port } = running;
  assert.ok(port > 0);

  const page = await get(port, '/');
  assert.strictEqual(page.status, 200);
  assert.match(page.body, /id="tab-analytics"/);
  assert.strictEqual(page.headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(page.headers['cache-control'], 'no-store');
  assert.match(page.headers['content-security-policy'], /default-src 'none'; script-src 'sha256-/);

  const health = await get(port, '/health', { host: `localhost:${port}` });
  assert.deepStrictEqual(JSON.parse(health.body), { ok: true, app: 'bandana', pid: process.pid, version: 16 });

  const api = await get(port, '/api/data');
  assert.strictEqual(api.status, 200);
  const json = JSON.parse(api.body);
  assert.strictEqual(json.sessions.length, 2);
  assert.strictEqual(json.persona, 'jev:noul');
  assert.deepStrictEqual(json.flags, { unpricedSessions: 1, estimatedSessions: 1 });

  for (const body of [page.body, api.body]) {
    for (const secret of [SECRET, 'hunter2secret', 'whtok-state-123456', 'whtok-config-987654', 'raw prompt text']) {
      assert.ok(!body.includes(secret), 'leaked ' + secret);
    }
  }
  assert.ok(!page.body.includes(HOSTILE), 'a name or note closed the script block');
  assert.strictEqual(page.body.match(/<script>/g).length, 1);

  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) assert.strictEqual((await get(port, '/', { method })).status, 405, method);
  for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`]) {
    const refused = await get(port, '/api/data', { host });
    assert.strictEqual(refused.status, 403, host);
    assert.strictEqual(refused.headers['x-content-type-options'], 'nosniff');
  }
  assert.strictEqual((await get(port, '/nope')).status, 404);

  fs.appendFileSync(path.join(data, 'demo.csv'), 'c-3,2026-12-26 09:00,demo,new,0.10,1,1,10,1,,0,0,0,not run,full,m\n');
  assert.strictEqual(JSON.parse((await get(port, '/api/data')).body).sessions.length, 3, 'a reload reads the files again');
});

test('a second start reuses the first, close removes the lockfile, and a dead lockfile is replaced', async () => {
  const first = await server.start();
  assert.deepStrictEqual(await server.start(), { port: first.port, reused: true });
  first.close();
  assert.ok(!fs.existsSync(server.lockFile()));

  fs.writeFileSync(server.lockFile(), JSON.stringify({ pid: 999999999, port: first.port }));
  const next = await server.start();
  assert.ok(!next.reused);
  assert.strictEqual(lock().pid, process.pid);
  next.close();
});

test('idle shutdown closes and unlocks', async () => {
  let idle = false;
  await server.start({ idleMs: 300, onIdle: () => { idle = true; } });
  await new Promise((done) => setTimeout(done, 900));
  assert.ok(idle);
  assert.ok(!fs.existsSync(server.lockFile()));
});

test('--background returns at once, leaves one detached server, and a second launch reuses it', async (t) => {
  const env = { BANDANA_ANALYTICS_IDLE_MS: '30000' };
  const launch = () => node(box, [SCRIPT, '--background', '--no-open', '--tab', 'analytics'], { env });
  t.after(() => { try { process.kill(lock().pid); } catch (e) { /* gone */ } });
  const started = Date.now();
  const first = launch();
  assert.strictEqual(first.status, 0, first.stderr);
  assert.match(first.stdout, /^http:\/\/127\.0\.0\.1:\d+\/#analytics\n$/);
  assert.ok(Date.now() - started < 10000, 'the launcher waited on the server');
  const { pid, port } = lock();
  assert.ok(alive(pid));
  assert.strictEqual(launch().stdout, first.stdout);
  assert.strictEqual(lock().pid, pid);
  assert.strictEqual((await get(port, '/health')).status, 200);
});

test('two launches at once both name the one server that stays', async (t) => {
  const stop = () => { try { process.kill(lock().pid); } catch (e) { /* gone */ } };
  t.after(stop);
  const launch = () => new Promise((done, fail) => {
    const child = spawn(process.execPath, [SCRIPT, '--background', '--no-open'], { env: { ...box.env, BANDANA_ANALYTICS_IDLE_MS: '30000' }, cwd: box.project });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', fail);
    child.on('close', () => done(out.trim()));
  });
  for (let round = 0; round < 5; round++) {
    stop();
    try { fs.unlinkSync(server.lockFile()); } catch (e) { /* none */ }
    const urls = await Promise.all([launch(), launch()]);
    await new Promise((done) => setTimeout(done, 500));
    const answers = await Promise.all(urls.map((url) => get(Number(new URL(url).port), '/health')));
    assert.strictEqual(JSON.parse(answers[0].body).pid, JSON.parse(answers[1].body).pid, 'round ' + round + ': ' + urls.join(' '));
  }
});

test('a foreground server exits after its idle time and removes its lockfile', () => {
  try { fs.unlinkSync(server.lockFile()); } catch (e) { /* none */ }
  const run = node(box, [SCRIPT, '--no-open'], { env: { BANDANA_ANALYTICS_IDLE_MS: '400' } });
  assert.strictEqual(run.status, 0, run.stderr);
  assert.match(run.stdout, /^http:\/\/127\.0\.0\.1:\d+\/\n$/);
  assert.ok(!fs.existsSync(server.lockFile()));
});

test('a bad tab, port or argument is refused before anything starts', () => {
  for (const args of [['--tab', 'x"&calc'], ['--tab'], ['--tab', 'A'], ['--port', '70000'], ['--port', 'x'], ['--nope']]) {
    assert.throws(() => server.parseArgs(args), /bad argument/, args.join(' '));
  }
  const run = node(box, [SCRIPT, '--no-open', '--tab', '../x']);
  assert.strictEqual(run.status, 1);
  assert.strictEqual(run.stdout, '');
});

test('only the loopback URL reaches the opener, as one argument', () => {
  const calls = [];
  const spawn = (command, args) => { calls.push([command, args]); return { on() {}, unref() {} }; };
  for (const url of ['http://evil.example/', 'http://127.0.0.1:80/#a&calc', 'http://127.0.0.1:80/?q=1', 'file:///etc/passwd', 'http://127.0.0.1.evil.example:80/']) {
    assert.strictEqual(server.openBrowser(url, spawn), false, url);
  }
  assert.strictEqual(calls.length, 0);
  const url = 'http://127.0.0.1:5000/#analytics';
  for (const platform of ['win32', 'darwin', 'linux']) assert.ok(server.openBrowser(url, spawn, platform));
  assert.ok(/rundll32\.exe$/.test(calls[0][0]));
  assert.deepStrictEqual(calls.map((c) => c[1]), [['url.dll,FileProtocolHandler', url], [url], [url]]);
  assert.deepStrictEqual(calls.slice(1).map((c) => c[0]), ['open', 'xdg-open']);
  assert.strictEqual(server.openBrowser(url, () => { throw new Error('headless'); }), false);
});

// ---- sessions and checkpoints ----

const call = (port, route, { method = 'GET', token, origin, host = `127.0.0.1:${port}`, body, type = 'application/json' } = {}) => new Promise((done, fail) => {
  const headers = { host };
  if (token !== undefined) headers['x-bandana-token'] = token;
  if (origin !== undefined) headers.origin = origin;
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  if (body !== undefined) Object.assign(headers, { 'content-type': type, 'content-length': Buffer.byteLength(text) });
  const req = http.request({ host: '127.0.0.1', port, path: route, method, headers, agent: false }, (res) => {
    let out = '';
    res.on('data', (d) => { out += d; });
    res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: out, json: () => JSON.parse(out) }));
  });
  req.on('error', fail);
  req.end(text);
});

const SESSION = 'aaaabbbb-1111-2222-3333-444455556666';
const OLD = 'ccccdddd-1111-2222-3333-444455556666';
const BOILER = 'Below is a conversation log from a Claude Code coding sessio';

function sessionFixture() {
  process.env.BANDANA_CHECKPOINT_SCREENSHOT = '0';
  const git = (...args) => execFileSync('git', args, { cwd: box.project, stdio: 'pipe' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(box.project, 'app.js'), 'const a = 1;\n');
  git('add', '.');
  git('commit', '-qm', 'start');

  const transcripts = path.join(box.claudeDir, 'projects', 'demo');
  fs.mkdirSync(transcripts, { recursive: true });
  const user = (text) => JSON.stringify({ type: 'user', timestamp: '2026-12-26T09:00:00Z', message: { content: text } });
  const transcript = path.join(transcripts, SESSION + '.jsonl');
  fs.writeFileSync(transcript, [
    user('Fix the <b>login</b> page ' + HOSTILE + ' with key ' + SECRET),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-26T09:01:00Z', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(box.project, 'app.js') } }] } }),
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(transcripts, OLD + '.jsonl'), JSON.stringify({ type: 'ai-title', aiTitle: 'Tidy the release notes' }) + '\n');
  fs.mkdirSync(path.join(data, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(data, 'sessions', SESSION + '.json'), JSON.stringify({
    session: SESSION, project: 'demo', root: box.project, startedAt: Date.parse('2026-12-26T09:00:00Z'), transcript,
  }));
  fs.writeFileSync(path.join(data, 'titles.csv'), [
    'key,started,project,name,cost_usd,turns,agent_minutes,tokens_total,tokens_output,reuse_pct,reused,new,callers_open,tests,level,model',
    `ccccdddd-1,2026-12-24 09:00,demo,${BOILER},0.10,1,1,10,1,,0,0,0,not run,full,m`,
    `eeeeffff-1,2026-12-23 09:00,demo,${BOILER},0.10,1,1,10,1,,0,0,0,not run,full,m`,
  ].join('\n') + '\n');

  const { getConfigDir } = require(path.join(HOOKS, 'bandana-config.js'));
  const tree = path.join(getConfigDir(), 'mem', 'sessions', 'p1');
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, SESSION + '.jsonl'), [
    { op: 'node', id: 's1', type: 'goal', label: 'Ship the login fix', created_at: 1, status: 'active' },
    { op: 'node', id: 's2', type: 'task', label: 'find the bug', created_at: 2, status: 'active' },
    { op: 'node', id: 's3', type: 'task', label: 'fix it', created_at: 3, status: 'open' },
    { op: 'update', id: 's2', set: { status: 'done' }, at: 4 },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
}

test('sessions and checkpoints over the API, and what it refuses', async (t) => {
  sessionFixture();
  const running = await server.start();
  t.after(() => running.close());
  const { port } = running;

  const page = await call(port, '/');
  const token = /window\.BANDANA_API_TOKEN="([0-9a-f]{48})"/.exec(page.body)[1];
  assert.match(page.headers['content-security-policy'], /connect-src 'self'/);
  assert.strictEqual(page.headers['cross-origin-resource-policy'], 'same-origin');
  const hashed = require('crypto').createHash('sha256').update(page.body.match(/<script>([\s\S]*?)<\/script>/)[1]).digest('base64');
  assert.ok(page.headers['content-security-policy'].includes(hashed), 'the token is inside the hashed script');
  const early = require('crypto').createHash('sha256').update(/<head>[\s\S]*?<script type="text\/javascript">([\s\S]*?)<\/script>/.exec(page.body)[1]).digest('base64');
  assert.match(page.headers['content-security-policy'], /script-src 'sha256-[^' ]+' 'sha256-[^' ]+';/, 'two scripts by hash and nothing else');
  assert.ok(page.headers['content-security-policy'].includes(early), 'the theme is set before the first paint');

  // The page as a file to keep: a download, and never the token.
  const file = await call(port, '/board.html');
  assert.strictEqual(file.status, 200);
  assert.match(file.headers['content-disposition'], /attachment; filename="bandana-board\.html"/);
  assert.ok(!file.body.includes(token) && !file.body.includes('BANDANA_API_TOKEN="'));
  assert.match(file.body, /id="copy-sum"/);

  const listed = await call(port, '/api/sessions');
  assert.strictEqual(listed.status, 200);
  assert.ok(!listed.body.includes('<script>') && !listed.body.includes(SECRET));
  const byId = new Map(listed.json().sessions.map((s) => [s.id, s]));
  assert.strictEqual(byId.get('ccccdddd').title, 'Tidy the release notes', 'the transcript title replaces boilerplate');
  assert.strictEqual(byId.get('eeeeffff').title, 'demo · eeeeffff');
  assert.deepStrictEqual(byId.get(SESSION).steps, { done: 1, total: 2 });
  assert.ok(byId.get(SESSION).live);
  assert.ok(!(await call(port, '/api/data')).body.includes(BOILER));
  const saved = fs.readFileSync(path.join(data, 'sessions.json'), 'utf8');
  assert.ok(!saved.includes('login'), 'prompts are not written to disk');

  const create = { sessionId: SESSION, label: 'before', screenshot: false };
  const origin = `http://127.0.0.1:${port}`;
  for (const [why, options, status] of [
    ['no token', { token: undefined }, 403],
    ['wrong token', { token: 'f'.repeat(48) }, 403],
    ['short token', { token: 'f' }, 403],
    ['foreign origin', { token, origin: 'http://evil.example' }, 403],
    ['null origin', { token, origin: 'null' }, 403],
    ['bad host', { token, host: 'evil.example' }, 403],
    ['not JSON', { token, type: 'text/plain' }, 400],
  ]) {
    const refused = await call(port, '/api/checkpoints', { method: 'POST', body: create, ...options });
    assert.strictEqual(refused.status, status, why);
  }
  assert.strictEqual((await call(port, '/api/checkpoints', { method: 'POST', token, body: { sessionId: SESSION, note: 'x'.repeat(20000) } })).status, 400);
  assert.strictEqual((await call(port, '/api/checkpoints', { method: 'POST', token, body: { sessionId: '../etc' } })).status, 400);
  assert.strictEqual((await call(port, '/api/checkpoints', { method: 'POST', token, body: { sessionId: 'nobody-here' } })).status, 409);
  assert.strictEqual((await call(port, '/api/checkpoints')).json().checkpoints.length, 0, 'nothing refused was made');

  const made = await call(port, '/api/checkpoints', { method: 'POST', token, origin, body: create });
  assert.strictEqual(made.status, 200, made.body);
  const { id } = made.json();
  fs.writeFileSync(path.join(box.project, 'app.js'), 'const a = 2;\nconst key = "' + SECRET + '";\n');
  fs.writeFileSync(path.join(box.project, 'extra.js'), 'extra\n');

  const list = (await call(port, '/api/checkpoints?sessionId=' + SESSION)).json().checkpoints;
  assert.deepStrictEqual([list.length, list[0].label, list[0].rootPath], [1, 'before', undefined]);
  const diff = await call(port, `/api/checkpoints/${id}/diff?target=working`);
  assert.deepStrictEqual(diff.json().files.map((f) => f.path).sort(), ['app.js', 'extra.js']);
  assert.ok(!diff.body.includes(SECRET));
  const patch = await call(port, `/api/checkpoints/${id}/patch`);
  assert.match(patch.headers['content-type'], /^text\/plain/);
  assert.match(patch.headers['content-disposition'], /attachment; filename="bandana-cp-/);
  assert.strictEqual(patch.headers['x-bandana-masked'], '1');
  assert.ok(!patch.body.includes(SECRET));
  assert.deepStrictEqual((await call(port, `/api/checkpoints/${id}/preview`)).json().remove, ['extra.js']);
  assert.strictEqual((await call(port, `/api/checkpoints/${id}/screenshot`)).status, 404);

  const engine = require(path.join(HOOKS, 'bandana-checkpoints.js'));
  const real = engine.listCheckpoints({ sessionId: SESSION })[0];
  assert.deepStrictEqual([list[0].id, list[0].sessionId, list[0].headSha], [id, SESSION, real.headSha]);
  const dir = engine.find(id).dir;
  fs.writeFileSync(path.join(dir, 'screenshot.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ ...meta, screenshot: { captured: true, file: 'screenshot.png' } }));
  const image = await call(port, `/api/checkpoints/${id}/screenshot`);
  assert.deepStrictEqual([image.status, image.headers['content-type'], image.headers['x-content-type-options']], [200, 'image/png', 'nosniff']);

  for (const bad of ['..%2f..%2fconfig', '%2e%2e', 'a.b.c.d', 'x'.repeat(65)]) {
    assert.strictEqual((await call(port, `/api/checkpoints/${bad}/screenshot`)).status, 400, bad);
  }
  assert.strictEqual((await call(port, `/api/checkpoints/${id}/diff?target=..%2fx`)).status, 400);
  assert.strictEqual((await call(port, '/api/checkpoints/cp-nothing-000000/diff')).status, 404);
  assert.strictEqual((await call(port, '/api/sessions?id=..%2fx')).status, 400);

  for (const [route, body, status] of [
    ['rollback', {}, 400], ['rollback', { confirm: 'true' }, 400], ['rollback', { confirm: 1 }, 400],
    ['restore-file', { path: 'app.js' }, 400], ['restore-file', { confirm: true, path: '../outside' }, 400],
    ['restore-file', { confirm: true, path: path.join(box.root, 'outside') }, 400], ['restore-file', { confirm: true, path: '.git/config' }, 400],
  ]) {
    assert.strictEqual((await call(port, `/api/checkpoints/${id}/${route}`, { method: 'POST', token, body })).status, status, JSON.stringify(body));
  }
  assert.strictEqual((await call(port, `/api/checkpoints/${id}/rollback`, { method: 'POST', body: { confirm: true } })).status, 403);
  assert.strictEqual((await call(port, `/api/checkpoints/${id}`, { method: 'DELETE' })).status, 403);
  assert.strictEqual((await call(port, `/api/checkpoints/${id}`, { method: 'PUT', token, body: {} })).status, 405);
  assert.ok(fs.existsSync(path.join(box.project, 'extra.js')), 'a refused request changed nothing');

  // A secret across the 120th character is masked before the cut.
  const long = 'x'.repeat(100) + ' ' + SECRET;
  const cut = await call(port, `/api/checkpoints/${id}`, { method: 'PATCH', token, body: { label: long } });
  assert.ok(!cut.json().label.includes('sk-abc'), cut.json().label);
  const flag = await call(port, `/api/checkpoints/${id}`, { method: 'PATCH', token, body: { label: '--background', pinned: false } });
  assert.deepStrictEqual([flag.json().label, flag.json().pinned], ['--background', false]);
  const patched = await call(port, `/api/checkpoints/${id}`, { method: 'PATCH', token, body: { label: 'kept', pinned: true } });
  assert.deepStrictEqual([patched.json().label, patched.json().pinned], ['kept', true]);

  const back = await call(port, `/api/checkpoints/${id}/rollback`, { method: 'POST', token, body: { confirm: true } });
  assert.strictEqual(back.status, 200, back.body);
  assert.deepStrictEqual([back.json().removed, back.json().skipped], [['extra.js'], []]);
  assert.match(fs.readFileSync(path.join(box.project, 'app.js'), 'utf8'), /^const a = 1;\r?\n$/);
  assert.ok(!fs.existsSync(path.join(box.project, 'extra.js')));

  const one = await call(port, `/api/checkpoints/${back.json().backup}/restore-file`, { method: 'POST', token, body: { confirm: true, path: 'extra.js' } });
  assert.strictEqual(one.status, 200, one.body);
  assert.ok(fs.existsSync(path.join(box.project, 'extra.js')));

  const detail = await call(port, '/api/sessions?id=' + SESSION);
  assert.ok(!detail.body.includes('<script>') && !detail.body.includes(SECRET));
  const kinds = detail.json().timeline.map((e) => e.kind);
  for (const extra of [{}, { token: 'wrong' }, { token, origin: 'http://evil.example' }]) assert.strictEqual((await call(port, '/api/sessions/log?id=' + SESSION, extra)).status, 403);
  assert.strictEqual((await call(port, '/api/sessions/log?id=..%2fx', { token })).status, 400);
  const log = await call(port, '/api/sessions/log?id=' + SESSION, { token });
  assert.ok(log.status === 200 && !log.body.includes('<script>') && !log.body.includes(SECRET), log.body);
  assert.deepStrictEqual(log.json().entries.map((e) => [e.kind, e.tool, e.file]), [['prompt', undefined, undefined], ['tool', 'Edit', 'app.js']]);
  assert.match((await call(port, '/api/sessions/log?id=eeeeffff', { token })).json().reason, /not on this machine/);
  for (const kind of ['start', 'prompt', 'plan', 'push', 'pop', 'checkpoint', 'rollback']) assert.ok(kinds.includes(kind), kind);
  assert.deepStrictEqual(detail.json().files, ['app.js']);
  assert.ok(detail.json().timeline.find((e) => e.kind === 'prompt').title.length <= 160);

  assert.strictEqual((await call(port, `/api/checkpoints/${id}`, { method: 'DELETE', token })).status, 200);
  assert.strictEqual((await call(port, `/api/checkpoints/${id}/diff`)).status, 404);
});

test('a session known only from its ledger row still shows its plan, loops and pasted prompts', async (t) => {
  const id = '99998888-1111-2222-3333-444455556666';
  const { getConfigDir } = require(path.join(HOOKS, 'bandana-config.js'));
  fs.appendFileSync(path.join(data, 'titles.csv'), '99998888-1,2026-12-22 09:00,demo,unrecorded,0.10,1,1,10,1,,0,0,0,not run,full,m\n');
  const log = path.join(getConfigDir(), 'groundhog');
  fs.mkdirSync(log, { recursive: true });
  const event = (type, target) => JSON.stringify({ timestamp: '2026-12-22T09:05:00Z', session_id: id, type, target });
  fs.writeFileSync(path.join(log, 'p.jsonl'), [event('retry-loop', 'npm test'), event('retry-loop', 'npm test'), event('dup-read', 'app.js')].join('\n') + '\n');
  const transcript = path.join(box.claudeDir, 'projects', 'demo', id + '.jsonl');
  const user = (content, extra) => JSON.stringify({ type: 'user', timestamp: '2026-12-22T09:00:00Z', message: { content }, ...extra });
  fs.writeFileSync(transcript, [
    user('<pasted_content id="a1">\nBuild the importer\n</pasted_content id="a1">'),
    user('<ide_opened_file>a.js</ide_opened_file>make <b>bold</b> work'),
    user('This session is being continued from a previous conversation.'),
    user('summary', { isCompactSummary: true }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-22T09:01:00Z', message: { content: [
      { type: 'tool_use', name: 'Agent', input: { subagent_type: 'bandana:trooper-scout', description: 'find callers ' + SECRET } },
      { type: 'tool_use', name: 'Agent', input: { subagent_type: 'Explore', description: 'not a trooper' } },
    ] } }),
  ].join('\n') + '\n');

  const running = await server.start();
  t.after(() => running.close());
  const found = (await call(running.port, '/api/sessions?id=' + id)).json();
  assert.strictEqual(found.loops, 1);
  assert.deepStrictEqual(found.timeline.filter((e) => e.kind === 'prompt').map((e) => e.title), ['Build the importer', 'make <b>bold</b> work']);
  assert.deepStrictEqual(found.timeline.filter((e) => e.kind === 'loop' || e.kind === 'waste').map((e) => e.kind), ['loop', 'waste']);
  const agents = found.timeline.filter((e) => e.kind === 'subagent').map((e) => e.title);
  assert.strictEqual(agents.length, 1);
  assert.ok(agents[0].startsWith('trooper-scout: find callers') && !agents[0].includes(SECRET));
});

test('the agent and invoice routes guard every change, refuse bad ids and download without the token', async (t) => {
  const running = await server.start();
  t.after(() => running.close());
  const { port } = running;
  const page = (await call(port, '/')).body;
  const token = /window\.BANDANA_API_TOKEN="([0-9a-f]{48})"/.exec(page)[1];
  assert.match(page, /id="tab-agents"/);
  assert.match(page, /id="tab-invoices"/);
  assert.strictEqual(page.match(/<script>/g).length, 1);
  new Function(/<script>([\s\S]*?)<\/script>/.exec(page)[1]);
  const saved = (await call(port, '/board.html')).body;
  assert.ok(!saved.includes(token) && !saved.includes('/api/invoices'), 'a saved copy cannot bill');

  const changes = [
    ['POST', '/api/agents/reusable'], ['PATCH', '/api/agents/reusable/tpl_abcd'], ['DELETE', '/api/agents/reusable/tpl_abcd'],
    ['POST', '/api/invoices/issuer'], ['POST', '/api/invoices/customers'], ['PATCH', '/api/invoices/customers/cus_abcd'], ['DELETE', '/api/invoices/customers/cus_abcd'],
    ['POST', '/api/invoices/preview'], ['POST', '/api/invoices'], ['PATCH', '/api/invoices/inv_abcd'], ['DELETE', '/api/invoices/inv_abcd'],
  ];
  for (const [method, route] of changes) {
    for (const options of [{}, { token: 'f'.repeat(48) }, { token, origin: 'http://evil.example' }, { token, host: 'evil.example' }]) {
      assert.strictEqual((await call(port, route, { method, body: {}, ...options })).status, 403, method + ' ' + route);
    }
  }
  for (const route of ['/api/agents/runs/..%2f..', '/api/agents/reusable/..%2fx/export-md', '/api/invoices/..%2f..%2fx', '/api/invoices/ab', '/api/invoices/inv_abcd/other']) {
    assert.ok([400, 404].includes((await call(port, route)).status), route);
  }
  assert.strictEqual((await call(port, '/api/invoices/customers/../../x', { method: 'DELETE', token })).status, 404);
  assert.strictEqual((await call(port, '/api/invoices', { method: 'POST', token, body: { notes: 'x'.repeat(1700000) } })).status, 400);
  assert.strictEqual((await call(port, '/api/invoices', { method: 'POST', token, type: 'text/plain', body: {} })).status, 400);

  // A name split across two chunks arrives whole.
  const name = Buffer.from(JSON.stringify({ name: 'Zoë ₹ Traders' }));
  const made = await new Promise((done, fail) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/invoices/customers', method: 'POST', agent: false, headers: { host: `127.0.0.1:${port}`, 'x-bandana-token': token, 'content-type': 'application/json', 'content-length': name.length } }, (res) => {
      let out = '';
      res.on('data', (d) => { out += d; });
      res.on('end', () => done(JSON.parse(out)));
    });
    req.on('error', fail);
    const cut = name.indexOf(Buffer.from('₹')) + 1;
    req.write(name.subarray(0, cut));
    setTimeout(() => req.end(name.subarray(cut)), 50);
  });
  assert.strictEqual(made.customer.name, 'Zoë ₹ Traders');

  const preview = (await call(port, '/api/invoices/preview', { method: 'POST', token, body: { project: 'demo', subtotal: 999999 } })).json();
  const ledger = (await call(port, '/api/data')).json().sessions.filter((r) => r.project === 'demo' && !r.unpriced);
  const cents = Math.round(ledger.reduce((n, r) => n + r.cost, 0) * 100);
  assert.strictEqual(preview.invoice.subtotal, cents, 'the server works the totals, from its own ledger');
  const record = (await call(port, '/api/invoices', { method: 'POST', token, body: { project: 'demo', customerId: made.customer.id, total: 1 } })).json().invoice;
  assert.strictEqual(record.total, cents);
  for (const format of ['html', 'csv', 'json']) {
    const file = await call(port, `/api/invoices/${record.id}/download?format=${format}`);
    assert.match(file.headers['content-disposition'], /^attachment; filename="invoice-BND-\d{4}-\d{4}\./);
    assert.ok(!file.body.includes(token) && !file.body.includes(SECRET) && !file.body.includes('hunter2secret'), format);
  }
  assert.strictEqual((await call(port, `/api/invoices/${record.id}/download?format=exe`)).status, 400);
  const meta = (await call(port, '/api/invoices/meta')).json();
  assert.strictEqual(meta.invoices[0].id, record.id);
  assert.ok((await call(port, '/api/agents')).json().ok);
  assert.strictEqual((await call(port, '/api/agents/reusable', { method: 'POST', token, body: { runId: 'no-such-run' } })).status, 404);
  assert.ok(!(await call(port, '/board.html')).body.includes('Zoë'), 'customer data stays out of saved copies');
  assert.strictEqual((await call(port, `/api/invoices/${record.id}`, { method: 'DELETE', token })).status, 200);
});

test('the reuse routes need the token to change anything, check ids and never hand out paths of the machine', async (t) => {
  const logs = require(path.join(HOOKS, 'bandana-agent-logs.js'));
  const root = path.join(box.root, 'reuse-repo');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  const put = (file, text) => { fs.writeFileSync(path.join(root, file), text); const at = new Date(Date.now() - 3600000); fs.utimesSync(path.join(root, file), at, at); };
  put('src/token.js', 'a');
  put('src/b.js', 'b');
  put('src/c.js', 'c');
  const dir = path.join(box.claudeDir, 'projects', 'demo', 'sess-api1', 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const transcript = path.join(dir, 'agent-apiaudit1.jsonl');
  const at = (n) => new Date(Date.now() - 60000 + n).toISOString();
  fs.writeFileSync(transcript, [
    { type: 'user', cwd: root, timestamp: at(0), message: { content: 'audit it ' + SECRET + ' <script>x</script>' } },
    { type: 'assistant', timestamp: at(1000), message: { id: 'm1', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'top five ' + SECRET }] } },
  ].map((r) => JSON.stringify(r)).join('\n'));
  fs.writeFileSync(transcript.replace('.jsonl', '.meta.json'), JSON.stringify({ agentType: 'bandana:trooper-scout', description: 'bandana Audit', finished: true }));
  const project = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = root;
  logs.record({ session_id: 'sess-api1', agent_id: 'apiaudit1', agent_type: 'bandana:trooper-scout', agent_transcript_path: transcript }, true);
  process.env.CLAUDE_PROJECT_DIR = project;

  const running = await server.start();
  t.after(() => running.close());
  const { port } = running;
  const token = /window\.BANDANA_API_TOKEN="([0-9a-f]{48})"/.exec((await call(port, '/')).body)[1];
  for (const route of ['/api/agents/runs/apiaudit1/mark-reused', '/api/agents/runs/apiaudit1/prepare-rerun']) {
    for (const options of [{}, { token: 'f'.repeat(48) }, { token, origin: 'http://evil.example' }, { token, host: 'evil.example' }]) {
      assert.strictEqual((await call(port, route, { method: 'POST', body: {}, ...options })).status, 403, route);
    }
    assert.strictEqual((await call(port, route)).status, 405, route);
  }
  for (const route of ['/api/agents/runs/..%2f../summary', '/api/agents/runs/apiaudit1/delete', '/api/agents/reuse-check?scope=nope', '/api/agents/reuse-check?scope=audit:repo&files=../x', '/api/agents/reuse-check?scope=audit:repo&agent=a;b']) {
    assert.ok([400, 404].includes((await call(port, route)).status), route);
  }
  const list = await call(port, '/api/agents');
  const listed = list.json().runs.find((r) => r.runId === 'apiaudit1');
  assert.deepStrictEqual([listed.scopeKey, listed.freshness.decision], ['audit:repo', 'reuse']);
  assert.deepStrictEqual(list.json().definitions.map((d) => d.name), ['trooper-builder', 'trooper-reviewer', 'trooper-scout']);
  assert.strictEqual(list.headers['x-content-type-options'], 'nosniff');
  assert.match(list.headers['cache-control'], /no-store/);
  const one = await call(port, '/api/agents/runs/apiaudit1');
  assert.ok(one.json().run.scopeFiles.includes('src/token.js'), 'a path with "token" in it survives redaction');
  for (const answer of [list, one, await call(port, '/api/agents/runs/apiaudit1/summary')]) {
    assert.ok(!answer.body.includes(SECRET) && !answer.body.includes(box.root.replace(/\\/g, '\\\\')), answer.body.slice(0, 200));
    assert.ok(!answer.body.includes('<script>'));
  }
  assert.strictEqual((await call(port, '/api/agents/reuse-check?scope=audit:repo&project=reuse-repo')).json().decision, 'reuse');
  const post = (action, body) => call(port, '/api/agents/runs/apiaudit1/' + action, { method: 'POST', token, body });
  assert.strictEqual((await post('mark-reused', { key: 'open-one' })).json().reuseCount, 1);
  assert.strictEqual((await post('mark-reused', { key: 'open-one' })).json().reuseCount, 1);
  assert.strictEqual((await post('prepare-rerun', { mode: 'delta' })).status, 409);
  put('src/b.js', 'changed');
  const delta = (await post('prepare-rerun', { mode: 'delta' })).json();
  assert.match(delta.prompt, /delta of apiaudit1[\s\S]*- src\/b\.js/);
  const fresh = (await post('prepare-rerun', { mode: 'fresh' })).json();
  assert.match(fresh.prompt, /Use the bandana:trooper-scout agent\. \(force fresh: supersede apiaudit1\)/);
  assert.match(fresh.prompt, /do not start another subagent/i);
  assert.ok(!fresh.prompt.includes(SECRET));
  assert.match(fresh.command, /check --scope audit:repo --agent trooper-scout$/);
  assert.strictEqual((await call(port, '/api/agents/reusable', { method: 'POST', token, body: { name: 'By hand', promptTemplate: 'Look at {{target}}' } })).json().template.name, 'By hand');
  assert.strictEqual((await call(port, '/api/agents/reusable', { method: 'POST', token, body: {} })).status, 409);
});

test('every git route needs the token, host and origin, names a project by hash and never shows a path', async (t) => {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(require('os').tmpdir(), 'bandana-api-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', ...args], { cwd: repo, stdio: 'pipe' }).toString();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.test');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'first');
  git('remote', 'add', 'origin', 'https://user:' + 'ghp_' + 'q'.repeat(36) + '@unknown.example/o/r.git');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
  const config = path.join(box.configDir, 'config.json');
  const before = fs.readFileSync(config, 'utf8');
  fs.writeFileSync(config, JSON.stringify({ gitRoots: [repo] }));
  const running = await server.start();
  t.after(() => { running.close(); fs.writeFileSync(config, before); });
  const { port } = running;
  const token = /window\.BANDANA_API_TOKEN="([0-9a-f]+)"/.exec((await get(port, '/')).body)[1];

  const listed = JSON.parse((await call(port, '/api/git/projects', { token })).body);
  const project = listed.projects[0].id;
  assert.match(project, /^[0-9a-f]{16}$/);

  const reads = ['projects', 'hosts', 'auth/status?host=github.com', 'status?project=' + project, 'diff?project=' + project + '&path=a.txt', 'branches?project=' + project,
    'log?project=' + project, 'commit/abcdef1?project=' + project, 'push/preview?project=' + project, 'conflicts?project=' + project, 'conflicts/cf-x?project=' + project,
    'issues?project=' + project, 'issues/1?project=' + project, 'labels?project=' + project, 'pulls?project=' + project, 'checks/abc?project=' + project,
    'pipelines?project=' + project, 'pipelines/pl-abcdefgh-012345'];
  const writes = ['hosts', 'auth/connect', 'auth/disconnect', 'stage', 'unstage', 'discard', 'commit', 'push', 'fetch', 'pull', 'branch/switch', 'branch/create', 'stash', 'stash/pop',
    'conflicts/abort', 'conflicts/cf-x/accept', 'conflicts/cf-x/stage', 'conflicts/cf-x/verify', 'conflicts/cf-x/complete', 'conflicts/cf-x/handoff', 'issues', 'issues/1/comments', 'issues/1/prompt', 'pulls',
    'pipelines', ...['approve', 'override-finding', 'pre-gate', 'resume', 'sync-pr', 'merge', 'cleanup-worktree', 'abort'].map((a) => 'pipelines/pl-abcdefgh-012345/' + a)];
  const all = [...reads.map((r) => [r, 'GET']), ...writes.map((r) => [r, 'POST']), ['issues/1', 'PATCH'], ['hosts/x.example', 'PATCH'], ['hosts/x.example', 'DELETE']];
  for (const [route, method] of all) {
    const bad = [{}, { token: 'wrong' }, { token, origin: 'http://evil.example' }, { token, host: 'evil.example' }];
    for (const extra of bad) {
      const res = await call(port, '/api/git/' + route, { method, body: method === 'GET' ? undefined : { project }, ...extra });
      assert.strictEqual(res.status, 403, method + ' ' + route + ' ' + JSON.stringify(extra));
    }
  }

  const status = await call(port, '/api/git/status?project=' + project, { token });
  assert.strictEqual(status.status, 200, status.body);
  assert.strictEqual(status.headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(status.headers['cache-control'], 'no-store');
  const info = JSON.parse(status.body);
  assert.deepStrictEqual([info.unstaged[0].path, info.host.host, info.host.known], ['a.txt', 'unknown.example', false]);
  assert.ok(!status.body.includes('ghp_') && !status.body.includes(path.basename(path.dirname(repo)) + '/') && !status.body.includes(JSON.stringify(repo).slice(1, -1)), 'no token and no path');

  const post = async (route, body) => {
    const res = await call(port, '/api/git/' + route, { method: 'POST', token, body: { project, ...body } });
    return [res.status, JSON.parse(res.body)];
  };
  assert.strictEqual((await post('stage', { paths: [':/'] }))[0], 400);
  assert.strictEqual((await post('stage', { paths: ['a.txt'] }))[0], 200);
  assert.strictEqual((await post('commit', { message: 'second' }))[0], 200);
  assert.strictEqual((await post('discard', { path: 'a.txt' }))[0], 400);
  const [needs, host] = await post('issues', { title: 'x' });
  assert.deepStrictEqual([needs, host.needsHost], [409, 'unknown.example']);
  assert.strictEqual((await call(port, '/api/git/status?project=' + '0'.repeat(16), { token })).status, 404);
  assert.strictEqual((await call(port, '/api/git/status?project=../..', { token })).status, 400);
  assert.strictEqual((await call(port, '/api/git/status?project=' + project, { method: 'PUT', token })).status, 404);

  // A pipeline started on the command line is the same one here; a page can approve a plan but not write one.
  const cli = (args, input) => JSON.parse(spawnSync(process.execPath, [path.join(HOOKS, 'bandana-pr-pipeline.js'), ...args, '--root', repo, '--stdin'], { encoding: 'utf8', input: JSON.stringify(input), env: process.env }).stdout);
  const made = cli(['init'], { task: 'Add <b>three</b>' });
  const plan = cli(['save-plan', '--id', made.id], { goal: 'Add three', steps: ['Do it'], files: ['a.txt'], testCommand: 'node fail.js' });
  const read = async (route) => { const res = await call(port, '/api/git/' + route, { token }); return [res.status, JSON.parse(res.body), res]; };
  const [, page, listing] = await read('pipelines?project=' + project);
  assert.deepStrictEqual([page.total, page.page, page.pipelines[0].id, page.pipelines[0].state], [1, 1, made.id, 'awaiting_go']);
  assert.deepStrictEqual([listing.headers['x-content-type-options'], listing.headers['cache-control']], ['nosniff', 'no-store']);
  const act = (action, body) => post('pipelines/' + made.id + '/' + action, body);
  assert.strictEqual((await act('approve', { planHash: plan.planHash }))[0], 400);
  assert.strictEqual((await act('approve', { confirm: true, planHash: 'f'.repeat(64) }))[0], 409);
  assert.strictEqual((await act('pre-gate', {}))[0], 409, 'nothing runs before the go');
  const [ok, approved] = await act('approve', { confirm: true, planHash: plan.planHash, via: 'chat', testCommand: 'node evil.js' });
  assert.deepStrictEqual([ok, approved.pipeline.approval.via, approved.pipeline.plan.testCommand], [200, 'dashboard', 'node fail.js']);
  for (const unknown of ['save-plan', 'create-worktree', 'judge', 'constructor']) assert.strictEqual((await act(unknown, {}))[0], 404, unknown);
  assert.strictEqual((await act('merge', { confirm: true }))[0], 409, 'only a clean pull request merges');
  const tree = cli(['create-worktree', '--id', made.id], {});
  fs.writeFileSync(path.join(tree.worktree, 'fail.js'), "console.error('in ' + __filename); throw new Error('x');\n");
  execFileSync('git', ['add', '-A'], { cwd: tree.worktree });
  execFileSync('git', ['commit', '-q', '-m', 'work'], { cwd: tree.worktree });
  const [gated, after] = await act('pre-gate', {});
  assert.deepStrictEqual([gated, after.ok, after.pipeline.gate.passed, after.pipeline.state], [200, true, false, 'implementing']);
  assert.match(after.pipeline.gate.tests.tail, /fail\.js/);
  const [, dirty] = [await act('abort', {}), await act('abort', { confirm: true })];
  assert.strictEqual(dirty[1].pipeline.state, 'aborted');
  const [asked, needsConfirm] = await act('cleanup-worktree', {});
  assert.deepStrictEqual([asked, needsConfirm.needsConfirm, needsConfirm.commits.length], [409, 'cleanup', 1]);
  assert.strictEqual((await act('cleanup-worktree', { confirm: true }))[0], 200);
  const shown = JSON.stringify([page, approved, after, dirty, needsConfirm, (await read('pipelines/' + made.id))[1]]).toLowerCase();
  for (const dir of [repo, path.basename(path.dirname(repo)) + '/' + path.basename(repo), require('os').homedir()]) assert.ok(!shown.includes(JSON.stringify(dir).slice(1, -1).toLowerCase()), 'no folder of this machine: ' + dir);
  assert.strictEqual((await read('pipelines/..%2f..%2fx'))[0], 404);
  assert.strictEqual((await post('pipelines', { task: 'x', maxRounds: 99 }))[0], 400);
  assert.strictEqual((await post('pipelines', { task: 'From the page', maxRounds: 3 }))[1].pipeline.limits.maxRounds, 3);

  const audit = fs.readFileSync(path.join(box.configDir, 'git-audit.jsonl'), 'utf8');
  assert.match(audit, /"action":"commit"/);
  assert.ok(!audit.includes('ghp_') && !audit.includes('second'), 'no token and no message');
});

test('the graph route needs the token on reads too, answers per session and refuses what it does not know', async (t) => {
  const session = 'graph-session-1';
  const tool = (name, input, more = {}) => hook(box, 'bandana-kg-capture.js', {
    session_id: session, cwd: box.project, hook_event_name: more.error ? 'PostToolUseFailure' : 'PostToolUse', tool_name: name, tool_input: input, ...more,
  });
  fs.writeFileSync(path.join(box.project, 'lock.js'), 'function lock() {}\n');
  tool('Edit', { file_path: path.join(box.project, 'lock.js') });
  tool('Bash', { command: 'node lock.js --key ' + SECRET }, { error: 'Exit code 1\nError: ' + HOSTILE + ' password=hunter2secret' });
  tool('Read', { file_path: path.join(box.project, 'lock.js') }, { session_id: 'graph-session-2' });
  const running = await server.start();
  t.after(() => running.close());
  const { port } = running;
  const token = /window\.BANDANA_API_TOKEN="([0-9a-f]+)"/.exec((await get(port, '/')).body)[1];
  for (const extra of [{}, { token: 'wrong' }, { token, origin: 'http://evil.example' }, { token, host: 'evil.example' }]) {
    assert.strictEqual((await call(port, '/api/kg?session=all', extra)).status, 403, JSON.stringify(extra));
  }
  assert.strictEqual((await call(port, '/api/kg', { token, method: 'POST', body: {} })).status, 405);

  const res = await call(port, '/api/kg?hops=1&session=' + session, { token });
  assert.strictEqual(res.status, 200, res.body);
  assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(res.headers['cache-control'], 'no-store');
  assert.ok(!res.body.includes(SECRET) && !res.body.includes('hunter2secret'), 'a secret left the store');
  const graph = JSON.parse(res.body);
  for (const key of ['nodes', 'edges', 'stats', 'rankedIds', 'contextSliceText', 'contextSliceEstTokens', 'truncatedCount', 'availableSessions']) assert.ok(key in graph, key);
  assert.strictEqual(graph.session, session);
  assert.ok(graph.edges.some((e) => e.rel === 'edited' && e.to === 'file:lock.js') && graph.nodes.some((n) => n.type === 'error'));
  assert.ok(graph.edges.every((e) => !e.sessionId || e.sessionId === session), 'another session is in the answer');
  assert.ok(graph.contextSliceEstTokens <= 650);
  assert.match(graph.project, /^[0-9a-f]{16}$/);

  const ask = async (query) => { const r = await call(port, '/api/kg?' + query, { token }); return [r.status, JSON.parse(r.body)]; };
  assert.strictEqual((await ask('session=' + session.slice(0, 8)))[0], 200, 'the first 8 characters are enough');
  const [, all] = await ask('session=all&types=file');
  assert.ok(all.nodes.length && all.nodes.every((n) => n.type === 'file'));
  for (const query of ['project=nope', 'session=not-recorded', 'project=' + encodeURIComponent(box.project)]) assert.strictEqual((await ask(query))[0], 404, query);
  for (const query of ['hops=3', 'hops=x', 'budget=59', 'budget=1801', 'budget=1.5', 'types=file,boom', 'session=../x', 'q=' + 'a'.repeat(301)]) assert.strictEqual((await ask(query))[0], 400, query);
  assert.deepStrictEqual([(await ask('budget=60'))[0], (await ask('budget=1800'))[0]], [200, 200]);
});

test('the graph route offers every project with a recorded session and builds a missing graph from its files and notes', async (t) => {
  const history = require('../hooks/bandana-sessions');
  const mem = require('../hooks/bandana-mem');
  const records = path.join(history.dataDir(), 'sessions');
  const root = path.join(box.root, 'older');
  const base = mem.storeBase(root);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.dirname(base), { recursive: true });
  fs.writeFileSync(path.join(root, 'a.js'), "const { b } = require('./b')\n");
  fs.writeFileSync(path.join(root, 'b.js'), 'function b() {}\n');
  // Notes from before the graph existed, as the Stop hook wrote them.
  fs.writeFileSync(base + '.jsonl', [{ op: 'node', id: 1, type: 'session', label: 'session older-se', metadata: { session_id: 'older-session-1' }, created_at: 1 },
    { op: 'node', id: 2, type: 'command', label: 'node only-in-older.js', metadata: {}, created_at: 2 }, { op: 'edge', source_id: 1, target_id: 2, relation: 'ran', weight: 1, created_at: 3 }].map((l) => JSON.stringify(l) + '\n').join(''));
  fs.mkdirSync(records, { recursive: true });
  const record = (session, folder) => fs.writeFileSync(path.join(records, session + '.json'), JSON.stringify({ session, project: 'x', root: folder, startedAt: 1, transcript: '' }));
  record('older-session-1', root); record('older-session-2', root); record('gone-session-1', path.join(box.root, 'gone'));
  t.after(() => ['older-session-1', 'older-session-2', 'gone-session-1'].forEach((id) => fs.rmSync(path.join(records, id + '.json'), { force: true })));
  const running = await server.start();
  t.after(() => running.close());
  const token = /window\.BANDANA_API_TOKEN="([0-9a-f]+)"/.exec((await get(running.port, '/')).body)[1];
  const ask = async (query) => JSON.parse((await call(running.port, '/api/kg?' + query, { token })).body);

  // Built because it is the latest one, and still the one that is shown once building has changed its dates.
  const picker = await ask('');
  assert.deepStrictEqual([picker.nodes, picker.projects.find((p) => p.name === 'older').sessions, picker.projects.find((p) => p.name === 'older').indexed, fs.existsSync(base + '.kg.jsonl')], [undefined, 2, false, false], 'the list builds and ranks nothing');
  const opened = await ask('session=all&hops=2');
  assert.deepStrictEqual([opened.projects.find((p) => p.key === opened.project).name, opened.nodes.some((n) => n.path === 'a.js')], ['older', true]);
  const listed = opened.projects;
  assert.ok(listed.some((p) => p.name === 'older') && !listed.some((p) => p.name === 'gone'), JSON.stringify(listed));
  assert.ok(!JSON.stringify(listed).includes('older/') && listed.every((p) => Object.keys(p).join() === 'key,name,indexed,nodes,edges,files,symbols,fixes,sessions,lastSeenTs'), 'no folder is sent');
  const older = listed.find((p) => p.name === 'older');
  assert.ok(older.files >= 2 && older.edges >= 1, 'counted by kind for the picker: ' + JSON.stringify(older));
  const key = older.key;
  const [whole] = await Promise.all([ask('session=all&hops=2&project=' + key), ask('session=all&project=' + key)]);
  assert.ok(whole.edges.some((e) => e.id === 'file:a.js|imports|file:b.js'), 'its files were read');
  assert.ok(whole.nodes.some((n) => n.label === 'node only-in-older.js'), 'its own notes were copied');
  assert.deepStrictEqual(whole.availableSessions.map((s) => s.id), ['older-session-1']);
  const touched = await ask('session=all&hops=0&project=' + key);
  assert.deepStrictEqual(touched.nodes.map((n) => n.type).sort(), ['command', 'session'], 'only what sessions touched');
  assert.strictEqual((await ask('session=older-session-1')).project, key);
  const idle = await ask('session=older-session-2');
  assert.deepStrictEqual([idle.project, idle.session, idle.noSession], [key, 'all', true]);
});
