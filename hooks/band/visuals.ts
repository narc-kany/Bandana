// The board's drawings: honeycomb, waterfalls and bubble matrices. Every function here is pure: it takes
// numbers and returns a tree of [tag, attributes, ...children] (a string child is text). The page turns a tree
// into SVG with textContent only, and the tests run these functions in Node without a page.

export const VISUALS = String.raw`var Visuals = (function () {
  var MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
  function add(a, b) { return a + b }
  function num(v) { return typeof v === 'number' && isFinite(v) }
  function f1(v) { return Math.round(v * 10) / 10 }
  function cut(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s }
  function svg(w, h, cls, label, kids) { return ['svg', { viewBox: '0 0 ' + f1(w) + ' ' + f1(h), 'class': cls, role: 'img', 'aria-label': label }].concat(kids) }
  function text(x, y, anchor, cls, value) { return ['text', { x: f1(x), y: f1(y), 'text-anchor': anchor, 'class': cls }, String(value)] }

  // ---- statistics ----

  // Over the pairs where both numbers exist; null when fewer than 3 pairs or one side never changes.
  function pearson(xs, ys) {
    var a = [], b = []
    for (var i = 0; i < Math.min(xs.length, ys.length); i++) if (num(xs[i]) && num(ys[i])) { a.push(xs[i]); b.push(ys[i]) }
    var n = a.length
    if (n < 3) return { r: null, n: n }
    var ma = a.reduce(add, 0) / n, mb = b.reduce(add, 0) / n, ab = 0, aa = 0, bb = 0
    for (var k = 0; k < n; k++) { var da = a[k] - ma, db = b[k] - mb; ab += da * db; aa += da * da; bb += db * db }
    if (aa <= 0 || bb <= 0) return { r: null, n: n }
    return { r: Math.max(-1, Math.min(1, ab / Math.sqrt(aa * bb))), n: n }
  }
  // The metrics worth correlating: recorded for at least 3 rows, and not the same in all of them.
  function varying(rows, fields) {
    return fields.filter(function (f) {
      var v = rows.map(function (r) { return r[f[0]] }).filter(num)
      return v.length >= 3 && Math.max.apply(null, v) > Math.min.apply(null, v)
    })
  }

  // Least squares line; null when x never changes.
  function fit(points) {
    var n = points.length, mx = points.reduce(function (a, p) { return a + p.x }, 0) / n, my = points.reduce(function (a, p) { return a + p.y }, 0) / n
    var xx = points.reduce(function (a, p) { return a + (p.x - mx) * (p.x - mx) }, 0)
    if (n < 3 || !(xx > 0)) return null
    var slope = points.reduce(function (a, p) { return a + (p.x - mx) * (p.y - my) }, 0) / xx
    return { slope: slope, at0: my - slope * mx }
  }
  // Leave one out: the session r leans on most. skewed when dropping it moves r by .2 or more, or when it holds over
  // half of the variance of x or y. null below 4 points: 3 less one leaves too few to correlate.
  function sway(points) {
    var r = function (list) { return pearson(list.map(function (p) { return p.x }), list.map(function (p) { return p.y })).r }
    var all = r(points), n = points.length
    if (all === null || n < 4) return null
    function share(key, i) {
      var mean = points.reduce(function (a, p) { return a + p[key] }, 0) / n
      return Math.pow(points[i][key] - mean, 2) / points.reduce(function (a, p) { return a + Math.pow(p[key] - mean, 2) }, 0)
    }
    var each = points.map(function (p, i) {
      var left = r(points.filter(function (_, j) { return j !== i }))
      return { i: i, r: left, shift: Math.abs(all - (left === null ? 0 : left)), share: Math.max(share('x', i), share('y', i)) }
    })
    var worst = each.reduce(function (a, b) { return b.shift > a.shift ? b : a })
    if (worst.shift < .2) worst = each.reduce(function (a, b) { return b.share > a.share ? b : a })
    worst.skewed = worst.shift >= .2 || worst.share > .5
    return worst
  }

  // ---- curves and peaks ----

  // A curve through every point that never rises above or falls below its neighbours, so no day looks busier
  // than it was. This is monotone cubic interpolation, with the ends set so that they do not bend.
  function smooth(points) {
    function at(x, y) { return x.toFixed(1) + ',' + y.toFixed(1) }
    var last = points.length - 1, path = 'M' + at(points[0][0], points[0][1])
    if (last === 0) return path
    if (last === 1) return path + 'L' + at(points[1][0], points[1][1])
    var rise = points.slice(1).map(function (to, i) { return (to[1] - points[i][1]) / (to[0] - points[i][0]) })
    var tangent = points.map(function (_, i) {
      var before = rise[i - 1], after = rise[i]
      if (!(before * after > 0)) return 0 // an end, a peak or a flat stretch
      return 2 * Math.sign(after) * Math.min(Math.abs(before), Math.abs(after), Math.abs(before + after) / 4)
    })
    tangent[0] = (3 * rise[0] - tangent[1]) / 2
    tangent[last] = (3 * rise[last - 1] - tangent[last - 1]) / 2
    return rise.reduce(function (d, _, i) {
      var from = points[i], to = points[i + 1], third = (to[0] - from[0]) / 3
      return d + 'C' + [at(from[0] + third, from[1] + tangent[i] * third), at(to[0] - third, to[1] - tangent[i + 1] * third), at(to[0], to[1])].join(' ')
    }, path)
  }
  function heights(values) {
    var max = Math.max.apply(null, values.concat([0]))
    return values.map(function (v) { return v > 0 ? Math.max(.02, v / max) : 0 })
  }
  // The CSS matrix that lays a 100px right-angled triangle on three points in space.
  function facet(a, b, c) {
    var u = [0, 1, 2].map(function (i) { return (b[i] - a[i]) / 100 }), v = [0, 1, 2].map(function (i) { return (c[i] - a[i]) / 100 })
    var n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], len = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1
    return 'matrix3d(' + u.concat([0], v, [0], n.map(function (k) { return k / len }), [0], a, [1]).map(function (k) { return Math.round(k * 1e4) / 1e4 }).join(',') + ')'
  }
  // One slice of count, at full height: four faces, two lit and two in shade. The first stands at the back, so the largest hides none.
  function wedge(i, count, R, H) {
    var mid = 2 * Math.PI * i / count - Math.PI / 2, half = Math.min(Math.PI / 5, Math.PI / count * .92)
    function on(angle, r, z) { return [Math.cos(angle) * r, Math.sin(angle) * r, z] }
    var hub = on(mid, R * .06, 0), left = on(mid - half, R, 0), right = on(mid + half, R, 0), rim = on(mid, R, 0), top = on(mid, R * .6, H)
    return { top: top, faces: [[facet(hub, left, top), 'light'], [facet(left, rim, top), 'light'], [facet(hub, right, top), 'shade'], [facet(rim, right, top), 'shade']] }
  }
  // Where the tilted scene (rotateX 45deg, perspective 900px) puts a point, from its centre.
  function project(p) {
    var s = Math.SQRT1_2, scale = 900 / (900 - (p[1] + p[2]) * s)
    return { x: p[0] * scale, y: (p[1] - p[2]) * s * scale }
  }
  // Labels down the two edges, each beside its peak where there is room and never closer than gap.
  function callouts(points, top, bottom, gap) {
    var out = points.map(function (p) { return { side: p.x < -1 ? -1 : 1, y: p.y } })
    ;[-1, 1].forEach(function (side) {
      var list = out.filter(function (o) { return o.side === side }).sort(function (a, b) { return a.y - b.y }), at = top - gap
      list.forEach(function (o) { at = o.y = Math.max(o.y, at + gap) })
      at = bottom + gap
      list.reverse().forEach(function (o) { at = o.y = Math.min(o.y, at - gap) })
    })
    return out
  }
  // The flat form of the peaks. slices: {short, tip, fill}.
  function columns(slices, ratios, width) {
    var W = Math.max(220, width || 320), H = 260, base = H - 24, col = W / Math.max(1, slices.length), bw = Math.min(54, col * .7), kids = [['line', { x1: 0, x2: W, y1: base, y2: base, 'class': 'base' }]]
    slices.forEach(function (s, i) {
      var cx = col * (i + .5), high = ratios[i] * (base - 24)
      kids.push(['rect', { x: f1(cx - bw / 2), y: f1(base - high), width: f1(bw), height: f1(high), rx: 3, fill: s.fill, 'class': 'flat', 'data-i': i, 'data-tip': s.tip }])
      kids.push(text(cx, base - high - 6, 'middle', 'axis value', s.short), text(cx, base + 16, 'middle', 'axis', i + 1))
    })
    return svg(W, H, 'plot', 'Values as flat columns', kids)
  }

  // ---- colour ----

  function mix(a, b, t) { return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round(a[i] + (b[i] - a[i]) * t) }).join(',') + ')' }
  function diverge(r) { return mix([229, 231, 235], r < 0 ? [220, 38, 38] : [37, 99, 235], Math.min(1, Math.abs(r))) }
  // Area grows with the value, so the radius grows with its root.
  function radius(share, max) { return Math.max(1.5, Math.sqrt(Math.max(0, Math.min(1, share))) * max) }

  // ---- honeycomb ----

  function hexPoints(cx, cy, r) {
    var out = []
    for (var k = 0; k < 6; k++) { var a = Math.PI / 3 * k - Math.PI / 2; out.push(f1(cx + r * Math.cos(a)) + ',' + f1(cy + r * Math.sin(a))) }
    return out.join(' ')
  }
  function level(value, max) { return value > 0 && max > 0 ? Math.min(5, Math.max(1, Math.ceil(value / max * 5))) : 0 }
  // days: oldest first, {key: 'YYYY-MM-DD', value, tip}. A column per week, a row per weekday.
  function honeycomb(days, picked) {
    var r = 15, w = Math.sqrt(3) * r, left = 40, top = r + 20
    var firstDow = days.length ? new Date(days[0].key + 'T12:00').getDay() : 0, max = Math.max.apply(null, days.map(function (d) { return d.value }).concat([0]))
    var cols = Math.ceil((days.length + firstDow) / 7), kids = [], month = '', lastHead = -3
    days.forEach(function (d, i) {
      var pos = i + firstDow, row = pos % 7, col = Math.floor(pos / 7)
      var cx = left + col * w + (row % 2 ? w / 2 : 0), cy = top + row * r * 1.5
      var m = MONTHS[+d.key.slice(5, 7) - 1]
      if (m !== month && col - lastHead >= 3) { kids.push(text(left + col * w - r / 2, 11, 'start', 'day', m)); lastHead = col }
      month = m
      var cls = 'hex h' + level(d.value, max) + (i === days.length - 1 ? ' today' : '') + (d.key === picked ? ' picked' : '')
      kids.push(['polygon', { points: hexPoints(cx, cy, r - 1.6), 'class': cls, 'data-day': d.key, 'data-tip': d.tip, tabindex: 0, 'aria-label': d.tip }])
    })
    ;['Mon', 'Wed', 'Fri'].forEach(function (name, i) { kids.push(text(0, top + (1 + 2 * i) * r * 1.5 + 4, 'start', 'day', name)) })
    var right = left + cols * w + w / 2, ly = top + 6 * r * 1.5 + r + 14, end = right - 40
    kids.push(text(end - 5 * 14 - 10, ly + 4, 'end', 'day', 'Less'))
    for (var s = 0; s <= 5; s++) kids.push(['polygon', { points: hexPoints(end - (5 - s) * 14, ly, 6), 'class': 'hex-key h' + s }])
    kids.push(text(right, ly + 4, 'end', 'day', 'More'))
    return svg(right + 2, ly + 10, 'honey', 'Activity per day, last ' + days.length + ' days', kids)
  }

  // ---- waterfall ----

  // steps: {label, value, kind: 'recorded' | 'estimated' | 'saving' | 'total', tip}. A total stands on zero;
  // every other step floats from where the one before it ended.
  function layout(steps) {
    var at = 0, bars = steps.map(function (s) {
      var from = s.kind === 'total' ? 0 : at, to = s.kind === 'total' ? s.value : at + (s.kind === 'saving' ? -s.value : s.value)
      at = to
      return { step: s, from: from, to: to, low: Math.min(from, to), high: Math.max(from, to) }
    })
    return { bars: bars, max: Math.max.apply(null, bars.map(function (b) { return b.high }).concat([0])) }
  }
  function waterfall(steps, format, width) {
    var W = Math.max(280, width || 640), H = 240, left = 8, base = H - 36, top = 24, L = layout(steps), kids = []
    var col = (W - left * 2) / Math.max(1, steps.length), bw = Math.max(6, Math.min(64, col * .66)), max = L.max || 1
    var y = function (v) { return base - v / max * (base - top) }
    kids.push(['line', { x1: left, x2: W - left, y1: base, y2: base, 'class': 'base' }])
    L.bars.forEach(function (b, i) {
      var cx = left + col * (i + .5), kind = b.step.kind
      if (i) kids.push(['line', { x1: f1(cx - col + bw / 2), x2: f1(cx - bw / 2), y1: f1(y(L.bars[i - 1].to)), y2: f1(y(L.bars[i - 1].to)), 'class': 'connector' }])
      kids.push(['rect', { x: f1(cx - bw / 2), y: f1(y(b.high)), width: f1(bw), height: f1(Math.max(1.5, y(b.low) - y(b.high))), rx: 3, 'class': 'wf wf-' + kind, 'data-tip': b.step.tip, 'data-kind': kind }])
      if (col >= 44) {
        kids.push(text(cx, y(b.high) - 6, 'middle', 'axis value', (kind === 'saving' ? '\u2212' : '') + format(b.step.value)))
        kids.push(text(cx, base + 15, 'middle', 'axis', cut(b.step.label, Math.max(5, Math.floor(col / 7)))))
        if (kind === 'estimated') kids.push(text(cx, base + 29, 'middle', 'axis est', 'est.'))
      }
    })
    return svg(W, H, 'plot falls', 'Waterfall', kids)
  }
  // rows: {cost: number or null (unpriced), estimated}. Unpriced rows are counted, never added.
  function costSteps(rows, key, format, limit) {
    var priced = rows.filter(function (r) { return num(r.cost) }), sums = {}, order = []
    priced.forEach(function (r) {
      var label = key(r), k = (r.estimated ? 'e ' : 'r ') + label
      if (!sums[k]) { sums[k] = { label: label, value: 0, n: 0, kind: r.estimated ? 'estimated' : 'recorded' }; order.push(k) }
      sums[k].value += r.cost; sums[k].n++
    })
    var steps = order.map(function (k) { return sums[k] }).sort(function (a, b) { return b.value - a.value })
    var total = priced.reduce(function (a, r) { return a + r.cost }, 0), most = limit || 8
    if (steps.length > most) {
      var rest = steps.slice(most - 1)
      steps = steps.slice(0, most - 1)
      ;['recorded', 'estimated'].forEach(function (kind) {
        var these = rest.filter(function (s) { return s.kind === kind })
        if (these.length) steps.push({ label: kind === 'estimated' ? 'Other est.' : 'Other', kind: kind, value: these.reduce(function (a, s) { return a + s.value }, 0), n: these.reduce(function (a, s) { return a + s.n }, 0) })
      })
    }
    steps.forEach(function (s) { s.tip = s.label + ': ' + format(s.value) + ' \u00b7 ' + (total ? Math.round(s.value / total * 100) : 0) + '% of total \u00b7 ' + s.n + (s.n === 1 ? ' session' : ' sessions') + ' \u00b7 ' + s.kind })
    if (steps.length) steps.push({ label: 'Total spend', value: total, kind: 'total', tip: 'Total spend: ' + format(total) + ' \u00b7 ' + priced.length + ' priced sessions' })
    return { steps: steps, unpriced: rows.length - priced.length }
  }
  // Token volume only: what was recorded plus what the filter kept out (its own estimate), down to what was recorded.
  function savingSteps(rows, format) {
    var actual = rows.reduce(function (a, r) { return a + (num(r.tokens) ? r.tokens : 0) }, 0)
    var saved = rows.reduce(function (a, r) { return a + (num(r.shrunk) ? r.shrunk : 0) }, 0)
    if (!saved) return { steps: [], note: 'No shrink savings recorded in this period. No cache-token breakdown recorded.' }
    return {
      steps: [
        { label: 'Unfiltered', value: actual + saved, kind: 'estimated', tip: 'Estimated volume without the output filter: ' + format(actual + saved) + ' tokens (est.)' },
        { label: 'Shrink filter', value: saved, kind: 'saving', tip: 'Kept out of context by the output filter: ' + format(saved) + ' tokens (est.)' },
        { label: 'Net actual', value: actual, kind: 'total', tip: 'Recorded tokens: ' + format(actual) }
      ],
      note: 'Derived shrink estimate: tokens of the lines left out. No cache-token breakdown recorded.'
    }
  }

  // ---- bubble matrices ----

  // A matrix fills its pane, up to half as large again, and scrolls once its cells would be too small to hit.
  function fitted(w, h, label, kids) { var t = svg(w, h, 'matrix', label, kids); t[1].style = 'min-width:' + Math.round(w * .72) + 'px;max-width:' + Math.round(w * 1.5) + 'px'; return t }
  // fields: [key, label]. Cells without 3 complete pairs, or with no variance, stay empty.
  function correlogram(rows, fields, pair) {
    var n = fields.length, cell = 46, left = 96, top = 74, side = 76, W = left + n * cell + side, H = top + n * cell + 8, kids = [], cells = []
    var column = fields.map(function (f) { return rows.map(function (r) { return r[f[0]] }) })
    fields.forEach(function (f, i) {
      kids.push(text(left - 8, top + i * cell + cell / 2 + 4, 'end', 'axis', f[1]))
      var x = left + i * cell + cell / 2
      kids.push(['text', { x: x, y: top - 8, 'class': 'axis', transform: 'rotate(-45 ' + x + ' ' + (top - 8) + ')' }, f[1]])
    })
    for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) {
      var cx = left + j * cell + cell / 2, cy = top + i * cell + cell / 2, p = pearson(column[i], column[j])
      kids.push(['rect', { x: left + j * cell, y: top + i * cell, width: cell, height: cell, 'class': 'cell' }])
      if (p.r === null) continue
      cells.push({ i: i, j: j, r: p.r, n: p.n })
      kids.push(['circle', { cx: cx, cy: cy, r: f1(radius(Math.abs(p.r), cell / 2 - 4)), fill: diverge(p.r), 'class': 'bubble' + (pair && pair[0] === fields[j][0] && pair[1] === fields[i][0] ? ' picked' : ''), 'data-x': fields[j][0], 'data-y': fields[i][0], tabindex: 0,
        'data-tip': fields[i][1] + ' \u00d7 ' + fields[j][1] + ': r = ' + p.r.toFixed(2) + ' (n = ' + p.n + ')' }])
    }
    // Two keys: the colour ramp, then the size of |r|.
    var kx = left + n * cell + 14
    kids.push(text(kx, top + 4, 'start', 'axis', 'r'))
    ;[.8, .4, 0, -.4, -.8].forEach(function (v, k) {
      kids.push(['rect', { x: kx, y: top + 12 + k * 18, width: 14, height: 18, fill: diverge(v) }])
      kids.push(text(kx + 20, top + 25 + k * 18, 'start', 'axis', v.toFixed(1)))
    })
    kids.push(text(kx, top + 126, 'start', 'axis', '|r|'))
    ;[.15, .4, .65, .9].forEach(function (v, k) {
      kids.push(['circle', { cx: kx + 16, cy: top + 148 + k * 40, r: f1(radius(v, cell / 2 - 4)), 'class': 'size-key' }])
      kids.push(text(kx + 38, top + 152 + k * 40, 'start', 'axis', v.toFixed(2)))
    })
    return { tree: fitted(W, Math.max(H, top + 300), 'Correlation matrix', kids), cells: cells }
  }
  // Groups down, metrics across; each column is scaled to its own largest value. values[group][metric] may be null.
  function intensity(groups, fields, values, format) {
    var cell = 46, left = 128, top = 78, W = left + fields.length * cell + 30, H = top + groups.length * cell + 8, kids = []
    var most = fields.map(function (_, j) { return Math.max.apply(null, values.map(function (row) { return num(row[j]) ? row[j] : 0 }).concat([0])) })
    fields.forEach(function (f, j) {
      var x = left + j * cell + cell / 2
      kids.push(['text', { x: x, y: top - 8, 'class': 'axis', transform: 'rotate(-45 ' + x + ' ' + (top - 8) + ')' }, f[1]])
    })
    groups.forEach(function (g, i) {
      kids.push(text(left - 8, top + i * cell + cell / 2 + 4, 'end', 'axis', cut(g, 18)))
      fields.forEach(function (f, j) {
        var v = values[i][j]
        kids.push(['rect', { x: left + j * cell, y: top + i * cell, width: cell, height: cell, 'class': 'cell' }])
        if (!num(v) || most[j] <= 0 || v <= 0) return
        var share = v / most[j]
        kids.push(['circle', { cx: left + j * cell + cell / 2, cy: top + i * cell + cell / 2, r: f1(radius(share, cell / 2 - 4)), fill: diverge(share), 'class': 'bubble', 'data-tip': g + ' \u00b7 ' + f[1] + ': ' + format[f[0]](v) + ' (' + Math.round(share * 100) + '% of the largest)' }])
      })
    })
    return fitted(W, H, 'Intensity matrix', kids)
  }
  // points: {x, y, tip, fill}. fx and fy write the axis figures; the line is drawn only when there is one.
  function scatter(points, xLabel, yLabel, fx, fy) {
    var W = 460, H = 270, left = 58, base = 224, top = 26, right = W - 12, kids = [], line = fit(points)
    var maxX = Math.max.apply(null, points.map(function (p) { return p.x }).concat([0])) || 1, maxY = Math.max.apply(null, points.map(function (p) { return p.y }).concat([0])) || 1
    var x = function (v) { return left + 6 + v / maxX * (right - left - 14) }, y = function (v) { return base - 6 - v / maxY * (base - top - 14) }
    ;[0, .5, 1].forEach(function (k) {
      kids.push(['line', { x1: left, x2: right, y1: f1(y(maxY * k)), y2: f1(y(maxY * k)), 'class': 'grid' }])
      kids.push(text(left - 6, y(maxY * k) + 4, 'end', 'axis', fy(maxY * k)), text(x(maxX * k), base + 16, k === 1 ? 'end' : 'middle', 'axis', fx(maxX * k)))
    })
    kids.push(['line', { x1: left, x2: right, y1: base, y2: base, 'class': 'base' }])
    // A nested svg clips the line to the plot.
    if (line) kids.push(['svg', { x: left, y: top - 6, width: right - left, height: base - top + 6 }, ['line', { x1: f1(x(0) - left), x2: f1(x(maxX) - left), y1: f1(y(line.at0) - top + 6), y2: f1(y(line.at0 + line.slope * maxX) - top + 6), 'class': 'trend' }]])
    points.forEach(function (p) { kids.push(['circle', { cx: f1(x(p.x)), cy: f1(y(p.y)), r: 5, 'class': 'dotp', fill: p.fill || 'var(--s1)', 'data-tip': p.tip }]) })
    kids.push(text(right, base + 36, 'end', 'axis', xLabel + ' \u2192'), text(4, 12, 'start', 'axis', '\u2191 ' + yLabel))
    return svg(W, H, 'plot', yLabel + ' against ' + xLabel, kids)
  }

  return { pearson: pearson, fit: fit, sway: sway, smooth: smooth, heights: heights, wedge: wedge, project: project, callouts: callouts, columns: columns, varying: varying, diverge: diverge, level: level, honeycomb: honeycomb, layout: layout, waterfall: waterfall, costSteps: costSteps, savingSteps: savingSteps, correlogram: correlogram, intensity: intensity, scatter: scatter }
})()`
