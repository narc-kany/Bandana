// What a user sees: commands, statusline, band badge, board panel, and the reads behind them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { REPO, HOOKS, sandbox, node, hook, band } = require('./helpers');
const { NOW, dom, run, task, summary } = require('./dom');

const SESSION = 'sess-3';
const say = (box, prompt, env) => hook(box, 'bandana-mode-tracker.js', { prompt, session_id: SESSION }, { env });
const cli = (box, ...args) => node(box, [path.join(HOOKS, 'bandana-mem.js'), '--project', box.project, '--session', SESSION, ...args]).stdout;
const sqlite = (() => { try { require('node:sqlite'); return true; } catch (e) { return false; } })();
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('with SQLite chosen and no database, no read creates one', { skip: !sqlite }, () => {
  const box = sandbox();
  const mem = path.join(box.configDir, 'mem');
  const databases = () => fs.readdirSync(mem).filter((f) => /\.db/.test(f));
  say(box, '/bandana remember a JSONL note about the pool');
  cli(box, 'plan', 'Goal', '--steps', 'one|two');
  put(path.join(box.configDir, 'config.json'), '{"mem":{"backend":"sqlite"}}');
  for (const read of ['recall pool', 'super recall pool', 'timeline 1', 'expand 1', 'mem list', 'mem show 1', 'mem neighbors 1', 'mem tree',
    'mem context', 'mem export', 'mem status']) {
    say(box, '/bandana ' + read);
    assert.deepEqual(databases(), [], read);
  }
  hook(box, 'bandana-activate.js', { source: 'startup', session_id: SESSION });
  assert.deepEqual(databases(), [], 'session start');
  assert.match(say(box, '/bandana mem list'), /a JSONL note/);
  say(box, '/bandana remember now it is a write');
  assert.ok(databases().length > 0);
});

test('a loop warning, a failure and a subagent return come before the reminder, within the budget', () => {
  const run = (budget) => {
    const box = sandbox({ BANDANA_MEM_REMIND_EVERY: '1', BANDANA_MEM_BUDGET: budget });
    cli(box, 'plan', 'Ship', '--steps', 'deploy');
    const who = { session_id: SESSION, agent_id: 'a1', agent_type: 'general-purpose' };
    hook(box, 'bandana-subagent.js', { ...who, hook_event_name: 'SubagentStart' });
    hook(box, 'bandana-subagent.js', { ...who, last_assistant_message: 'checked it' }, { args: ['stop'] });
    const transcript = path.join(box.root, 'loop.jsonl');
    const rows = [{ type: 'user', turnOrigin: 'human', message: { content: 'deploy' } }];
    for (const id of ['a', 'b', 'c']) {
      rows.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'npm run deploy' } }] } });
      rows.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'Exit code 1\nError: no region' }] } });
    }
    put(transcript, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    hook(box, 'bandana-mem-capture.js', { session_id: SESSION, transcript_path: transcript, cwd: box.project });
    return say(box, 'why');
  };
  const roomy = run('2400');
  const at = ['[GROUNDHOG]', 'RECAP FAILURE', 'RECAP RETURN', 'RECAP REMINDER'].map((t) => roomy.indexOf(t));
  assert.ok(at.every((v, i) => v >= 0 && (!i || v > at[i - 1])), JSON.stringify(at) + roomy);
  const tight = run('520');
  assert.ok(tight.startsWith('[GROUNDHOG]') && tight.includes('RECAP FAILURE') && !tight.includes('REMINDER'), tight);
  assert.ok(tight.length <= 520, String(tight.length));
});

test('mem and persona have a command file and a menu skill', () => {
  for (const name of ['bandana-mem', 'bandana-persona']) {
    assert.match(fs.readFileSync(path.join(REPO, 'commands', name + '.toml'), 'utf8'), /^description = ".+"\nprompt = ".+"\n$/);
    const skill = fs.readFileSync(path.join(REPO, 'skills', name, 'SKILL.md'), 'utf8');
    assert.match(skill, new RegExp('^---\\nname: ' + name + '\\n[\\s\\S]*disable-model-invocation: true'));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, '.claude-plugin', 'plugin.json'), 'utf8'));
  for (const file of [...manifest.hooks, manifest.types]) assert.ok(fs.existsSync(path.join(REPO, file)), file);
  assert.equal(manifest.userConfig.webhookToken.sensitive, true);
});

// Each shell this machine can really run the script with.
function shells() {
  const sh = path.join(HOOKS, 'bandana-statusline.sh').replace(/\\/g, '/');
  const out = [];
  if (spawnSync('bash', ['-c', 'test -f "$1"', '_', sh]).status === 0) out.push(['bash', [sh]]);
  const ps = ['pwsh', 'powershell'].find((name) => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
  if (ps) out.push([ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HOOKS, 'bandana-statusline.ps1')]]);
  return out;
}

