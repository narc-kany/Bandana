// The board's page script run for real, against a small stand-in for the DOM, and its drawing maths alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { band } = require('./helpers');
const { run, task, summary, NOW } = require('./dom');

const visuals = async () => new Function((await band('visuals')).VISUALS + '\nreturn Visuals')();

const walk = (tree, out = []) => {
  if (Array.isArray(tree)) { out.push(tree); tree.slice(2).forEach((t) => walk(t, out)); }
  return out;
};
const tagged = (tree, tag, cls) => walk(tree).filter((n) => n[0] === tag && (!cls || String(n[1].class).split(' ').includes(cls)));

test('honeycomb draws one hex per day', async () => {
  const V = await visuals();
  const days = Array.from({ length: 84 }, (_, i) => ({ key: new Date(Date.UTC(2026, 9, 3 + i, 12)).toISOString().slice(0, 10), value: i % 7, tip: 't' + i }));
  const tree = V.honeycomb(days, days[10].key);
  assert.equal(tagged(tree, 'polygon', 'hex').length, 84);
  assert.equal(tagged(tree, 'polygon', 'today').length, 1);
  assert.equal(tagged(tree, 'polygon', 'picked').length, 1);
  assert.ok(!JSON.stringify(tree).includes('NaN'));
});

test('waterfalls connect their steps and label estimates and unpriced rows', async () => {
  const V = await visuals();
  const money = (v) => '$' + v.toFixed(2);
  const rows = [{ cost: 2, estimated: false, p: 'a' }, { cost: 1, estimated: true, p: 'b' }, { cost: null, estimated: false, p: 'c' }];
  const out = V.costSteps(rows, (r) => r.p, money, 8);
  assert.equal(out.unpriced, 1);
  assert.deepEqual(out.steps.map((s) => [s.label, s.value, s.kind]), [['a', 2, 'recorded'], ['b', 1, 'estimated'], ['Total spend', 3, 'total']]);
  const tree = V.waterfall(out.steps, money, 640);
  assert.equal(tagged(tree, 'line', 'connector').length, 2);
  assert.equal(tagged(tree, 'rect', 'wf-estimated').length, 1);
  assert.ok(JSON.stringify(tree).includes('est.'));
  const saved = V.savingSteps([{ tokens: 100, shrunk: 40 }, { tokens: 50, shrunk: null }], String);
  assert.deepEqual(saved.steps.map((s) => s.value), [190, 40, 150]);
  assert.match(saved.note, /Derived shrink estimate.*No cache-token breakdown/);
  assert.deepEqual(V.savingSteps([{ tokens: 5, shrunk: null }], String).steps, []);
});

test('correlation is exact from four sessions up and absent below three', async () => {
  const V = await visuals();
  // Worked by hand: the deviations give 8.5 over the root of 5 times 14.75.
  assert.ok(Math.abs(V.pearson([1, 2, 3, 4], [2, 3, 5, 7]).r - 8.5 / Math.sqrt(5 * 14.75)) < 1e-12);
  assert.equal(V.pearson([1, 2, 3, 4], [8, 6, 4, 2]).r, -1);
  assert.equal(V.pearson([1, 2], [2, 4]).r, null);
  assert.equal(V.pearson([1, 1, 1], [2, 4, 6]).r, null);
  assert.equal(V.pearson([1, null, 3, 4], [1, 2, null, 4]).n, 2);
  const rows = [{ a: 1, b: 9 }, { a: 2, b: 7 }];
  assert.deepEqual(V.varying(rows, [['a', 'A'], ['b', 'B']]), []);
  const grid = V.intensity(['x'], [['a', 'A']], [[null]], {});
  assert.ok(!JSON.stringify(grid).includes('NaN'));
});

