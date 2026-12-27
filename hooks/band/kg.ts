// The board's Knowledge Graph tab: what a session touched and what depends on it, drawn as columns from left to right.
// The served page asks /api/kg; a saved copy draws the latest session written into it. The graph itself, its ranking and
// the context slice come from hooks/bandana-kg.js. Labels and errors only reach the page as text.

export const KG_CSS = `.kg-bar{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center}.kg-bar .seg{padding:2px}.kg-bar select{max-width:320px}.kg-bar .find{flex:1 1 220px}.kg-bar .find .search{width:100%}
.kg-types{display:flex;flex-wrap:wrap;gap:6px}.kg-type{display:inline-flex;align-items:center;gap:6px;min-height:var(--ctl-s);padding:0 11px;border:1px solid var(--line2);border-radius:999px;background:var(--card);color:var(--muted);font:inherit;font-size:12px;cursor:pointer;transition:background-color var(--ease),border-color var(--ease),color var(--ease),opacity var(--ease)}.kg-type i{width:8px;height:8px;border-radius:50%;background:var(--k)}.kg-type:hover:not(:disabled){background:var(--bg-hover)}.kg-type[aria-pressed=true]{border-color:var(--k);color:var(--head)}.kg-type[aria-pressed=false] i{background:var(--line2)}.kg-type:disabled{opacity:.5;cursor:default}
.kg-meter{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between}.kg-meter .num{font-weight:600;color:var(--head)}#kg-slice{margin:0;max-height:300px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--bg-subtle);border:1px solid var(--line);border-radius:8px;padding:12px}
.kg-split{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:var(--gap);align-items:start}.kg-stage{position:relative;overflow:hidden}#kg-canvas{display:block;width:100%;height:540px;cursor:grab;touch-action:none;background:var(--bg-subtle);border-radius:0 0 11px 11px}#kg-canvas.drag{cursor:grabbing}
.kg-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line)}.kg-tools .sub{margin-right:auto}.kg-tools .btn{min-width:var(--ctl-s)}
.kg-col{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;fill:var(--faint)}
.kg-node{cursor:pointer;outline:none;transition:opacity .18s}.kg-node rect{fill:var(--card);stroke:var(--k);stroke-width:1.5}.kg-node .stripe{fill:var(--k);stroke:none}.kg-node text{fill:var(--head);font-size:12px;font-weight:600}.kg-node .about{fill:var(--faint);font-size:10px;font-weight:400;font-variant-numeric:tabular-nums}.kg-node:hover rect,.kg-node:focus-visible rect{stroke-width:2.5}.kg-node:focus-visible rect:first-child{stroke:var(--focus)}
.kg-node.up rect:first-child{stroke:var(--info);fill:var(--infobg);stroke-width:2.5}.kg-node.down rect:first-child{stroke:var(--s2);fill:var(--warnbg);stroke-width:2.5}.kg-node.at rect:first-child{stroke:var(--head);stroke-width:3}.kg-node.dim{opacity:.18}.kg-node.hit rect:first-child{stroke-width:3}
.kg-edge{transition:opacity .18s}.kg-edge path{fill:none;stroke:var(--line2);stroke-width:1.3}.kg-edge .wide{stroke:transparent;stroke-width:12}.kg-edge .back{stroke-dasharray:5 4}.kg-edge text{fill:var(--text);font-size:10.5px;opacity:0;pointer-events:none;paint-order:stroke;stroke:var(--bg-subtle);stroke-width:4px;text-anchor:middle}.kg-edge:hover text,.kg-edge.at text{opacity:1}.kg-edge:hover path:not(.wide){stroke:var(--head);stroke-width:2}.kg-edge.up path:not(.wide){stroke:var(--info);stroke-width:2}.kg-edge.down path:not(.wide){stroke:var(--s2);stroke-width:2}.kg-edge.at path:not(.wide){stroke:var(--head);stroke-width:2.5}.kg-edge.dim{opacity:.1}
.kg-side{display:flex;flex-direction:column;gap:8px;max-height:600px;overflow:auto}.kg-side>*{flex:none}.kg-side h3{overflow-wrap:anywhere}.kg-side h4{margin:8px 0 2px;font-size:12px;color:var(--muted)}.kg-side h4 i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:var(--k)}.kg-side p{margin:0;overflow-wrap:anywhere;font-size:13px}.kg-link{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--text);font:inherit;font-size:12px;padding:3px 6px;border-radius:6px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.kg-link:hover{background:var(--bg-hover)}.kg-link span{color:var(--faint)}
#kg-rows tr{cursor:pointer}#kg-rows tr.on td{background:var(--bg-hover)}#kg-rows td.name{max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kg-jump{border:0;background:transparent;color:var(--info);font:inherit;font-size:12px;padding:0 6px;margin-left:6px;border-radius:6px;cursor:pointer;text-decoration:underline transparent;text-underline-offset:3px}.kg-jump:hover{text-decoration-color:currentColor;background:var(--bg-hover)}.s-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}.s-foot .kg-jump{margin:0 6px 6px auto;padding:3px 8px}
.kg-file{--k:var(--s1)}.kg-test{--k:var(--s3)}.kg-symbol{--k:var(--total)}.kg-command{--k:var(--s4)}.kg-error{--k:var(--s8)}.kg-fix{--k:var(--s6)}.kg-decision{--k:var(--s7)}.kg-recap{--k:var(--s2)}.kg-session{--k:var(--s5)}.kg-upstream{--k:var(--info)}.kg-downstream{--k:var(--s2)}
@media (max-width:1100px){.kg-split{grid-template-columns:minmax(0,1fr)}.kg-side{max-height:none}}@media (max-width:800px){#kg-canvas{height:420px}.kg-bar select{max-width:100%;flex:1 1 100%}}`