test('the statuslines agree, stay quiet when they should and never pass junk through', (t) => {
  const found = shells();
  if (!found.length) return t.skip('neither bash nor PowerShell is usable here');
  t.diagnostic('ran with: ' + found.map((s) => s[0]).join(', '));
  const mine = JSON.stringify({ session_id: SESSION });
  const cases = [
    ['no state', {}, ''],
    ['hidden by file', { active: 'full', 'hide-status': '1' }, ''],
    ['hidden by env', { active: 'full' }, '', { BANDANA_HIDE_STATUS: '1' }],
    ['env overrides the file', { active: 'full', 'hide-status': '1' }, '[BANDANA]', { BANDANA_HIDE_STATUS: '0' }],
    ['persona', { active: 'ultra', persona: 'barbarian:berserker' }, '[BANDANA:ULTRA + BARBARIAN:BERSERKER]'],
    ['persona off', { active: 'full', persona: 'off' }, '[BANDANA]'],
    ['empty flag', { active: '' }, '[BANDANA]'],
    ['junk everywhere', { active: '\x1b]0;x\x07', persona: 'a b;c', 'mem-status': '$(boom) recap:d1' }, '[BANDANA]'],
    ['memory off', { 'mem-status': 'mem:off' }, '[mem:off]'],
    ['this plan', { active: 'full', 'mem-status': SESSION + ' recap:d2' }, '[BANDANA recap:d2]'],
    ['another plan', { active: 'full', 'mem-status': 'other recap:d2' }, '[BANDANA]'],
  ];
  for (const [name, files, want, env] of cases) {
    const box = sandbox();
    for (const [file, text] of Object.entries(files)) put(path.join(box.claudeDir, '.bandana-' + file), text);
    for (const [shell, args] of found) {
      const result = spawnSync(shell, args, { input: mine, encoding: 'utf8', env: { ...box.env, ...env }, timeout: 30000 });
      assert.equal(result.status, 0, shell + ' ' + name + ': ' + result.stderr);
      assert.equal(result.stderr, '', shell + ' ' + name);
      assert.equal(result.stdout.replace(/\x1b\[[\d;]*m/g, ''), want, shell + ' ' + name);
    }
  }
});

test('the hooks write one status line and one board summary, and clear them', async () => {
  const box = sandbox({ BANDANA_MEMORY: '' }); // so that `mem off` is what decides
  const status = path.join(box.claudeDir, '.bandana-mem-status');
  const state = path.join(box.env.XDG_CONFIG_HOME, 'bandana', 'band', 'state.json');
  say(box, 'hello');
  assert.ok(!fs.existsSync(status) && !fs.existsSync(state), 'nothing to show, nothing written');
  say(box, '/bandana persona jev');
  cli(box, 'plan', 'Rotate DB_PASSWORD=hunter2secret', '--steps', 'one|two');
  assert.equal(fs.readFileSync(status, 'utf8'), SESSION + ' recap:d1');
  const saved = fs.readFileSync(state, 'utf8');
  assert.ok(!saved.includes('hunter2secret'));
  assert.deepEqual([JSON.parse(saved).persona, JSON.parse(saved).depth, JSON.parse(saved).remaining], ['jev (level: noul)', 1, ['two']]);
  say(box, '/bandana mem off');
  assert.equal(fs.readFileSync(status, 'utf8'), 'mem:off');
  say(box, '/bandana mem on');
  for (const step of ['a', 'b', 'c']) cli(box, 'pop', '--obs', step);
  assert.ok(!fs.existsSync(status));
});

test('the badge and the board panel take only well-formed, escaped, redacted text', async () => {
  const { badge } = await band('metrics');
  const board = await band('board');
  assert.equal(badge('', '', 's'), '');
  assert.equal(badge('jev:noul\n', 's recap:d2', 's'), 'jev:noul recap:d2');
  assert.equal(badge('off', 'mem:off', 's'), 'mem:off');
  assert.equal(badge('<script>', 'other recap:d2', 's'), '');
  assert.equal(badge('a b', 's recap:dX', 's'), '');

  for (const missing of ['', 'not json', 'null']) assert.equal(board.memoryPanel(missing), '');
  assert.ok(!board.boardHtml([], 0).includes('id="memory"'));
  const state = JSON.stringify({
    session: 'sess', persona: '<script>alert(1)</script>', personaSource: 'config', memory: 'on', reason: 'default', backend: 'jsonl',
    counts: { '<b>': 2 }, fixes: '<i>', goal: 'DB_PASSWORD=hunter2secret', depth: 1, current: '"><img src=x>', remaining: ['<svg onload=x>', 7],
  });
  const panel = board.memoryPanel(state);
  assert.match(panel, /id="memory"[\s\S]*&lt;script&gt;/);
  assert.ok(!/<script|<img|<svg|hunter2secret|<b>|<i>/.test(panel), panel);
  const html = board.boardHtml([], 0, state);
  assert.ok(html.includes(panel) && !html.includes('hunter2secret'));
  new Function(html.split('<script>')[1].split('</script>')[0]); // the page's own script parses
});

test('the plan command shown is absolute and quoted, and the CLI refuses what is the user\'s', () => {
  const box = sandbox();
  const script = path.join(HOOKS, 'bandana-mem.js').replace(/\\/g, '/');
  const hint = 'node "' + script + '" --project "' + box.project.replace(/\\/g, '/') + '" --session ' + SESSION;
  assert.ok(say(box, '/bandana mem plan Goal --steps "a|b"').includes(hint + ' <verb>'));
  assert.ok(cli(box, 'context').includes(hint));
  for (const args of [['purge', '--all', '--confirm'], ['forget', '1'], ['off'], ['on'], ['migrate-sqlite'], ['export', '--force']]) {
    assert.match(cli(box, ...args), /only run by the user[\s\S]*Nothing changed/, args.join(' '));
  }
});

test('failing the goal itself closes the plan and reports the failure', () => {
  const box = sandbox();
  cli(box, 'plan', 'Goal', '--steps', 'a');
  cli(box, 'pop');
  const out = cli(box, 'pop', '--outcome', 'fail', '--obs', 'Error: x');
  assert.match(out, /RECAP FAILURE[\s\S]*The plan is closed[\s\S]*Recorded as failure #\d+/);
  assert.ok(!out.includes('could not be used'));
});

test('a default persona is not reported as a session choice after session start', () => {
  const box = sandbox({ BANDANA_PERSONA: 'jev', BANDANA_MAP: '0' });
  hook(box, 'bandana-activate.js', { source: 'startup', session_id: SESSION });
  assert.match(say(box, '/bandana persona status'), /jev \(level: noul\), source: env/);
  assert.match(say(box, '/bandana persona senator'), /PERSONA CHANGED/);
  assert.match(say(box, '/bandana persona status'), /source: session/);
});

test('the board summary carries the plan and notes, and forget and purge remove them', () => {
  const box = sandbox();
  const state = path.join(box.env.XDG_CONFIG_HOME, 'bandana', 'band', 'state.json');
  const read = () => JSON.parse(fs.readFileSync(state, 'utf8'));
  say(box, '/bandana remember the zebra cache is shared, DB_PASSWORD=hunter2secret');
  cli(box, 'plan', 'Goal', '--steps', 'one|two');
  assert.deepEqual(read().tree.map((n) => [n.depth, n.status]), [[0, 'active'], [1, 'active'], [1, 'open']]);
  const note = read().nodes.find((n) => n.title.includes('zebra'));
  assert.ok(note && !fs.readFileSync(state, 'utf8').includes('hunter2secret'));
  say(box, '/bandana mem forget ' + note.id);
  assert.ok(!fs.readFileSync(state, 'utf8').includes('zebra'));
  say(box, '/bandana mem purge --all --confirm');
  assert.ok(!fs.existsSync(state) || !read().nodes.length);
});

test('an empty board draws every tab, and a board keeps hostile and unpriced rows inert', async () => {
  const board = await band('board');
  const metrics = await band('metrics');
  const empty = board.boardHtml([], 0);
  for (const tab of ['overview', 'performance', 'analytics', 'projects', 'memory']) assert.ok(empty.includes('id="tab-' + tab + '"'), tab);
  assert.match(empty, /Nothing recorded yet/);
  assert.ok(!/(src|href)="https?:|@import|url\(https?:/.test(empty), 'no external request');
  const tasks = board.tasksFrom(metrics.CSV_HEADER + '\nk,2026-12-26 10:00,</script><script>,x,unpriced,2,1.0,10,4,,0,0,1,,full,claude-x\n');
  assert.deepEqual([tasks[0].unpriced, tasks[0].tokensOut, tasks[0].callersOpen], [true, 4, 1]);
  const state = JSON.stringify({ tree: [{ depth: 99, status: 'open', title: 'DB_PASSWORD=hunter2secret' }], nodes: [{ title: '</script><b>', type: 'fact' }, null, 3] });
  assert.equal(board.memoryData(state).tree[0].depth, 8);
  assert.equal(board.memoryData(state).nodes.length, 1);
  const html = board.boardHtml(tasks, 0, state);
  assert.equal(html.split('</script>').length, empty.split('</script>').length, 'no name closes a script block');
  assert.ok(!html.includes('hunter2secret'));
  for (const block of html.split('<script>').slice(1)) new Function(block.split('</script>')[0]);
});

test('the board has a Sessions tab, an honest footer and one sidebar width', async () => {
  const board = await band('board');
  const ledger = board.tasksFrom([
    'key,started,project,name,cost_usd,turns,agent_minutes,tokens_total,tokens_output,reuse_pct,reused,new,callers_open,tests,level,model',
    'aaaabbbb-1,2026-12-25 10:00,demo,Below is a conversation log from a Claude Code coding sessio,0.42,3,5,100,10,,0,0,0,not run,full,m',
    'ccccdddd-1,2026-12-24 09:00,demo,old,unpriced,1,1,10,1,,0,0,0,not run,full,x',
    'eeeeffff-1,2026-12-23 09:00,demo,imported,0.10,1,1,10,1,,0,0,0,not run,import,m',
  ].join('\n'));
  const history = JSON.stringify({ sessions: [{ id: 'aaaabbbb', title: '</script><script>alert(1)</script>' }], checkpoints: [] });
  for (const html of [board.boardHtml([], Date.now()), board.boardHtml(ledger, Date.now(), '', history)]) {
    assert.match(html, /id="tab-sessions"/);
    assert.match(html, /data-tab="sessions"/);
    assert.ok(!html.includes('Nothing here is estimated.'));
    assert.ok(!html.includes('<script>alert(1)'));
    assert.match(html, /--rail-w:58px;--menu-w:212px;/);
    assert.match(html, /\.right\{margin-left:var\(--rail-w\)/);
    assert.ok(!/margin-left:(58|212)px/.test(html), 'no second copy of the sidebar width');
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.strictEqual(scripts.length, 1);
    new Function(scripts[0][1]);
  }
  const full = board.boardHtml(ledger, Date.now(), '', history);
  assert.ok(!full.includes('Below is a conversation log'));
  assert.match(full, /Sessions: 1 recorded, 1 imported \(may be estimated\), 1 with no known price\./);
  assert.match(full, /Active plan from the latest session/);
});

test('the board loads nothing from outside, clips no heading and pairs its panes', async () => {
  const board = await band('board');
  const html = board.boardHtml([], Date.now());
  assert.doesNotMatch(html, /googleapis|gstatic|ionicframework|ionicons|angular|jquery|dribbble|codepen|unpkg|jsdelivr|cdnjs|coffeescript|Montserrat|Cabin/i);
  assert.doesNotMatch(html, /Math\.random|\son(?:click|load|error|input|change)=/);
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
  // The heading sits in a padded card like every other, and nothing pulls a box or its text left of its edge.
  assert.match(html, /<section class="card pad" id="custom-head"><div class="card-head"><div class="ttl"><h3>Your charts<\/h3><button [^>]*data-about="about-custom"[^>]*>i<\/button><div class="sub vh" id="about-custom">Saved in this browser only\./);
  assert.doesNotMatch(css, /margin(?:-left)?:[^;}]*-\d|text-indent:-|(?:\.tab|\.stack|\.card|\.card-head|main)\{[^}]*overflow:hidden/);
  assert.match(html, /scrollMarginTop = document\.querySelector\('\.top'\)\.offsetHeight/);
  assert.match(css, /\.heat-row\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.corr-row\{display:grid;grid-template-columns:minmax\(300px,42fr\) minmax\(340px,58fr\)/);
  assert.match(css, /@media \(max-width:960px\)\{[^@]*\.heat-row,\.corr-row\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /@keyframes raise\{0%\{transform:scaleY\(\.01\)\}70%\{transform:scaleY\(1\.06\)\}100%\{transform:scaleY\(1\)\}\}/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{transition:none!important;animation:none!important/);
});

test('the insight of each chart follows its figures and never prints NaN', async () => {
  const { INSIGHT } = await band('board');
  const say = new Function(INSIGHT + '\nreturn evaluateChartInsight')();
  const money = (v) => '$' + v.toFixed(2);
  const ctx = { money, tok: String, fmt: money };
  const row = (cost, extra) => ({ label: 'S', cost, estimated: false, loops: 0, shrunk: null, tokens: 1000, ...extra });
  const signal = (id, data) => say(id, data, ctx).signal;

  assert.equal(signal('kpis', { rows: [row(1), row(1)] }), 'WEAK SAMPLE');
  assert.equal(signal('kpis', { rows: [row(1), row(1), row(1)] }), 'STEADY');
  assert.equal(signal('kpis', { rows: [row(9), row(1), row(1)] }), 'CONCENTRATED');
  assert.equal(signal('kpis', { rows: [row(1), row(1, { loops: 1 }), row(1)] }), 'ELEVATED');
  assert.match(say('kpis', { rows: [row(1), row(1), row(null)] }, ctx).text, /33% of sessions unpriced.*0 loops: CLEAN \/ LOW RISK/);

  const days = Array.from({ length: 84 }, (_, i) => ({ key: 'd' + i, label: 'Day ' + i, value: i === 83 ? 46.8 : 0, sessions: i === 83 ? 7 : 0 }));
  const activity = (picked) => say('activity', { days, picked, metric: 'agent time' }, ctx);
  assert.match(activity('').signal + activity('').text, /^LOW1\/84 days active, 1\.2%/);
  assert.match(activity('d83').signal + activity('d83').text, /^SPIKEDay 83: 100%.*7 sessions/);
  assert.match(activity('d10').signal + activity('d10').text, /^NONEDay 10: 0 sessions/);

  const series = (values, extra) => signal('series', { name: 'Cost', unit: 'session', sessions: 7, days: 1, points: values.map((value, i) => ({ label: 'p' + i, value })), ...extra });
  assert.equal(series([0, 0, 0, 0, 70], { unit: 'day' }), 'SPIKE');
  assert.equal(series([1, 2, 3, 4, 5, 6]), 'RISING');
  assert.equal(series([6, 5, 4, 3, 2, 1]), 'FALLING');
  assert.equal(series([3, 3, 3, 3]), 'FLAT');
  assert.equal(series([28, .3, .3, .3, .3, 17, .3]), 'VOLATILE');
  assert.equal(series([1, 5], { sessions: 2 }), 'WEAK SAMPLE');

  const peak = (values, focus) => say('peak', { slices: values.map((value, i) => ({ label: 'x' + i, value, tag: 'recorded' })), focus, by: 'model', metric: 'cost', sessions: 9 }, ctx);
  assert.equal(peak([90, 5, 5]).signal, 'CONCENTRATED');
  assert.equal(peak([4, 3, 3]).signal, 'BALANCED');
  assert.match(peak([90, 5, 4], 2).text, /^x2: \$4\.00, 4% of cost/);

  assert.match(say('cost', { steps: [{ label: 'a', value: 3, kind: 'recorded' }, { label: 'b', value: 1, kind: 'estimated' }], unpriced: 2, sessions: 6 }, ctx).text, /Biggest driver: a, \$3\.00 \(75%\)\. 75% recorded, 25% estimated\. 2 unpriced sessions excluded/);
  for (const [saved, tier] of [[25, 'HIGH'], [24, 'MODERATE'], [10, 'MODERATE'], [9, 'LOW'], [0, 'LOW']]) assert.equal(signal('saving', { saved, tokens: 100 - saved }), tier, String(saved));

  const corr = (extra) => say('corr', { x: 'Cost', y: 'Turns', r: .94, n: 7, out: { label: 'top', r: .21, share: .9, skewed: true }, ...extra }, ctx);
  assert.match(corr({}).text, /Outlier-driven: dropping top changes r from \+0\.94 to \+0\.21/);
  assert.equal(corr({ out: null }).signal, 'HIGH');
  assert.equal(corr({ r: -.5, out: null }).signal, 'MODERATE');
  assert.match(corr({ r: .05, out: null }).signal + corr({ r: .05, out: null }).text, /^LOW.*near-zero/);
  assert.equal(corr({ n: 2, r: null, out: null }).signal, 'WEAK SAMPLE');

  // A link is no reason to cut one of the two, and no chart but the first speaks of the tier.
  assert.doesNotMatch(corr({ r: .9, out: null }).decision, /trim/);
  assert.match(corr({ r: .9, out: null }).decision, /does not show that one causes the other/);
  const custom = (...values) => say('custom', { items: values.map((value, i) => ({ label: 'g' + i, value })), sample: 9 }, ctx);
  assert.equal(custom(10, 4).signal, 'HIGH');
  assert.equal(custom(10, 0).signal, 'HIGH');
  assert.equal(custom(10, 7).signal, 'MODERATE');
  for (const near of [[10, 9], [5, 5], [0, 0], [-10, -9]]) assert.equal(custom(...near).signal, 'LOW', String(near));
  for (const far of [[5, -5], [-10, -4]]) assert.equal(custom(...far).signal, 'HIGH', String(far));
  const decisions = [say('series', { name: 'Cost', unit: 'session', days: 6, sessions: 6, points: [6, 5, 4, 3, 2, 1].map((value, i) => ({ label: 'p' + i, value })) }, ctx),
    say('series', { name: 'Cost', unit: 'session', days: 6, sessions: 6, points: [3, 3, 3].map((value, i) => ({ label: 'p' + i, value })) }, ctx),
    peak([4, 3, 3]), say('cost', { steps: [3, 3, 3].map((value, i) => ({ label: 'x' + i, value, kind: 'recorded' })), unpriced: 0, sessions: 6 }, ctx),
    say('saving', { saved: 30, tokens: 70 }, ctx), custom(10, 9)].map((s) => s.decision);
  assert.equal(new Set(decisions).size, decisions.length);
  for (const text of decisions) assert.doesNotMatch(text, /Clean run|Guard tier/);

  // Nothing at all, one of a kind, and values that were never recorded.
  const blank = { name: 'Cost', metric: 'cost', by: 'model', unit: 'day', x: 'Cost', y: 'Turns', rows: [], days: [], points: [], slices: [], steps: [], items: [], picked: '', saved: 0, tokens: 0, sessions: 0, n: 0, r: null, out: null, sample: 0 };
  const odd = { ...blank, rows: [row(null), row(0), row(0)], points: [{ label: 'a', value: null }, { label: 'b', value: 0 }], items: [{ label: 'a', value: 0 }], sample: 5, sessions: 5, n: 5 };
  for (const id of ['kpis', 'activity', 'series', 'peak', 'cost', 'saving', 'corr', 'custom']) for (const data of [blank, odd]) {
    const out = say(id, data, ctx);
    for (const key of ['signal', 'tone', 'text', 'decision']) assert.ok(typeof out[key] === 'string' && out[key] !== '' && !/NaN|undefined|Infinity/.test(out[key]), id + ' ' + key + ': ' + out[key]);
  }
});

test('the board has Agents and Invoices tabs, avatars on sessions and an Invoice button per project', async () => {
  const board = await band('board');
  const saved = board.boardHtml([], Date.now());
  const live = board.boardHtml([], Date.now(), '', null, true);
  for (const html of [saved, live]) {
    for (const id of ['tab-agents', 'tab-invoices', 'inv-projcards', 'agents-badge']) assert.ok(html.includes('id="' + id + '"'), id);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.strictEqual(scripts.length, 1);
    new Function(scripts[0][1]);
    assert.match(html, /'invoices\?project=' \+ encodeURIComponent\(name\)/);
    assert.match(html, /B\.agentStack && B\.agentStack\(s\.agents, s\.id\)/);
    assert.ok(!/(src|href)="https?:|@import|url\(https?:/.test(html), 'no external request');
  }
  assert.ok(!saved.includes('/api/invoices') && live.includes('/api/invoices'), 'only the served page can bill');
  assert.ok(!saved.includes('/api/git') && live.includes("'/api/git/'"), 'only the served page can act on a repository');
  for (const html of [saved, live]) for (const id of ['s-view-git', 'g-panel', 'g-offline', 'g-saved']) assert.ok(html.includes('id="' + id + '"'), id);
  assert.match(live, /@media print\{/);
});

test('the Agents tab has its own four views, and builds nothing from run text as markup', async () => {
  const { AGENTS, AGENTS_TAB } = await band('agents');
  new Function(AGENTS);
  assert.match(AGENTS, /\['roster', 'Roster'\], \['runs', 'Runs'\], \['cache', 'Reuse Cache'\], \['library', 'Templates'\]/);
  for (const other of ['All Sessions', 'Checkpoints', 'Loops', 'Debt Notes']) assert.ok(!AGENTS_TAB.includes(other), other);
  assert.match(AGENTS, /byId\('nav-tabs'\)\.hidden = true/);
  assert.match(AGENTS, /Need 2\+ runs to compare/);
  assert.match(AGENTS, /el\(who, 'div', 'sub', role\(a\.type, a\.name\)\)/);
  assert.doesNotMatch(AGENTS, /innerHTML|insertAdjacentHTML|document\.write|<script/);
});

// ---- pages of 20 ----

const make = (n, one) => Array.from({ length: n }, (_, i) => one(i));
const barOf = (box) => box.querySelectorAll('.pager')[0] || null;
const press = (box, label) => { barOf(box).querySelectorAll('button').find((b) => b.getAttribute('aria-label') === label).click(); };
const showing = (box) => (barOf(box) ? barOf(box).children[0].textContent : null);
const type = (input, value) => { input.value = value; input.dispatchEvent({ type: 'input' }); };

test('Projects shows 20 sessions a page, and a filter, a sort or a period starts at page 1', async () => {
  const b = await run(make(23, (i) => task(i, { cost: i, unpriced: i === 5 })), []);
  b.open('projects');
  const rows = () => b.byId('rows').children, foot = b.byId('rows-pager');
  assert.equal(rows().length, 20);
  assert.equal(showing(foot), 'Showing 1-20 of 23');
  press(foot, 'Next page');
  assert.deepEqual([rows().length, showing(foot)], [3, 'Showing 21-23 of 23']);
  b.page.document.querySelector('[data-tab="overview"]').click(); b.page.flush(); b.open('projects');
  assert.equal(rows().length, 3, 'drawn again, still on page 2');
  type(b.byId('q'), 'Task');
  assert.deepEqual([rows().length, showing(foot)], [20, 'Showing 1-20 of 23']);
  type(b.byId('q'), 'Task 2');
  assert.deepEqual([rows().length, showing(foot)], [4, null], 'one page needs no buttons');
  type(b.byId('q'), '');
  press(foot, 'Page 2');
  const cost = b.byId('rows-head').children[2], first = () => rows()[0].children[2].textContent;
  cost.children[0].click();
  assert.deepEqual([first(), showing(foot), cost.getAttribute('aria-sort')], ['$22.00', 'Showing 1-20 of 23', 'descending']);
  press(foot, 'Next page');
  assert.equal(rows()[2].children[2].textContent, 'unpriced', 'what has no cost comes last');
  cost.children[0].click();
  assert.equal(first(), '$0.00');
  press(foot, 'Next page');
  assert.equal(rows()[2].children[2].textContent, 'unpriced', 'in both directions');
  cost.children[0].click();
  assert.match(rows()[0].textContent, /^Task 0/, 'the third press is the usual order again');
  press(foot, 'Next page');
  b.page.document.querySelector('[data-period="90"]').click(); b.page.flush();
  assert.equal(rows().length, 20);
});

test('the session list pages and keeps its page when one is opened, and a chart can reveal a later one', async () => {
  const tasks = make(45, (i) => task(i));
  const b = await run(tasks, tasks.map((t) => summary(t, { lastActive: Date.parse(t.started) })));
  b.open('sessions');
  const list = b.byId('s-list'), items = () => list.querySelectorAll('.s-item');
  assert.deepEqual([items().length, showing(list)], [20, 'Showing 1-20 of 45']);
  press(list, 'Page 3');
  assert.equal(items().length, 5);
  items()[1].children[0].click();
  assert.deepEqual([items().length, showing(list)], [5, 'Showing 41-45 of 45']);
  type(b.byId('s-q'), 'Task');
  assert.equal(showing(list), 'Showing 1-20 of 45');
  b.page.window.bandana.openSession('sess0030');
  assert.equal(showing(list), 'Showing 21-40 of 45');
  assert.match(list.querySelector('.s-item.on').textContent, /Task 30/);
});

test('notes and kanban columns page, and card titles lose their Markdown marks but not their text', async () => {
  const state = JSON.stringify({ session: 's', memory: 'on', reason: 'default', backend: 'jsonl', counts: { session: 3, file: 1 }, tree: [{ depth: 0, status: 'active', title: '**Ship** it' }], nodes: make(40, (i) => ({ type: 'note', title: i === 1 ? '**Fix** `parseCsv` now' : 'note ' + i })) });
  const titled = make(25, (i) => summary(task(i), { loops: 0, title: i ? 'Run ' + i : '* **Fix the login** now' }));
  const b = await run([task(0)], titled, state);
  b.open('memory');
  const seen = () => b.byId('notes').children.filter((tr) => !tr.hidden).map((tr) => tr.children[1].textContent);
  assert.deepEqual([seen().length, seen()[0], showing(b.byId('notes-pager'))], [20, 'note 0', 'Showing 1-20 of 40']);
  assert.equal(seen()[1], 'Fix parseCsv now', 'marks go');
  press(b.byId('notes-pager'), 'Next page');
  assert.deepEqual([seen().length, seen()[0]], [20, 'note 20']);
  const done = b.byId('kanban').children[3];
  assert.deepEqual([done.querySelectorAll('.ticket').length, showing(done)], [20, 'Showing 1-20 of 25']);
  assert.equal(done.querySelector('.task-title').textContent, 'Fix the login now');
  assert.equal(b.byId('kanban').children[0].querySelectorAll('.empty-box').length, 1);
  assert.match(b.html, /<span class="pill">session 3<\/span> <span class="pill">file 1<\/span>/);
  const plain = b.page.window.bandana.plainTitle;
  for (const same of ['src/**/*.ts and test/**', '**kwargs in the call', 'fix __init__.py', '2 * 3', '**', '- ']) assert.equal(plain(same), same);
  assert.equal(plain('## Plan **b**'), 'Plan b');
});

test('page numbers keep the ends, the page and its neighbours', async () => {
  const b = await run([task(0)], []);
  const { createPaginator, renderPaginationBar } = b.page.window.bandana;
  const at = (total, page) => {
    const p = createPaginator('t' + total + '-' + page);
    p.reveal((page - 1) * 20, 'k'); p.slice(make(total, (i) => i), 'k');
    const bar = renderPaginationBar(p, () => {}, b.byId('main'));
    return bar && bar.children[1].children.map((c) => c.textContent).join(' ');
  };
  assert.equal(at(20, 1), null);
  assert.equal(at(144, 1), 'Prev 1 2 3 ... 8 Next');
  assert.equal(at(400, 10), 'Prev 1 ... 9 10 11 ... 20 Next');
  assert.equal(at(144, 8), 'Prev 1 ... 6 7 8 Next');
  assert.equal(at(140, 4), 'Prev 1 2 3 4 5 6 7 Next');
});

test('the theme switch, the pin, toasts and sorting work without storage or a server', async () => {
  const b = await run(make(3, (i) => task(i)), [], '', null, { noStorage: true });
  const { toast, busy } = b.page.window.bandana, root = b.page.document.documentElement;
  assert.ok(!b.byId('density') && !/density|>Compact</i.test(b.html), 'compact is the only density');
  assert.match(b.html, /:root\{color-scheme:light;--gap:10px;--card-pad:12px;/);
  const pin = b.byId('pin'), named = () => [root.getAttribute('data-rail'), pin.getAttribute('aria-label'), pin.getAttribute('aria-pressed'), pin.title, pin.textContent];
  assert.deepEqual(named(), ['auto', 'Pin sidebar', 'false', 'Pin sidebar', '']);
  pin.click();
  assert.deepEqual(named(), ['pinned', 'Unpin sidebar', 'true', 'Unpin sidebar', '']);
  const flip = b.page.document.querySelector('.switch__input');
  assert.equal(flip.getAttribute('role'), 'switch');
  for (const [on, theme] of [[true, 'dark'], [false, 'light']]) {
    flip.checked = on; flip.fire('change');
    assert.equal(root.getAttribute('data-theme'), theme);
  }
  toast('<img src=x onerror=alert(1)>');
  assert.equal(b.byId('toasts').querySelectorAll('img').length, 0);
  assert.match(b.byId('toasts').textContent, /<img src=x/);
  b.byId('toasts').querySelector('button').click();
  assert.equal(b.byId('toasts').children.length, 0);
  for (let i = 0; i < 9; i++) toast('n' + i);
  assert.equal(b.byId('toasts').children.length, 4);
  const button = b.byId('share'); busy(button, true);
  assert.deepEqual([button.disabled, button.textContent], [true, 'Share card'], 'a waiting button keeps its label');
  busy(button, false);
  assert.equal(button.disabled, false);
  b.byId('q').value = 'x'; b.byId('q').parentNode.querySelector('.clear').click();
  assert.equal(b.byId('q').value, '');
});

test('the theme is remembered, and one that is not known is light', async () => {
  const { dom } = require('./dom');
  const html = (await band('board')).boardHtml([], Date.now());
  const early = /<head>[\s\S]*?<script type="text\/javascript">([\s\S]*?)<\/script>/.exec(html)[1];
  for (const [saved, night, theme, on] of [[null, true, 'light', false], ['light', true, 'light', false], ['dark', false, 'dark', true], ['system', true, 'system', true], ['system', false, 'system', false], ['<b>', true, 'light', false]]) {
    const page = dom(html), names = Object.keys(page.globals), root = page.document.documentElement;
    if (saved) page.globals.localStorage.setItem('bandana-board-theme', saved);
    page.window.matchMedia = () => ({ matches: night, addEventListener() {} });
    root.setAttribute('data-theme', 'light');
    new Function('localStorage', 'document', early)(page.globals.localStorage, page.document);
    assert.equal(root.getAttribute('data-theme'), theme, 'before the first paint: ' + saved);
    new Function(...names, page.scripts[0])(...names.map((n) => page.globals[n]));
    const flip = page.document.getElementById('theme');
    assert.deepEqual([root.getAttribute('data-theme'), flip.checked], [theme, on], String(saved));
    flip.checked = !on; flip.fire('change');
    assert.equal(page.globals.localStorage.getItem('bandana-board-theme'), on ? 'light' : 'dark');
  }
});

// ---- the served page, against a stand-in server ----

const sessionApi = (url) => (url.startsWith('/api/sessions?') ? { ...summary(task(0)), timeline: [], files: [], saved: [] } : url === '/api/sessions' ? { sessions: [summary(task(0))], checkpoints: [] } : null);

test('Changes shows 20 of 144 files, stages every safe one and never discards on the first press', async () => {
  const file = (i) => ({ path: 'src/f' + String(i).padStart(3, '0') + '.js', status: i % 2 ? 'M' : '?', added: i, deleted: 0, secretFile: i === 0, secretHit: i === 1 });
  const info = { ok: true, branch: 'main', ahead: 0, behind: 0, host: null, operation: null, stashes: 0, staged: [], unstaged: make(144, file), untracked: [], conflicted: [] };
  const b = await run([task(0)], [summary(task(0))], '', null, { api: (url, options) => {
    if (url.startsWith('/api/git/projects')) return { ok: true, projects: [{ id: 'p1', name: 'demo' }], current: 'p1' };
    if (url.startsWith('/api/git/status')) return info;
    if (url.startsWith('/api/git/branches')) return { ok: true, current: 'main', branches: ['main'] };
    if (url === '/api/git/stage') return { ok: true, staged: 142, skipped: [] };
    if (url.startsWith('/api/git/push/preview')) return { ok: true, commits: 1, files: 1, from: 'main', remote: 'origin', branch: 'work', head: 'abc', urls: ['x'], behind: 0, subjects: ['s'], scan: { hard: [], soft: [] }, protected: false };
    if (url === '/api/git/push') return { ok: true };
    return sessionApi(url, options);
  } });
  b.open('sessions'); await b.settle();
  b.byId('s-view-git').click(); await b.settle();
  const body = b.byId('g-body'), rows = () => body.querySelectorAll('.g-row'), find = (text) => body.querySelectorAll('button').find((x) => x.textContent === text);
  assert.deepEqual([rows().length, showing(body)], [20, 'Showing 1-20 of 144']);
  assert.match(body.textContent, /Changes \(144\)/);
  assert.equal(body.querySelectorAll('.st-m').length, 10);
  press(body, 'Page 8');
  assert.deepEqual([rows().length, showing(body)], [4, 'Showing 141-144 of 144']);
  find('Stage').click(); await b.settle();
  assert.equal(showing(body), 'Showing 141-144 of 144', 'staging one file keeps the page');
  find('Discard').click(); await b.settle();
  assert.ok(find('Confirm: Discard'));
  assert.ok(!b.page.calls.some((c) => c[1] === '/api/git/discard'));
  body.querySelector('.g-sort').children[2].children[0].click();
  assert.equal(showing(body), 'Showing 1-20 of 144');
  assert.match(rows()[0].textContent, /f143\.js\+143 -0/);
  find('Stage All Safe (142)').click(); await b.settle();
  const [, , sent, headers] = b.page.calls.filter((c) => c[1] === '/api/git/stage').pop();
  assert.equal(sent.all, true);
  assert.equal(headers['x-bandana-token'], 'test-token');
  assert.match(b.byId('toasts').textContent, /142 staged/);
  const push = b.byId('g-head').querySelectorAll('button').find((x) => x.textContent === 'Push');
  push.click();
  assert.equal(push.disabled, true, 'off while the preview loads');
  await b.settle();
  const send = b.byId('s-dialog').querySelectorAll('button').find((x) => x.textContent === 'Push');
  send.click(); send.click(); await b.settle();
  assert.equal(b.page.calls.filter((c) => c[1] === '/api/git/push').length, 1, 'two fast clicks push once');
});

test('Agents runs and Invoice history show 20 of 25, and a filter or another project starts at page 1', async () => {
  const runOf = (i) => ({ runId: 'r' + i, agentType: 'a:scout', agentName: 'scout', status: 'done', sessionId: 'sess0000', project: 'alpha', scopeKey: 'repo', startedAt: 1e12 + i, durationMs: i ? i * 1000 : null, tokens: null, model: 'claude-opus-5-5', filesRead: [], filesEdited: [], freshness: { decision: 'reuse', reason: 'same' } });
  const invoice = (i) => ({ id: 'i' + i, invoiceNumber: 'BND-' + i, status: 'draft', issueDate: '2026-12-20', customer: 'Acme', total: '$1.00', project: i < 24 ? 'alpha' : 'beta' });
  const b = await run(make(30, (i) => task(i)), [], '', null, { api: (url) => {
    if (url.includes('/summary')) return { ok: true, summary: 'found it' };
    if (url.startsWith('/api/agents/runs/')) return { ok: true, run: { ...runOf(1), scopeFiles: [] } };
    if (url.startsWith('/api/agents')) return { ok: true, runs: make(25, runOf), definitions: [], rollups: [], suggestions: [], reusable: make(21, (i) => ({ id: 't' + i, name: 'T' + i, baseAgent: 'a', successCount: 1, score: 1, dispatch: 'x' })), projects: ['alpha'], sessions: ['sess0000'] };
    if (url === '/api/invoices/meta') return { ok: true, issuer: {}, customers: [], invoices: make(25, invoice), nextNumber: 'BND-26', disclaimer: 'd' };
    return sessionApi(url);
  } });
  b.open('agents'); await b.settle();
  const runs = () => b.byId('ag-runs').children, foot = b.byId('ag-pager');
  assert.deepEqual([runs().length, showing(foot)], [20, 'Showing 1-20 of 25']);
  press(foot, 'Next page');
  assert.equal(runs().length, 5);
  runs()[0].click();
  assert.deepEqual([runs().length, showing(foot)], [6, 'Showing 21-25 of 25'], 'opening a row keeps the page');
  const head = () => b.byId('ag-head').children[0].children;
  head()[4].children[0].click();
  assert.deepEqual([head()[4].getAttribute('aria-sort'), b.byId('ag-sort').value, showing(foot)], ['descending', 'duration', 'Showing 1-20 of 25']);
  press(foot, 'Next page');
  b.byId('ag-state').value = 'done'; b.byId('ag-state').dispatchEvent({ type: 'change' }); await b.settle();
  assert.equal(showing(foot), 'Showing 1-20 of 25');
  assert.equal(showing(b.byId('ag-cache')), 'Showing 1-20 of 25');
  assert.equal(showing(b.byId('ag-library')), 'Showing 1-20 of 21');

  b.open('invoices'); await b.settle();
  const past = b.byId('inv-history');
  assert.deepEqual([past.querySelectorAll('.fact').length, showing(past)], [20, 'Showing 1-20 of 25']);
  press(past, 'Next page');
  assert.equal(past.querySelectorAll('.fact').length, 5);
  const project = b.byId('inv-form').querySelector('select');
  project.value = 'alpha'; project.dispatchEvent({ type: 'change' });
  assert.deepEqual([past.querySelectorAll('.fact').length, showing(past)], [20, 'Showing 1-20 of 24']);
  assert.equal(showing(b.byId('inv-form')), null, '15 sessions of one project fit on a page');
});

// ---- the PR Pipeline view ----

const T0 = Date.UTC(2026, 11, 20, 10);
const pipelineRecord = (extra = {}) => {
  const f = (i, more) => ({ id: 'f1-' + i, round: 1, severity: ['critical', 'high', 'medium', 'low'][i % 4], file: 'src/a.js', line: i, title: 'Finding ' + i, detail: '<img src=x onerror=alert(1)>', suggestedFix: '', status: 'open', resolutionCommit: null, replyText: '', sync: 'posted', threadResolved: false, repeatOf: null, humanNote: '', ...more });
  const findings = [f(1, { status: 'fixed', resolutionCommit: 'abc1234567890', sync: 'resolved', threadResolved: true }), f(2, { status: 'rejected', sync: 'replied', replyText: 'Not changed: it is meant to be so.' }), ...make(23, (i) => f(i + 3))];
  return {
    id: 'pl-abcdefgh-012345', project: 'demo', title: 'Fix <script>alert(1)</script> lock', state: 'judging', rev: 4, base: 'main', createdAt: T0, updatedAt: T0, command: '/bandana-task-to-pr pl-abcdefgh-012345',
    task: { source: 'issue', issue: 42, url: 'https://github.com/o/r/issues/42', untrusted: true, text: 'Please <b>fix</b>' }, limits: { maxRounds: 6, maxBudgetUsd: 2, maxTokens: null, severityFloor: 'medium' },
    plan: { goal: 'Retry the lock', steps: ['Add a retry'], files: ['src/'], testCommand: 'npm test', noTests: '', risks: ['None known'] }, planHash: 'a'.repeat(64), goApprovedAt: T0 + 60000, approval: { via: 'dashboard', said: '' },
    worktree: { path: '.claude/worktrees/bandana-42-fix', inside: true, branch: 'bandana/42-fix', baseSha: 'b'.repeat(40), checkpoint: 'cp1', warnings: [], removedAt: null },
    gate: { at: T0, sha: 'c'.repeat(40), passed: true, problems: [], tests: { status: 'passed', command: 'npm test', tail: '', durationMs: 4000 }, secrets: { status: 'clean', hard: [], soft: [] }, scope: { unexpected: ['notes.md'], count: 1 }, stats: { files: 2, added: 10, deleted: 1, debt: 0 } },
    pr: { mode: 'remote', type: 'github', host: 'github.com', number: 7, url: 'https://github.com/o/r/pull/7', draft: false, ci: { state: 'passing', checks: [{ name: 'ci', state: 'success' }] }, others: [], syncedAt: T0 },
    rounds: [{ n: 1, startedAt: T0 + 300000, endedAt: T0 + 360000, raised: 25, belowFloor: 0 }], findings, ledger: [{ id: 'f1-2', round: 1, file: 'src/a.js', line: 2, summary: 'Finding 2', rejectionReason: 'it is meant to be so', overriddenByHuman: false, by: 'agent' }],
    counts: { open: 23, fixed: 1, rejected: 1, needs_human: 0 }, spend: { usd: 0.42, tokens: 51000, entries: [] }, stop: null, busy: null, notices: [], cleanSha: null,
    history: [['draft', 0], ['planned', 30000], ['awaiting_go', 30000], ['worktree_ready', 65000], ['pre_review_gate', 200000], ['pr_open', 210000], ['reviewing', 300000], ['judging', 360000]].map(([state, at]) => ({ state, at: T0 + at, round: 0 })), ...extra,
  };
};
async function pipelinePage(record, answer = () => null, address = '') {
  const row = (r) => ({ id: r.id, title: r.title, issue: 42, state: r.state, round: r.rounds.length, maxRounds: 6, approved: Boolean(r.goApprovedAt) });
  const info = { ok: true, branch: 'main', ahead: 0, behind: 0, host: { host: 'github.com', repo: 'o/r', known: false, link: '' }, operation: null, stashes: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  const b = await run([task(0)], address ? [] : [summary(task(0))], '', null, { hash: address, api: (url, options) => answer(url, options) || (
    url.startsWith('/api/git/projects') ? { ok: true, projects: [{ id: 'p1', name: 'demo' }], current: 'p1' }
      : url.startsWith('/api/git/status') ? info
        : url.startsWith('/api/git/branches') ? { ok: true, current: 'main', branches: ['main', 'dev'] }
          : url.startsWith('/api/git/pipelines?') ? { ok: true, pipelines: [row(record)], total: 1, page: 1, pages: 1 }
            : url.startsWith('/api/git/pipelines/') ? { ok: true, pipeline: record }
              : url.startsWith('/api/git/issues?') ? { ok: true, issues: [{ number: 42, title: 'Lock', state: 'open', labels: [], assignees: [], author: 'x', updated: null }] } : sessionApi(url, options)) });
  if (!address) { b.open('sessions'); await b.settle(); b.byId('s-view-git').click(); }
  await b.settle();
  const tab = async (name) => { b.byId('g-tabs').querySelectorAll('button').find((x) => x.textContent === name).click(); await b.settle(); };
  const find = (box, text) => box.querySelectorAll('button').find((x) => x.textContent === text);
  return { b, tab, find, body: b.byId('g-body') };
}

test('PR Pipeline draws three lanes, the running step, 20 findings a page and the ledger, all as text', async () => {
  const { b, tab, body } = await pipelinePage(pipelineRecord());
  assert.deepEqual(b.byId('g-tabs').children.map((x) => x.textContent), ['Changes & Sync', 'Conflicts', 'Issues', 'PR Pipeline', 'PRs / History', 'Account & Hosts']);
  await tab('PR Pipeline');
  assert.match(body.querySelector('.pl-pick').textContent, /^#42 Fix <script>.* · Round 1\/6 · Judging$/);
  assert.equal(body.querySelector('.pl-heads').textContent, 'YouAgentFresh Reviewer');
  assert.equal(body.querySelectorAll('.pl-node').length, 12);
  assert.match(body.querySelector('.pl-loop').textContent, /Review Loop · Round 1 \/ 6/);
  assert.equal(body.querySelectorAll('.pl-loop')[0].querySelectorAll('.pl-node').length, 4);
  const active = body.querySelectorAll('.pl-node.active');
  assert.deepEqual([active.length, active[0].querySelector('.pl-name').textContent], [1, 'Judge Each Finding']);
  assert.equal(body.querySelectorAll('.pl-node.done').length, 8);
  const lists = body.querySelectorAll('section'), findings = lists.find((s) => /^Findings/.test(s.textContent)), ledger = lists.find((s) => /^Rejected Findings Ledger \(1\)/.test(s.textContent));
  assert.deepEqual([findings.querySelectorAll('.pl-find').length, showing(findings)], [20, 'Showing 1-20 of 25']);
  press(findings, 'Page 2');
  assert.match(findings.textContent, /Fixed in abc1234567.*Resolved on GitHub/);
  assert.match(findings.textContent, /<img src=x onerror/);
  assert.equal(body.querySelectorAll('img').length + body.querySelectorAll('script').length, 0, 'text of a repository or host never becomes markup');
  assert.match(ledger.textContent, /Rejected: it is meant to be so/);
  assert.match(body.querySelector('.pl-stats').textContent, /Rounds1 \/ 6.*Testspass.*Secret scanclean.*1 file outside.*CIpassing.*\$0\.42 of \$2\.00/);
  body.querySelectorAll('.pl-name').find((x) => x.textContent === 'Plan').click();
  assert.match(body.textContent, /Retry the lock/);
});

test('the address the strip opens lands on the pipeline, also with no session recorded', async () => {
  const { body } = await pipelinePage(pipelineRecord(), (url) => (url === '/api/sessions' ? { ok: true, sessions: [], checkpoints: [] } : null), '#pr-pipeline');
  assert.equal(body.querySelectorAll('.pl-node').length, 12);
});

test('the strip opens the project it came from, until another session is picked', async () => {
  const asked = [];
  const { b } = await pipelinePage(pipelineRecord(), (url) => {
    if (url.startsWith('/api/git/pipelines?')) asked.push(/project=(\w+)/.exec(url)[1]);
    if (url === '/api/sessions') return { ok: true, sessions: [0, 1].map((i) => summary(task(i), { lastActive: NOW - i })), checkpoints: [] };
    return url.startsWith('/api/git/projects') ? { ok: true, projects: [], current: 'other', pipeline: 'p1' } : null;
  }, '#pr-pipeline');
  assert.ok(asked.length && asked.every((p) => p === 'p1'), asked.join());
  const others = b.byId('s-list').querySelectorAll('.s-main');
  others[1].click(); await b.settle();
  assert.deepEqual([b.byId('s-detail').hidden, b.byId('g-panel').hidden], [false, true], 'a session opens its own view');
  b.byId('s-view-git').click(); await b.settle();
  assert.equal(asked.at(-1), 'other');
});

test('Git waits for the picked session: no repository of the last one, and a late answer changes nothing', async () => {
  const waits = [];
  let hold = false;
  const { b, body } = await pipelinePage(pipelineRecord(), (url) => {
    if (url === '/api/sessions') return { ok: true, sessions: [0, 1, 2].map((i) => summary(task(i), { lastActive: NOW - i })), checkpoints: [] };
    if (!url.startsWith('/api/git/projects')) return null;
    return hold ? new Promise((done) => waits.push(done)) : { ok: true, projects: [], current: '' };
  });
  const head = b.byId('g-head'), pick = (i) => { b.byId('s-list').querySelectorAll('.s-main')[i].click(); b.byId('s-view-git').click(); };
  assert.match(body.textContent, /no Git repository/);
  hold = true;
  pick(1); await b.settle();
  b.byId('g-tabs').querySelectorAll('button')[0].click(); await b.settle();
  for (const box of [head, body]) assert.match(box.textContent, /^Loading/, 'a tab pressed early keeps waiting');
  const first = waits.length;
  pick(2); await b.settle();
  assert.ok(waits.length > first);
  waits.slice(0, first).forEach((done) => done({ ok: true, projects: [{ id: 'p9', name: 'late' }], current: 'p9' })); await b.settle();
  assert.match(head.textContent, /^Loading/, 'the answer for the session before is dropped');
  waits.slice(first).forEach((done) => done({ ok: false, error: 'server is busy' })); await b.settle();
  assert.equal(body.textContent, '');
  hold = false;
  b.byId('g-tabs').querySelectorAll('button')[0].click(); await b.settle();
  assert.match(body.textContent, /no Git repository/, 'a tab pressed after a failure asks again');
});

test('the go sends the hash of the plan on show, and a merge takes two presses', async () => {
  const waiting = pipelineRecord({ state: 'awaiting_go', goApprovedAt: null, approval: null, worktree: null, gate: null, pr: null, rounds: [], findings: [], ledger: [], counts: { open: 0, fixed: 0, rejected: 0, needs_human: 0 }, history: [{ state: 'draft', at: T0 }, { state: 'planned', at: T0 }, { state: 'awaiting_go', at: T0 }] });
  const one = await pipelinePage(waiting);
  await one.tab('PR Pipeline');
  assert.match(one.body.textContent, /Nothing is created or changed before you say go/);
  assert.ok(one.find(one.body, 'Revise Plan'));
  one.find(one.body, 'Approve & Copy Go').click(); await one.b.settle();
  const sent = one.b.page.calls.find((c) => c[1].endsWith('/approve'));
  assert.deepEqual([sent[0], sent[2].confirm, sent[2].planHash, sent[3]['x-bandana-token']], ['POST', true, 'a'.repeat(64), 'test-token']);

  const clean = await pipelinePage(pipelineRecord({ state: 'clean_pr', cleanSha: 'c'.repeat(40) }));
  await clean.tab('PR Pipeline');
  const merges = () => clean.b.page.calls.filter((c) => c[1].endsWith('/merge'));
  clean.find(clean.body, 'Merge PR').click(); await clean.b.settle();
  const dialog = clean.b.byId('s-dialog');
  assert.match(dialog.textContent, /#7 on github\.com into main.*Checks: passing.*Threads resolved: 1 of 25/);
  clean.find(dialog, 'Merge into main').click(); await clean.b.settle();
  assert.equal(merges().length, 0, 'the first press only asks');
  clean.find(dialog, 'Confirm: Merge into main').click(); await clean.b.settle();
  assert.deepEqual([merges().length, merges()[0][2].confirm], [1, true]);
});

test('an issue row starts a pipeline, and a stop shows its reason with a way on', async () => {
  const { b, tab, find, body } = await pipelinePage(pipelineRecord({ state: 'awaiting_human', stop: { kind: 'budget', message: 'Budget hit: $2.10 of $2.00. Needs you.', at: T0 } }), (url, options) => (options && options.method === 'POST' && url === '/api/git/pipelines' ? { ok: true, pipeline: pipelineRecord() } : null));
  await tab('Issues');
  find(body, 'Task to PR').click(); await b.settle();
  find(b.byId('s-dialog'), 'Create pipeline').click(); await b.settle();
  const made = b.page.calls.find((c) => c[0] === 'POST' && c[1] === '/api/git/pipelines')[2];
  assert.deepEqual([made.issue, made.maxRounds, made.maxBudgetUsd, made.severityFloor, made.project], ['42', '6', '2', 'medium', 'p1']);
  assert.equal(body.querySelectorAll('.pl-node.paused').length, 1);
  assert.match(body.querySelector('.pl-stop').textContent, /Budget hit: \$2\.10 of \$2\.00\. Needs you\..*Go on/);
});

test('a saved board shows its pipelines without buttons that act, and says why', async () => {
  const { boardHtml } = await band('board');
  const history = { sessions: [], checkpoints: [], pipelines: [pipelineRecord()] };
  const html = boardHtml([task(0)], NOW, '', history);
  assert.ok(!html.includes('/api/git') && !html.includes('<script>alert'));
  const page = dom(html);
  const names = Object.keys(page.globals);
  page.globals.location.hash = '#pr-pipeline';
  new Function(...names, page.scripts[0])(...names.map((k) => page.globals[k]));
  page.flush();
  const saved = page.document.getElementById('g-saved');
  assert.equal(page.document.getElementById('g-panel').hidden, false, 'its own address opens it');
  assert.match(saved.textContent, /read-only\. Host and worktree actions need the live board at 127\.0\.0\.1/);
  assert.equal(saved.querySelectorAll('.pl-node').length, 12);
  assert.match(saved.textContent, /Rejected Findings Ledger \(1\)/);
  for (const text of ['Override', 'Merge PR', 'Approve & Copy Go', 'Cleanup Worktree']) assert.ok(!saved.querySelectorAll('button').some((x) => x.textContent === text), text);
});

// ---- the Knowledge Graph tab ----

const EVIL = '<script>alert(1)</script>';
const graphNode = (id, type, extra) => ({ id, type, label: id, path: '', summary: '', status: '', sessionId: '', hitCount: 1, estTokens: 10, lastSeenTs: NOW, pinned: 0, test: false, score: 0.5, decay: 1, ...extra });
const graphEdge = (from, rel, to, extra) => ({ id: from + '|' + rel + '|' + to, from, rel, to, sessionId: 'sess0000-full', weight: 1, ts: NOW, meta: {}, decay: 0.9, ...extra });
// One session that edited 45 files; the first is imported by a test, and a command failed.
function graphOf(session = 'sess0000-full') {
  const files = Array.from({ length: 45 }, (_, i) => graphNode('file:src/f' + i + '.js', 'file', { label: 'src/f' + i + '.js', path: 'src/f' + i + '.js', score: 0.9 - i / 100 }));
  const nodes = [graphNode('sess:' + session, 'session', { label: 'Work ' + EVIL, sessionId: session, score: 1 }), ...files,
    graphNode('file:tests/f0.test.js', 'file', { label: 'tests/f0.test.js', path: 'tests/f0.test.js', test: true }),
    graphNode('cmd:1', 'command', { label: 'npm test ' + EVIL, key: true }), graphNode('err:1', 'error', { label: 'Error: ' + EVIL, summary: '<img src=x onerror=alert(1)>', status: 'open' })];
  const edges = [...files.map((f) => graphEdge('sess:' + session, 'edited', f.id)), graphEdge('file:tests/f0.test.js', 'imports', 'file:src/f0.js', { sessionId: '' }),
    graphEdge('sess:' + session, 'ran', 'cmd:1'), graphEdge('cmd:1', 'failed_with', 'err:1')];
  return { ok: true, project: 'p1', projects: [{ key: 'p1', name: 'demo' }], session, hops: 1, nodes, edges, rankedIds: nodes.map((n) => n.id), truncatedCount: 0, cli: 'node "x.js" kg',
    stats: { nodes: nodes.length, edges: edges.length, graphNodes: 90, graphEdges: 90, byType: { session: 1, file: 46, command: 1, error: 1 }, hubs: [] },
    contextSliceText: 'Files: src/f0.js ' + EVIL, contextSliceEstTokens: 610, availableSessions: [{ id: session, title: 'Work ' + EVIL, nodes: 49, edges: 48, lastSeenTs: NOW }, { id: 'other', title: 'Other', nodes: 2, edges: 1, lastSeenTs: NOW }] };
}
// The served page asks for the list of projects first, then for the graph of the chosen one.
const KG_PROJECTS = [{ key: 'p1', name: 'demo', indexed: true, nodes: 90, sessions: 2, lastSeenTs: NOW }];
const kgApi = (answer = () => graphOf(), projects = KG_PROJECTS) => (url) => (url === '/api/kg' ? { ok: true, projects } : url.startsWith('/api/kg') ? answer(url) : null);
const openKg = async (b) => { b.open('kg'); await b.settle(); b.byId('kg-pick').querySelectorAll('.kg-card')[0].click(); await b.settle(); };
const kgCalls = (b) => b.page.calls.filter((c) => c[1].startsWith('/api/kg')).map((c) => c[1]);
const buttonOf = (box, text) => box.querySelectorAll('button').find((x) => x.textContent === text);

test('the Knowledge Graph tab sits directly above Invoices and draws one session as text only', async () => {
  const b = await run([task(0)], [summary(task(0))], '', null, { api: kgApi() });
  assert.deepEqual([...b.html.matchAll(/data-tab="(\w+)"/g)].map((m) => m[1]), ['overview', 'performance', 'analytics', 'projects', 'memory', 'sessions', 'agents', 'kg', 'invoices']);
  await openKg(b);
  const canvas = b.byId('kg-canvas');
  assert.equal(canvas.querySelectorAll('.kg-node').length, 49);
  assert.equal(canvas.querySelectorAll('.kg-edge').length, 48);
  assert.match(canvas.textContent, /Session \/ Trigger.*Edited & Read Files.*Commands & Errors/);
  assert.equal(b.byId('kg-meter').textContent, '49 nodes \u00b7 48 edges \u00b7 ~610 est. tokens');
  assert.deepEqual([b.byId('kg-copy').textContent, b.byId('kg-copy').disabled], ['Copy Context Slice', false]);
  b.byId('kg-preview').click();
  assert.deepEqual([b.byId('kg-slice').hidden, b.byId('kg-slice').textContent], [false, 'Files: src/f0.js ' + EVIL]);
  const tab = b.byId('tab-kg');
  assert.match(tab.textContent, /<script>alert\(1\)<\/script>/);
  assert.equal(tab.querySelectorAll('script').length + tab.querySelectorAll('img').length, 0);
  const pills = b.byId('kg-types').querySelectorAll('button');
  assert.deepEqual(pills.map((x) => x.textContent), ['Files46', 'Symbols0', 'Commands1', 'Errors1', 'Fixes / Checkpoints0', 'Decisions0', 'ReCAP0']);
  assert.ok(pills.at(-1).disabled, 'no plan, so nothing to filter');
  assert.ok(b.page.calls.filter((c) => c[1].startsWith('/api/kg')).every((c) => c[0] === 'GET' && c[3]['x-bandana-token'] === 'test-token'));
});

test('a node shows its upstream and downstream, and the edge table pages by 20 and starts again on a filter', async () => {
  const b = await run([task(0)], [], '', null, { api: kgApi((url) => graphOf(new URL('http://x' + url).searchParams.get('session') || undefined)) });
  await openKg(b);
  const node = (id) => b.byId('kg-canvas').querySelectorAll('.kg-node').find((g) => g.getAttribute('aria-label').endsWith(id));
  node('src/f0.js').click();
  assert.match(node('src/f0.js').getAttribute('class'), / at$/);
  assert.match(node('Work ' + EVIL).getAttribute('class'), / up$/);
  assert.match(node('tests/f0.test.js').getAttribute('class'), / down$/);
  assert.match(node('src/f1.js').getAttribute('class'), / dim$/, 'a file of the same session is not related through it');
  assert.match(b.byId('kg-side').textContent, /src\/f0\.js.*PPR score0\.900.*Recency100%.*Upstream \(1\).*Downstream \(1\).*Copy CLI Slice Command/);
  b.byId('kg-reset').click();
  assert.equal(b.byId('kg-canvas').querySelectorAll('.dim').length, 0);

  const rows = () => b.byId('kg-rows').querySelectorAll('tr').length;
  assert.equal(rows(), 20);
  assert.match(b.byId('kg-pager').textContent, /Showing 1.20 of 48/);
  const page2 = () => { buttonOf(b.byId('kg-pager'), '2').click(); assert.match(b.byId('kg-pager').textContent, /Showing 21.40 of 48/); };
  page2();
  b.byId('kg-rows').querySelectorAll('tr')[0].click();
  assert.match(b.byId('kg-pager').textContent, /Showing 21.40/, 'choosing a row keeps the page');
  assert.equal(b.byId('kg-canvas').querySelectorAll('.kg-edge').filter((g) => / at$/.test(g.getAttribute('class'))).length, 1);
  b.byId('kg-types').querySelectorAll('button')[3].click();
  assert.match(b.byId('kg-pager').textContent, /Showing 1.20 of 47/, 'a type filter starts at page 1');
  b.byId('kg-hops').querySelectorAll('button')[2].click(); await b.settle();
  assert.match(b.byId('kg-pager').textContent, /Showing 1.20/);
  assert.match(b.page.calls.at(-1)[1], /hops=2/);
});

test('the tab opens on the list of projects, draws the chosen one with its own sessions, and can switch', async () => {
  const projects = [...KG_PROJECTS, { key: 'p2', name: 'empty', indexed: false, nodes: 0, sessions: 1, lastSeenTs: NOW }];
  const api = kgApi((url) => {
    const asked = new URL('http://x' + url).searchParams;
    if (asked.get('project') === 'p2') return { ok: true, project: 'p2', projects };
    const whole = asked.get('session') === 'all';
    return { ...graphOf(), projects, ...(whole ? { session: 'all' } : {}), ...(asked.get('session') === 'idle' ? { session: 'all', noSession: true } : {}) };
  }, projects);
  const b = await run([task(0)], [], '', null, { api });
  const [project, session, hops] = ['kg-project', 'kg-session', 'kg-hops'].map((id) => b.byId(id));
  const last = () => kgCalls(b).at(-1);
  const labels = (box) => Array.from(box.children).map((x) => x.textContent);
  const choose = async (select, value) => { select.value = value; select.dispatchEvent({ type: 'change', target: select }); await b.settle(); };
  b.open('kg'); await b.settle();
  assert.deepEqual(kgCalls(b), ['/api/kg'], 'only the list is asked for');
  assert.deepEqual(labels(project), ['Choose a project (2)', 'demo (2 sessions \u00b7 90 nodes)', 'empty (1 session \u00b7 not indexed yet)']);
  assert.deepEqual([b.byId('kg-pick').querySelectorAll('.kg-card').length, b.count('tab-kg', 'svg'), b.byId('kg-clear').hidden], [2, 0, true]);
  await choose(project, 'p1');
  assert.match(last(), /project=p1&session=all/);
  assert.equal(labels(session)[0], 'All sessions in demo');
  assert.deepEqual([b.byId('kg-pick').children.length, b.count('tab-kg', 'svg'), b.byId('kg-clear').hidden], [0, 1, false]);
  assert.deepEqual([session.value, session.children.length], ['all', 3]);
  assert.deepEqual([labels(hops), Array.from(hops.children).some((x) => x.disabled)], [['Sessions', '1-Hop Deps', 'Whole Project'], false]);
  hops.children[0].click();
  assert.deepEqual([b.byId('tab-kg').getAttribute('aria-busy'), b.byId('kg-shown').textContent], ['true', 'Loading\u2026'], 'a choice shows at once that it was taken');
  await b.settle();
  assert.equal(b.byId('tab-kg').getAttribute('aria-busy'), 'false');
  await choose(session, 'sess0000-full');
  assert.match(last(), /project=p1&session=sess0000-full/);
  assert.equal(labels(hops)[2], '2-Hop Blast Radius');
  await choose(project, 'p2');
  assert.match(last(), /project=p2&session=all/);
  assert.deepEqual([project.value, b.count('tab-kg', 'svg')], ['p2', 0]);
  assert.match(b.byId('kg-shown').textContent, /Nothing recorded yet/);
  await choose(project, 'p1');
  assert.equal(b.byId('kg-canvas').querySelectorAll('.kg-node').length, 49);
  await choose(session, 'idle');
  assert.match(b.byId('kg-status').textContent, /Nothing is recorded for that session. Showing the whole project/);
  b.byId('kg-clear').click();
  assert.deepEqual([b.count('tab-kg', 'svg'), b.byId('kg-pick').querySelectorAll('.kg-card').length, project.value], [0, 2, ''], 'the picture goes at once');
  await b.settle();
  assert.equal(last(), '/api/kg');
});

test('Graph on a session opens that session, and a saved board draws its own copy without a server', async () => {
  const live = await run([task(0)], [], '', null, { hash: '#kg?session=sess0000-full', api: kgApi() });
  await live.settle();
  assert.deepEqual([live.byId('kg-project').value, live.byId('kg-session').value], ['p1', 'sess0000-full'], 'project and session are chosen');
  assert.match(live.page.calls.filter((c) => c[1].startsWith('/api/kg')).at(-1)[1], /session=sess0000-full/);
  assert.equal(live.byId('tab-kg').hidden, false);

  const b = await run([task(0)], [summary(task(0), { lastActive: NOW })], '', null, { graph: JSON.stringify({ ...graphOf(), hops: 2, savedAt: NOW, contextSliceText: 'key sk-abcdefghijklmnopqrstuvwx ' + EVIL }) });
  assert.ok(!b.html.includes('sk-abcdefghijklmnopqrstuvwx') && !b.html.includes(EVIL));
  for (const from of ['sessions', 'projects']) {
    b.open(from);
    buttonOf(b.byId('tab-' + from), 'Graph').click(); b.page.flush();
    assert.equal(b.byId('tab-kg').hidden, false, from);
  }
  assert.match(b.byId('kg-status').textContent, /Saved copy/);
  b.open('overview'); b.byId('kg-pick'); b.open('kg');
  assert.equal(b.byId('kg-canvas').querySelectorAll('.kg-node').length, 49);
  b.byId('kg-hops').querySelectorAll('button')[0].click();
  assert.equal(b.byId('kg-rows').querySelectorAll('tr').length, 20);
  for (const graph of [undefined, '', 'not json', '{"nodes":1}']) {
    const none = await run([task(0)], [], '', null, { graph });
    none.open('kg');
    assert.match(none.byId('kg-status').textContent, /No graph is saved/);
    assert.deepEqual([none.count('kg-pick', '.kg-card'), none.count('tab-kg', '.kg-node'), none.count('tab-kg', '#kg-canvas')], [0, 0, 0]);
  }
});

test('a session without a graph falls back to the whole project, live and in a saved copy, and the pickers keep working', async () => {
  // The server knows the session's project, but nothing in the graph came from it.
  const ask = kgApi((url) => (new URL('http://x' + url).searchParams.get('session') === 'imported-1' ? { ...graphOf(), session: 'all', noSession: true } : null)); // null is a 404
  const b = await run([task(0)], [], '', null, { hash: '#kg?session=imported-1', api: ask });
  await b.settle();
  assert.match(b.byId('kg-status').textContent, /Nothing is recorded for that session\. Showing the whole project\./);
  assert.deepEqual([b.byId('kg-session').disabled, b.byId('kg-session').value], [false, 'all']);
  assert.equal(b.byId('kg-canvas').querySelectorAll('.kg-node').length, 49);
  assert.equal(kgCalls(b).length, 1);

  const unknown = await run([task(0)], [], '', null, { hash: '#kg?session=nobody-1', api: ask });
  await unknown.settle();
  assert.match(unknown.byId('kg-status').textContent, /Nothing is recorded for that session\. Choose a project\./);
  assert.deepEqual([kgCalls(unknown).length, unknown.count('kg-pick', '.kg-card'), unknown.count('tab-kg', 'svg')], [2, 1, 0]);

  const empty = await run([task(0)], [], '', null, { hash: '#kg?session=imported-1', api: () => null });
  await empty.settle();
  assert.equal(empty.page.calls.filter((c) => c[1].startsWith('/api/kg')).length, 2, 'no endless retry');

  const other = await run([task(0)], [], '', null, { hash: '#kg?session=imported-1', graph: JSON.stringify(graphOf()) });
  assert.match(other.byId('kg-status').textContent, /^That session is not in this copy\. Saved copy/);
});

test('the canvas starts with 80 nodes, adds 40 at a time, and a row past the cap brings its node in', async () => {
  const graph = graphOf();
  const more = Array.from({ length: 100 }, (_, i) => graphNode('file:lib/g' + i + '.js', 'file', { label: 'lib/g' + i + '.js', score: 0.01 }));
  const extra = [graphNode('chk:1', 'checkpoint'), graphNode('dec:1', 'decision'), graphNode('step:1', 'recap_step')];
  graph.nodes.push(...extra, ...more);
  graph.edges.unshift(graphEdge('dec:1', 'rejected_because', 'file:lib/g99.js', { decay: 1 }));
  Object.assign(graph.stats.byType, { file: 146, checkpoint: 1, decision: 1, recap_step: 1 });
  const b = await run([task(0)], [], '', null, { api: kgApi(() => graph) });
  await openKg(b);
  const count = () => b.byId('kg-canvas').querySelectorAll('.kg-node').length;
  assert.equal(count(), 80);
  assert.match(b.byId('kg-canvas').textContent, /Fixes, Checkpoints & Decisions/);
  assert.ok(b.byId('kg-types').querySelectorAll('button').at(-1).textContent === 'ReCAP1' && !b.byId('kg-types').querySelectorAll('button').at(-1).disabled);
  b.byId('kg-more').click();
  assert.equal(count(), 120);
  const sort = () => b.byId('kg-head').querySelectorAll('button').find((x) => x.textContent.startsWith('Relationship')).click();
  sort();
  const row = () => b.byId('kg-rows').querySelectorAll('tr').find((r) => /rejected_because/.test(r.textContent));
  if (!row()) sort();
  row().click();
  assert.equal(count(), 152);
  assert.ok(b.byId('kg-more').hidden);
  assert.match(b.byId('kg-side').textContent, /^dec:1/);
});

test('no graph is asked for or drawn outside its tab, and leaving the tab takes the picture and late answers with it', async () => {
  const b = await run([task(0)], [summary(task(0))], '', null, { api: kgApi() });
  await b.settle();
  for (const tab of ['overview', 'projects', 'sessions', 'agents', 'analytics']) { b.open(tab); await b.settle(); }
  assert.deepEqual([kgCalls(b), b.count('tab-kg', 'svg')], [[], 0]);
  await openKg(b);
  assert.equal(b.count('kg-canvas', '.kg-node'), 49);
  b.open('overview');
  assert.deepEqual([b.count('tab-kg', 'svg'), b.count('kg-rows', 'tr'), b.count('kg-side', 'button')], [0, 0, 0]);
  b.open('kg'); // the choice is kept, and the answer comes after the tab is left again
  b.open('overview');
  await b.settle();
  assert.equal(b.count('tab-kg', 'svg'), 0);
  b.open('kg'); await b.settle();
  assert.equal(b.count('kg-canvas', '.kg-node'), 49);
});

test('passing commands stay out of the picture until the Commands pill is pressed', async () => {
  const graph = graphOf();
  graph.nodes.push(graphNode('cmd:2', 'command', { label: 'sed -n 1,20p a.js', key: false }));
  graph.edges.push(graphEdge('sess:sess0000-full', 'ran', 'cmd:2'));
  graph.stats.byType.command = 2;
  const b = await run([task(0)], [], '', null, { api: kgApi(() => graph) });
  await openKg(b);
  const pill = () => b.byId('kg-types').querySelectorAll('button')[2];
  const drawn = () => b.byId('kg-canvas').querySelectorAll('.kg-node').filter((g) => /^command/.test(g.getAttribute('aria-label'))).length;
  const seen = [];
  for (let i = 0; i < 4; i++) { seen.push([pill().textContent, pill().getAttribute('aria-pressed'), drawn()]); pill().click(); }
  assert.deepEqual(seen, [['Commands1 of 2', 'mixed', 1], ['Commands2', 'true', 2], ['Commands2', 'false', 0], ['Commands1 of 2', 'mixed', 1]]);
});

test('a click on a session shows its task log, from Sessions and from Projects, also after Git & Issues', async () => {
  const entries = Array.from({ length: 45 }, (_, i) => ({ ts: NOW + i, kind: 'tool', tool: 'Bash', title: 'step ' + i + ' ' + EVIL, status: i ? 'ok' : 'failed', durationMs: 1200, input: 'step ' + i, output: 'out ' + EVIL, tokens: { fresh: 1200, cached: 5000, out: 300 }, cost: 0.02 }));
  const reason = 'The transcript of this session is not on this machine.';
  const sessions = [0, 1].map((i) => summary(task(i), { lastActive: NOW - i }));
  const api = (url) => {
    if (url === '/api/sessions') return { ok: true, sessions, checkpoints: [] };
    const id = new URL('http://x' + url).searchParams.get('id');
    if (url.startsWith('/api/sessions/log')) return id === sessions[0].id ? { ok: true, id, entries, total: 45, sum: { calls: 45, failed: 1, tokensNew: 1, tokensOut: 1, tokensCached: 1, cost: 1 }, reason: '' } : { ok: true, id, entries: [], total: 0, sum: null, reason };
    return url.startsWith('/api/sessions?') ? { ...sessions.find((s) => s.id === id), files: [], timeline: [], saved: [], elapsedMs: 0 } : null;
  };
  const b = await run([task(0), task(1)], sessions, '', null, { api });
  const logCalls = () => b.page.calls.filter((c) => c[1].startsWith('/api/sessions/log'));
  assert.equal(logCalls().length, 0, 'nothing is read before the tab is opened');
  const rows = () => b.count('s-log', '.event');

  b.open('sessions'); await b.settle();
  b.byId('s-view-git').click(); await b.settle();
  b.byId('s-list').querySelectorAll('.s-main')[0].click();
  assert.deepEqual([b.byId('s-detail').hidden, b.byId('g-panel').hidden], [false, true]);
  await b.settle();
  assert.equal(rows(), 20);
  assert.match(b.byId('s-log').textContent, /45 entries.*45 tool calls.*1 failed.*1\.2 s.*\+1\.2k in, \+300 out.*step 0 <script>.*failed/);
  assert.equal(b.count('s-log', 'script'), 0);
  assert.equal(b.count('s-log', 'details'), 20);
  buttonOf(b.byId('s-log'), '3').click();
  assert.equal(rows(), 5);
  b.byId('s-view-git').click(); await b.settle();
  b.byId('s-view-session').click();
  assert.equal(rows(), 5, 'the log and its page are still there');
  assert.ok(logCalls().every((c) => c[1].endsWith(sessions[0].id) && c[3]['x-bandana-token'] === 'test-token'), 'only the picked session is read');

  b.open('projects');
  b.byId('rows').querySelectorAll('tr').find((r) => /Task 1/.test(r.textContent)).click();
  await b.settle();
  assert.equal(b.byId('tab-sessions').hidden, false);
  assert.match(b.byId('s-log').textContent, new RegExp(reason));
  b.open('projects');
  b.byId('rows').querySelectorAll('tr').find((r) => r.querySelector('button.row-open').textContent === 'Task 0').click();
  await b.settle();
  assert.match(b.byId('s-log').textContent, /45 entries/);

  const saved = await run([task(0)], [sessions[0]]);
  saved.open('sessions');
  assert.match(saved.byId('s-log').textContent, /A saved copy holds no task log/);
});
