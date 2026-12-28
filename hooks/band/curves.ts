// The board's layered curve and its 3D peaks, with the time buckets that the daily charts share. Runs last, and
// draws with the board's helpers and visuals.ts. Names only reach the page as text; a height is always the
// recorded value over the largest one, and a figure the ledger lacks is named as missing.

export const CURVES = String.raw`(function () {
  var B = window.bandana, h = B.h, byId = B.byId, D = B.data, V = Visuals
  function sum(list, read) { return list.reduce(function (a, v) { return a + (read(v) || 0) }, 0) }
  function pills(box, items, chosen, act) {
    box.textContent = ''
    items.forEach(function (m) {
      var b = h('button', m[0] === chosen ? 'on' : '', m[1]); b.type = 'button'
      b.setAttribute('aria-pressed', String(m[0] === chosen)); b.addEventListener('click', function () { act(m[0]) }); box.append(b)
    })
  }

  // ---- time buckets ----

  // win: auto, session, hour, 7 or 30. Auto follows the board's period by day, but shows sessions (or hours, when one
  // day holds too many) while no more than two days have any: a month of zeros and one spike says nothing.
  B.buckets = function (win) {
    var day = B.day(), scope = B.scope(), tasks = B.inPeriod(scope), mode = win, note = '', hourOf = day || B.dayKey(D.now)
    var on = function (t) { return t.started.slice(0, 10) }
    if (win === '7' || win === '30') { var keep = B.days(+win); tasks = scope.filter(function (t) { return keep.indexOf(on(t)) >= 0 && (!day || on(t) === day) }) }
    if (win === 'hour') tasks = scope.filter(function (t) { return on(t) === hourOf })
    var rows = B.group(tasks), active = new Set(tasks.map(on)).size
    if (win === 'auto') {
      mode = !active || active > 2 ? 'day' : active === 1 && rows.length > 24 ? 'hour' : 'session'
      if (mode === 'hour') hourOf = on(tasks[0])
      if (mode !== 'day') note = 'Auto-zoomed: ' + B.plural(rows.length, 'session') + ' on ' + B.plural(active, 'day')
    }
    var slots
    if (mode === 'session') slots = rows.slice().sort(function (a, b) { return a.started.localeCompare(b.started) }).slice(-60).map(function (r) {
      return { id: r.id, day: r.day, label: active > 1 ? B.shortDate(r.day) : r.started.slice(11, 16), full: r.label + ' \u00b7 ' + B.shortDate(r.day) + ' ' + r.started.slice(11, 16), tasks: tasks.filter(function (t) { return t.key.slice(0, 8) === r.id }), shrunk: r.shrunk }
    })
    else if (mode === 'hour') {
      var hours = tasks.map(function (t) { return +t.started.slice(11, 13) || 0 }), from = Math.max(0, Math.min.apply(null, hours.concat([23])) - 1), to = Math.min(23, Math.max.apply(null, hours.concat([0])) + 1)
      slots = []
      for (var i = from; i <= to; i++) slots.push({ hour: i, day: hourOf, label: (i < 10 ? '0' : '') + i + ':00' })
      slots.forEach(function (s) { s.full = B.shortDate(hourOf) + ' ' + s.label; s.tasks = tasks.filter(function (t) { return (+t.started.slice(11, 13) || 0) === s.hour }) })
    } else slots = (win === 'auto' ? B.days(B.span()) : B.days(+win)).map(function (k) { return { day: k, label: B.shortDate(k), full: B.shortDate(k) + ', ' + k.slice(0, 4), tasks: tasks.filter(function (t) { return on(t) === k }) } })
    // Shrink is known per session, so a day or an hour takes it from the sessions that started in it.
    if (mode !== 'session') slots.forEach(function (s) { s.shrunk = sum(rows.filter(function (r) { return r.day === s.day && (s.hour === undefined || +r.started.slice(11, 13) === s.hour) }), function (r) { return r.shrunk }) || null })
    return { unit: mode === 'session' || mode === 'hour' ? mode : 'day', slots: slots, sessions: rows.length, days: active, note: note, auto: Boolean(note), cut: mode === 'session' && rows.length > 60 }
  }
  B.measure = function (s) {
    var priced = s.tasks.filter(function (t) { return !t.unpriced })
    return { tokens: sum(s.tasks, function (t) { return t.tokens }), tokensOut: sum(s.tasks, function (t) { return t.tokensOut }), cost: sum(priced, function (t) { return t.cost }), time: sum(s.tasks, function (t) { return t.agentMinutes }),
      count: s.tasks.length, unpriced: s.tasks.length - priced.length, estimated: s.tasks.some(function (t) { return t.level === 'import' }), shrunk: s.shrunk }
  }
  // Buckets as the insight function takes them.
  B.told = function (b, name, points) { return { name: name, unit: b.unit, sessions: b.sessions, days: b.days, auto: b.auto, points: points } }

  // ---- the layered curve ----

  var clock = function (m) { return B.time(m * 60000) }
  // Back to front. Agent time is drawn alone, on its own scale.
  var LAYERS = { tokens: ['Total tokens', '#807CCC', B.tok], cost: ['Cost', '#21A6EE', B.money], tokensOut: ['Output tokens', '#50E3C2', B.tok], time: ['Agent time', '#21A6EE', clock] }
  var curve = { win: 'auto', mode: 'overlay', off: {}, drawn: '' }, BASE = 250, TOP = 26, TALL = 290

  function drawCurve(replay) {
    var b = B.buckets(curve.win), box = byId('curve'), tip = byId('tip'), data = b.slots.map(B.measure), n = data.length, single = curve.mode !== 'overlay'
    var keys = single ? [curve.mode] : ['tokens', 'cost', 'tokensOut'], total = {}, most = {}
    Object.keys(LAYERS).forEach(function (k) { total[k] = sum(data, function (d) { return d[k] }); most[k] = Math.max.apply(null, data.map(function (d) { return d[k] }).concat([0])) })
    pills(byId('curve-win'), [['auto', 'Auto'], ['session', 'By session'], ['hour', B.day() ? 'Day hourly' : 'Today hourly'], ['7', '7d'], ['30', '30d']], curve.win, function (v) { curve.win = v; drawCurve() })
    pills(byId('curve-mode'), [['overlay', 'Overlay %'], ['cost', 'Cost'], ['tokens', 'Tokens'], ['time', 'Agent time']], curve.mode, function (v) { curve.mode = v; drawCurve() })
    byId('curve-sub').textContent = B.plural(b.sessions, 'session') + ' \u00b7 ' + clock(total.time) + ' agent time' + (single ? '' : ' \u00b7 each layer is a share of its own peak') + (b.cut ? ' \u00b7 newest 60 shown' : '')
    var badge = byId('curve-badge'); badge.hidden = !b.note; badge.textContent = b.note + ': switch to 30d for the calendar view'

    // The first layer on show is the one put into words.
    function speak() {
      var k = keys.filter(function (o) { return !curve.off[o] })[0] || keys[0]
      if (!single && !curve.off.cost && total.cost > 0) k = 'cost'
      B.insight(byId('ins-curve'), 'curve', 'series', B.told(b, LAYERS[k][0], b.slots.map(function (s, i) { return { label: s.label, value: data[i][k] } })), { fmt: LAYERS[k][2] })
    }
    speak()

    var W = Math.max(300, Math.round(box.getBoundingClientRect().width) || 640), left = 46, right = W - 14, svg = B.svg
    box.setAttribute('viewBox', '0 0 ' + W + ' ' + TALL); box.textContent = ''; tip.hidden = true
    box.onpointermove = box.onpointerleave = box.onclick = box.onkeydown = null
    var legend = byId('curve-legend'); legend.textContent = ''
    if (!sum(keys, function (k) { return most[k] })) { svg('text', { x: W / 2, y: TALL / 2, 'text-anchor': 'middle', 'class': 'empty-chart' }, box).textContent = 'Nothing recorded in this window'; return }

    var x = function (i) { return n > 1 ? left + 8 + i * (right - left - 16) / (n - 1) : (left + right) / 2 }, y = function (k, v) { return BASE - v / (most[k] || 1) * (BASE - TOP) }
    B.tree(['defs', {}, ['pattern', { id: 'dots', width: 14, height: 14, patternUnits: 'userSpaceOnUse' }, ['circle', { cx: 2, cy: 2, r: 1, 'class': 'grid-dot' }]]
    ].concat(keys.map(function (k) { return ['linearGradient', { id: 'curve-' + k, x2: 0, y2: 1 }, ['stop', { 'stop-color': LAYERS[k][1], 'stop-opacity': .55 }], ['stop', { offset: 1, 'stop-color': LAYERS[k][1], 'stop-opacity': .04 }]] })), box)
    svg('rect', { x: left, y: TOP - 14, width: right - left, height: BASE - TOP + 14, fill: 'url(#dots)' }, box)
    ;[0, .5, 1].forEach(function (k) {
      var at = BASE - k * (BASE - TOP)
      svg('line', { x1: left, x2: right, y1: at, y2: at, 'class': k ? 'grid' : 'base' }, box)
      svg('text', { x: left - 6, y: at + 4, 'text-anchor': 'end', 'class': 'axis' }, box).textContent = single ? LAYERS[curve.mode][2](most[curve.mode] * k) : k * 100 + '%'
    })
    var every = Math.ceil(n / Math.max(2, Math.floor((right - left) / 62)))
    b.slots.forEach(function (s, i) { if (i % every === 0) svg('text', { x: x(i), y: TALL - 18, 'text-anchor': 'middle', 'class': 'axis' }, box).textContent = s.label })

    // It rises when the figures change or on Replay, not when the window is resized.
    var drawn = JSON.stringify([curve.mode, b.unit, data]), rise = replay || drawn !== curve.drawn, group = {}; curve.drawn = drawn
    // Every edge lies over every fill, so a layer behind another still shows its shape.
    var fills = svg('g', {}, box), edges = svg('g', {}, box)
    keys.forEach(function (k, li) {
      var at = data.map(function (d, i) { return [x(i), y(k, d[k])] })
      // One bucket alone has no line through it: its sides fall straight to the baseline.
      if (n === 1) at = [[x(0) - 36, BASE], at[0], [x(0) + 36, BASE]]
      var line = V.smooth(at), hold = function (parent) { var g = svg('g', { 'class': 'layer' + (curve.off[k] && !single ? ' off' : ''), 'data-layer': k }, parent); group[k] = (group[k] || []).concat(g); return svg('g', { 'class': rise ? 'raise l' + li : '' }, g) }
      svg('path', { d: line + 'L' + at[at.length - 1][0].toFixed(1) + ',' + BASE + 'L' + at[0][0].toFixed(1) + ',' + BASE + 'Z', fill: 'url(#curve-' + k + ')' }, hold(fills))
      svg('path', { d: line, stroke: LAYERS[k][1], 'class': 'edge' }, hold(edges))
    })
    if (!single) keys.forEach(function (k) {
      var chip = h('button', 'chip'), dot = h('span', 'dot'); chip.type = 'button'; dot.style.setProperty('--c', LAYERS[k][1])
      chip.setAttribute('aria-pressed', String(!curve.off[k])); chip.append(dot, document.createTextNode(LAYERS[k][0] + ' ' + LAYERS[k][2](total[k])))
      chip.addEventListener('click', function () { curve.off[k] = !curve.off[k]; group[k].forEach(function (g) { g.classList.toggle('off', curve.off[k]) }); chip.setAttribute('aria-pressed', String(!curve.off[k])); speak() })
      legend.append(chip)
    })

    var cross = svg('g', { 'class': 'cross' }, box), rule = svg('line', { y1: TOP - 10, y2: BASE, 'class': 'hover-line' }, cross), marks = keys.map(function (k) { return svg('circle', { r: 4.5, fill: LAYERS[k][1] }, cross) }), at = n - 1
    function show(i) {
      at = i; var d = data[i], s = b.slots[i]
      cross.classList.add('on'); rule.setAttribute('x1', x(i)); rule.setAttribute('x2', x(i))
      keys.forEach(function (k, m) { marks[m].setAttribute('cx', x(i)); marks[m].setAttribute('cy', y(k, d[k])); marks[m].setAttribute('visibility', curve.off[k] && !single ? 'hidden' : 'visible') })
      tip.textContent = ''; tip.append(h('div', 'tip-date', s.full.length > 52 ? s.full.slice(0, 20) + '\u2026' + s.full.slice(-30) : s.full))
      ;['tokens', 'cost', 'tokensOut', 'time'].forEach(function (k) {
        var row = h('div', 'tip-row'), name = h('span', ''), dot = h('i'); dot.style.setProperty('--c', LAYERS[k][1]); name.append(dot, document.createTextNode(LAYERS[k][0]))
        var bare = k === 'cost' && d.unpriced ? (d.unpriced === d.count ? 'unpriced' : LAYERS[k][2](d[k]) + ' + ' + d.unpriced + ' unpriced') : LAYERS[k][2](d[k])
        row.append(name, h('span', 'num', bare + (d.estimated ? ' est.' : ''))); tip.append(row)
      })
      if (d.shrunk) tip.append(h('div', 'tip-date', 'Shrink kept out ' + B.tok(d.shrunk) + ' est.'))
      tip.append(h('div', 'tip-date', s.id ? 'Click to open the session' : d.count ? 'Click to filter to this day' : 'No session'))
      tip.hidden = false
      var at_ = fit(), half = (tip.offsetWidth || 0) / 2
      tip.style.left = Math.max(half, Math.min(at_.wide - half, at_.left + x(i) * at_.scale)) + 'px'; tip.style.top = at_.top + Math.min.apply(null, keys.map(function (k) { return y(k, d[k]) }).concat([BASE - 40])) * at_.scale + 'px'
    }
    function hide() { cross.classList.remove('on'); tip.hidden = true }
    function follow() { var s = b.slots[at]; if (s.id) B.openSession(s.id); else if (data[at].count && B.day() !== s.day) B.setDay(s.day) }
    // The sidebar scales the drawing after it was made: where it lies in its box, and how large.
    function fit() { var r = box.getBoundingClientRect(), wide = r.width || W, tall = r.height || TALL, scale = Math.min(wide / W, tall / TALL); return { x: r.left, wide: wide, scale: scale, left: (wide - W * scale) / 2, top: (tall - TALL * scale) / 2 } }
    function near(e) { var f = fit(); return n < 2 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((e.clientX - f.x - f.left) / f.scale - left - 8) / (right - left - 16) * (n - 1)))) }
    box.onpointermove = function (e) { show(near(e)) }
    box.onpointerleave = box.onblur = hide
    box.onclick = function (e) { show(near(e)); follow() }
    box.onkeydown = function (e) {
      var step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
      if (step) { e.preventDefault(); show(Math.max(0, Math.min(n - 1, tip.hidden ? at : at + step))) } else if (e.key === 'Enter' && !tip.hidden) follow()
    }
  }
  byId('curve-replay').addEventListener('click', function () { drawCurve(true) })
  B.redraw.push(function () { drawCurve() })

  // ---- the peaks ----

  var COLORS = ['#14b8a6', '#38a3f1', '#6366f1', '#f4727f', '#3fbf8f', '#c471d6', '#f0a429', '#64748b', '#aab4c2']
  var BY = [['session', 'Sessions'], ['project', 'Projects'], ['model', 'Models'], ['component', 'Spend components']]
  var WORTH = { cost: ['Cost ($)', B.money, 'cost'], tokens: ['Tokens', B.tok, 'tokens'], minutes: ['Agent time', clock, 'agent time'], shrunk: ['Shrink saved (est.)', B.tok, 'shrink savings'] }
  // view: empty until chosen, so the page's size and the reader's motion setting decide.
  var peak = { by: 'session', metric: 'cost', view: '', tour: false, timer: 0 }, built = {}

  // Slices largest first: the first eight and the rest as Other. Rows with nothing recorded are counted, not drawn.
  function slices() {
    var rows = B.rows(), metric = peak.metric, map = new Map(), left = 0
    function add(key, label, value, r, act) {
      var s = map.get(key)
      if (!s) map.set(key, s = { label: label, value: 0, n: 0, est: 0, id: act || '' })
      s.value += value; s.n++; if (r.estimated || metric === 'shrunk') s.est++
    }
    rows.forEach(function (r) {
      var v = r[metric]
      if (!(v > 0)) { left++; return }
      if (peak.by === 'session') add(r.id, r.label, v, r, r.id)
      else if (peak.by === 'project') add(r.project, r.project, v, r, r.project)
      else if (peak.by === 'model') add(r.model, r.model, v, r)
      else if (r.estimated) add('import', 'Est. imported', v, r)
      else if (metric === 'tokens') { if (r.tokensIn > 0) add('in', 'Input + cache', r.tokensIn, r); if (r.tokensOut > 0) add('out', 'Output', r.tokensOut, r) }
      else add('recorded', 'Recorded', v, r)
    })
    var list = Array.from(map.values()).sort(function (a, b) { return b.value - a.value })
    if (list.length > 9) { var rest = list.slice(8); list = list.slice(0, 8).concat([{ label: 'Other', other: true, value: sum(rest, function (s) { return s.value }), n: sum(rest, function (s) { return s.n }), est: sum(rest, function (s) { return s.est }), id: '' }]) }
    list.forEach(function (s, i) { s.fill = s.other ? COLORS[8] : COLORS[i % 9]; s.tag = !s.est ? 'recorded' : s.est === s.n ? 'est.' : 'part est.' })
    return { list: list, left: left, sessions: rows.length }
  }
  B.peakBy = function (by, metric) { peak.by = by; peak.metric = metric }
  function flat() { return peak.view ? peak.view === '2d' : window.innerWidth < 480 || window.matchMedia('(prefers-reduced-motion: reduce)').matches }

  function drawPeak(where) {
    var out = slices(), list = out.list, W = WORTH[peak.metric], total = sum(list, function (s) { return s.value }), ratios = V.heights(list.map(function (s) { return s.value }))
    var stage = byId('peak-stage-' + where), side = byId('peak-list-' + where), two = flat()
    ;[['by', BY], ['metric', Object.keys(WORTH).map(function (k) { return [k, WORTH[k][0]] })]].forEach(function (c) {
      var select = byId('peak-' + c[0] + '-' + where)
      if (!select.firstChild) c[1].forEach(function (o) { var e = h('option', '', o[1]); e.value = o[0]; select.append(e) })
      select.value = peak[c[0]]
    })
    pills(byId('peak-view-' + where), [['3d', '3D'], ['2d', 'Flat 2D']], two ? '2d' : '3d', function (v) { peak.view = v; drawPeak(where) })
    byId('peak-sub-' + where).textContent = peak.by === 'component' ? (peak.metric === 'tokens' ? 'The ledger keeps input, cache read and cache write as one figure' : 'Not split by token type: the ledger keeps no such cost') : 'Height is the value over the largest' + (out.left ? ' \u00b7 ' + out.left + ' without a value left out' : '')
    var share = function (s) { var p = s.value / total * 100; return p < 1 ? '<1%' : p > 99 && p < 100 ? '>99%' : Math.round(p) + '%' }

    var width = Math.max(200, Math.round(stage.getBoundingClientRect().width) || 300), R = Math.max(56, Math.min(105, width / 2 - 44)), H = R * 1.4
    // Same slices, same size: move what is there, so the change is seen. Otherwise build it again.
    var shape = JSON.stringify([two, width, list.map(function (s) { return s.label })]), was = built[where], calls
    if (two || !was || was.shape !== shape || !list.length || !stage.firstChild) {
      stage.textContent = ''; was = built[where] = { shape: shape, slices: [] }
      if (two && list.length) B.tree(V.columns(list.map(function (s) { return { short: share(s), fill: s.fill, tip: s.label + ': ' + W[1](s.value) + ' (' + s.tag + ')' } }), ratios, width), stage)
      if (!two && list.length) {
        var scene = h('div', 'scene'), ground = h('div', 'ground'); ground.style.width = ground.style.height = R * 2.08 + 'px'; scene.append(ground)
        list.forEach(function (s, i) {
          var g = h('div', 'slice'), w = V.wedge(i, list.length, R, H); g.setAttribute('data-i', i); g.style.setProperty('--c', s.fill)
          w.faces.forEach(function (f) { var e = h('div', 'face ' + f[1]); e.setAttribute('data-i', i); e.style.transform = f[0]; g.append(e) })
          g.style.transform = 'scaleZ(.01)'; scene.append(g); was.slices.push({ node: g, top: w.top })
        })
        stage.append(scene)
      }
    }
    if (!list.length) stage.append(h('p', 'none', 'Nothing recorded for this metric here.'))
    function lift(i, up) { was.slices[i].node.style.transform = 'translateZ(' + (up ? 14 : 0) + 'px) scaleZ(' + ratios[i] + ')' }
    if (!two && list.length) {
      requestAnimationFrame(function () { list.forEach(function (_, i) { if (was.slices[i]) lift(i, false) }) })
      var old = stage.querySelector('.calls'); if (old) old.remove()
      var tops = was.slices.map(function (s, i) { return V.project([s.top[0], s.top[1], s.top[2] * ratios[i]]) }), spots = V.callouts(tops, -170, 86, 17)
      calls = B.tree(['svg', { viewBox: -width / 2 + ' ' + -290 * .64 + ' ' + width + ' 290', 'class': 'calls', 'aria-hidden': 'true' }].concat(list.map(function (s, i) {
        var o = spots[i], edge = o.side * (width / 2 - 2)
        return ['g', { 'class': 'call', 'data-i': i }, ['line', { x1: tops[i].x.toFixed(1), y1: tops[i].y.toFixed(1), x2: edge - o.side * 32, y2: o.y.toFixed(1) }], ['circle', { cx: tops[i].x.toFixed(1), cy: tops[i].y.toFixed(1), r: 3, fill: s.fill, stroke: '#fff' }],
          ['text', { x: edge, y: (o.y + 4).toFixed(1), 'text-anchor': o.side < 0 ? 'start' : 'end', 'class': 'axis value' }, share(s)]]
      })), stage)
    }

    side.textContent = ''
    list.forEach(function (s, i) {
      var b = h('button', ''), dot = h('i'); b.type = 'button'; b.setAttribute('data-i', i); dot.style.setProperty('--c', s.fill); b.title = s.label + ' \u00b7 ' + s.tag
      b.append(dot, h('span', '', s.label), h('b', 'num', W[1](s.value) + (s.est ? ' ' + (s.est === s.n ? 'est.' : 'part est.') : '')), h('small', '', share(s))); side.append(b)
    })
    function mark(i) {
      ;[stage, side].forEach(function (box) {
        box.classList.toggle('has-on', i >= 0)
        Array.prototype.forEach.call(box.querySelectorAll('.slice, .flat, .call, button'), function (e) { e.classList.toggle('on', +e.getAttribute('data-i') === i) })
      })
      if (!two) was.slices.forEach(function (_, k) { lift(k, k === i) })
      B.insight(byId('ins-peak-' + where), 'peak-' + where, 'peak', { slices: list, focus: i, by: peak.by, metric: W[2], sessions: out.sessions }, { fmt: W[1] })
    }
    function under(e) { var i = e.target.closest && e.target.closest('[data-i]'); return i ? +i.getAttribute('data-i') : -1 }
    ;[stage, side].forEach(function (box) {
      box.onpointerover = function (e) { var i = under(e); if (i >= 0) { stop(); mark(i) } }
      box.onpointerleave = function () { if (!peak.tour) mark(-1) }
      box.onclick = function (e) { var s = list[under(e)]; if (!s || !s.id) return; stop(); if (peak.by === 'session') B.openSession(s.id); else B.choose(B.project() === s.id ? '' : s.id) }
    })
    mark(-1)

    // The tour walks the real slices. It is off until asked for, and any hover, click or redraw ends it.
    var tour = byId('peak-tour-' + where)
    function stop() { peak.tour = false; clearTimeout(peak.timer); tour.textContent = 'Tour'; tour.setAttribute('aria-pressed', 'false') }
    function step(i) { if (!peak.tour) return; mark(i % list.length); peak.timer = setTimeout(function () { step(i + 1) }, 2500) }
    stop()
    tour.onclick = function () { if (peak.tour || !list.length) { stop(); mark(-1); return } peak.tour = true; tour.textContent = 'Pause'; tour.setAttribute('aria-pressed', 'true'); step(0) }
  }
  ;['ov', 'an'].forEach(function (where) {
    // Reached by keyboard, a slice is shown as it is under the pointer.
    byId('peak-list-' + where).addEventListener('focusin', function (e) { if (this.onpointerover) this.onpointerover(e) })
    ;['by', 'metric'].forEach(function (key) { byId('peak-' + key + '-' + where).addEventListener('change', function (e) { peak[key] = e.target.value; drawPeak(where) }) })
  })
  // A tour does not go on behind another tab.
  B.shown.push(function () { peak.tour = false; clearTimeout(peak.timer) })
  B.late.overview.push(function () { drawPeak('ov') })
  B.redraw.push(function () { drawPeak('an') })
  B.render()
})()`