for (const n of [0, 1, 2, 5]) {
  test('every tab draws with ' + n + ' sessions and prints no NaN', async () => {
    const tasks = Array.from({ length: n }, (_, i) => task(i, i === 1 ? { level: 'import' } : i === 3 ? { unpriced: true, cost: 0 } : {}));
    const b = await run(tasks, tasks.map((t) => summary(t)));
    assert.equal(b.count('kpis', '.kpi'), 6);
    assert.equal(b.byId('deep-body').children.length, 4);
    assert.equal(b.count('heat-ov', 'polygon.hex'), 84);
    b.open('performance');
    assert.deepEqual([b.count('heat-perf', 'polygon.hex'), b.count('heat-ov', 'polygon.hex')], [84, 0], 'only the tab on screen holds its drawings');
    ['analytics', 'projects', 'memory', 'sessions', 'overview'].forEach(b.open);
    assert.deepEqual([b.count('heat-perf', 'polygon.hex'), b.count('heat-ov', 'polygon.hex')], [0, 84]);
    assert.doesNotMatch(b.visible(), /NaN|undefined|Infinity/);
    b.open('analytics');
    if (n >= 3) assert.ok(b.count('corr', 'circle.bubble') > 0);
    if (n > 0 && n < 3) {
      assert.match(b.byId('corr-note').textContent, /Need 3\+ sessions for correlation/);
      assert.doesNotMatch(b.byId('corr').textContent, /r = /);
      // Asked for by hand, correlation shows the message and no cell.
      b.byId('corr-mode').children[0].click();
      assert.equal(b.count('corr', 'circle'), 0);
    }
    if (n >= 2) assert.ok(b.count('wf-cost', 'line.connector') > 0 && b.count('wf-cost', 'rect.wf-estimated') === 1);
    if (n >= 5) assert.match(b.byId('wf-cost-note').textContent, /1 unpriced session not in the sum/);
    b.open('memory');
    assert.equal(b.count('kanban', '.column'), 4);
  });
}

test('the controls redraw: metric pills, a picked day, waterfall breakdown and matrix modes', async () => {
  const tasks = Array.from({ length: 6 }, (_, i) => task(i));
  const b = await run(tasks, tasks.map((t) => summary(t)));
  for (let i = 0; i < 4; i++) b.byId('metric-ov').children[i].click();
  const hexes = b.byId('heat-ov').querySelectorAll('polygon.hex');
  assert.equal(b.byId('clear-ov').hidden, true, 'no day is picked on load');
  b.byId('heat-ov').fire('click', { target: hexes[83] });
  b.page.flush();
  assert.equal(b.byId('clear-ov').hidden, false);
  assert.match(b.byId('day-chip').textContent, /Only Dec 20/);
  assert.match(b.byId('kpis').textContent, /1 priced/, 'the day narrows the other figures too');
  b.byId('clear-ov').click();
  b.page.flush();
  assert.equal(b.byId('clear-ov').hidden, true);
  assert.match(b.byId('kpis').textContent, /6 priced/);
  b.open('analytics');
  for (let i = 0; i < 3; i++) b.byId('wf-by').children[i].click();
  assert.match(b.byId('wf-cost-note').textContent, /one total per session\. Overview splits it/);
  assert.equal(b.count('corr-scatter', 'circle.dotp'), 6, 'the strongest pair is drawn before any click');
  const bubble = b.byId('corr').querySelectorAll('circle.bubble').find((n) => n.attrs['data-x'] === 'cost' && n.attrs['data-y'] === 'turns');
  b.byId('corr').fire('click', { target: bubble });
  assert.match(b.byId('corr-scatter').textContent, /Turns × Cost/);
  assert.match(b.byId('ins-corr').textContent, /Turns × Cost/);
  assert.equal(b.count('corr-scatter', 'circle.dotp'), 6);
  b.byId('corr-mode').children[1].click();
  assert.equal(b.byId('corr-group').hidden, false);
  assert.ok(b.count('corr', 'circle.bubble') > 0);
  assert.doesNotMatch(b.visible() + b.byId('day-ov').textContent + b.byId('corr-scatter').textContent, /NaN|undefined/);
});