const segment = (value: number, label: string) => `<button type="button" data-hops="${value}" aria-pressed="${value === 1}"${value === 1 ? ' class="on"' : ''}>${label}</button>`

export const KG_TAB = `<div class="tab stack" id="tab-kg" hidden>
<p class="s-status" id="kg-status" role="status" hidden></p>
<section class="card pad stack"><div class="kg-bar"><select id="kg-project" aria-label="Project" hidden></select><select id="kg-session" aria-label="Session"></select>
<div class="seg" id="kg-hops" role="group" aria-label="Hop depth">${segment(0, 'Session')}${segment(1, '1-Hop Deps')}${segment(2, '2-Hop Blast Radius')}</div>
<span class="find"><input type="text" class="search" id="kg-q" maxlength="300" placeholder="Search files, errors, commands" aria-label="Search the graph"></span></div>
<div class="kg-types" id="kg-types" role="group" aria-label="Node types"></div>
<div class="kg-meter"><span class="num" id="kg-meter"></span><div class="actions"><button type="button" class="btn small" id="kg-preview" aria-expanded="false" aria-controls="kg-slice">Preview Slice</button><button type="button" class="btn small primary" id="kg-copy">Copy Context Slice</button></div></div>
<pre id="kg-slice" tabindex="0" hidden></pre></section>
<div class="kg-split"><section class="card kg-stage"><div class="kg-tools"><span class="sub num" id="kg-shown"></span><button type="button" class="btn small" id="kg-more" hidden>Expand +40 nodes</button><button type="button" class="btn small" id="kg-reset" disabled>Reset focus</button><button type="button" class="btn small" id="kg-out" aria-label="Zoom out">−</button><button type="button" class="btn small" id="kg-in" aria-label="Zoom in">+</button><button type="button" class="btn small" id="kg-fit">Fit</button></div>
<svg id="kg-canvas" role="group" aria-label="Dependency graph. Tab moves between nodes, Enter selects one."></svg></section>
<aside class="card pad kg-side" id="kg-side" aria-label="Node inspector" aria-live="polite"></aside></div>
<section class="card"><div class="pad card-head"><h3>Dependency edges<span class="n" id="kg-count"></span></h3></div><div class="table-wrap" id="kg-box"><table><thead><tr id="kg-head"><th>Source</th><th>Relationship</th><th>Target</th><th>Session</th><th class="r">Score / Recency</th><th>Status</th></tr></thead><tbody id="kg-rows"></tbody></table></div><div id="kg-pager"></div></section></div>`

