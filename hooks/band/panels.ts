// The board's KPI cards, activity honeycomb, waterfalls, bubble matrix, pipeline columns, status card and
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
      r.kinds = live && s.shrunk ? s.shrunk.kinds : null
      r.usage = (s && s.usage) || null
      return r
    })
  }
  function inView() { return sessions(B.inPeriod(B.scope())) }

  // ---- KPI cards ----

  var MARKS = {
    coin: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15 9c-.6-1-1.6-1.4-3-1.4-1.700 0-3 .8-3 2.200 0 3 6 1.500 6 4.400 0 1.400-1.300 2.200-3 2.200-1.400 0-2.500-.5-3-1.500M12 6v1.600M12 16.400V18', squeeze: 'M4 5h16M4 19h16M12 5v5m0 0-3-3m3 3 3-3M12 19v-5m0 0-3 3m3-3 3 3',
    layers: 'M12 3l9 5-9 5-9-5zM3 12.500l9 5 9-5M3 17l9 5 9-5', pulse: 'M3 12h4l3 7 4-14 3 7h4', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM9 12l2 2 4-4', graph: 'M5 12h6M13 11l4-5M13 13l4 5M3 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M17 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M17 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0'
  }
  var NONE = '\u2014', exact = function (n) { return Math.round(n).toLocaleString('en-US') }
  function percent(v) { return v === null ? NONE : (v > 0 && v < .001 ? '<0.1' : v > 0 && v < .1 || v > .99 && v < 1 ? Math.min(99.9, v * 100).toFixed(1) : Math.round(v * 100)) + '%' }
  function perDay(rows, keys, read) { return keys.map(function (k) { return rows.reduce(function (a, r) { return a + (r.day === k ? read(r) || 0 : 0) }, 0) }) }
  // The line of one figure by day, its end marked. Nothing recorded draws no line.
  function spark(box, id, values, name) {
    var max = Math.max.apply(null, values.concat([0]))
    if (!(max > 0)) return box.append(h('span', 'quiet', 'Nothing recorded for ' + name + ' in this period'))
    if (values.length < 2) values = [0].concat(values)
    var y = function (v) { return 33 - v / max * 29 }, line = 'M' + values.map(function (v, i) { return (i * 100 / (values.length - 1)).toFixed(2) + ' ' + y(v).toFixed(2) }).join('L'), wrap = h('span', 'spark-box'), end = h('i')
    B.tree(['svg', { viewBox: '0 0 100 36', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      ['defs', {}, ['linearGradient', { id: 'sp-' + id, x2: 0, y2: 1 }, ['stop', { 'stop-color': 'currentColor', 'stop-opacity': .28 }], ['stop', { offset: 1, 'stop-color': 'currentColor', 'stop-opacity': 0 }]]],
      ['path', { d: line + 'L100 36L0 36Z', 'class': 'fill', style: 'fill:url(#sp-' + id + ')' }], ['path', { d: line, 'vector-effect': 'non-scaling-stroke' }]], wrap)
    end.style.top = y(values[values.length - 1]) / 36 * 100 + '%'; wrap.append(end); box.append(wrap)
  }
  // Parts of a whole: { label, value, c, tip }. The key names each part, so colour is not the only sign.
  function split(box, parts, none) {
    var all = sum(parts, 'value')
    if (!(all > 0)) return box.append(h('span', 'quiet', none))
    var bar = h('span', 'split'), key = h('span', 'split-key')
    parts.forEach(function (p) {
      var name = h('span'), dot = h('i'); dot.style.setProperty('--c', p.c); name.append(dot, p.label + ' ' + percent(p.value / all)); name.setAttribute('data-tip', p.tip); key.append(name)
      if (p.value > 0) { var piece = h('i'); piece.style.setProperty('--c', p.c); piece.style.flex = p.value / all + ' 1 0'; piece.setAttribute('data-tip', p.tip); bar.append(piece) }
    })
    box.append(bar, key)
  }
  // c: { id, icon, color, title, value, unit, pill: {text, tone}, draw(box), foot: [[label, value]], tip, open }
  function kpi(c) {
    var card = h('button', 'kpi'), head = h('span', 'kpi-head'), mark = h('span', 'kpi-ico'), hero = h('span', 'kpi-hero'), vis = h('span', 'kpi-vis'), foot = h('span', 'kpi-foot')
    card.type = 'button'; card.style.setProperty('--c', c.color); card.setAttribute('data-tip', c.tip); card.setAttribute('data-kpi', c.id)
    B.tree(['svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, ['path', { d: MARKS[c.icon] }]], mark)
    head.append(mark, h('span', 'kpi-title', c.title), h('span', 'when', c.when || periodName()), h('span', 'pill ' + c.pill.tone, c.pill.text))
    hero.append(h('b', 'num', c.value), h('span', '', c.unit)); c.draw(vis)
    c.foot.forEach(function (f) { var item = h('span', '', f[0]); item.append(h('b', '', f[1])); foot.append(item) })
    card.append(head, hero, vis, foot); card.addEventListener('click', c.open); byId('kpis').append(card)
  }
  function periodName() { return B.day() ? B.shortDate(B.day()) : B.period() ? B.period() + 'd' : 'All' }
  // The window just before the one on screen. "All" and a single picked day have none.
  function prior() {
    if (B.day() || !B.period()) return null
    var keys = new Set(B.days(B.period() * 2).slice(0, B.period())), rows = sessions(B.scope().filter(function (t) { return keys.has(t.started.slice(0, 10)) }))
    return rows.length ? V.totals(rows) : null
  }
  // The Sessions tab has filters of its own: they are set to what the card showed.
  function openSessions() {
    B.go('sessions')
    ;[['s-q', ''], ['s-project', B.project()], ['s-days', B.period() === 7 || B.period() === 30 ? String(B.period()) : '0']].forEach(function (f) { var i = byId(f[0]); i.value = f[1]; i.dispatchEvent(new Event(f[0] === 's-q' ? 'input' : 'change')) })
    ;['s-has-checkpoints', 's-has-screenshot', 's-has-active'].forEach(function (id) { var i = byId(id); i.checked = false; i.dispatchEvent(new Event('change')) })
  }
  var KINDS = [['input', 'Input', 'var(--s1)'], ['output', 'Output', 'var(--s7)'], ['cacheWrite', 'Cache write', 'var(--s4)'], ['cacheRead', 'Cache read', 'var(--s3)']]
  function kpis() {
    byId('kpis').textContent = ''
    var list = B.inPeriod(B.scope()), rows = sessions(list), keys = B.days(Math.min(B.span(), 90)), t = V.totals(rows), was = prior(), old = function (key) { return was ? was[key] : null }, project = B.project()
    var free = rows.length - t.priced, estimated = rows.filter(function (r) { return r.cost !== null && r.estimated }).length, covered = 'Read from the transcripts of ' + t.measured + ' of ' + B.plural(rows.length, 'session') + '.'
    var none = 'No transcript measured yet for this period', ids = new Set(rows.map(function (r) { return r.id }))
    var runs = ((history.agents && history.agents.runs) || []).filter(function (r) { return ids.has(String(r.sessionId).slice(0, 8)) }), agents = sum(runs, 'estCost'), share = t.cost > 0 ? Math.min(1, agents / t.cost) : null
    var parts = function (from, write) { return KINDS.map(function (k) { return { label: k[1], value: from[k[0]], c: k[2], tip: k[1] + ': ' + write(from[k[0]]) + (from === t.spend ? ' at list price\n' + exact(t.tokens[k[0]]) + ' tokens' : ' tokens') + '\n' + covered } }) }

    kpi({ id: 'spend', icon: 'coin', color: 'var(--s1)', title: 'Total spend', value: B.money(t.cost), unit: t.priced + ' priced' + (free ? ' \u00b7 ' + free + ' unpriced' : '') + (estimated ? ' \u00b7 ' + estimated + ' est.' : ''), pill: V.trend(t.cost, old('cost'), -1),
      draw: function (box) { split(box, parts(t.spend, B.money), none) },
      foot: [['Avg / session', t.priced ? B.money(t.cost / t.priced) : NONE], ['Cache savings est.', t.measured ? B.money(t.spend.saved) : NONE], ['Subagents est.', percent(share)]],
      tip: 'Recorded spend: ' + B.money(t.cost) + ' over ' + B.plural(t.priced, 'priced session') + (was ? '\nPeriod before: ' + B.money(was.cost) : '') + '\nCache savings: what the cached input would have cost uncached, less the cache write premium\nSubagents: ' + B.money(agents) + ' at list price in ' + B.plural(runs.length, 'run') + '\n' + covered,
      open: function () { state.by = 'component'; jump('analytics', 'wf-card') } })

    kpi({ id: 'saving', icon: 'squeeze', color: 'var(--s3)', title: 'Token efficiency', value: t.saved ? B.tok(t.saved) : t.before ? '0' : NONE, unit: 'tokens saved, est.', pill: V.trend(t.saved, old('saved'), 1),
      draw: function (box) { spark(box, 'saving', perDay(rows, keys, function (r) { return r.shrunk }), 'the output filter') },
      foot: [['Shell output cut', percent(t.cut)], ['Cache hit ratio', percent(t.hit)], ['Avg turns / session', rows.length ? String(Math.round(t.turns / rows.length * 10) / 10) : NONE]],
      tip: 'Tokens kept out by the output filter: ' + exact(t.saved) + ' (estimate)\nShell output: ' + exact(t.before) + ' bytes in, ' + exact(t.after) + ' bytes passed on\nTurns: ' + exact(t.turns) + ' in ' + B.plural(rows.length, 'session'),
      open: function () { jump('analytics', 'wf-save') } })

    var good = t.hit === null ? '' : t.hit >= .9 ? 'Excellent' : t.hit >= .7 ? 'Good' : 'Low'
    kpi({ id: 'cache', icon: 'layers', color: 'var(--s7)', title: 'Prompt cache', value: percent(t.hit), unit: t.hit === null ? 'no cache record' : 'hit ratio \u00b7 ' + good, pill: V.trend(t.hit, old('hit'), 1, true),
      draw: function (box) { split(box, [['cacheRead', 'Hit', 'var(--s3)'], ['cacheWrite', 'Write', 'var(--s4)'], ['input', 'Uncached', 'var(--s1)']].map(function (k) { return { label: k[1], value: t.tokens[k[0]], c: k[2], tip: k[1] + ': ' + exact(t.tokens[k[0]]) + ' tokens\n' + covered } }), none) },
      foot: [['Cache reads', t.measured ? B.tok(t.tokens.cacheRead) : NONE], ['Cache writes', t.measured ? B.tok(t.tokens.cacheWrite) : NONE], ['Stability \u00b7 cold starts', t.measured ? percent(t.stable) + ' \u00b7 ' + t.cold : NONE]],
      tip: 'Hit ratio: the share of input that was read from the cache\nCache reads: ' + exact(t.tokens.cacheRead) + ' tokens\nCache writes: ' + exact(t.tokens.cacheWrite) + ' tokens\nUncached input: ' + exact(t.tokens.input) + ' tokens\nStability: reads as a share of reads and writes\nCold starts: ' + t.cold + ' of ' + exact(t.replies) + ' replies found nothing in the cache\nExcellent from 90%, Good from 70%\n' + covered,
      open: function () { B.peakBy('component', 'tokens'); jump('analytics', 'peak-an') } })

    var active = history.sessions.filter(function (s) { return s.active && (!project || s.project === project) }).length, projects = new Set(rows.map(function (r) { return r.project })).size
    var pulls = project ? [] : history.pipelines || [], ended = pulls.filter(function (p) { return /^(clean_pr|merged|aborted)$/.test(p.state) }), clean = ended.filter(function (p) { return p.state === 'clean_pr' || p.state === 'merged' }).length
    kpi({ id: 'sessions', icon: 'pulse', color: 'var(--s6)', title: 'Sessions and output', value: active + ' / ' + rows.length, unit: 'active / total', pill: V.trend(rows.length, old('sessions'), 0),
      draw: function (box) { spark(box, 'sessions', perDay(rows, keys, function (r) { return r.minutes }), 'agent time') },
      foot: [['Files touched', t.measured ? exact(t.edited) : NONE], ['Checkpoints', exact(t.checkpoints)], ['Clean PR rate', ended.length ? percent(clean / ended.length) : NONE]],
      tip: B.plural(rows.length, 'session') + ' in this period, ' + active + ' active now, ' + B.plural(projects, 'project') + (list.length > rows.length ? '\nLedger rows: ' + list.length + ', because one session can fill more than one' : '') + '\nAgent time: ' + B.time(t.minutes * 60000) + '\nFiles edited, added up over the sessions: ' + exact(t.edited) + '\nPull requests: ' + (ended.length ? clean + ' of ' + ended.length + ' finished pipelines ended clean' : project ? 'pipelines are not filed by project name, so choose All projects for the rate' : 'no finished pipeline on record') + '\n' + covered, open: openSessions })

    var steps = D.memory.tree.filter(function (n) { return n.depth > 0 && (n.status === 'blocked' || n.status === 'failed') }).length, off = !tier || tier === 'Off'
    kpi({ id: 'guard', icon: 'shield', color: 'var(--s8)', title: 'Guard and safety', value: t.measured || t.tracked ? exact(t.blocked) : NONE, unit: (t.blocked === 1 ? 'threat' : 'threats') + ' blocked', pill: { text: !tier ? 'Not recorded' : off ? 'Guard off' : 'Protected \u00b7 ' + tier, tone: off ? 'warn' : 'ok' },
      draw: function (box) { split(box, [['Secrets', t.secrets, 'var(--s8)'], ['Destructive', t.destructive, 'var(--s2)'], ['Loops', t.loops, 'var(--s4)']].map(function (k) { return { label: k[0], value: k[1], c: k[2], tip: k[0] + ': ' + k[1] + ' blocked' } }), t.measured || t.tracked ? 'Nothing had to be blocked in this period' : none) },
      foot: [['.env / secret blocks', t.measured ? String(t.secrets) : NONE], ['Destructive blocks', t.measured ? String(t.destructive) : NONE], ['Loops caught', t.tracked ? String(t.loops) : NONE]],
      tip: 'Reads of secret files refused: ' + t.secrets + '\nDestructive commands refused: ' + t.destructive + '\nRetry loops caught: ' + t.loops + '\nLarge file reads turned away (not a threat): ' + t.reads + '\nBlocked plan steps: ' + steps + '\nRedaction is always on. How many values were redacted is not recorded.\n' + covered, open: function () { B.go('memory') } })

    var graph = history.graph, maps = ((graph && graph.projects) || []).filter(function (p) { return !project || p.name === project }), g = function (key) { return sum(maps, key) }, sized = maps.filter(function (p) { return p.slice > 0 }), slice = sized.length ? sum(sized, 'slice') / sized.length : null
    kpi({ id: 'graph', icon: 'graph', color: 'var(--s2)', title: 'Knowledge graph', when: 'All', value: maps.length ? B.tok(g('nodes')) : NONE, unit: maps.length ? 'nodes \u00b7 ' + B.tok(g('edges')) + ' edges' : graph && !graph.on ? 'the graph is off' : 'nothing indexed yet', pill: { text: !graph ? 'Not recorded' : graph.on ? B.plural(maps.length, 'project') : 'Off', tone: graph && graph.on ? 'ok' : '' },
      draw: function (box) { split(box, [['Files', 'files', 'var(--s1)'], ['Symbols', 'symbols', 'var(--s7)'], ['Fixes', 'fixes', 'var(--s6)']].map(function (k) { return { label: k[0], value: g(k[1]), c: k[2], tip: k[0] + ': ' + exact(g(k[1])) + ' nodes' } }), 'The graph fills in as files are edited') },
      foot: [['Errors with a fix', maps.length ? g('linked') + ' / ' + g('errors') : NONE], ['Avg PPR slice', slice === null ? NONE : '~' + B.tok(slice)], ['Compaction saves', maps.length ? exact(g('compactions')) : NONE]],
      tip: maps.map(function (p) { return p.name + ': ' + exact(p.nodes) + ' nodes, ' + exact(p.edges) + ' edges' }).slice(0, 6).concat(['Slice: tokens handed to the latest session of each project, averaged', 'The graph covers all time, not the chosen period.']).join('\n'),
      open: function () { B.go(project ? 'kg?project=' + encodeURIComponent(project) : 'kg') } })
    B.insight(byId('ins-kpis'), 'kpis', 'kpis', { rows: rows, blocked: steps })
  }

  // ---- the strip under the cards ----

  function deep() {
    var box = byId('deep-body'), rows = inView(), models = new Map(); box.textContent = ''
    function part(title) { var p = h('div'); p.append(h('h4', '', title)); box.append(p); return p }
    rows.forEach(function (r) { var m = models.get(r.model) || { label: r.model, cost: 0, tokens: 0 }; m.cost += r.cost || 0; m.tokens += r.tokens; models.set(r.model, m) })
    var mix = Array.from(models.values()).sort(function (a, b) { return b.cost - a.cost || b.tokens - a.tokens }), rest = mix.splice(5)
    if (rest.length) mix.push({ label: 'Other', cost: sum(rest, 'cost'), tokens: sum(rest, 'tokens') })
    ;[['cost', 'Model mix by spend', B.money], ['tokens', 'By tokens', exact]].forEach(function (k) {
      split(part(k[1]), mix.map(function (m, i) { return { label: m.label, value: m[k[0]], c: 'var(--s' + (i + 1) + ')', tip: m.label + '\n' + B.money(m.cost) + '\n' + exact(m.tokens) + ' tokens' } }), 'Nothing in this period')
    })
    box.children[0].append.apply(box.children[0], Array.from(box.children[1].childNodes)); box.children[1].remove()
    function top(title, list, act, word) {
      var p = part(title)
      list.filter(function (r) { return r.cost > 0 }).sort(function (a, b) { return b.cost - a.cost }).slice(0, 3).forEach(function (r) {
        var line = h('div', 'deep-row'), name = h('span', '', r.label), b = h('button', 'btn small', word); b.type = 'button'; name.title = r.label
        b.setAttribute('aria-label', word + ' ' + r.label); b.addEventListener('click', function () { act(r) }); line.append(name, h('b', 'num', B.money(r.cost)), b); p.append(line)
      })
      if (p.children.length === 1) p.append(h('p', 'none', 'No priced session in this period.'))
    }
    var projects = new Map()
    rows.forEach(function (r) { var p = projects.get(r.project) || { label: r.project, cost: 0 }; p.cost += r.cost || 0; projects.set(r.project, p) })
    top('Costliest sessions', rows.slice(), function (r) { B.openSession(r.id) }, 'Open')
    top('Costliest projects', Array.from(projects.values()), function (p) { B.choose(B.project() === p.label ? '' : p.label) }, B.project() ? 'Show all' : 'Filter')
    var graph = history.graph, health = part('Live health')
    ;[['Guard mode', tier || 'Not recorded', !tier || tier === 'Off' ? 'warn' : 'ok'], ['Redaction', 'Always on', 'ok'], ['Background graph', !graph ? 'Not recorded' : graph.on ? 'On, ' + B.plural(graph.projects.length, 'project') : 'Off', graph && graph.on ? 'ok' : ''], ['Active harnesses', 'Not recorded', '']].forEach(function (row) {
      var line = h('div', 'deep-row two'), state = h('span', 'pill ' + row[2]); state.append(h('i'), row[1]); line.append(h('span', '', row[0]), state); health.append(line)
    })
  }

  // ---- honeycomb ----

  var METRICS = [['time', 'Time', 'Agent time'], ['cost', 'Spend', 'Spend ($)'], ['sessions', 'Sessions', 'Sessions'], ['shrunk', 'Shrunk', 'Tokens shrunk (est.)']]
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
  // The last seven days, as wide as the card and as high as the Activity card beside it leaves room for.
  function week(days, box) {
    var W = Math.max(280, width(box)), H = Math.max(170, Math.round(box.getBoundingClientRect().height)), left = 54, top = 22, base = H - 20, col = (W - left) / 7, bw = Math.min(56, col * .58)
    var most = Math.max.apply(null, days.map(function (d) { return d.minutes })) || 1, kids = ['svg', { viewBox: '0 0 ' + W + ' ' + H, 'class': 'week', role: 'img', 'aria-label': 'Agent time, last 7 days' }]
    ;[0, .5, 1].forEach(function (k) {
      var y = (base - k * (base - top)).toFixed(1)
      kids.push(['line', { x1: left, x2: W, y1: y, y2: y, 'class': k ? 'grid' : 'base' }], ['text', { x: left - 8, y: Number(y) + 4, 'text-anchor': 'end', 'class': 'day' }, k ? B.time(most * k * 60000) : '0'])
    })
    days.forEach(function (d, i) {
      var high = d.minutes / most * (base - top), mid = left + (i + .5) * col, bar = ['g', { 'data-tip': d.tip }, ['rect', { x: (mid - col / 2).toFixed(1), y: 0, width: col.toFixed(1), height: H, 'class': 'hit' }]]
      if (d.minutes) bar.push(['rect', { x: (mid - bw / 2).toFixed(1), y: (base - Math.max(2, high)).toFixed(1), width: bw.toFixed(1), height: Math.max(2, high).toFixed(1), rx: Math.min(5, Math.max(2, high) / 2), 'class': 'bar-day' }], ['text', { x: mid.toFixed(1), y: (base - high - 6).toFixed(1), 'text-anchor': 'middle', 'class': 'day value' }, B.time(d.minutes * 60000)])
      bar.push(['text', { x: mid.toFixed(1), y: H - 4, 'text-anchor': 'middle', 'class': 'day' }, B.shortDate(d.key)]); kids.push(bar)
    })
    B.tree(kids, box)
  }
  function heat(where) {
    var list = days(), chosen = B.day(), clear = byId('clear-' + where), pills = byId('metric-' + where), box = byId('heat-' + where), rail = byId('rail-' + where), day = byId('day-' + where)
    pills.textContent = ''
    METRICS.forEach(function (m) {
      var b = h('button', m[0] === state.metric ? 'on' : '', m[1]); b.type = 'button'; b.title = m[2]
      b.addEventListener('click', function () { state.metric = m[0]; heat(where) })
      pills.append(b)
    })
    box.textContent = ''; B.tree(V.honeycomb(list, chosen, width(box) * .94), box); B.tree(V.heatKey(), box)
    box.onclick = function (e) { var k = e.target.getAttribute && e.target.getAttribute('data-day'); if (k) B.setDay(k) }
    box.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); box.onclick(e) } }

    var active = list.filter(function (d) { return d.on.length }).length, run = 0, longest = 0, streak = 0
    list.forEach(function (d) { run = d.on.length ? run + 1 : 0; longest = Math.max(longest, run) })
    for (var j = list[83].on.length ? 83 : 82; j >= 0 && list[j].on.length; j--) streak++
    var cur = inView(), priced = cur.filter(function (r) { return r.cost !== null })
    var busiest = list.reduce(function (m, d) { return d.minutes > (m ? m.minutes : 0) ? d : m }, null)
    var most = cur.reduce(function (m, r) { return Math.max(m, r.minutes) }, 0)
    rail.textContent = day.textContent = ''
    var tiles = h('div', 'tiles'); rail.append(tiles)
    tile(tiles, 'Active days of 84', active + ' \u00b7 ' + (active / 84 * 100).toFixed(1) + '%')
    tile(tiles, 'Streak \u00b7 longest ' + longest, B.plural(streak, 'day'))
    tile(tiles, 'Busiest day' + (busiest ? ' \u00b7 ' + B.shortDate(busiest.key) : ''), busiest ? B.time(busiest.minutes * 60000) : '\u2013')
    tile(tiles, 'Longest session', most ? B.time(most * 60000) : '\u2013')
    tile(tiles, 'Avg / session', cur.length ? B.time(sum(cur, 'minutes') * 60000 / cur.length) : '\u2013')
    tile(tiles, 'Avg / priced', priced.length ? B.money(sum(priced, 'cost') / priced.length) : '\u2013')
    var chart = h('div', 'week-box'); rail.append(h('div', 'sub', 'Agent time, last 7 days'), chart)

    // A clicked day overrides the period: the honeycomb reaches further back than the picker may.
    clear.hidden = !chosen
    var picked = list.filter(function (d) { return d.key === chosen })[0], metric = METRICS.filter(function (m) { return m[0] === state.metric })[0]
    B.insight(byId('ins-heat-' + where), 'heat-' + where, 'activity', { picked: chosen, metric: metric[2].toLowerCase(), days: list.map(function (d) { return { key: d.key, label: B.shortDate(d.key), value: d.value, sessions: d.on.length } }) },
      { fmt: { time: function (v) { return B.time(v * 60000) }, cost: B.money, sessions: function (v) { return B.plural(v, 'session') }, shrunk: B.tok }[state.metric] })
    if (picked) {
      day.append(h('b', '', picked.tip))
      picked.on.slice().sort(function (a, b) { return b.agentMinutes - a.agentMinutes }).slice(0, 4).forEach(function (t) {
        var row = h('div', 'fact'); row.append(h('span', 'task', t.name), h('span', 'num', B.time(t.agentMinutes * 60000) + ' \u00b7 ' + (t.unpriced ? 'unpriced' : B.money(t.cost)))); day.append(row)
      })
      if (picked.on.length > 4) day.append(h('div', 'sub', picked.on.length - 4 + ' more in Projects.'))
    }
    // Last, so it is measured against the finished cards.
    week(list.slice(-7), chart)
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
    if (by === 'component') note.append(h('span', 'sub', 'The ledger records one total per session. Overview splits it by kind of token, from the transcripts.'))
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
    ;[['r', 'Pearson r', 'Correlation (Pearson r)'], ['grid', 'Intensity', 'Intensity matrix']].forEach(function (m) {
      var b = h('button', m[0] === mode ? 'on' : '', m[1]); b.type = 'button'; b.title = m[2]
      b.addEventListener('click', function () { state.mode = m[0]; corr() })
      pills.append(b)
    })
    byId('about-corr').textContent = 'One row of figures per session. Click a bubble for its scatter. ' + (mode === 'grid' ? 'Each column is scaled to its own largest value.' : 'Pearson r over ' + rows.length + ' sessions, using pairs with both values recorded. Tokens in includes cache reads. A few sessions make a weak signal.')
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
      B.tree(V.scale(), box)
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
    if (points.length) B.tree(V.scatter(points, label[x], label[y], FORMAT[x], FORMAT[y], width(box)), box); else empty(box, 'No session has both values.')
    var key = h('div', 'legend'); names.slice(0, 8).forEach(function (name) { var k = h('span', 'key'), dot = h('i'); dot.style.background = paint(name); k.append(dot, document.createTextNode(name)); key.append(k) })
    var stats = h('div', 'stats')
    ;[['Pearson r', p.r === null ? '\u2013' : p.r.toFixed(3)], ['R\u00b2', p.r === null ? '\u2013' : (p.r * p.r).toFixed(3)], ['n sessions', String(p.n)]].forEach(function (s) { var one = h('span', '', s[0]); one.append(h('b', 'num', s[1])); stats.append(one) })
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
      if (!list.length) box.append(B.blank('Nothing here.'))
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
  // Its pill in the top bar names the mode; pressing it opens these four lines.
  var on = tier && tier !== 'Off', status = byId('status')
  status.className = 'status' + (on ? ' ok' : ''); status.append(h('i'), 'Guard: ' + (on ? digest.persona || 'on' : tier ? 'off' : 'not recorded'))
  ;[['Guard', (tier || 'not recorded') + (digest.persona ? ' \u00b7 ' + digest.persona : '')],
    ['Memory', digest.backend ? digest.backend + (digest.memory ? ' \u00b7 ' + digest.memory : '') + (digest.reason ? ' (' + digest.reason + ')' : '') : 'not recorded'],
    ['ReCAP', steps.length ? Math.round(done / steps.length * 100) + '% \u00b7 ' + done + '/' + steps.length + ' steps' : 'no open plan'],
    ['Checkpoints', String(history.checkpoints.length)]].forEach(function (row) {
    var line = h('div', 'fact'); line.append(h('span', '', row[0]), h('span', 'num', row[1])); byId('digest').append(line)
  })
  var to = steps.length ? 'memory' : 'sessions', more = byId('digest-open')
  more.textContent = steps.length ? 'Open Memory & ReCAP' : 'Open Sessions'
  more.addEventListener('click', function () { var card = byId('status-card'); if (card.hidePopover) card.hidePopover(); B.go(to) })

  var alerts = []
  if (loops) alerts.push([B.plural(loops, 'loop') + ' caught', 'memory'])
  if (steps.some(function (n) { return n.status !== 'done' })) alerts.push(['a ReCAP plan is active', 'memory'])
  if (unpriced) alerts.push([B.plural(unpriced, 'unpriced row'), 'projects'])
  var bell = byId('bell')
  bell.classList.toggle('lit', alerts.length > 0); bell.parentNode.classList.toggle('lit', alerts.length > 0)
  bell.title = alerts.length ? 'Alerts: ' + alerts.map(function (a) { return a[0] }).join(', ') : 'No alerts'
  bell.setAttribute('aria-label', bell.title)
  bell.addEventListener('click', function () { B.go(alerts.length ? alerts[0][1] : 'overview') })

  var debt = D.memory.nodes.filter(function (n) { return n.marker }).length
  ;[['All Sessions', all.length, 'projects'], ['Checkpoints', history.checkpoints.length, 'sessions'], ['Loops', loops, 'memory'], ['Debt Notes', debt, 'memory']].forEach(function (t) {
    var b = h('button', '', t[0]); b.type = 'button'; b.setAttribute('data-goto', t[2])
    b.append(h('span', '', String(t[1])))
    b.addEventListener('click', function () {
      B.go(t[2])
      var box = byId('s-has-checkpoints')
      if (t[2] === 'sessions') { box.checked = true; box.dispatchEvent(new Event('change')) }
    })
    byId('nav-tabs').append(b)
  })
  function jump(tab, id) {
      B.go(tab)
      requestAnimationFrame(function () { requestAnimationFrame(function land() {
        if (byId('tab-' + tab).getAttribute('aria-busy') === 'true') return requestAnimationFrame(land)
        // The sticky header wraps to more rows on a narrow page, so its height is read at each jump.
        var target = byId(id)
        target.style.scrollMarginTop = document.querySelector('.top').offsetHeight + 12 + 'px'
        target.scrollIntoView({ block: 'start' })
      }) })
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-jump]'), function (b) {
    b.addEventListener('click', function () { jump(b.getAttribute('data-tab-of'), b.getAttribute('data-jump')) })
  })

  // One tooltip for every drawing and every (i). It stays away while a floating card is open.
  var TIPS = '[data-tip],[data-about]'
  var float = byId('float')
  document.addEventListener('pointermove', function (e) {
    var at = e.target && e.target.closest && e.target.closest(TIPS), text = at && !B.popped() && B.words(at)
    tell(text, e.clientX + 12, e.clientY - 12)
  })
  // Kept inside the window. y is where it ends; with no room above it goes below the pointer.
  function tell(text, x, y) {
    float.hidden = !text
    if (!text) return
    if (float.textContent !== text) float.textContent = text
    var high = float.offsetHeight
    float.style.left = Math.max(8, Math.min(window.innerWidth - float.offsetWidth - 8, x)) + 'px'
    float.style.top = Math.max(8, Math.min(window.innerHeight - high - 8, y - high >= 8 ? y - high : y + 32)) + 'px'
  }
  // The keyboard gets the same words, and Escape puts them away.
  document.addEventListener('focusin', function (e) {
    var at = e.target, text = at.matches(':focus-visible') && at.matches(TIPS) && !B.popped() && B.words(at), r = at.getBoundingClientRect()
    tell(text, r.left + 12, r.top - 6)
  })
  document.addEventListener('focusout', function () { tell('') })
  document.addEventListener('click', function () { tell('') })
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') tell('') })

  B.rows = inView; B.group = sessions
  B.views.overview = function () {
    var by = usual()
    byId('wf-mini-sub').textContent = 'By ' + by + ', in the chosen period'
    kpis(); deep()
  }
  B.late.overview.push(function () { heat('ov'); costFall(byId('wf-mini'), byId('wf-mini-note'), usual(), 6, 'wf-mini') })
  B.views.performance = function () { heat('perf') }
  B.late.analytics.push(falls, corr)
  B.views.memory = function () { pipeline(); notes() }
})()`
