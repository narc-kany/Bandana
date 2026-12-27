// What the strip's trooper buttons lean on: the skill headings they cut on, the agents' rules, and the timeline.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { REPO, HOOKS, isolate, band } = require('./helpers');

const read = (file) => fs.readFileSync(path.join(REPO, file), 'utf8').replace(/\r\n/g, '\n');

test('the skill sections a brief inlines exist, and the marker search is the skill\'s own', async () => {
  const { skillSection, DEBT_PATTERN } = await band('metrics');
  const review = skillSection(read('skills/bandana-review/SKILL.md'), '## Read-only', '## 4.');
  assert.match(review, /Proof required/);
  assert.ok(!review.includes('## 4. Output format'));
  const debt = skillSection(read('skills/bandana-debt/SKILL.md'), '## 2.', '## 3.');
  assert.match(debt, /no-trigger/);
  assert.ok(read('skills/bandana-debt/SKILL.md').includes("-nE '" + DEBT_PATTERN + "'"));
});

test('troopers and their skills never delegate, and only the reviewer has a shell', () => {
  for (const role of ['builder', 'reviewer', 'scout']) {
    const text = read('agents/trooper-' + role + '.md');
    const tools = /^tools: (.*)$/m.exec(text)[1].split(', ');
    assert.ok(!tools.includes('Agent') && !tools.includes('Task'), role);
    assert.strictEqual(tools.includes('Bash'), role === 'reviewer', role);
    assert.match(text, /never start another subagent/, role);
    assert.match(text, /search `\.env`/, role);
  }
  for (const skill of ['review', 'debt', 'audit']) assert.match(read('skills/bandana-' + skill + '/SKILL.md'), /do not hand it to another subagent/, skill);
});

test('a trooper a button started shows in the session timeline, once', async () => {
  const box = isolate();
  const session = 'aaaa1111-2222-3333-4444-555566667777';
  const folder = path.join(box.claudeDir, 'projects', 'p', session, 'subagents');
  const main = path.join(box.claudeDir, 'projects', 'p', session + '.jsonl');
  const run = path.join(folder, 'agent-abc12345.jsonl');
  fs.mkdirSync(folder, { recursive: true });
  const at = new Date().toISOString();
  fs.writeFileSync(main, JSON.stringify({ type: 'user', timestamp: at, message: { content: 'hello' } }) + '\n');
  fs.writeFileSync(run, JSON.stringify({ type: 'user', timestamp: at, cwd: box.project, sessionId: session, message: { content: 'x' } }) + '\n');
  fs.writeFileSync(run.replace(/jsonl$/, 'meta.json'), JSON.stringify({ agentType: 'bandana:trooper-scout', description: 'bandana Audit' }));
  const records = path.join(box.env.XDG_CONFIG_HOME, 'bandana', 'band', 'sessions');
  fs.mkdirSync(records, { recursive: true });
  fs.writeFileSync(path.join(records, session + '.json'), JSON.stringify({ session, project: 'p', root: box.project, startedAt: Date.parse(at), transcript: main }));
  const agentLogs = require(path.join(HOOKS, 'bandana-agent-logs.js'));
  const data = { agent_id: 'abc12345', session_id: session, agent_type: 'bandana:trooper-scout', cwd: box.project };
  agentLogs.record(data, false);
  agentLogs.record({ ...data, agent_transcript_path: run }, true);
  const found = await require(path.join(HOOKS, 'bandana-sessions.js')).detail(await band('board'), session);
  assert.deepStrictEqual(found.timeline.filter((e) => e.kind === 'subagent').map((e) => e.title), ['trooper-scout: bandana Audit']);
});