test('the 7-day chart is measured once the insight and the picked day are in place', async () => {
  const tasks = Array.from({ length: 6 }, (_, i) => task(i));
  const b = await run(tasks, tasks.map((t) => summary(t)));
  const rail = b.byId('rail-ov'), insight = b.byId('ins-heat-ov'), facts = b.byId('day-ov'), append = rail.append, seen = [];
  rail.append = function (...items) {
    for (const n of items) if (n.className === 'week-box') n.getBoundingClientRect = () => { seen.push([insight.textContent !== '', facts.textContent !== '']); return { width: 900, height: 300 }; };
    return append.apply(this, items);
  };
  for (const picked of [false, true]) {
    if (picked) { b.byId('heat-ov').fire('click', { target: b.byId('heat-ov').querySelectorAll('polygon.hex')[83] }); b.page.flush(); }
    seen.length = 0;
    insight.textContent = '';
    b.byId('metric-ov').children[0].click();
    assert.ok(seen.length > 0);
    assert.deepEqual(seen[0], [true, picked], picked ? 'with a day picked' : 'no day picked');
  }
});

test('matrix cells are 38 wide up to 5 a side, and 26 to 30 beyond that', async () => {
  const { correlogram, intensity } = await visuals();
  const side = (tree) => tagged(tree, 'rect')[0][1].width;
  const fields = (n) => Array.from({ length: n }, (_, i) => ['f' + i, 'F' + i]);
  const grid = (rows, cols) => side(intensity(fields(rows).map((f) => f[1]), fields(cols), fields(rows).map(() => fields(cols).map(() => null)), {}));
  for (const [n, width] of [[1, 38], [5, 38], [6, 30], [9, 30], [10, 28], [20, 26]]) {
    assert.equal(side(correlogram([], fields(n)).tree), width, `correlogram ${n}`);
    assert.equal(grid(1, n), width, `intensity 1 x ${n}`);
    assert.equal(grid(n, 1), width, `intensity ${n} x 1`);
  }
});

test('a change needs a window before it, and more is only good where more is better', async () => {
  const { trend } = await visuals();
  for (const [args, text, tone] of [
    [[5, null, 1], 'no prior period', ''], [[null, 5, 1], 'no prior period', ''],
    [[0, 0, -1], '→ no change', ''], [[3, 0, -1], '▲ from 0', 'bad'], [[3, 0, 1], '▲ from 0', 'ok'],
    [[12, 10, -1], '▲ 20%', 'bad'], [[8, 10, -1], '▼ 20%', 'ok'], [[12, 10, 0], '▲ 20%', ''], [[0, 10, 1], '▼ 100%', 'bad'],
    [[1000.4, 1000, 1], '→ no change', ''], [[1001, 1000, 1], '▲ 0.1%', 'ok'], [[1000, 1, 1], '▲ >999%', 'ok'],
    [[.95, .9, 1, true], '▲ 5 pts', 'ok'], [[.5, 0, 1, true], '▲ 50 pts', 'ok'],
  ]) assert.deepEqual(trend(...args), { text, tone }, JSON.stringify(args));
});

const usage = (extra) => ({ tokens: { input: 100, output: 50, cacheRead: 800, cacheWrite: 100 }, cost: { input: .1, output: .2, cacheRead: .3, cacheWrite: .4, saved: 2 }, cold: 1, replies: 4, unpriced: 0, edited: 3, guard: { secrets: 1, destructive: 2, reads: 5 }, ...extra });
test('the KPI totals count what was recorded, and a share without a record is null, not 0', async () => {
  const { totals } = await visuals();
  const row = (extra) => ({ cost: 1, minutes: 2, turns: 3, shrunk: 10, checkpoints: 1, loops: 1, kinds: { test: { before: 100, after: 25 } }, usage: usage(), ...extra });
  const t = totals([row(), row({ cost: null, shrunk: null, checkpoints: null, loops: null, kinds: null, usage: null })]);
  assert.deepEqual([t.sessions, t.priced, t.cost, t.measured, t.hit, t.cut, t.blocked, t.reads, t.edited], [2, 1, 1, 1, .8, .75, 4, 5, 3]);
  assert.equal(t.stable.toFixed(3), '0.889');
  const none = totals([]);
  assert.deepEqual([none.hit, none.stable, none.cut, none.cost, none.blocked], [null, null, null, 0, 0]);
});

