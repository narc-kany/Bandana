// The board's Analytics tab: two fixed daily charts and the user's own, saved in this browser.
// Runs after the board's script and draws with its helpers. Saved and imported configs are untrusted:
// both go through clean(), and names only reach the page as text.

export const CHARTS = String.raw`(function () {
  var B = window.bandana, h = B.h, svg = B.svg, D = B.data
  var KEY = 'bandana-board-charts', TYPES = { bar: 'Bar', hbar: 'Horizontal bar', line: 'Line', area: 'Area', donut: 'Donut', scatter: 'Scatter', waterfall: 'Waterfall', bubble: 'Bubble matrix' }
  var AGGS = { sum: 'Sum', avg: 'Average', count: 'Count', max: 'Max', min: 'Min' }
  var SORTS = { 'value-desc': 'High to low', 'value-asc': 'Low to high', label: 'By label' }
  var COLORS = ['Blue', 'Orange', 'Aqua', 'Yellow', 'Magenta', 'Green', 'Violet', 'Red']
  function week(day) { var d = new Date(day + 'T12:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return 'wk ' + B.dayKey(d.getTime()) }
  // [label, read, format or numeric]. A null value (no price, no reuse figure) is left out of the maths, not read as 0.
  var FIELDS = {
    sessions: {
      label: 'Sessions',
      x: {
        day: ['Day', function (t) { return t.started.slice(0, 10) }], week: ['Week', function (t) { return week(t.started.slice(0, 10)) }],
        project: ['Project', function (t) { return t.project }], model: ['Model', function (t) { return B.modelName(t.model) || 'unknown' }],
        level: ['Level', function (t) { return t.level || 'unknown' }], tests: ['Tests', function (t) { return B.testsOf(t) }],
        agentMinutes: ['Agent minutes', function (t) { return t.agentMinutes }, 1], cost: ['Cost', function (t) { return t.unpriced ? null : t.cost }, 1],
        tokens: ['Tokens', function (t) { return t.tokens }, 1], turns: ['Turns', function (t) { return t.turns }, 1]
      },
      y: {
        count: ['Sessions', function () { return 1 }, 'int'], cost: ['Cost (USD)', function (t) { return t.unpriced ? null : t.cost }, 'usd'],
        agentMinutes: ['Agent minutes', function (t) { return t.agentMinutes }, 'int'], tokens: ['Tokens', function (t) { return t.tokens }, 'int'],
        tokensOut: ['Output tokens', function (t) { return t.tokensOut }, 'int'], turns: ['Turns', function (t) { return t.turns }, 'int'],
        reuse: ['Reuse %', function (t) { return t.reuse }, 'int'], callersOpen: ['Callers open', function (t) { return t.callersOpen }, 'int']
      }
    },
    memory: {
      label: 'Memory notes (newest 40)',
      x: {
        type: ['Type', function (n) { return n.type }], status: ['Status', function (n) { return n.status || 'none' }],
        scope: ['Scope', function (n) { return n.scope }], marker: ['Marker', function (n) { return n.marker || 'none' }],
        day: ['Day', function (n) { return n.date || 'unknown' }], pinned: ['Pinned', function (n) { return n.pinned ? 'pinned' : 'not pinned' }]
      },
      y: { count: ['Notes', function () { return 1 }, 'int'] }
    }
  }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k) }
  function clean(c, i) {
    if (!c || typeof c !== 'object' || !has(FIELDS, c.source)) return null
    var F = FIELDS[c.source]
    if (!has(F.x, c.x) || !has(F.y, c.y)) return null
    return {
      id: /^[\w-]{1,40}$/.test(c.id) ? String(c.id) : 'c' + Date.now().toString(36) + i,
      title: String(c.title || 'Chart').slice(0, 80), source: c.source, x: c.x, y: c.y,
      type: has(TYPES, c.type) ? c.type : 'bar', agg: has(AGGS, c.agg) ? c.agg : 'sum', sort: has(SORTS, c.sort) ? c.sort : 'value-desc',
      limit: Math.max(2, Math.min(50, Math.round(Number(c.limit)) || 10)), color: COLORS[c.color] ? Number(c.color) : 0,
      project: typeof c.project === 'string' ? c.project.slice(0, 200) : '',
      // The second field of a bubble matrix; a chart saved before there was one gets the default.
      group: has(F.x, c.group) ? c.group : c.source === 'memory' ? 'type' : 'project'
    }
  }
  function cleanAll(list) {
    var seen = {}
    return (Array.isArray(list) ? list.slice(0, 24) : []).map(clean).filter(function (c) { if (!c || has(seen, c.id)) return false; seen[c.id] = true; return true })
  }
  var charts = null
  try { var saved = localStorage.getItem(KEY); if (saved !== null) charts = cleanAll(JSON.parse(saved)) } catch (e) {}
  if (!charts) charts = cleanAll([
    { id: 'model-cost', title: 'Cost by model', source: 'sessions', x: 'model', y: 'cost', type: 'hbar', agg: 'sum' },
    { id: 'time-cost', title: 'Agent minutes against cost', source: 'sessions', x: 'agentMinutes', y: 'cost', type: 'scatter', color: 2 }
  ])
  function save() { try { localStorage.setItem(KEY, JSON.stringify(charts)) } catch (e) {} }

  function rows(c) {
    if (c.source === 'memory') return D.memory.nodes
    return c.project ? B.inPeriod(D.tasks.filter(function (t) { return t.project === c.project })) : B.sessions()
  }
  function reduce(values, agg) {
    if (agg === 'count') return values.length
    if (!values.length) return 0
    if (agg === 'max') return Math.max.apply(null, values)
    if (agg === 'min') return Math.min.apply(null, values)
    var sum = values.reduce(function (a, b) { return a + b }, 0)
    return agg === 'avg' ? sum / values.length : sum
  }
  function series(c) {
    if (c.slots) return c.slots.map(function (s) { var t = B.measure(s); return { label: s.label, full: s.full, all: t, value: t[c.y], n: t.count && c.y === 'cost' && t.unpriced === t.count ? 0 : 1 } }).filter(function (i) { return i.n })
    var F = FIELDS[c.source], x = F.x[c.x], y = F.y[c.y], buckets = new Map()
    rows(c).forEach(function (r) {
      var key = String(x[1](r)), v = y[1](r)
      if (!buckets.has(key)) buckets.set(key, [])
      if (v !== null) buckets.get(key).push(v)
    })
    // A day with no session is a real zero for a total or a count; an average or extreme has none.
    var quiet = {}
    if (c.source === 'sessions' && c.x === 'day' && (c.agg === 'sum' || c.agg === 'count')) B.periodDays().forEach(function (day) {
      if (!buckets.has(day)) { buckets.set(day, []); quiet[day] = true }
    })
    var items = Array.from(buckets, function (e) { return { label: e[0], value: reduce(e[1], c.agg), n: e[1].length || (quiet[e[0]] ? 1 : 0) } })
    // A bucket with nothing to measure (every row unpriced) is not a zero.
    if (c.agg !== 'count') items = items.filter(function (i) { return i.n })
    var time = c.x === 'day' || c.x === 'week', line = c.type === 'line' || c.type === 'area'
    if (time || line || c.sort === 'label') {
      items.sort(function (a, b) { return a.label.localeCompare(b.label, undefined, { numeric: true }) })
      // Dates keep the newest end; anything else the start.
      return time ? items.slice(-c.limit) : items.slice(0, c.limit)
    }
    items.sort(function (a, b) { return c.sort === 'value-asc' ? a.value - b.value : b.value - a.value })
    return items.slice(0, c.limit)
  }
  function fmt(v, kind) { return kind === 'usd' ? B.money(v) : v >= 1000 ? B.tok(v) : String(Math.round(v * 100) / 100) }
  function short(s, n) { s = s.replace(/^\d{4}-/, ''); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s }
  function tip(node, text) { node.setAttribute('data-tip', text); node.setAttribute('aria-label', text); return node }
  // A bar standing on the baseline: only its top is round.
  function bar(x, y, w, tall) { var r = Math.min(4, w / 2, tall); return 'M' + x + ' ' + (y + tall) + 'V' + (y + r) + 'q0-' + r + ' ' + r + '-' + r + 'h' + (w - 2 * r) + 'q' + r + ' 0 ' + r + ' ' + r + 'V' + (y + tall) + 'z' }
  function text(s, x, y, anchor, label) { svg('text', { x: x, y: y, 'text-anchor': anchor, 'class': 'axis' }, s).textContent = label }
  var H = 220, shades = 0
  function frame(box) {
    var W = Math.max(260, Math.round(box.getBoundingClientRect().width) || 520)
    return { s: svg('svg', { viewBox: '0 0 ' + W + ' ' + H, 'class': 'plot', role: 'img' }, box), W: W }
  }
  function grid(s, W, max, kind, left) {
    for (var i = 0; i <= 4; i++) {
      var y = 12 + 172 * i / 4
      svg('line', { x1: left, x2: W - 8, y1: y, y2: y, 'class': 'grid' }, s)
      text(s, left - 6, y + 4, 'end', fmt(max * (1 - i / 4), kind))
    }
  }
  function empty(box, message) { box.append(h('p', 'none', message)) }
  function colour(i) { return 'var(--s' + (i + 1) + ')' }

  function draw(box, c) {
    box.textContent = ''
    var F = FIELDS[c.source], y = F.y[c.y], kind = c.agg === 'count' ? 'int' : y[2], left = 56
    if (c.type === 'scatter') return scatter(box, c)
    if (c.type === 'bubble') return bubbles(box, c, kind)
    var items = series(c)
    if (!items.length) return empty(box, 'No data in this period.')
    if (c.type === 'donut') return donut(box, c, items, kind)
    if (c.type === 'waterfall') return falls(box, c, items, kind)
    var f = frame(box), s = f.s, W = f.W, max = Math.max.apply(null, items.map(function (i) { return i.value }).concat([0])) || 1
    function words(it) { return (it.full || it.label) + ': ' + fmt(it.value, kind) + (it.all && it.all.count ? '\n' + B.plural(it.all.count, 'session') + '\nCost ' + B.money(it.all.cost) + (it.all.unpriced ? ' + ' + it.all.unpriced + ' unpriced' : '') + '\nTokens ' + B.tok(it.all.tokens) + ', ' + B.tok(it.all.tokensOut) + ' out\nAgent time ' + B.time(it.all.time * 60000) : '') }
    if (c.type === 'hbar') {
      var step = (H - 8) / items.length, bh = Math.max(2, Math.min(18, step - 3)), pw = W - 130 - 60
      items.forEach(function (it, i) {
        var top = 4 + i * step + (step - bh) / 2, w = it.value / max * pw
        if (step >= 11) text(s, 122, top + bh / 2 + 4, 'end', short(it.label, 18))
        tip(svg('rect', { x: 130, y: top, width: Math.max(1, w), height: bh, rx: 3, fill: colour(c.color) }, s), words(it))
        if (step >= 11) text(s, 136 + w, top + bh / 2 + 4, 'start', fmt(it.value, kind))
      })
    } else {
      grid(s, W, max, kind, left)
      var shade = 'shade-' + (++shades), stops = svg('linearGradient', { id: shade, x2: 0, y2: 1 }, svg('defs', {}, s))
      ;[[0, 1], [1, .55]].forEach(function (p) { svg('stop', { offset: p[0], 'stop-opacity': p[1], style: 'stop-color:' + colour(c.color) }, stops) })
      var pw2 = W - left - 8, col = pw2 / items.length, every = Math.ceil(items.length / Math.max(2, Math.floor(pw2 / 64)))
      var at = items.map(function (it, i) { return [left + col * (i + .5), 184 - it.value / max * 172] })
      items.forEach(function (it, i) { if (i % every === 0) text(s, at[i][0], H - 14, 'middle', short(it.label, 10)) })
      if (c.type === 'bar') {
        var bw = Math.max(2, Math.min(32, col - 2))
        items.forEach(function (it, i) { if (at[i][1] < 184) svg('path', { d: bar(at[i][0] - bw / 2, at[i][1], bw, 184 - at[i][1]), fill: 'url(#' + shade + ')' }, s) })
      } else {
        var path = Visuals.smooth(at)
        if (c.type === 'area' && at.length > 1) svg('path', { d: path + 'L' + at[at.length - 1][0] + ',184L' + at[0][0] + ',184Z', fill: 'url(#' + shade + ')', 'fill-opacity': .35 }, s)
        svg('path', { d: path, fill: 'none', stroke: colour(c.color), 'stroke-width': 2 }, s)
        items.forEach(function (it, i) { svg('circle', { cx: at[i][0], cy: at[i][1], r: Math.max(1.5, Math.min(4, col / 3)), fill: colour(c.color), 'class': 'mark' }, s) })
      }
      // A whole column answers to the pointer, with a line through its middle.
      items.forEach(function (it, i) { var g = tip(svg('g', { 'class': 'col-hit' }, s), words(it)); svg('rect', { x: at[i][0] - col / 2, y: 12, width: col, height: 172 }, g); svg('path', { d: 'M' + at[i][0] + ' 12V184' }, g) })
    }
    table(box, c, [F.x[c.x][0], y[0]], items.map(function (it) { return [it.label, fmt(it.value, kind)] }))
  }

  function falls(box, c, items, kind) {
    var F = FIELDS[c.source], read = function (v) { return fmt(v, kind) }
    var steps = items.map(function (i) { return { label: i.label, value: i.value, kind: 'recorded', tip: i.label + ': ' + read(i.value) } })
    // Only sums and counts add up to a total.
    if (c.agg === 'sum' || c.agg === 'count') { var all = items.reduce(function (a, i) { return a + i.value }, 0); steps.push({ label: 'Total', value: all, kind: 'total', tip: 'Total: ' + read(all) }) }
    B.tree(Visuals.waterfall(steps, read, Math.round(box.getBoundingClientRect().width) || 520), box)
    table(box, c, [F.x[c.x][0], F.y[c.y][0]], items.map(function (it) { return [it.label, read(it.value)] }))
  }

  // Rows are the X field, columns the second field, the bubble the aggregated Y.
  function bubbles(box, c, kind) {
    var F = FIELDS[c.source], x = F.x[c.x], y = F.y[c.y], g = F.x[c.group], cells = new Map(), down = [], across = []
    rows(c).forEach(function (r) {
      var a = String(x[1](r)), b = String(g[1](r)), v = y[1](r)
      if (down.indexOf(a) < 0) down.push(a)
      if (across.indexOf(b) < 0) across.push(b)
      var key = JSON.stringify([a, b])
      if (!cells.has(key)) cells.set(key, [])
      if (v !== null) cells.get(key).push(v)
    })
    if (!down.length) return empty(box, 'No data in this period.')
    down = down.sort().slice(0, Math.min(c.limit, 20)); across = across.sort().slice(0, 10)
    var fields = across.map(function (k) { return [k, short(k, 10)] }), format = {}
    across.forEach(function (k) { format[k] = function (v) { return fmt(v, kind) } })
    var values = down.map(function (a) { return across.map(function (b) { var v = cells.get(JSON.stringify([a, b])); return v && v.length ? reduce(v, c.agg) : null }) })
    var wrap = h('div', 'matrix-box'); box.append(wrap)
    B.tree(Visuals.intensity(down, fields, values, format), wrap)
  }

  function scatter(box, c) {
    var F = FIELDS[c.source], x = F.x[c.x], y = F.y[c.y], cats = [], points = []
    rows(c).forEach(function (r) {
      var vx = x[1](r), vy = y[1](r), name = r.name || r.title || r.project || ''
      if (vx === null || vy === null) return
      if (!x[2]) { if (cats.indexOf(String(vx)) < 0) cats.push(String(vx)) }
      points.push({ x: x[2] ? vx : cats.indexOf(String(vx)), y: vy, raw: String(vx), name: name })
    })
    if (!points.length) return empty(box, 'No data in this period.')
    var f = frame(box), s = f.s, W = f.W, left = 56, pw = W - left - 16
    var maxX = Math.max.apply(null, points.map(function (p) { return p.x }).concat([0])) || 1
    var maxY = Math.max.apply(null, points.map(function (p) { return p.y }).concat([0])) || 1
    grid(s, W, maxY, y[2], left)
    function px(v) { return x[2] ? left + v / maxX * pw : left + (v + .5) * pw / cats.length }
    if (x[2]) for (var i = 0; i <= 4; i++) text(s, px(maxX * i / 4), H - 14, i === 4 ? 'end' : 'middle', fmt(maxX * i / 4, 'int'))
    else cats.forEach(function (label, k) { if (k % Math.ceil(cats.length / 8) === 0) text(s, px(k), H - 14, 'middle', short(label, 10)) })
    points.forEach(function (p) {
      tip(svg('circle', { cx: px(p.x), cy: 184 - p.y / maxY * 172, r: 4, fill: colour(c.color), 'class': 'mark' }, s), p.name + ' (' + p.raw + '): ' + fmt(p.y, y[2]))
    })
    table(box, c, ['Name', x[0], y[0]], points.map(function (p) { return [p.name, p.raw, fmt(p.y, y[2])] }))
  }

  function donut(box, c, items, kind) {
    // Eight colours, never cycled: the rest is one "Other" slice.
    if (items.length > 8) items = items.slice(0, 7).concat([{ label: 'Other', value: items.slice(7).reduce(function (a, i) { return a + i.value }, 0) }])
    var total = items.reduce(function (a, i) { return a + i.value }, 0)
    if (!total) return empty(box, 'The total is zero.')
    var s = svg('svg', { viewBox: '0 0 220 220', 'class': 'plot donut', role: 'img' }, box), from = 0, around = 2 * Math.PI * 80
    items.forEach(function (it, i) {
      var len = it.value / total * around
      tip(svg('circle', { cx: 110, cy: 110, r: 80, fill: 'none', stroke: colour(i), 'stroke-width': 34, 'stroke-dasharray': Math.max(0, len - 2) + ' ' + around, 'stroke-dashoffset': -from, transform: 'rotate(-90 110 110)' }, s), it.label + ': ' + fmt(it.value, kind))
      from += len
    })
    text(s, 110, 114, 'middle', fmt(total, kind))
    var legend = h('div', 'legend')
    items.forEach(function (it, i) {
      var key = h('span', 'key'), dot = h('i'); dot.style.background = colour(i)
      key.append(dot, document.createTextNode(it.label + ' ' + fmt(it.value, kind))); legend.append(key)
    })
    box.append(legend)
  }

  // 20 rows at a time, from the first page again when the chart, the project or the period changes.
  function table(box, c, heads, lines) {
    var d = h('details', 'data'), t = h('table'), head = h('tr')
    heads.forEach(function (name) { head.append(h('th', '', name)) }); t.append(head)
    var body = h('tbody'); t.append(body)
    d.append(h('summary', '', 'Data'), t)
    var pager = B.createPaginator('chart-' + (c.id || c.y)), bar, key = [B.project(), B.day(), B.span(), c.slots ? c.slots.length : JSON.stringify(c)].join('|')
    var show = function () {
      body.textContent = ''; if (bar) bar.remove()
      pager.slice(lines, key).forEach(function (line) { var tr = h('tr'); line.forEach(function (v) { tr.append(h('td', '', v)) }); body.append(tr) })
      bar = B.renderPaginationBar(pager, show, d); if (bar) d.append(bar)
    }
    show(); box.append(d)
  }

  function card(title, sub, buttons) {
    var box = h('section', 'card pad'), head = h('div', 'card-head'), plot = h('div'), says = h('div', 'insight'), acts = h('div', 'actions')
    buttons.forEach(function (b) { var btn = h('button', 'btn small', b[0]); btn.type = 'button'; btn.addEventListener('click', b[1]); acts.append(btn) })
    head.append(B.about(title, sub), acts); box.append(head, says, plot)
    return { box: box, plot: plot, says: says }
  }

  var FIXED = [
    ['Cost', { source: 'sessions', x: 'day', y: 'cost', type: 'area', agg: 'sum', limit: Infinity, color: 0, project: '' }],
    ['Output tokens', { source: 'sessions', x: 'day', y: 'tokensOut', type: 'bar', agg: 'sum', limit: Infinity, color: 2, project: '' }]
  ]
  function place(wrap, list) {
    wrap.textContent = ''
    list.forEach(function (item) { var k = card(item[0], item[1], item[3] || []); wrap.append(k.box); draw(k.plot, item[2]); item[4](k.says) })
  }
  // The line under a saved chart's title. A scatter is read as a pair, anything else as groups.
  function read(c, says) {
    var F = FIELDS[c.source], x = F.x[c.x], y = F.y[c.y], kind = c.agg === 'count' ? 'int' : y[2], id = 'chart-' + c.id, data = rows(c)
    if (c.type === 'scatter' && x[2]) {
      var points = data.map(function (r) { return { x: x[1](r), y: y[1](r), label: r.name } }).filter(function (p) { return p.x !== null && p.y !== null })
      var p = Visuals.pearson(points.map(function (o) { return o.x }), points.map(function (o) { return o.y })), out = Visuals.sway(points)
      return B.insight(says, id, 'corr', { x: x[0], y: y[0], r: p.r, n: p.n, out: out && { label: points[out.i].label, r: out.r, share: out.share, skewed: out.skewed } })
    }
    B.insight(says, id, 'custom', { items: series(c), sample: data.length }, { fmt: function (v) { return fmt(v, kind) } })
  }
  function render() {
    var b = B.buckets('auto')
    place(B.byId('daily'), FIXED.map(function (f) {
      var c = Object.assign({ slots: b.slots }, f[1])
      return [f[0] + ' per ' + b.unit, b.note || 'Follows the project and period above', c, [], function (says) {
        B.insight(says, 'daily-' + c.y, 'series', Object.assign(B.told(b, f[0], series(c)), { auto: false }), { fmt: function (v) { return fmt(v, FIELDS.sessions.y[c.y][2]) } })
      }]
    }))
    var wrap = B.byId('custom')
    place(wrap, charts.map(function (c) {
      var F = FIELDS[c.source]
      var how = c.type === 'scatter' ? F.y[c.y][0] + ' against ' + F.x[c.x][0] : AGGS[c.agg] + ' of ' + F.y[c.y][0] + ' by ' + F.x[c.x][0]
      return [c.title, how + (c.source === 'memory' ? ' \u00b7 newest 40 notes, last prompt\u2019s project' : c.project ? ' \u00b7 ' + c.project : ''), c, [
        ['Edit', function () { open(c) }],
        ['Delete', function () { charts = charts.filter(function (o) { return o.id !== c.id }); save(); render() }]
      ], function (says) { read(c, says) }]
    }))
    if (!charts.length) wrap.append(h('p', 'card pad none', 'No saved charts. Use Add chart.'))
  }

  var editing = null
  function fill(select, entries, value) {
    select.textContent = ''
    entries.forEach(function (e) { var o = h('option', '', e[1]); o.value = e[0]; select.append(o) })
    if (entries.some(function (e) { return e[0] === String(value) })) select.value = String(value)
  }
  function pairs(o, label) { return Object.keys(o).map(function (k) { return [k, label ? label(o[k]) : o[k]] }) }
  function f(name) { return B.byId('cb-' + name) }
  function fields(x, y) {
    var F = FIELDS[f('source').value], first = function (d) { return d[0] }
    fill(f('x'), pairs(F.x, first), x); fill(f('y'), pairs(F.y, first), y); fill(f('group'), pairs(F.x, first), f('source').value === 'memory' ? 'type' : 'project')
  }
  function open(c) {
    editing = c ? c.id : null
    var v = c || { source: 'sessions', x: 'project', y: 'cost', type: 'bar', agg: 'sum', sort: 'value-desc', limit: 10, color: 0, project: '', title: '' }
    fill(f('source'), pairs(FIELDS, function (d) { return d.label }), v.source)
    fields(v.x, v.y)
    if (v.group) f('group').value = v.group
    fill(f('type'), pairs(TYPES), v.type); fill(f('agg'), pairs(AGGS), v.agg); fill(f('sort'), pairs(SORTS), v.sort)
    fill(f('color'), COLORS.map(function (name, i) { return [String(i), name] }), v.color)
    var projects = Array.from(new Set(D.tasks.map(function (t) { return t.project }))).sort()
    fill(f('project'), [['', 'As chosen above']].concat(projects.map(function (p) { return [p, p] })), v.project)
    f('title').value = v.title; f('limit').value = v.limit
    B.byId('cb-error').textContent = ''; B.byId('builder').hidden = false
  }
  f('source').addEventListener('change', function () { fields() })
  B.byId('cb-add').addEventListener('click', function () { open(null) })
  B.byId('cb-cancel').addEventListener('click', function () { B.byId('builder').hidden = true })
  B.byId('cb-save').addEventListener('click', function () {
    if (!f('title').value.trim()) { B.byId('cb-error').textContent = 'Enter a title.'; return }
    var next = { id: editing || 'c' + Date.now().toString(36) }
    ;['title', 'source', 'x', 'y', 'type', 'agg', 'sort', 'limit', 'color', 'project', 'group'].forEach(function (k) { next[k] = f(k).value })
    next = clean(next, 0)
    if (!next) { B.byId('cb-error').textContent = 'Those fields do not go together.'; return }
    var at = charts.findIndex(function (c) { return c.id === next.id })
    if (at >= 0) charts[at] = next; else if (charts.length < 24) charts.push(next); else { B.byId('cb-error').textContent = 'Delete a chart first: 24 is the most.'; return }
    save(); B.byId('builder').hidden = true; render()
  })
  B.byId('cb-export').addEventListener('click', function () { B.download(new Blob([JSON.stringify(charts, null, 2)], { type: 'application/json' }), 'bandana-charts.json') })
  B.byId('cb-import').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0]
    if (!file) return
    var reader = new FileReader()
    reader.onload = function () {
      var next = []
      try { next = cleanAll(JSON.parse(String(reader.result))) } catch (err) {}
      // A file with nothing usable leaves the saved charts alone.
      B.byId('cb-note').textContent = next.length ? 'Imported ' + next.length + '.' : 'No usable chart in that file.'
      if (next.length) { charts = next; save(); render() }
      e.target.value = ''
    }
    reader.readAsText(file)
  })

  B.late.analytics.push(render)
})()`