export const KG = String.raw`(function () {
  var B = window.bandana, h = B.h, svg = B.svg, byId = B.byId, TOKEN = window.BANDANA_API_TOKEN || '', saved = B.data.kg
  var GROUPS = [['file', 'Files', ['file']], ['symbol', 'Symbols', ['symbol']], ['command', 'Commands', ['command']], ['error', 'Errors', ['error']], ['fix', 'Fixes / Checkpoints', ['fix', 'checkpoint']], ['decision', 'Decisions', ['decision']], ['recap', 'ReCAP', ['recap_step']]]
  var COLUMNS = ['Session / Trigger', 'Edited & Read Files', 'Modules, Symbols & Tests', 'Commands & Errors', 'Fixes, Checkpoints & Decisions']
  // In these the target is what the source rests on, so it counts as upstream of it.
  var LEANS = { imports: 1, calls_or_refs: 1, covers: 1, mentions: 1, rejected_because: 1 }
  var WIDTH = 178, HEIGHT = 40, ROWS = 12, SOFT_CAP = 80, STEP = 40, DAY = 86400000
  var want = { project: '', session: '', hops: 1, q: '' }, off = {}, limit = SOFT_CAP, focus = null, edgeAt = null, sort = { key: '', dir: -1, base: '' }
  var data = null, turn = 0, timer, box = null, full = null, drawn = { nodes: [], edges: [], at: {} }, asked = null

  function say(text, bad) { var s = byId('kg-status'); s.textContent = text || ''; s.className = 's-status' + (bad ? ' down' : ''); s.hidden = !text }
  function groupOf(n) { return GROUPS.filter(function (g) { return g[2].indexOf(n.type) >= 0 })[0] }
  function kindOf(n) { return 'kg-' + (n.test ? 'test' : n.type === 'session' ? 'session' : groupOf(n)[0]) }
  function short(text, n) { return text.length > n ? text.slice(0, n - 1) + '\u2026' : text }
  function nameOf(n) { return n.type === 'file' ? n.label.split('/').pop() : n.label }
  function percent(x) { return Math.round(x * 100) + '%' }

  // ---- what is asked for ----

  // note: what to tell the person when this is the second try, after a session that has no graph.
  function load(note) {
    var mine = ++turn
    if (!TOKEN) {
      data = saved ? offline() : null
      var other = saved && want.session && want.session !== saved.session && !(want.session.length >= 8 && String(saved.session).indexOf(want.session) === 0)
      say(saved ? (other ? 'That session is not in this copy. ' : '') + 'Saved copy: the latest session as of ' + new Date(saved.savedAt || 0).toLocaleString() + '. Open the board with Dashboard in the band for every session.' : 'No graph is saved in this copy. Open the board with Dashboard in the band.')
      return paint()
    }
    var url = '/api/kg?hops=' + want.hops + ['project', 'session', 'q'].map(function (k) { return want[k] ? '&' + k + '=' + encodeURIComponent(want[k]) : '' }).join('')
    return fetch(url, { headers: { 'x-bandana-token': TOKEN } }).then(function (r) { return r.json().then(function (j) { j.missing = r.status === 404; return j }) }).catch(function () { return { ok: false, error: 'The board server has stopped. Open it again from Dashboard in the band.' } }).then(function (found) {
      if (mine !== turn) return
      if (found.missing && !note && (want.session || want.project)) { want.session = ''; want.project = ''; return load('Nothing is recorded for that session. Showing the latest one.') }
      if (!found.ok) { data = null; say(found.error, true); return paint(found) }
      data = found.nodes ? found : null
      say(found.off ? 'The knowledge graph is off, because memory is off or BANDANA_KG=0 is set.' : note && data ? note : '')
      if (data) { want.project = found.project; want.session = found.session }
      paint(found)
    })
  }
  // Hops and search on the nodes written into a saved page.
  function offline() {
    var near = {}, edge = ['sess:' + saved.session], words = want.q.toLowerCase().split(/\s+/).filter(Boolean), types = {}
    if (!saved.nodes.some(function (n) { return n.id === edge[0] })) edge = saved.nodes.filter(function (n) { return n.type === 'session' }).map(function (n) { return n.id })
    edge.forEach(function (id) { near[id] = 1 })
    for (var hop = 0; hop <= want.hops; hop++) {
      var next = []
      saved.edges.forEach(function (e) { [[e.from, e.to], [e.to, e.from]].forEach(function (p) { if (edge.indexOf(p[0]) >= 0 && !near[p[1]]) { near[p[1]] = 1; next.push(p[1]) } }) })
      edge = next
    }
    var nodes = saved.nodes.filter(function (n) { return near[n.id] }).map(function (n) {
      var text = (n.label + ' ' + n.path + ' ' + n.summary).toLowerCase()
      return Object.assign({}, n, words.length ? { match: words.some(function (w) { return text.indexOf(w) >= 0 }) } : {})
    })
    nodes.forEach(function (n) { types[n.type] = (types[n.type] || 0) + 1 })
    var edges = saved.edges.filter(function (e) { return near[e.from] && near[e.to] })
    return Object.assign({}, saved, { nodes: nodes, edges: edges, truncatedCount: 0, stats: Object.assign({}, saved.stats, { nodes: nodes.length, edges: edges.length, byType: types }) })
  }

  // ---- filters ----

  function option(select, value, text) { var o = h('option', '', text); o.value = value; select.append(o) }
  function controls(found) {
    var projects = byId('kg-project'), sessions = byId('kg-session'), list = (found && found.projects) || []
    projects.textContent = ''; sessions.textContent = ''
    list.forEach(function (p) { option(projects, p.key, p.name) })
    projects.hidden = list.length < 2; projects.value = want.project
    var known = data ? data.availableSessions : []
    known.forEach(function (s) { option(sessions, s.id, short(B.plainTitle(s.title), 60) + ' (' + s.nodes + ' nodes, ' + s.edges + ' edges)') })
    if (TOKEN || !data) option(sessions, 'all', 'All sessions in project')
    sessions.value = data ? data.session : 'all'; sessions.disabled = !data
    Array.from(byId('kg-hops').children).forEach(function (b) {
      var on = Number(b.getAttribute('data-hops')) === want.hops
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.disabled = !data || data.session === 'all'
    })
    var pills = byId('kg-types'), counts = data ? data.stats.byType : {}
    pills.textContent = ''
    GROUPS.forEach(function (g) {
      var count = g[2].reduce(function (sum, t) { return sum + (counts[t] || 0) }, 0), b = h('button', 'kg-type kg-' + g[0]); b.type = 'button'
      b.append(h('i'), h('span', '', g[1]), h('span', 'num', String(count)))
      b.disabled = !count; b.setAttribute('aria-pressed', String(count > 0 && !off[g[0]]))
      b.addEventListener('click', function () { off[g[0]] = !off[g[0]]; focus = null; edgeAt = null; paint(found); pills.children[GROUPS.indexOf(g)].focus({ preventScroll: true }) })
      pills.append(b)
    })
    var none = !data || !data.contextSliceText
    byId('kg-meter').textContent = data ? data.stats.nodes + ' nodes \u00b7 ' + data.stats.edges + ' edges \u00b7 ~' + data.contextSliceEstTokens + ' est. tokens' : ''
    byId('kg-copy').disabled = none; byId('kg-preview').disabled = none
    byId('kg-slice').textContent = none ? '' : data.contextSliceText
    if (none) { byId('kg-slice').hidden = true; byId('kg-preview').setAttribute('aria-expanded', 'false') }
  }

  // ---- layout ----

  // Left to right by role, so the same graph always lands in the same place.
  function columnOf(n, touched) {
    if (n.type === 'session' || n.type === 'recap_step') return 0
    if (n.type === 'file') return touched[n.id] ? 1 : 2
    if (n.type === 'symbol') return 2
    return n.type === 'command' || n.type === 'error' ? 3 : 4
  }
  function layout() {
    var all = data.nodes.filter(function (n) { return n.type === 'session' || !off[groupOf(n)[0]] }), nodes = all.slice(0, limit)
    data.nodes.forEach(function (n) { if (n.type === 'session' && n.sessionId === data.session && nodes.indexOf(n) < 0) nodes.push(n) })
    var shown = {}, touched = {}, near = {}, order = {}, at = {}
    nodes.forEach(function (n) { shown[n.id] = n; near[n.id] = [] })
    data.edges.forEach(function (e) { if (e.rel === 'edited' || e.rel === 'read') touched[e.to] = 1 })
    var edges = data.edges.filter(function (e) { return shown[e.from] && shown[e.to] })
    edges.forEach(function (e) { near[e.from].push(e.to); near[e.to].push(e.from) })
    var columns = COLUMNS.map(function () { return [] })
    nodes.forEach(function (n) { columns[columnOf(n, touched)].push(n) })
    function number(column) { column.forEach(function (n, i) { order[n.id] = (i + 0.5) / column.length }) }
    columns.forEach(number)
    // Each node moves to the mean height of its neighbours, a few times over, which untangles most crossings.
    for (var sweep = 0; sweep < 4; sweep++) (sweep % 2 ? columns.slice().reverse() : columns).forEach(function (column) {
      var mean = {}
      column.forEach(function (n) { var list = near[n.id]; mean[n.id] = list.length ? list.reduce(function (sum, id) { return sum + order[id] }, 0) / list.length : order[n.id] })
      column.sort(function (a, b) { return mean[a.id] - mean[b.id] || b.score - a.score || (a.id < b.id ? -1 : 1) }); number(column)
    })
    // A long column folds, so the picture stays wide instead of tall.
    var x = 0, heads = [], tallest = Math.max.apply(null, columns.map(function (c) { return Math.min(ROWS, c.length) }).concat([1]))
    columns.forEach(function (column, c) {
      if (!column.length) return
      heads.push([x, COLUMNS[c]])
      var folds = Math.ceil(column.length / ROWS), rows = Math.ceil(column.length / folds)
      column.forEach(function (n, i) { at[n.id] = { x: x + Math.floor(i / rows) * (WIDTH + 34), y: 30 + (i % rows) * (HEIGHT + 14) + (tallest - rows) * (HEIGHT + 14) / 2, c: c } })
      x += folds * (WIDTH + 34) + 56
    })
    full = { x: -20, y: -6, w: Math.max(WIDTH, x - 90) + 72, h: 30 + tallest * (HEIGHT + 14) + 20 }
    var names = {}
    data.nodes.forEach(function (n) { names[n.id] = n })
    drawn = { nodes: nodes, edges: edges, at: at, heads: heads, total: all.length, shown: shown, names: names }
  }

  // Everything upstream and downstream of one node, a few steps out. A session is an end, never a way through.
  function reach(id) {
    function walk(up) {
      var seen = {}, edge = [id]
      for (var step = 0; step < 3 && edge.length; step++) {
        var next = []
        drawn.edges.forEach(function (e) {
          var leans = Boolean(LEANS[e.rel]), from = up === leans ? e.from : e.to, to = up === leans ? e.to : e.from
          if (edge.indexOf(from) >= 0 && to !== id && !seen[to] && (from === id || drawn.shown[from].type !== 'session')) { seen[to] = 1; next.push(to) }
        })
        edge = next
      }
      return seen
    }
    return { up: walk(true), down: walk(false) }
  }

  // ---- the picture ----

  function curve(a, b) {
    if (b.x > a.x + WIDTH / 2) {
      var x1 = a.x + WIDTH, y1 = a.y + HEIGHT / 2, x2 = b.x - 5, y2 = b.y + HEIGHT / 2, mid = Math.max(30, (x2 - x1) / 2)
      return { d: 'M' + x1 + ' ' + y1 + 'C' + (x1 + mid) + ' ' + y1 + ' ' + (x2 - mid) + ' ' + y2 + ' ' + x2 + ' ' + y2, x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 4 }
    }
    // Backwards, or inside one column: an arc round the right-hand side, dashed.
    var sx = a.x + WIDTH, sy = a.y + HEIGHT / 2, tx = b.x + WIDTH + 5, ty = b.y + HEIGHT / 2, out = Math.max(sx, tx) + 26
    return { d: 'M' + sx + ' ' + sy + 'C' + out + ' ' + sy + ' ' + out + ' ' + ty + ' ' + tx + ' ' + ty, x: out - 4, y: (sy + ty) / 2, back: true }
  }
  function frame() { if (box) byId('kg-canvas').setAttribute('viewBox', [box.x, box.y, box.w, box.h].map(function (v) { return Math.round(v * 10) / 10 }).join(' ')) }
  function fit(whole) {
    if (!full) return
    var canvas = byId('kg-canvas'), w = canvas.clientWidth || 900, tall = canvas.clientHeight || 540, scale = Math.min(1.1, w / full.w, tall / full.h)
    // Opened at a size that can be read; Fit shows all of it.
    if (!whole) scale = Math.max(scale, 0.62)
    box = { w: w / scale, h: tall / scale }
    box.x = w / scale >= full.w ? full.x - (w / scale - full.w) / 2 : full.x
    box.y = tall / scale >= full.h ? full.y - (tall / scale - full.h) / 2 : full.y
    frame()
  }
  function zoom(by, px, py) {
    if (!box) return
    var canvas = byId('kg-canvas'), rx = px === undefined ? 0.5 : px / (canvas.clientWidth || 1), ry = py === undefined ? 0.5 : py / (canvas.clientHeight || 1)
    var w = Math.max(240, Math.min(full.w * 4, box.w * by)), ratio = w / box.w
    box = { x: box.x + (box.w - w) * rx, y: box.y + box.h * (1 - ratio) * ry, w: w, h: box.h * ratio }; frame()
  }

  // Moves the picture until these nodes are in it, or the last of them when they lie too far apart.
  function reveal(ids) {
    if (!box) return
    var spots = ids.map(function (id) { return drawn.at[id] })
    ;[['x', 'w', WIDTH], ['y', 'h', HEIGHT]].forEach(function (axis) {
      var p = axis[0], size = box[axis[1]], low = Math.min.apply(null, spots.map(function (s) { return s[p] })), high = Math.max.apply(null, spots.map(function (s) { return s[p] })) + axis[2]
      if (low >= box[p] && high <= box[p] + size) return
      if (high - low > size) { low = spots[spots.length - 1][p]; high = low + axis[2] }
      box[p] = (low + high) / 2 - size / 2
    })
    frame()
  }

  function picture() {
    var canvas = byId('kg-canvas'); canvas.textContent = ''
    if (!data) return
    var defs = svg('defs', {}, canvas), marker = svg('marker', { id: 'kg-arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs)
    svg('path', { d: 'M0 0.8 7 4 0 7.2z', fill: 'context-stroke' }, marker)
    drawn.heads.forEach(function (one) { svg('text', { x: one[0], y: 12, class: 'kg-col' }, canvas).textContent = one[1] })
    drawn.lines = drawn.edges.map(function (e) {
      var g = svg('g', { class: 'kg-edge' }, canvas), c = curve(drawn.at[e.from], drawn.at[e.to])
      svg('path', { d: c.d, class: 'wide' }, g)
      svg('path', { d: c.d, 'marker-end': 'url(#kg-arrow)', class: c.back ? 'back' : '' }, g)
      svg('text', { x: c.x, y: c.y }, g).textContent = e.rel + (e.meta && e.meta.candidate ? ' (candidate)' : '')
      return g
    })
    drawn.boxes = drawn.nodes.map(function (n) {
      var p = drawn.at[n.id], g = svg('g', { transform: 'translate(' + p.x + ' ' + p.y + ')', tabindex: 0, role: 'button', 'aria-label': n.type.replace('_', ' ') + ' ' + n.label }, canvas)
      svg('rect', { width: WIDTH, height: HEIGHT, rx: 8 }, g); svg('rect', { width: 5, height: HEIGHT, rx: 2.5, class: 'stripe' }, g)
      svg('title', {}, g).textContent = n.label
      svg('text', { x: 13, y: 17 }, g).textContent = short(nameOf(n), 24)
      svg('text', { x: 13, y: 31, class: 'about' }, g).textContent = (n.test ? 'test' : n.type.replace('recap_step', 'plan step')) + (n.status && n.type === 'error' ? ' \u00b7 ' + n.status : '') + ' \u00b7 PPR ' + n.score.toFixed(2) + (n.hitCount ? ' \u00b7 \u00d7' + n.hitCount : '')
      g.addEventListener('click', function () { if (!moved) select(n.id) })
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(n.id) } })
      return g
    })
    light()
  }
  // The colours of the selection, without drawing the graph again.
  function light() {
    if (!data) return
    var found = focus && reach(focus), searching = Boolean(want.q)
    drawn.nodes.forEach(function (n, i) {
      var cls = 'kg-node ' + kindOf(n)
      if (found) cls += n.id === focus ? ' at' : found.up[n.id] ? ' up' : found.down[n.id] ? ' down' : ' dim'
      else if (searching) cls += n.match ? ' hit' : ' dim'
      drawn.boxes[i].setAttribute('class', cls)
      drawn.boxes[i].setAttribute('aria-pressed', String(n.id === focus))
    })
    drawn.edges.forEach(function (e, i) {
      var cls = 'kg-edge'
      if (edgeAt === e.id) cls += ' at'
      else if (found) {
        var both = function (side) { return (side[e.from] || e.from === focus) && (side[e.to] || e.to === focus) }
        cls += both(found.up) ? ' up' : both(found.down) ? ' down' : ' dim'
      } else if (searching && !drawn.shown[e.from].match && !drawn.shown[e.to].match) cls += ' dim'
      drawn.lines[i].setAttribute('class', cls)
    })
    byId('kg-reset').disabled = !focus
  }
  // Draws a node that is past the cap or hidden by a type filter, since the table can name it.
  function bring(id) {
    var place = data.nodes.findIndex(function (n) { return n.id === id }), group = groupOf(data.nodes[place])
    if (group) off[group[0]] = false
    limit = Math.max(limit, place + 1); layout(); picture(); controls(asked); counts()
  }
  // edge: the table row it came from, whose other end is shown too.
  function select(id, edge) {
    var row = edge && data.edges.filter(function (e) { return e.id === edge })[0], far = row && row.to
    if (far && !drawn.shown[far]) bring(far)
    if (id && !drawn.shown[id]) bring(id)
    focus = id === focus && !edge ? null : id; edgeAt = edge || null
    light(); inspect(); table()
    if (focus) reveal(edge ? [far, focus] : [focus])
  }

  // ---- the inspector ----

  function inspect() {
    var side = byId('kg-side'); side.textContent = ''
    var n = focus && drawn.shown[focus]
    if (!n) {
      side.append(h('h3', '', 'Node inspector'), h('p', 'sub', data ? 'Select a node to see what it depends on and what it affects.' : ''))
      if (data) [['kg-upstream', 'Upstream: causes and dependencies'], ['kg-downstream', 'Downstream: dependents and impact']].forEach(function (one) { var line = h('h4', one[0]); line.append(h('i'), h('span', '', one[1])); side.append(line) })
      return
    }
    var name = h('h3', '', n.label); name.tabIndex = -1
    side.append(name, h('p', 'sub', (n.test ? 'test file' : n.type.replace('_', ' ')) + (n.status ? ' \u00b7 ' + n.status : '') + (n.pinned ? ' \u00b7 pinned' : '')))
    if (n.summary && n.summary !== n.label) side.append(h('p', '', n.summary))
    ;[['Path', n.path], ['PPR score', n.score.toFixed(3)], ['Recency', percent(n.decay) + ' of full weight'], ['Seen', n.hitCount + ' times, last ' + new Date(n.lastSeenTs).toLocaleDateString()], ['Cost to read', '~' + n.estTokens + ' est. tokens']].forEach(function (one) {
      if (!one[1] || (one[0] === 'Cost to read' && !n.estTokens)) return
      var row = h('div', 'fact'); row.append(h('span', '', one[0]), h('span', 'num', one[1])); side.append(row)
    })
    var lists = [['kg-upstream', 'Upstream', []], ['kg-downstream', 'Downstream', []]], sessions = {}
    data.edges.forEach(function (e) {
      if (e.from !== focus && e.to !== focus) return
      if (e.sessionId) sessions[e.sessionId] = 1
      lists[(e.from === focus) === Boolean(LEANS[e.rel]) ? 0 : 1][2].push([e, e.from === focus ? e.to : e.from])
    })
    lists.forEach(function (one) {
      var title = h('h4', one[0]); title.append(h('i'), h('span', '', one[1] + ' (' + one[2].length + ')')); side.append(title)
      one[2].slice(0, 15).forEach(function (pair) {
        var other = data.nodes.filter(function (x) { return x.id === pair[1] })[0], b = h('button', 'kg-link', other.label); b.type = 'button'; b.title = other.label
        b.append(h('span', '', '  ' + pair[0].rel)); b.addEventListener('click', function () { select(other.id); byId('kg-side').children[0].focus({ preventScroll: true }) }); side.append(b)
      })
      if (one[2].length > 15) side.append(h('p', 'sub', (one[2].length - 15) + ' more in the table below'))
      if (!one[2].length) side.append(h('p', 'sub', 'None recorded'))
    })
    var ids = Object.keys(sessions).slice(0, 8)
    if (ids.length) {
      side.append(h('h4', '', 'Linked sessions'))
      ids.forEach(function (id) {
        var s = data.availableSessions.filter(function (x) { return x.id === id })[0], b = h('button', 'kg-link', s ? B.plainTitle(s.title) : id.slice(0, 8)); b.type = 'button'; b.disabled = !TOKEN
        b.addEventListener('click', function () { change({ session: id }) }); side.append(b)
      })
    }
    // Built from the id, which holds no character a shell reads. A label could.
    if (data.cli && /^[\w.@/+:$#-]+$/.test(n.id)) {
      var copy = h('button', 'btn small', 'Copy CLI Slice Command'); copy.type = 'button'
      copy.addEventListener('click', function () { B.copy(copy, data.cli + (n.id === 'file:' + n.path ? ' slice --file ' + n.path : " node '" + n.id + "'"), 'Command copied') }); side.append(copy)
    }
  }

  // ---- the table ----

  function rowOf(e) {
    var a = drawn.names[e.from], b = drawn.names[e.to], s = data.availableSessions.filter(function (x) { return x.id === e.sessionId })[0]
    return { e: e, source: a.label, rel: e.rel, target: b.label, session: s ? B.plainTitle(s.title) : e.sessionId.slice(0, 8), score: Math.max(a.score, b.score) * e.decay,
      status: e.meta && e.meta.candidate ? 'candidate' : (a.type === 'error' && a.status) || (b.type === 'error' && b.status) || (e.sessionId ? 'recorded' : 'current') }
  }
  var FIELDS = [['source'], ['rel'], ['target'], ['session'], ['score', true], ['status']]
  function table() {
    var body = byId('kg-rows'), foot = byId('kg-pager'); body.textContent = ''; foot.textContent = ''
    FIELDS.forEach(function (f, i) { B.sortHead(byId('kg-head').children[i], f[0], sort, table, f[1]) })
    var rows = data ? data.edges.filter(function (e) { return [e.from, e.to].every(function (id) { var g = groupOf(drawn.names[id]); return !g || !off[g[0]] }) }).map(rowOf) : []
    rows.sort(function (x, y) { return (sort.key ? B.compare(x[sort.key], y[sort.key], sort.dir) : 0) || y.score - x.score || (x.e.id < y.e.id ? -1 : 1) })
    byId('kg-count').textContent = String(rows.length)
    if (!rows.length) { var line = h('tr'), why = h('td', 'empty', 'No edges to show.'); why.colSpan = FIELDS.length; line.append(why); body.append(line); return }
    var pager = B.createPaginator('kg-edges')
    pager.slice(rows, JSON.stringify([want, off, sort.key, sort.dir])).forEach(function (r) {
      var row = h('tr', edgeAt === r.e.id ? 'on' : ''), source = h('td', 'name'), open = h('button', 'kg-link', r.source); open.type = 'button'; open.title = r.source
      source.append(open)
      var target = h('td', 'name', r.target); target.title = r.target
      row.append(source, h('td', '', r.rel), target, h('td', '', short(r.session, 28)), h('td', 'r num', r.score.toFixed(2) + ' / ' + percent(r.e.decay)), h('td', '', r.status))
      // The table is drawn again, so the keyboard goes back to the same row.
      row.addEventListener('click', function () {
        select(r.e.from, r.e.id)
        var on = byId('kg-rows').querySelector('.on .kg-link'); if (on) on.focus({ preventScroll: true })
        byId('kg-canvas').scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      })
      body.append(row)
    })
    var bar = B.renderPaginationBar(pager, table, byId('kg-box')); if (bar) foot.append(bar)
  }

  // ---- drawing it all ----

  function counts() {
    byId('kg-shown').textContent = data ? 'Showing ' + Math.min(limit, drawn.total) + ' of ' + (drawn.total + data.truncatedCount) + ' nodes, best ranked first' : 'Nothing recorded yet. The graph fills in as files are edited and commands run.'
    byId('kg-more').hidden = !data || limit >= drawn.total
  }
  function paint(found) {
    asked = found || null
    if (data) {
      if (focus && !data.nodes.some(function (n) { return n.id === focus })) { focus = null; edgeAt = null }
      layout()
      if (focus && !drawn.shown[focus]) { focus = null; edgeAt = null }
    } else { drawn = { nodes: [], edges: [], at: {}, shown: {}, names: {}, heads: [], total: 0 }; focus = null; full = null }
    controls(found); counts(); picture(); inspect(); table()
    ;['kg-in', 'kg-out', 'kg-fit'].forEach(function (id) { byId(id).disabled = !data })
    fit(false)
    // A search brings its best hit into view.
    var hit = data && want.q && drawn.nodes.filter(function (n) { return n.match })[0]
    if (hit) reveal([hit.id])
  }
  function change(set) { Object.assign(want, set); limit = SOFT_CAP; focus = null; edgeAt = null; return load() }

  byId('kg-session').addEventListener('change', function (e) { change({ session: e.target.value }) })
  byId('kg-project').addEventListener('change', function (e) { change({ project: e.target.value, session: '' }) })
  Array.from(byId('kg-hops').children).forEach(function (b) { b.addEventListener('click', function () { change({ hops: Number(b.getAttribute('data-hops')) }) }) })
  byId('kg-q').addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { change({ q: byId('kg-q').value.trim() }) }, 250) })
  byId('kg-copy').addEventListener('click', function () { if (data) B.copy(byId('kg-copy'), data.contextSliceText, 'Context slice copied') })
  byId('kg-preview').addEventListener('click', function () { var pre = byId('kg-slice'); pre.hidden = !pre.hidden; byId('kg-preview').setAttribute('aria-expanded', String(!pre.hidden)) })
  byId('kg-more').addEventListener('click', function () { limit += STEP; paint(asked) })
  byId('kg-reset').addEventListener('click', function () {
    var last = drawn.boxes[drawn.nodes.findIndex(function (n) { return n.id === focus })]
    focus = null; edgeAt = null; light(); inspect(); table()
    if (last) last.focus({ preventScroll: true })
  })
  byId('kg-in').addEventListener('click', function () { zoom(0.8) })
  byId('kg-out').addEventListener('click', function () { zoom(1.25) })
  byId('kg-fit').addEventListener('click', function () { fit(true) })

  // Drag to move. A press that moved is no click on the node under it.
  var canvas = byId('kg-canvas'), grip = null, moved = false
  canvas.addEventListener('pointerdown', function (e) { if (box && e.button === 0) { grip = { x: e.clientX, y: e.clientY, box: box }; moved = false } })
  canvas.addEventListener('pointermove', function (e) {
    if (!grip) return
    var dx = e.clientX - grip.x, dy = e.clientY - grip.y, scale = grip.box.w / (canvas.clientWidth || 1)
    if (!moved && Math.abs(dx) + Math.abs(dy) < 5) return
    if (!moved) { moved = true; canvas.classList.add('drag'); canvas.setPointerCapture(e.pointerId) }
    box = { x: grip.box.x - dx * scale, y: grip.box.y - dy * scale, w: grip.box.w, h: grip.box.h }; frame()
  })
  ;['pointerup', 'pointercancel'].forEach(function (name) { canvas.addEventListener(name, function () { grip = null; canvas.classList.remove('drag') }) })
  canvas.addEventListener('wheel', function (e) { if (!box) return; e.preventDefault(); var r = canvas.getBoundingClientRect(); zoom(e.deltaY > 0 ? 1.12 : 0.89, e.clientX - r.left, e.clientY - r.top) }, { passive: false })

  // Opened from a session (#kg?session=...), or by its own name. A resize only fits the picture again.
  var opened = null
  B.views.kg = function () {
    var asked = new URLSearchParams(B.query()), session = asked.get('session') || ''
    if (opened === B.query() && opened !== null) return fit(false)
    opened = B.query()
    if (session) { byId('kg-q').value = ''; change({ session: session, project: '', q: '' }) } else load()
  }
  B.shown.push(function (tab) { if (tab !== 'kg') opened = null })
})()`