test('the cards compare with the window before, show the token split, and open their tab with the same filters', async () => {
  const tasks = [task(1, { cost: 3 }), task(3, { cost: 3 }), task(9, { cost: 2 }), task(11, { cost: 2 })];
  const b = await run(tasks, tasks.map((t) => summary(t, { usage: usage() })));
  const text = (id) => b.byId('kpis').querySelector('[data-kpi="' + id + '"]').textContent;
  assert.match(text('spend'), /30dno prior period\$10\.00/);
  b.page.document.querySelector('[data-period="7"]').click(); b.page.flush();
  assert.match(text('spend'), /7d▲ 50%\$6\.00.*Input 10%Output 20%Cache write 40%Cache read 30%.*Cache savings est\.\$4\.00/);
  assert.match(text('cache'), /→ no change80%/);
  assert.match(text('guard'), /Protected · Guard8 threats blocked|Protected · Guard8threats blocked/);
  assert.match(text('graph'), /Not recorded—/);
  b.page.document.querySelector('[data-period="0"]').click(); b.page.flush();
  assert.match(text('spend'), /Allno prior period/, 'all time has no window before it');
  b.page.document.querySelector('[data-period="7"]').click(); b.byId('projects').value = 'alpha'; b.byId('projects').fire('change'); b.page.flush();
  b.byId('kpis').querySelector('[data-kpi="sessions"]').click(); b.page.flush();
  assert.equal(b.byId('tab-sessions').hidden, false);
  assert.deepEqual([b.byId('s-project').value, b.byId('s-days').value, b.byId('s-has-active').checked], ['alpha', '7', false]);
});

test('session titles stay text: a script tag never becomes markup', async () => {
  const t = task(0, { name: '<script>alert(1)</script> fix login' });
  const b = await run([t], [summary(t, { loops: 0, title: '<img src=x onerror=alert(1)>' })]);
  b.open('memory');
  assert.ok(!b.html.includes('<script>alert') && !b.html.includes('<img src=x'));
  assert.match(b.byId('kanban').textContent, /<img src=x/);
});

test('the page is one self-contained file whose sidebar moves the page and whose logo has no white box', async () => {
  const b = await run([task(0)], []);
  const css = /<style>([\s\S]*?)<\/style>/.exec(b.html)[1];
  assert.match(css, /\+\.right\{margin-left:var\(--menu-w\)\}/);
  assert.doesNotMatch(css, /margin-left:-|body\{[^}]*overflow:hidden|main\{[^}]*overflow:hidden/);
  const logo = /\.logo\{[^}]*\}/.exec(css)[0];
  assert.doesNotMatch(logo, /background|padding|border/);
  assert.doesNotMatch(b.html, /(?:src|href)="https?:|@import|url\(\s*["']?https?:/);
});

test('saved waterfall and bubble charts draw, and one saved without a second field gets one', async () => {
  const tasks = Array.from({ length: 6 }, (_, i) => task(i));
  const chart = (type, extra) => Object.assign({ title: type, source: 'sessions', x: 'project', y: 'cost', type, agg: 'sum', sort: 'desc', limit: 10, color: 0, project: '' }, extra);
  const b = await run(tasks, [], '', [chart('waterfall'), chart('bubble'), chart('bubble', { group: 'model', agg: 'avg' })]);
  b.open('analytics');
  const custom = b.page.document.getElementById('tab-analytics');
  assert.ok(custom.querySelectorAll('line.connector').length >= 3);
  assert.ok(custom.querySelectorAll('circle.bubble').length > 0);
  for (const title of ['waterfall', 'bubble']) assert.match(custom.textContent, new RegExp(title));
  assert.doesNotMatch(custom.textContent, /NaN|undefined|Infinity/);
  b.byId('share').click();
  assert.equal(b.byId('share-dialog').open, true);
  assert.ok(b.byId('card').children.length > 3);
});

