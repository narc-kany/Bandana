const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { HOOKS, REPO, sandbox, node, hook, everything, band } = require('./helpers');
const bandImport = require('../hooks/bandana-band-import');

const SESSION = 'sess-2';
const human = (text) => ({ type: 'user', turnOrigin: 'human', message: { content: text } });
// A turn whose command fails three times with the same error.
function failing(box, secret) {
  const transcript = path.join(box.root, 'loop.jsonl');
  const records = [human('run the tests')];
  for (const id of ['a', 'b', 'c']) {
    records.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'deploy --token ' + secret } }] } });
    records.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'Exit code 1\nAPI_KEY=' + secret + ' rejected' }] } });
  }
  fs.writeFileSync(transcript, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { session_id: SESSION, transcript_path: transcript, cwd: box.project };
}
const prompt = (box, text) => hook(box, 'bandana-mode-tracker.js', { prompt: text, session_id: SESSION });

test('groundhog keeps no raw secret with memory off, and drops old raw keys', () => {
  const box = sandbox({ BANDANA_MEMORY: 'off' });
  const { createHash } = require('crypto');
  const state = path.join(box.configDir, 'groundhog', createHash('sha256').update(path.normalize(box.project)).digest('hex') + '.state.json');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, JSON.stringify({ sessions: { old: { fails: { 'x --token zzsecretzz :: boom': 2 } } } }));
  hook(box, 'bandana-mem-capture.js', failing(box, 'hunter2secret'));
  const disk = everything(box.configDir);
  assert.ok(!disk.includes('hunter2secret') && !disk.includes('zzsecretzz'), disk);
  assert.ok(!fs.existsSync(path.join(box.configDir, 'mem')));
  assert.match(prompt(box, 'why does it fail'), /\[GROUNDHOG\] Loop detected/);
});

