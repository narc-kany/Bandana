// The board's KPI cards, activity honeycomb, waterfalls, bubble matrix, pipeline columns, sidebar digest and
// bell. Runs after the board's script and visuals.ts, and draws with their helpers. Names only reach the page
// as text. A figure that was never recorded is said to be missing; it is never shown as zero.

export const PANELS = String.raw`(function () {
  var B = window.bandana, h = B.h, byId = B.byId, D = B.data, V = Visuals
  var history = D.history || { sessions: [], checkpoints: [] }, known = {}
  history.sessions.forEach(function (s) { known[s.shortId] = s })
  var LEVELS = { off: 'Off', lite: 'Light', full: 'Guard', ultra: 'Strict' }
  var FIELDS = [['cost', 'Cost'], ['tokensIn', 'Tokens in'], ['tokensOut', 'Tokens out'], ['minutes', 'Duration'], ['turns', 'Turns'],
    ['shrunk', 'Shrunk (est.)'], ['loops', 'Loops'], ['checkpoints', 'Checkpoints'], ['steps', 'Plan steps'], ['reuse', 'Reuse %'], ['callers', 'Callers open']]
  var plain = function (n) { return String(Math.round(n * 100) / 100) }
  var FORMAT = { cost: B.money, tokensIn: B.tok, tokensOut: B.tok, minutes: function (m) { return B.time(m * 60000) }, turns: plain, shrunk: B.tok, loops: plain, checkpoints: plain, steps: plain, reuse: function (v) { return Math.round(v) + '%' }, callers: plain }
  var state = { metric: 'time', by: '', mode: '', group: 'project', pair: null }

  function sum(list, key) { return list.reduce(function (a, r) { return a + (r[key] || 0) }, 0) }
  function empty(box, text) { box.append(h('p', 'none', text)) }

  // One row per session: the ledger's rows of it added up, joined to what the history knows of it.
  function sessions(tasks) {
    var map = new Map()
    tasks.forEach(function (t) {
      var id = t.key.slice(0, 8), r = map.get(id)
      if (!r) map.set(id, r = { id: id, label: t.name || id, project: t.project, model: B.modelName(t.model) || 'unknown', day: t.started.slice(0, 10), started: t.started, level: t.level, cost: 0, tokens: 0, tokensOut: 0, minutes: 0, turns: 0, callers: 0, reuse: null, estimated: true, unpriced: false })
      if (t.started < r.started) { r.started = t.started; r.day = t.started.slice(0, 10) }
      r.tokens += t.tokens; r.tokensOut += t.tokensOut; r.minutes += t.agentMinutes; r.turns += t.turns; r.callers += t.callersOpen; r.cost += t.cost
      if (t.reuse !== null) r.reuse = t.reuse
      if (t.unpriced) r.unpriced = true
      if (t.level !== 'import') r.estimated = false
    })
    return Array.from(map.values()).map(function (r) {
      var s = known[r.id], live = s && !r.estimated
      if (r.unpriced) r.cost = null
      r.tokensIn = Math.max(0, r.tokens - r.tokensOut)
      r.minutes = Math.round(r.minutes * 10) / 10
      r.loops = live ? s.loops : null
      r.checkpoints = s ? s.checkpoints : null
      r.steps = live && s.steps ? s.steps.total : null
      r.shrunk = live && s.shrunk ? s.shrunk.tokens : null
      r.calls = live && s.shrunk ? s.shrunk.calls : null
      return r
    })
  }
  function inView() { return sessions(B.inPeriod(B.scope())) }

  // ---- KPI cards ----

  var SHAPES = {
    coin: [['circle', { cx: 32, cy: 32, r: 26 }], ['path', { d: 'M40 22c-2-3-5-4-8-4-5 0-8 3-8 7 0 9 17 5 17 14 0 4-4 7-9 7-4 0-7-2-9-5M32 12v6M32 46v6' }]],
    user: [['circle', { cx: 32, cy: 22, r: 12 }], ['path', { d: 'M10 56c0-12 10-20 22-20s22 8 22 20' }]],
    shield: [['path', { d: 'M32 6 54 14v18c0 14-10 22-22 26C20 54 10 46 10 32V14z' }], ['path', { d: 'M32 20v16M32 45v1' }]],
    squeeze: [['path', { d: 'M10 14h44M10 50h44M32 4v18m0 0-7-7m7 7 7-7M32 60V42m0 0-7 7m7-7 7 7' }]]
  }
  function spark(values) {
    var max = Math.max.apply(null, values.concat([0]))
    if (max <= 0) return null
    var points = values.map(function (v, i) { return (i * 100 / Math.max(1, values.length - 1)).toFixed(1) + ',' + (22 - v / max * 20).toFixed(1) }).join(' ')
    return ['svg', { viewBox: '0 0 100 24', preserveAspectRatio: 'none', 'class': 'spark', 'aria-hidden': 'true' }, ['polyline', { points: points, 'vector-effect': 'non-scaling-stroke' }]]
  }
  function kpi(tone, mark, label, value, note, series, tab) {
    var card = h('button', 'kpi kpi-' + tone); card.type = 'button'
    B.tree(['svg', { viewBox: '0 0 64 64', 'class': 'mark-bg', 'aria-hidden': 'true' }].concat(SHAPES[mark]), card)
    card.append(h('span', 'kpi-label', label), h('span', 'kpi-value num', value), h('span', 'kpi-note', note))
    var line = spark(series); if (line) B.tree(line, card)
    card.addEventListener('click', function () { B.go(tab) })
    byId('kpis').append(card)
  }
  function perDay(rows, keys, key) { return keys.map(function (k) { return rows.reduce(function (a, r) { return a + (r.day === k ? r[key] || 0 : 0) }, 0) }) }
  function kpis() {
    byId('kpis').textContent = ''
    var rows = inView(), keys = B.days(Math.min(B.span(), 90))
    var priced = rows.filter(function (r) { return r.cost !== null }), estimated = priced.filter(function (r) { return r.estimated }).length
    kpi('spend', 'coin', 'Recorded spend', B.money(sum(priced, 'cost')), priced.length + ' priced \u00b7 ' + (rows.length - priced.length) + ' unpriced' + (estimated ? ' \u00b7 ' + estimated + ' imported est.' : ''), perDay(rows, keys, 'cost'), 'analytics')
    kpi('time', 'user', 'Sessions & agent time', String(rows.length), B.time(sum(rows, 'minutes') * 60000) + ' of agent time', perDay(rows, keys, 'minutes'), 'sessions')
    var tracked = rows.filter(function (r) { return r.loops !== null }), blocked = D.memory.tree.filter(function (n) { return n.depth > 0 && (n.status === 'blocked' || n.status === 'failed') }).length
    kpi('loops', 'shield', 'Loops & blocked', tracked.length || blocked ? String(sum(tracked, 'loops') + blocked) : '\u2013', tracked.length ? sum(tracked, 'loops') + ' loops caught \u00b7 ' + blocked + ' blocked steps' : blocked + ' blocked steps \u00b7 no loop history on this page', perDay(rows, keys, 'loops'), 'memory')
    var trimmed = rows.filter(function (r) { return r.shrunk }), saved = sum(trimmed, 'shrunk'), calls = sum(trimmed, 'calls')
    kpi('shrink', 'squeeze', 'Shrink & efficiency', saved ? B.tok(saved) : '\u2013', saved ? 'tokens kept out (est.) \u00b7 ' + B.tok(saved / Math.max(1, calls)) + ' per trimmed output' : 'No shrink record in this period', perDay(rows, keys, 'shrunk'), 'analytics')
    B.insight(byId('ins-kpis'), 'kpis', 'kpis', { rows: rows, blocked: blocked })
  }

  // ---- honeycomb ----

  var METRICS = [['time', 'Agent time'], ['cost', 'Spend ($)'], ['sessions', 'Sessions'], ['shrunk', 'Tokens shrunk (est.)']]
  function days() {
    var keys = B.days(84), rows = sessions(B.scope()), tasks = B.scope()
    return keys.map(function (k) {
      var on = tasks.filter(function (t) { return t.started.slice(0, 10) === k }), first = rows.filter(function (r) { return r.day === k })
      var time = sum(on, 'agentMinutes'), cost = on.reduce(function (a, t) { return a + (t.unpriced ? 0 : t.cost) }, 0), saved = sum(first, 'shrunk')
      var v = { time: time, cost: cost, sessions: on.length, shrunk: saved }
      var tip = B.shortDate(k) + ', ' + k.slice(0, 4) + ': ' + (on.length ? B.plural(on.length, 'session') + ' \u00b7 ' + B.time(time * 60000) + ' \u00b7 ' + B.money(cost) + ' \u00b7 ' + (saved ? B.tok(saved) + ' tokens shrunk (est.)' : 'no shrink record') : 'no session')
      return { key: k, value: v[state.metric], tip: tip, minutes: time, on: on }
    })
  }
  function tile(box, label, value) { var r = h('div', 'tile'); r.append(h('b', 'num', value), h('span', '', label)); box.append(r) }
  function heat(where) {
    var list = days(), chosen = B.day(), clear = byId('clear-' + where), pills = byId('metric-' + where), box = byId('heat-' + where), rail = byId('rail-' + where), day = byId('day-' + where)
    pills.textContent = ''
    METRICS.forEach(function (m) {
      var b = h('button', m[0] === state.metric ? 'on' : '', m[1]); b.type = 'button'
      b.addEventListener('click', function () { state.metric = m[0]; heat(where) })
      pills.append(b)
    })
    box.textContent = ''; B.tree(V.honeycomb(list, chosen), box)
    box.onclick = function (e) { var k = e.target.getAttribute && e.target.getAttribute('data-day'); if (k) B.setDay(k) }
    box.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); box.onclick(e) } }

    var active = list.filter(function (d) { return d.on.length }).length, run = 0, longest = 0, streak = 0
    list.forEach(function (d) { run = d.on.length ? run + 1 : 0; longest = Math.max(longest, run) })
    for (var j = list[83].on.length ? 83 : 82; j >= 0 && list[j].on.length; j--) streak++
    var cur = B.inPeriod(B.scope()), priced = cur.filter(function (t) { return !t.unpriced })
    var busiest = list.reduce(function (m, d) { return d.minutes > (m ? m.minutes : 0) ? d : m }, null)
    var most = cur.reduce(function (m, t) { return Math.max(m, t.agentMinutes) }, 0)
    rail.textContent = ''
    var tiles = h('div', 'tiles'); rail.append(tiles)
    tile(tiles, 'Active days of 84', active + ' \u00b7 ' + (active / 84 * 100).toFixed(1) + '%')
    tile(tiles, 'Streak \u00b7 longest ' + longest, B.plural(streak, 'day'))
    tile(tiles, 'Busiest day' + (busiest ? ' \u00b7 ' + B.shortDate(busiest.key) : ''), busiest ? B.time(busiest.minutes * 60000) : '\u2013')
    tile(tiles, 'Longest session', most ? B.time(most * 60000) : '\u2013')
    tile(tiles, 'Avg / session', cur.length ? B.time(sum(cur, 'agentMinutes') * 60000 / cur.length) : '\u2013')
    tile(tiles, 'Avg / priced', priced.length ? B.money(sum(priced, 'cost') / priced.length) : '\u2013')
    var week = list.slice(-7), top = Math.max.apply(null, week.map(function (d) { return d.minutes }).concat([1]))
    var bars = ['svg', { viewBox: '0 0 350 88', 'class': 'week', role: 'img', 'aria-label': 'Agent time, last 7 days' }]
    week.forEach(function (d, i) {
      var high = d.minutes / top * 50, mid = i * 50 + 25
      bars.push(['rect', { x: mid - 18, y: 70 - high, width: 36, height: high + 2, rx: 3, 'data-tip': d.tip }], ['text', { x: mid, y: 86, 'text-anchor': 'middle', 'class': 'day' }, B.shortDate(d.key)])
      if (d.minutes) bars.push(['text', { x: mid, y: 64 - high, 'text-anchor': 'middle', 'class': 'day value' }, B.time(d.minutes * 60000)])
    })
    rail.append(h('div', 'sub', 'Agent time, last 7 days')); B.tree(bars, rail)

    // A clicked day overrides the period: the honeycomb reaches further back than the picker may.
    day.textContent = ''; clear.hidden = !chosen
    var picked = list.filter(function (d) { return d.key === chosen })[0], metric = METRICS.filter(function (m) { return m[0] === state.metric })[0]
    B.insight(byId('ins-heat-' + where), 'heat-' + where, 'activity', { picked: chosen, metric: metric[1].toLowerCase(), days: list.map(function (d) { return { key: d.key, label: B.shortDate(d.key), value: d.value, sessions: d.on.length } }) },
      { fmt: { time: function (v) { return B.time(v * 60000) }, cost: B.money, sessions: function (v) { return B.plural(v, 'session') }, shrunk: B.tok }[state.metric] })
    if (!picked) return day.append(h('div', 'sub', 'No day filter. Click a day for its sessions.'))
    day.append(h('b', '', picked.tip))
    picked.on.slice().sort(function (a, b) { return b.agentMinutes - a.agentMinutes }).slice(0, 4).forEach(function (t) {
      var row = h('div', 'fact'); row.append(h('span', 'task', t.name), h('span', 'num', B.time(t.agentMinutes * 60000) + ' \u00b7 ' + (t.unpriced ? 'unpriced' : B.money(t.cost)))); day.append(row)
    })
    if (picked.on.length > 4) day.append(h('div', 'sub', picked.on.length - 4 + ' more in Projects.'))
  }
  ;['ov', 'perf'].forEach(function (where) { byId('clear-' + where).addEventListener('click', function () { B.setDay('') }) })

  // ---- waterfalls ----

  function width(box) { return Math.round(box.getBoundingClientRect().width) || 640 }
  function costFall(box, note, by, limit, id) {
    var keys = { project: function (r) { return r.project }, session: function (r) { return r.label }, component: function (r) { return r.estimated ? 'Imported' : 'Recorded' } }
    var rows = inView(), out = V.costSteps(rows, keys[by], B.money, limit)
    B.insight(byId('ins-' + id), id, 'cost', { steps: out.steps.slice(0, -1), unpriced: out.unpriced, sessions: rows.length }, { fmt: B.money })
    box.textContent = ''
    if (out.steps.length) B.tree(V.waterfall(out.steps, B.money, width(box)), box); else empty(box, 'No priced session in this period.')
    note.textContent = ''
    if (out.unpriced) note.append(h('span', 'pill warn', B.plural(out.unpriced, 'unpriced session') + ' not in the sum'))
    if (out.steps.some(function (s) { return s.kind === 'estimated' })) note.append(h('span', 'pill hatched', 'hatched = estimated (imported)'))
    if (by === 'component') note.append(h('span', 'sub', 'No input, output or cache cost breakdown is recorded, so cost is not split by tokens.'))
  }
  // One project is one bar, so its sessions are shown instead.
  function usual() { return new Set(inView().map(function (r) { return r.project })).size > 1 ? 'project' : 'session' }
  function falls() {
    var by = state.by || usual(), pills = byId('wf-by'); pills.textContent = ''
    ;[['project', 'By project'], ['session', 'By session'], ['component', 'By component']].forEach(function (m) {
      var b = h('button', m[0] === by ? 'on' : '', m[1]); b.type = 'button'
      b.addEventListener('click', function () { state.by = m[0]; falls() })
      pills.append(b)
    })
    var box = byId('wf-save'), rows = inView(), out = V.savingSteps(rows, B.tok)
    // With no savings to draw, the cards stack. Set first: the cost chart measures its width.
    byId('falls').classList.toggle('solo', !out.steps.length)
    costFall(byId('wf-cost'), byId('wf-cost-note'), by, 8, 'cost')
    B.insight(byId('ins-save'), 'save', 'saving', { saved: sum(rows, 'shrunk'), tokens: sum(rows, 'tokens') })
    box.textContent = ''
    if (out.steps.length) B.tree(V.waterfall(out.steps, B.tok, width(box)), box)
    byId('wf-save-note').textContent = out.note
  }

  // ---- bubble matrix ----

  function corr() {
    var rows = inView(), enough = rows.length >= 3, mode = state.mode || (enough ? 'r' : 'grid')
    var pills = byId('corr-mode'), box = byId('corr'), note = byId('corr-note'), group = byId('corr-group')
    pills.textContent = ''
    ;[['r', 'Correlation (Pearson r)'], ['grid', 'Intensity matrix']].forEach(function (m) {
      var b = h('button', m[0] === mode ? 'on' : '', m[1]); b.type = 'button'
      b.addEventListener('click', function () { state.mode = m[0]; corr() })
      pills.append(b)
    })
    box.textContent = ''; note.textContent = ''; box.onclick = box.onkeydown = null
    group.hidden = mode !== 'grid'
    var named = { project: 'Project', model: 'Model', day: 'Day' }[state.group]
    if (!enough) note.append(h('span', 'pill warn', 'Need 3+ sessions for correlation (showing ' + named + ' \u00d7 Metric bubble matrix)'))
    var fields = V.varying(rows, FIELDS)
    pairPane(rows, fields)
    if (!rows.length) return empty(box, 'No session in this period.')
    if (mode === 'r') {
      if (!enough) return empty(box, 'Correlation needs 3 sessions.')
      if (fields.length < 2) return empty(box, 'Fewer than two metrics vary across these sessions.')
      B.tree(V.correlogram(rows, fields, state.pair).tree, box)
      note.append(h('span', 'sub', 'Pearson r over ' + rows.length + ' sessions, using pairs with both values recorded. Tokens in includes cache reads. A few sessions make a weak signal.'))
      box.onclick = function (e) {
        var x = e.target.getAttribute && e.target.getAttribute('data-x')
        // The diagonal is a metric against itself: nothing to draw.
        if (!x || x === e.target.getAttribute('data-y')) return
        var was = box.querySelector('.bubble.picked'); if (was) was.classList.remove('picked')
        state.pair = [x, e.target.getAttribute('data-y')]; e.target.classList.add('picked'); pairPane(rows, fields)
      }
      box.onkeydown = function (e) { if (e.key === 'Enter') box.onclick(e) }
      return
    }
    var key = state.group
    var groups = Array.from(new Set(rows.slice().sort(function (a, b) { return b.day.localeCompare(a.day) }).map(function (r) { return r[key] }))).slice(0, 12)
    var shown = FIELDS.filter(function (f) { return rows.some(function (r) { return r[f[0]] > 0 }) })
    var values = groups.map(function (g) {
      return shown.map(function (f) {
        var v = rows.filter(function (r) { return r[key] === g && r[f[0]] !== null }).map(function (r) { return r[f[0]] })
        if (!v.length) return null
        var total = v.reduce(function (a, b) { return a + b }, 0)
        return f[0] === 'reuse' ? total / v.length : total
      })
    })
    B.tree(V.intensity(groups, shown, values, FORMAT), box)
    note.append(h('span', 'sub', 'Each column is scaled to its own largest value.'))
  }
  // The scatter beside the matrix. Never empty: the pair clicked, else the strongest, else tokens in against cost.
  function pairPane(rows, fields) {
    var box = byId('corr-scatter'), keys = fields.map(function (f) { return f[0] }), label = {}, best = null
    FIELDS.forEach(function (f) { label[f[0]] = f[1] })
    if (!state.pair || state.pair.some(function (k) { return keys.indexOf(k) < 0 })) {
      fields.forEach(function (a, i) { fields.slice(i + 1).forEach(function (b) {
        var r = V.pearson(rows.map(function (o) { return o[a[0]] }), rows.map(function (o) { return o[b[0]] })).r
        if (r !== null && (!best || Math.abs(r) > best.r)) best = { r: Math.abs(r), pair: [a[0], b[0]] }
      }) })
      state.pair = best ? best.pair : ['tokensIn', 'cost']
    }
    var x = state.pair[0], y = state.pair[1], use = rows.filter(function (r) { return r[x] !== null && r[y] !== null })
    var by = new Set(rows.map(function (r) { return r.project })).size > 1 ? 'project' : 'model', names = Array.from(new Set(use.map(function (r) { return r[by] })))
    // Eight colours, never cycled: later names share the grey.
    var paint = function (name) { var i = names.indexOf(name); return i < 8 ? 'var(--s' + (i + 1) + ')' : 'var(--total)' }
    var points = use.map(function (r) { return { x: r[x], y: r[y], fill: paint(r[by]), tip: r.label + ': ' + label[x] + ' ' + FORMAT[x](r[x]) + ', ' + label[y] + ' ' + FORMAT[y](r[y]) } })
    var p = V.pearson(use.map(function (r) { return r[x] }), use.map(function (r) { return r[y] })), out = V.sway(points)
    box.textContent = ''; box.append(h('h3', '', label[y] + ' \u00d7 ' + label[x]))
    if (points.length) B.tree(V.scatter(points, label[x], label[y], FORMAT[x], FORMAT[y]), box); else empty(box, 'No session has both values.')
    var key = h('div', 'legend'); names.slice(0, 8).forEach(function (name) { var k = h('span', 'key'), dot = h('i'); dot.style.background = paint(name); k.append(dot, document.createTextNode(name)); key.append(k) })
    var stats = h('div', 'stats')
    tile(stats, 'Pearson r', p.r === null ? '\u2013' : p.r.toFixed(3)); tile(stats, 'R\u00b2', p.r === null ? '\u2013' : (p.r * p.r).toFixed(3)); tile(stats, 'n sessions', String(p.n))
    box.append(key, stats)
    B.insight(byId('ins-corr'), 'corr', 'corr', { x: label[x], y: label[y], r: p.r, n: p.n, out: out && { label: use[out.i].label, r: out.r, share: out.share, skewed: out.skewed } })
  }
  byId('corr-group').addEventListener('change', function (e) { state.group = e.target.value; corr() })

  // ---- pipeline columns ----

  var COLUMNS = [['Queued / Open', 'open'], ['In Progress / Active', 'active'], ['Blocked / Loops Caught', 'blocked'], ['Done / Checkpointed', 'done']]
  function cards() {
    var out = { open: [], active: [], blocked: [], done: [] }, project = B.project()
    D.memory.tree.forEach(function (n, i) {
      if (n.depth < 1) return
      var col = n.status === 'failed' ? 'blocked' : n.status
      if (out[col]) out[col].push({ id: 'step ' + i, title: n.title, chip: 'ReCAP', lines: ['Status: ' + n.status, 'Depth: ' + n.depth] })
    })
    history.sessions.filter(function (s) { return !project || s.project === project }).forEach(function (s) {
      var lines = ['Project: ' + s.project, B.plural(s.turns || 0, 'turn'), B.plural(s.checkpoints || 0, 'checkpoint'), B.plural(s.loops || 0, 'loop') + ' caught']
      var card = { id: s.shortId, title: s.title, chip: LEVELS[s.level] || s.level || 'session', lines: lines, session: s.id }
      if (s.loops > 0) out.blocked.push(card)
      else if (s.checkpoints > 0) out.done.push(card)
    })
    return out
  }
  function drawer(c) {
    byId('drawer-title').textContent = c.id + ' \u00b7 ' + c.chip
    var body = byId('drawer-body'); body.textContent = ''
    body.append(h('h3', '', B.plainTitle(c.title)))
    c.lines.forEach(function (l) { body.append(h('div', 'sub', l)) })
    if (c.session) {
      var go = h('button', 'btn primary', 'Open Sessions'); go.type = 'button'
      go.addEventListener('click', function () { byId('drawer').close(); B.go('sessions') })
      body.append(go)
    }
    byId('drawer').showModal()
  }
  byId('drawer-close').addEventListener('click', function () { byId('drawer').close() })
  function pipeline() {
    var wrap = byId('kanban'), all = cards(); wrap.textContent = ''
    COLUMNS.forEach(function (col) {
      var box = h('section', 'column col-' + col[1]), list = all[col[1]], head = h('h3', '', col[0])
      head.append(h('span', 'n', String(list.length))); box.append(head)
      if (!list.length) box.append(h('p', 'blank', 'Nothing here.'))
      B.pagedList(box, 'kanban-' + col[1], list, B.project(), function (c) {
        var b = h('button', 'ticket'); b.type = 'button'
        b.append(h('code', '', c.id), h('span', 'task-title', B.plainTitle(c.title)), h('span', 'pill', c.chip))
        b.addEventListener('click', function () { drawer(c) })
        return b
      })
      wrap.append(box)
    })
  }

  // The notes are in the page already; turning a page only hides and shows rows.
  Array.from(byId('notes') ? byId('notes').children : []).forEach(function (tr) { var cell = tr.children[1]; cell.textContent = B.plainTitle(cell.textContent) })
  Array.from(document.querySelectorAll('pre.tree')).forEach(function (p) { p.textContent = p.textContent.split('\n').map(function (l) { var at = l.indexOf('] ') + 2; return l.slice(0, at) + B.plainTitle(l.slice(at)) }).join('\n') })
  function notes() {
    var body = byId('notes'), foot = byId('notes-pager')
    if (!body) return
    var all = Array.from(body.children), pager = B.createPaginator('notes'), page = pager.slice(all)
    all.forEach(function (tr) { tr.hidden = page.indexOf(tr) < 0 })
    foot.textContent = ''
    var bar = B.renderPaginationBar(pager, notes, byId('notes-box')); if (bar) foot.append(bar)
  }

  // ---- digest, bell and tab counts: once, from everything on the page ----

  var all = sessions(D.tasks), steps = D.memory.tree.filter(function (n) { return n.depth > 0 })
  var loops = sum(history.sessions, 'loops'), unpriced = D.tasks.filter(function (t) { return t.unpriced }).length, done = steps.filter(function (n) { return n.status === 'done' }).length
  var digest = D.digest || {}, latest = D.tasks.reduce(function (m, t) { return !m || t.started > m.started ? t : m }, null)
  var tier = latest && LEVELS[latest.level]
  byId('tier').textContent = tier ? 'Guard tier \u00b7 ' + tier : 'CODE SHIELD'
  var note = byId('digest')
  ;[['Guard', (tier || 'not recorded') + (digest.persona ? ' \u00b7 ' + digest.persona : '')],
    ['Memory', digest.backend ? digest.backend + (digest.memory ? ' \u00b7 ' + digest.memory : '') + (digest.reason ? ' (' + digest.reason + ')' : '') : 'not recorded'],
    ['ReCAP', steps.length ? Math.round(done / steps.length * 100) + '% \u00b7 ' + done + '/' + steps.length + ' steps' : 'no open plan'],
    ['Checkpoints', String(history.checkpoints.length)]].forEach(function (row) {
    var line = h('span', 'note-row'); line.append(h('span', '', row[0]), h('b', '', row[1])); note.append(line)
  })
  note.addEventListener('click', function () { B.go(steps.length ? 'memory' : 'sessions') })

  var alerts = []
  if (loops) alerts.push([B.plural(loops, 'loop') + ' caught', 'memory'])
  if (steps.some(function (n) { return n.status !== 'done' })) alerts.push(['a ReCAP plan is active', 'memory'])
  if (unpriced) alerts.push([B.plural(unpriced, 'unpriced row'), 'projects'])
  var bell = byId('bell')
  bell.classList.toggle('lit', alerts.length > 0)
  bell.title = alerts.length ? 'Alerts: ' + alerts.map(function (a) { return a[0] }).join(', ') : 'No alerts'
  bell.setAttribute('aria-label', bell.title)
  bell.addEventListener('click', function () { B.go(alerts.length ? alerts[0][1] : 'overview') })

  var debt = D.memory.nodes.filter(function (n) { return n.marker }).length
  ;[['All Sessions', all.length, 'projects'], ['Checkpoints', history.checkpoints.length, 'sessions'], ['Loops', loops, 'memory'], ['Debt Notes', debt, 'memory']].forEach(function (t) {
    var b = h('button', '', t[0]); b.type = 'button'; b.setAttribute('data-goto', t[2])
    b.append(h('span', 'pill', String(t[1])))
    b.addEventListener('click', function () {
      B.go(t[2])
      var box = byId('s-has-checkpoints')
      if (t[2] === 'sessions') { box.checked = true; box.dispatchEvent(new Event('change')) }
    })
    byId('nav-tabs').append(b)
  })
  Array.prototype.forEach.call(document.querySelectorAll('[data-jump]'), function (b) {
    b.addEventListener('click', function () {
      B.go(b.getAttribute('data-tab-of'))
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        // The sticky header wraps to more rows on a narrow page, so its height is read at each jump.
        var target = byId(b.getAttribute('data-jump'))
        target.style.scrollMarginTop = document.querySelector('.top').offsetHeight + 12 + 'px'
        target.scrollIntoView({ block: 'start' })
      }) })
    })
  })

  // One tooltip for every drawing: whatever carries data-tip.
  var float = byId('float')
  document.addEventListener('pointermove', function (e) {
    var at = e.target && e.target.closest && e.target.closest('[data-tip]'), text = at && at.getAttribute('data-tip')
    float.hidden = !text
    if (!text) return
    float.textContent = text
    float.style.left = Math.min(window.innerWidth - float.offsetWidth - 8, Math.max(8, e.clientX + 12)) + 'px'
    float.style.top = Math.max(8, e.clientY - float.offsetHeight - 12) + 'px'
  })

  B.rows = inView; B.group = sessions
  B.views.overview = function () {
    var by = usual()
    byId('wf-mini-sub').textContent = 'By ' + by + ', in the chosen period'
    kpis(); heat('ov'); costFall(byId('wf-mini'), byId('wf-mini-note'), by, 6, 'wf-mini')
  }
  B.views.performance = function () { heat('perf') }
  B.views.analytics = function () { falls(); corr() }
  B.views.memory = function () { pipeline(); notes() }
})()`