test('a memory state fills the pipeline columns, the status card, the bell and the debt count', async () => {
  const state = JSON.stringify({
    session: 'sess', persona: 'mentor', memory: 'on', reason: 'default', backend: 'jsonl',
    tree: [{ depth: 0, status: 'active', title: 'the goal' }, { depth: 1, status: 'done', title: 'step done' }, { depth: 1, status: 'active', title: 'step now' },
      { depth: 1, status: 'open', title: 'step later' }, { depth: 1, status: 'failed', title: 'step failed' }],
    nodes: [{ type: 'note', title: 'fix later', marker: 'debt' }, { type: 'note', title: 'plain', marker: '' }],
  });
  const b = await run([task(0)], [], state);
  b.open('memory');
  const columns = b.byId('kanban').querySelectorAll('.column').map((c) => c.textContent);
  assert.match(columns[0], /step later/);
  assert.match(columns[1], /step now/);
  assert.match(columns[2], /step failed/);
  assert.match(columns[3], /step done/);
  assert.doesNotMatch(columns.join(''), /the goal/);
  assert.equal(b.byId('side').querySelectorAll('#digest').length, 0, 'the sidebar holds no digest');
  assert.equal(b.byId('status').textContent, 'Guard: mentor');
  assert.match(b.byId('digest').textContent, /Guard · mentor.*jsonl · on \(default\).*25% · 1\/4 steps/);
  assert.match(b.byId('bell').title, /ReCAP plan is active/);
  assert.match(b.byId('nav-tabs').textContent, /Debt Notes1/);
  b.byId('kanban').querySelector('button.ticket').click();
  assert.equal(b.byId('drawer').open, true);
  b.byId('drawer-close').click();
  assert.equal(b.byId('drawer').open, false);
});

const sameDay = (n) => Array.from({ length: n }, (_, i) => task(0, { key: 'day' + String(i).padStart(5, '0') + '-1', started: '2026-12-20 0' + i + ':15', name: 'Run ' + i, cost: i === 2 ? 60 : 1 + i * 0.1 }));
const press = (b, id, label) => { b.byId(id).children.find((c) => c.textContent === label).click(); b.page.flush(); };

test('Auto shows sessions while two days or fewer have any, and 30d brings the calendar and its spike back', async () => {
  const b = await run(sameDay(7), []);
  b.open('analytics');
  assert.match(b.byId('curve-badge').textContent, /Auto-zoomed: 7 sessions on 1 day/);
  assert.match(b.byId('daily').textContent, /Cost per session.*Output tokens per session/);
  const auto = [b.byId('curve').textContent, b.byId('ins-curve').textContent];
  assert.doesNotMatch(auto[1], /SPIKE/);
  press(b, 'curve-win', '30d');
  assert.equal(b.byId('curve-badge').hidden, true);
  assert.match(b.byId('ins-curve').textContent, /^SPIKE.*100% of the total/);
  assert.notEqual(b.byId('curve').textContent, auto[0]);

  const many = await run(Array.from({ length: 5 }, (_, i) => task(i)), []);
  many.open('analytics');
  assert.equal(many.byId('curve-badge').hidden, true);
  assert.match(many.byId('daily').textContent, /Cost per day/);

  const crowded = await run(Array.from({ length: 30 }, (_, i) => task(0, { key: 'c' + String(i).padStart(7, '0') + '-1', started: '2026-12-20 0' + (i % 9) + ':15' })), []);
  crowded.open('analytics');
  assert.match(crowded.byId('daily').textContent, /Cost per hour/);
});

test('no curve falls below its baseline, in any mode and window', async () => {
  for (const tasks of [sameDay(1), sameDay(2), sameDay(7), Array.from({ length: 9 }, (_, i) => task(i * 3))]) {
    const b = await run(tasks, []);
    b.open('analytics');
    for (const mode of ['Overlay %', 'Cost', 'Tokens', 'Agent time']) for (const win of ['Auto', 'By session', '7d', '30d']) {
      press(b, 'curve-mode', mode);
      press(b, 'curve-win', win);
      const paths = b.byId('curve').querySelectorAll('path').map((p) => p.attrs.d);
      assert.ok(paths.length > 0, mode + ' ' + win);
      for (const d of paths) {
        assert.doesNotMatch(d, /NaN|Infinity/);
        for (const [, y] of d.matchAll(/-?[\d.]+,(-?[\d.]+)/g)) assert.ok(Number(y) <= 250 && Number(y) >= 25.9, mode + ' ' + win + ' y=' + y);
      }
    }
  }
});