test('with memory on, a loop becomes a failure node and reaches the next prompt', () => {
  const box = sandbox();
  hook(box, 'bandana-mem-capture.js', failing(box, 'hunter2secret'));
  assert.ok(!everything(box.configDir).includes('hunter2secret'));
  assert.match(prompt(box, '/bandana mem list --type failure'), /1 of 1/);
  const next = prompt(box, 'still failing');
  assert.match(next, /RECAP FAILURE[\s\S]*Recorded as failure #/);
  assert.equal(prompt(box, 'and now'), '');
});

test('a subagent is filed under the current step and reports back to the parent', () => {
  const box = sandbox();
  const cli = (...args) => node(box, [path.join(HOOKS, 'bandana-mem.js'), '--project', box.project, '--session', SESSION, ...args]).stdout;
  cli('plan', 'Refactor', '--steps', 'find callers');
  const who = { session_id: SESSION, agent_id: 'agent-7', agent_type: 'general-purpose' };
  assert.equal(hook(box, 'bandana-subagent.js', { ...who, hook_event_name: 'SubagentStart' }).includes('RECAP RETURN'), false);
  assert.match(cli('tree'), /\[>\] #s\d+ subagent general-purpose/);
  assert.equal(hook(box, 'bandana-subagent.js', { ...who, last_assistant_message: 'found 3, password=hunter2secret' }, { args: ['stop'] }), '');
  assert.match(cli('tree'), /\[x\] #s\d+ subagent/);
  const next = prompt(box, 'continue');
  assert.match(next, /RECAP RETURN[\s\S]*found 3/);
  assert.ok(!next.includes('hunter2secret'));
});

test('the map skips what it cannot read and what .gitignore names', () => {
  const box = sandbox();
  for (const [file, text] of [['src/a.js', 'export function alpha() {}'], ['locked/b.js', 'export function beta() {}'],
    ['gen/c.js', 'export function gamma() {}'], ['.gitignore', 'gen/\n']]) {
    fs.mkdirSync(path.dirname(path.join(box.project, file)), { recursive: true });
    fs.writeFileSync(path.join(box.project, file), text);
  }
  const script = 'const fs = require("fs"); const real = fs.readdirSync;' +
    'fs.readdirSync = (d, o) => { if (String(d).endsWith("locked")) { const e = new Error("denied"); e.code = "EPERM"; throw e; } return real(d, o); };' +
    'console.log(require(' + JSON.stringify(path.join(HOOKS, 'bandana-map.js')) + ').buildMap(process.cwd()));';
  // GIT_CEILING_DIRECTORIES keeps git from adopting a repository above the temp folder.
  const out = node(box, ['-e', script], { env: { GIT_CEILING_DIRECTORIES: box.root } }).stdout;
  assert.match(out, /alpha/);
  assert.ok(!out.includes('beta') && !out.includes('gamma'), out);
});

test('/bandana default with a bad value prints usage and writes nothing', () => {
  const box = sandbox();
  assert.match(prompt(box, '/bandana default loud'), /usage \/bandana default off\|lite\|full\|ultra/);
  assert.ok(!fs.existsSync(path.join(box.configDir, 'config.json')));
});

test('the rules fall back to AGENT.md, then to the short inline text', () => {
  const box = sandbox();
  const script = (hidden) => 'const fs = require("fs"); const real = fs.readFileSync;' +
    'fs.readFileSync = (f, ...a) => { if (' + hidden + '.test(String(f))) throw new Error("gone"); return real(f, ...a); };' +
    'console.log(require(' + JSON.stringify(path.join(HOOKS, 'bandana-instructions.js')) + ').getBandanaInstructions("full"));';
  const agent = node(box, ['-e', script('/SKILL\\.md$/')]).stdout;
  assert.match(agent, /Safety and read-only rules[\s\S]*# Bandana: Pragmatic Architect[\s\S]*Solution selection algorithm/);
  const inline = node(box, ['-e', script('/(SKILL|AGENT)\\.md$/')]).stdout;
  assert.match(inline, /Safety and read-only rules[\s\S]*Pragmatic Architect[\s\S]*T0 omit/);
  assert.ok(!/lazy/i.test(inline));
  assert.ok(fs.existsSync(path.join(REPO, 'AGENT.md')));
});

test('session start: safety, rules, plan, then persona; hideStatus and quietStartup work', () => {
  const box = sandbox({ BANDANA_PERSONA: 'barbarian', BANDANA_HIDE_STATUS: '1', BANDANA_QUIET_STARTUP: '1', BANDANA_MAP: '0' });
  node(box, [path.join(HOOKS, 'bandana-mem.js'), '--project', box.project, '--session', SESSION, 'plan', 'Ordering goal', '--steps', 'one']);
  const out = hook(box, 'bandana-activate.js', { source: 'startup', session_id: SESSION });
  const order = ['Safety and read-only rules', 'Solution selection algorithm', 'Ordering goal', 'BANDANA PERSONA ACTIVE'].map((t) => out.indexOf(t));
  assert.ok(order.every((at, i) => at >= 0 && (!i || at > order[i - 1])), JSON.stringify(order));
  assert.ok(!out.includes('STATUSLINE'));
  assert.ok(fs.existsSync(path.join(box.claudeDir, '.bandana-hide-status')));
  assert.ok(!fs.existsSync(path.join(box.claudeDir, '.bandana-statusline-nudged')));
  hook(box, 'bandana-activate.js', { source: 'startup' }, { env: { BANDANA_HIDE_STATUS: '0' } });
  assert.ok(!fs.existsSync(path.join(box.claudeDir, '.bandana-hide-status')));
});

test('band: one CSV header, no live formulas, redacted names, Windows paths', async () => {
  const metrics = await band('metrics');
  const board = await band('board');
  assert.equal(bandImport.CSV_HEADER, metrics.CSV_HEADER);
  const stats = bandImport.sessionStats([human('=HYPERLINK("x") password=hunter2secret'),
    { type: 'assistant', timestamp: '2026-01-01T00:00:00Z', message: { id: 'm', model: 'claude-unknown-9', usage: { input_tokens: 1 } } }]);
  assert.equal(stats.cost, null);
  const row = bandImport.csvRow('abcdef12-x', '+proj', { ...stats, startedMs: 1 });
  assert.ok(row.includes(",'+proj,") && row.includes(`'=HYPERLINK`) && row.includes(',unpriced,') && !row.includes('hunter2secret'), row);
  const [task] = board.tasksFrom(metrics.CSV_HEADER + '\n' + row + '\n');
  assert.deepEqual([task.project, task.unpriced, task.cost], ['+proj', true, 0]);
  assert.match(board.boardHtml([task], 0), /may be estimated/);
  assert.match(board.boardHtml([], 0), /Sessions: 0 recorded, 0 imported \(may be estimated\), 0 with no known price\./);

  for (const bad of ['=1+1', '+x', '-cmd', '@sum', '\tx', '\rx']) {
    const line = metrics.csvRow({ key: 'k', started: '', project: 'p', name: bad, session: '', level: '', model: '', cost: 0, lastTurn: null,
      turns: 0, agentMs: 0, tokens: metrics.NO_TOKENS, reuse: null, reused: 0, created: 0, callersOpen: 0, tests: '', shrunk: 0 });
    assert.ok(board.parseCsv(line)[0][3].startsWith("'"), JSON.stringify(line));
  }

  assert.equal(metrics.projectBase('C:\\work\\my-app\\'), 'my-app');
  assert.equal(metrics.projectBase('/home/u/my-app/'), 'my-app');
  assert.equal(bandImport.projectName('C:\\work\\my-app'), bandImport.projectName('/home/u/my-app'));
  assert.ok(!metrics.taskName('set DB_PASSWORD=hunter2secret now\nmore').includes('hunter2'));

  const sent = metrics.webhookRequest('https://x.example/h', '', false, { key: 'abcdef12-1', name: 'n', project: 'p', session: 's', cost: 1 });
  assert.deepEqual(JSON.parse(sent.init.body), { key: '', name: '', project: '', session: '', cost: 1 });
});

test('every command file and hook command parses', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(HOOKS, 'claude-codex-hooks.json'), 'utf8'));
  assert.ok(manifest.hooks.SubagentStop[0].hooks[0].command.endsWith(' stop'));
  for (const name of fs.readdirSync(path.join(REPO, 'commands'))) {
    const text = fs.readFileSync(path.join(REPO, 'commands', name), 'utf8');
    assert.match(text, /^description = ".*"\r?\nprompt = ".*"\r?\n?$/, name);
  }
});

test('two session starts with the same state give identical bytes (stable prompt-cache prefix)', () => {
  const box = sandbox({ BANDANA_QUIET_STARTUP: '1' });
  const start = () => hook(box, 'bandana-activate.js', { source: 'startup', session_id: SESSION, cwd: box.project });
  const first = start();
  assert.ok(first.includes('BANDANA MODE ACTIVE'));
  assert.equal(start(), first);
});