test('a layer pill hides its layer in place, and a point opens its session or filters its day', async () => {
  const tasks = sameDay(4);
  const b = await run(tasks, tasks.map((t) => summary(t, { lastActive: Date.parse(t.started) })));
  b.open('analytics');
  const before = b.byId('curve').querySelectorAll('path')[0];
  b.byId('curve-legend').children[0].click();
  assert.equal(b.byId('curve').querySelectorAll('path')[0], before, 'not drawn again');
  assert.equal(b.byId('curve').querySelectorAll('g.off').length, 2);
  b.byId('curve').fire('pointermove', { clientX: 60 });
  assert.match(b.byId('tip').textContent, /Run 0.*Total tokens.*Cost.*Output tokens.*Agent time/);
  b.byId('curve').fire('click', { clientX: 60 });
  b.page.flush();
  assert.equal(b.byId('tab-sessions').hidden, false);
  assert.match(b.byId('s-list').querySelector('.s-item.on').textContent, /Run 0/);
  b.open('analytics');
  press(b, 'curve-win', '30d');
  b.byId('curve').fire('click', { clientX: 890 });
  b.page.flush();
  assert.match(b.byId('day-chip').textContent, /Only Dec 20/);
});

test('peak heights are the values over the largest, and nothing moves until asked', async () => {
  const V = await visuals();
  assert.deepEqual(V.heights([63.58, 6.09, 31.79, 0, null]), [1, 6.09 / 63.58, .5, 0, 0]);
  assert.deepEqual(V.heights([10, 9, 8, 7, 6, 5]), [1, .9, .8, .7, .6, .5], 'the fifth slice on is not scaled down');
  assert.deepEqual(V.heights([1000, .01]), [1, .02], 'a real value too small to see is raised to 2%');
  assert.deepEqual(V.heights([]), []);
  const spots = V.callouts(Array.from({ length: 9 }, () => ({ x: 5, y: 80 })), -170, 86, 17).map((o) => o.y).sort((x, y) => x - y);
  spots.forEach((y, i) => assert.ok(y >= -170 && y <= 86 && (!i || y - spots[i - 1] >= 17), String(spots)));

  const tasks = Array.from({ length: 12 }, (_, i) => task(i, i === 3 ? { unpriced: true, cost: 0 } : {}));
  const b = await run(tasks, []);
  assert.equal(b.byId('peak-tour-ov').textContent, 'Tour');
  assert.equal(b.byId('peak-tour-ov').attrs['aria-pressed'], 'false');
  assert.equal(b.count('peak-stage-ov', '.slice'), 9);
  assert.match(b.byId('peak-list-ov').textContent, /Other/);
  assert.match(b.byId('peak-sub-ov').textContent, /1 without a value left out/);
  const scale = b.byId('peak-stage-ov').querySelectorAll('.slice').map((s) => Number(/scaleZ\((.*?)\)/.exec(s.style.transform)[1]));
  const costs = tasks.filter((t) => !t.unpriced).map((t) => t.cost).sort((x, y) => y - x), slices = costs.slice(0, 8).concat(costs.slice(8).reduce((x, y) => x + y, 0));
  slices.forEach((v, i) => assert.ok(Math.abs(scale[i] - v / Math.max(...slices)) < 1e-9));
  const said = b.byId('ins-peak-ov').textContent;
  b.byId('peak-list-ov').fire('pointerover', { target: b.byId('peak-list-ov').children[2] });
  assert.notEqual(b.byId('ins-peak-ov').textContent, said);
  press(b, 'peak-view-ov', 'Flat 2D');
  assert.equal(b.count('peak-stage-ov', 'rect.flat'), 9);
  assert.equal(b.count('peak-stage-ov', '.slice'), 0);
});

test('the cost waterfall opens by session for one project, and a picked split stays', async () => {
  const chosen = (b) => b.byId('wf-by').children.filter((p) => p.className === 'on').map((p) => p.textContent).join();
  const one = await run([task(0, { project: 'solo' }), task(1, { project: 'solo' })], []);
  one.open('analytics');
  assert.equal(chosen(one), 'By session');
  press(one, 'wf-by', 'By project');
  assert.equal(chosen(one), 'By project');
  one.open('overview'); one.open('analytics');
  assert.equal(chosen(one), 'By project');
  const two = await run([task(0, { project: 'solo' }), task(1, { project: 'other' })], []);
  two.open('analytics');
  assert.equal(chosen(two), 'By project');
});

test('spend components show only what the ledger records', async () => {
  const b = await run([task(0), task(1), task(2, { level: 'import' })], []);
  const by = b.byId('peak-by-ov'), metric = b.byId('peak-metric-ov');
  by.fire('change', { target: { value: 'component' } });
  metric.fire('change', { target: { value: 'tokens' } });
  assert.match(b.byId('peak-list-ov').textContent, /Input \+ cache.*est\./);
  assert.match(b.byId('peak-list-ov').textContent, /Output/);
  assert.match(b.byId('peak-sub-ov').textContent, /keeps input, cache read and cache write as one figure/);
  metric.fire('change', { target: { value: 'cost' } });
  assert.match(b.byId('peak-sub-ov').textContent, /Not split by token type/);
});

test('every insight follows the project and the period, and a hostile name in one stays text', async () => {
  const tasks = Array.from({ length: 10 }, (_, i) => task(i * 2, { name: i === 9 ? 'fix <img src=x onerror=a()>' : 'Task ' + i }));
  const b = await run(tasks, tasks.map((t, i) => summary(t, { loops: i % 3 ? 0 : 1, shrunk: { tokens: 300 * (i + 1), calls: 1 }, checkpoints: i % 4 })));
  const read = (ids) => ids.map((id) => b.byId('ins-' + id).textContent);
  const change = (value) => { b.byId('projects').fire('change', { target: { value } }); b.page.flush(); };
  for (const [tab, ids] of [['overview', ['kpis', 'heat-ov', 'wf-mini', 'peak-ov']], ['analytics', ['curve', 'peak-an', 'cost', 'save', 'corr']]]) {
    b.open(tab);
    const all = read(ids);
    change('alpha');
    const one = read(ids);
    b.page.document.querySelector('[data-period="7"]').click();
    b.page.flush();
    const week = read(ids);
    ids.forEach((id, i) => {
      assert.ok(all[i] !== one[i] || one[i] !== week[i], id + ' never changed: ' + all[i]);
      for (const text of [all[i], one[i], week[i]]) { assert.match(text, /→ Decision: \S/, id); assert.doesNotMatch(text, /NaN|undefined|Infinity/, id); }
    });
    change('');
    b.page.document.querySelector('[data-period="30"]').click();
    b.page.flush();
  }
  b.open('overview');
  assert.match(b.byId('ins-peak-ov').textContent, /<img src=x/);
  assert.equal(b.byId('main').querySelectorAll('img').length, 0);
});

test('the status dot is green only while the guard is on, and an insight keeps its whole decision', async () => {
  for (const [tasks, says, ok] of [[[], 'Guard: not recorded', false], [[task(0, { level: 'off' })], 'Guard: off', false], [[task(0)], 'Guard: on', true]]) {
    const pill = (await run(tasks, [])).byId('status');
    assert.deepEqual([pill.textContent, pill.classList.contains('ok')], [says, ok]);
  }
  const b = await run([task(0), task(1)], []);
  const line = b.byId('ins-kpis').children[0];
  assert.equal(line.getAttribute('popovertarget'), 'note');
  assert.match(line.getAttribute('data-tip'), /\n→ Decision: \S/);
});

test('one project, or a session opened from another tab, has a way back; a top tab has none', async () => {
  const t = task(0), b = await run([t, task(1, { project: 'beta' })], [summary(t)]);
  const crumb = b.byId('crumb'), B = b.page.window.bandana;
  assert.equal(crumb.hidden, true);
  B.choose('beta'); b.page.flush();
  assert.match(crumb.textContent, /All projects/);
  crumb.click(); b.page.flush();
  assert.deepEqual([B.project(), crumb.hidden], ['', true]);
  B.go('sessions', true); b.page.flush();
  assert.match(crumb.textContent, /Overview/);
  crumb.click(); b.page.flush();
  assert.deepEqual([b.byId('tab-overview').hidden, crumb.hidden], [false, true]);
  b.open('sessions');
  assert.equal(crumb.hidden, true);
});
