// The board's agent avatars and its Agents tab. Runs after the board's script and before sessions.ts and
// panels.ts, which use the avatars. Live on the served page; any other copy shows the run metadata written
// into it. Every name, prompt and path reaches the page as text.

export const AGENTS_CSS = `.av{display:inline-block;width:var(--av,26px);height:var(--av,26px);flex:none;border-radius:50%;border:2px solid var(--ring,var(--line2));background:var(--card);line-height:0}.av svg{width:100%;height:100%;border-radius:50%}
.av.running{--ring:#10b981;animation:avpulse 1.4s ease-in-out infinite}.av.done{--ring:#38bdf8}.av.error{--ring:#f87171}.av.interrupted{--ring:#f59e0b}.av.idle{--ring:var(--line2);opacity:.6}
@keyframes avpulse{50%{box-shadow:0 0 0 4px rgba(16,185,129,.28)}}@media (prefers-reduced-motion:reduce){.av.running{animation:none}}
.stack-av{display:inline-flex;align-items:center;border:0;background:transparent;padding:0;cursor:pointer;color:inherit;font:inherit}.stack-av .av:not(:last-child){margin-right:-8px}.stack-av .plus{margin-left:4px;font-size:11px;color:var(--faint)}
.s-item .stack-av{align-self:flex-start}.s-main{display:flex;flex-direction:column;gap:3px;width:100%;text-align:left;font:inherit;color:inherit;background:transparent;border:0;padding:0;cursor:pointer}
#tab-agents{font-variant-numeric:tabular-nums}
.ag-subtabs{position:relative;display:flex;gap:4px;overflow-x:auto;border-bottom:1px solid var(--line);scrollbar-width:none}.ag-subtabs button{display:flex;gap:7px;align-items:center;border:0;background:transparent;color:var(--muted);font:inherit;font-size:13px;font-weight:600;padding:6px 12px 8px;cursor:pointer;white-space:nowrap}.ag-subtabs button[aria-selected=true]{color:var(--head)}.ag-subtabs em{font-style:normal;font-size:11px;padding:0 7px;border-radius:999px;background:var(--track);border:1px solid var(--line)}
.ag-kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}.ag-kpi{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:12px;padding:12px 14px 26px;min-width:0;display:flex;flex-direction:column;gap:1px;background:var(--card);box-shadow:var(--shadow-card)}
.ag-kpi>span{position:relative;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ag-kpi .l{padding-right:22px;font-size:12px;font-weight:600;color:var(--muted)}.ag-kpi .v{font-size:23px;font-weight:650;letter-spacing:-.025em;line-height:1.3;color:var(--head)}.ag-kpi .n{font-size:11px;color:var(--faint)}
.ag-kpi .mark-bg{position:absolute;top:12px;right:12px;width:16px;height:16px;fill:none;stroke:var(--k);stroke-linecap:round;stroke-linejoin:round}.ag-kpi .spark{position:absolute;left:0;right:0;bottom:4px;width:100%;height:16px;fill:none;stroke:var(--k);stroke-width:1.5}
.k-slate{--k:var(--s1)}.k-idle{--k:var(--faint)}.k-good{--k:var(--ok)}.k-mid{--k:var(--warn)}.k-low{--k:var(--bad)}.k-indigo{--k:var(--s7)}.k-teal{--k:var(--s3)}.k-amber{--k:var(--s4)}
.ag-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:8px 10px}.ag-bar select{font-size:12.5px;max-width:180px}.ag-bar .find{flex:1 1 180px;max-width:280px}.ag-bar .find .search{width:100%}.ag-bar label{display:flex;gap:5px;align-items:center;font-size:12px;color:var(--muted)}.ag-bar .push{margin-left:auto}
.ag-work{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--gap);align-items:start}.ag-main{display:flex;flex-direction:column;gap:var(--gap);min-width:0}
@media (min-width:1100px){.ag-work.railed{grid-template-columns:minmax(0,1fr) 320px}.ag-work.railed>aside{position:sticky;top:64px;max-height:calc(100vh - 78px);overflow:auto}}
.ag-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(290px,100%),1fr));gap:var(--gap)}.ag-card{display:flex;flex-direction:column;gap:8px;cursor:pointer}.ag-card:hover{border-color:var(--line2);box-shadow:var(--shadow-elevated)}.ag-card.on{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}.ag-card.idle{background:transparent;border-style:dashed}
.ag-card header{display:flex;gap:10px;align-items:center}.ag-card header>div{min-width:0;flex:1}.ag-card b,.ag-card .sub{overflow-wrap:anywhere}.ag-card footer{margin-top:auto;padding:0;background:transparent;border:0;display:flex;gap:6px;flex-wrap:wrap}
.ag-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.ag-card .pill,#ag-library .pill,.ag-rail .pill{white-space:normal}#ag-suggest .fact{flex-wrap:wrap}
.pill.info{background:var(--infobg);color:var(--info)}
.ag-bars{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:4px}.ag-bars i{height:8px;border-radius:3px;background:var(--track);overflow:hidden}.ag-bars i b{display:block;height:100%;background:var(--s1)}.ag-bars i.empty{background:transparent;border:1px dashed var(--line2)}
.ag-preview{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.5px;background-color:var(--track);border:1px solid var(--line);border-radius:8px;padding:8px 10px;max-height:220px;overflow:auto;margin:0}
.ag-lane{display:grid;grid-template-columns:30px minmax(0,1fr) 62px;gap:8px;align-items:center;width:100%;border:0;background:transparent;color:inherit;font:inherit;padding:2px 0;cursor:pointer;text-align:left}
.ag-track{position:relative;display:block;height:30px;background-image:linear-gradient(to right,var(--line) 1px,transparent 1px);background-size:25% 100%;border-right:1px solid var(--line)}
.ag-track i{position:absolute;top:1px;bottom:1px;min-width:6px;border-radius:6px;background:#38bdf8}.ag-lane.running .ag-track i{background:#10b981}.ag-lane.error .ag-track i{background:#f87171}.ag-lane.interrupted .ag-track i{background:#f59e0b}
.ag-track span{position:absolute;top:0;line-height:30px;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 8px}.ag-track span.in{color:#06202c;font-weight:600}
.ag-lane .dur{font-size:11px;text-align:right;color:var(--muted)}.ag-axis{display:flex;justify-content:space-between;margin:2px 70px 0 38px;font-size:11px;color:var(--faint)}
#tab-agents td.task{white-space:normal;min-width:240px;overflow-wrap:anywhere}#tab-agents tbody tr.open-row{cursor:pointer}#tab-agents td.more-cell{white-space:normal;background:var(--track)}#tab-agents td .ag-row{flex-wrap:nowrap}#tab-agents td.task .ag-row{flex-wrap:wrap}
#ag-inspect{margin:0 0 0 auto;height:100vh;max-height:100vh;width:min(640px,96vw);border-radius:12px 0 0 12px}#ag-inspect .dlg-body{max-height:calc(100vh - 70px);overflow:auto;display:flex;flex-direction:column;gap:10px}#ag-inspect .dlg-body>*{flex:none}
.log{border-left:3px solid var(--line2);padding:4px 0 4px 10px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}.log.warn{border-color:#f59e0b}.log.error{border-color:#f87171}
.ag-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
@media (max-width:1100px){.ag-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}@media (max-width:760px){.ag-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.ag-two{grid-template-columns:minmax(0,1fr)}.ag-bar .push{margin-left:0}.ag-lane{grid-template-columns:26px minmax(0,1fr) 48px}}`

export const AGENTS_TAB = `<div class="tab stack" id="tab-agents" hidden>
<p class="s-status" id="ag-offline" hidden>Saved copy: run metadata only. Open the board from the band to read redacted logs, check freshness and manage templates.</p>
<p class="s-status" id="ag-status" role="status" hidden></p>
<div class="ag-subtabs" role="tablist" aria-label="Agent views" id="ag-subtabs"></div>
<section class="ag-kpis" id="ag-kpis" aria-label="Agent run figures"></section>
<div class="ag-bar" id="ag-filters"><span class="find"><input type="text" class="search" id="ag-q" placeholder="Search tasks, results, files" aria-label="Search agent runs"></span><select id="ag-project" aria-label="Agent project"></select><select id="ag-session" aria-label="Agent session"></select><select id="ag-agent" aria-label="Agent"></select>
<select id="ag-state" aria-label="Run status"><option value="">All statuses</option><option value="running">Running</option><option value="done">Done</option><option value="error">Error</option><option value="interrupted">Interrupted</option></select>
<select id="ag-days" aria-label="Run date range"><option value="0">Any time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>
<select id="ag-sort" aria-label="Sort"><option value="newest">Newest</option><option value="duration">Duration</option><option value="tokens">Tokens</option><option value="reuse">Reuse score</option><option value="" disabled hidden>By column</option></select>
<label><input type="checkbox" id="ag-idle" checked> Show idle troopers</label><button type="button" class="btn small" id="ag-reset" hidden>Reset</button>
<button type="button" class="btn small push" id="ag-new">+ New Template</button><button type="button" class="btn small" id="ag-refresh">Refresh</button></div>
<div class="ag-work" id="ag-work"><div class="ag-main">
<div class="ag-cards" id="ag-roster"></div>
<section class="card pad" id="ag-suggest" hidden></section>
<section class="card pad" id="ag-lane-card"><div class="card-head"><div><h3>Swimlane</h3><div class="sub" id="ag-lane-sub"></div></div><div class="ag-row"><select id="ag-lane-session" aria-label="Timeline session"></select><div class="seg" id="ag-zoom" role="group" aria-label="Zoom"><button type="button" data-zoom="fit" class="on" title="Positions show when each run happened">Fit</button><button type="button" data-zoom="relative" title="Every run starts at zero, to compare how long they took">Relative</button></div></div></div><div id="ag-lanes"></div></section>
<section class="card" id="ag-table-card"><div class="pad card-head"><h3>Runs</h3><button type="button" class="btn small" id="ag-compare" disabled>Compare 2 runs</button></div><div class="table-wrap tall" id="ag-runs-box"><table><thead id="ag-head"></thead><tbody id="ag-runs"></tbody></table></div><div id="ag-pager"></div></section>
<section class="card pad" id="ag-cache"></section>
<section class="card pad" id="ag-library"></section>
</div><aside class="card pad stack ag-rail" id="ag-rail" aria-label="Reuse spotlight"></aside></div></div>
<dialog id="ag-inspect" aria-labelledby="ag-inspect-title"><div class="dlg-head"><b id="ag-inspect-title"></b><button type="button" class="btn" id="ag-inspect-close">Close</button></div><div class="dlg-body" id="ag-inspect-body"></div></dialog>`

export const AGENTS = String.raw`(function () {
  var B = window.bandana, h = B.h, byId = B.byId, D = B.data
  var TOKEN = window.BANDANA_API_TOKEN || ''
  var saved = (D.history && D.history.agents) || { runs: [], rollups: [], suggestions: [] }
  var data = { runs: saved.runs, rollups: saved.rollups, suggestions: saved.suggestions, reusable: [] }
  var filters = { q: '', project: '', session: '', agent: '', status: '', days: 0 }
  var picked = [], opened = false, turn = 0, typing, asking = null

  // ---- avatars ----

  function hash(text) { var n = 0; for (var i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) >>> 0; return n }
  function monogram(name) { var p = name.split(/[^A-Za-z0-9]+/).filter(Boolean); return ((p[0] || '?')[0] + ((p[1] || (p[0] || '').slice(1)) || '')[0] || '').toUpperCase() }
  var LINE = { fill: 'none', stroke: '#fff', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
  function path(d) { var a = { d: d }; for (var k in LINE) a[k] = LINE[k]; return ['path', a] }
  var TROOPERS = {
    'trooper-builder': ['#047857', path('M16 4l10 6v12l-10 6-10-6V10z'), path('M20 11a4 4 0 0 0-5 5l-4 4 2 2 4-4a4 4 0 0 0 5-5l-3 3-2-2z')],
    'trooper-reviewer': ['#0369a1', path('M16 4l10 4v7c0 7-4 11-10 13C10 26 6 22 6 15V8z'), path('M10 15c3-5 9-5 12 0-3 5-9 5-12 0z'), ['circle', { cx: 16, cy: 15, r: 1.8, fill: '#fff' }]],
    'trooper-scout': ['#92400e', ['circle', { cx: 16, cy: 16, r: 11, fill: 'none', stroke: '#fff', 'stroke-width': 2 }], path('M16 16l6-6'), path('M16 9a7 7 0 1 0 7 7'), ['circle', { cx: 16, cy: 16, r: 2, fill: '#fff' }]]
  }
  var EMBLEMS = ['M16 3l13 13-13 13L3 16z', 'M16 3l11 6.5v13L16 29 5 22.5v-13z', 'M16 3l13 23H3z', 'M6 6h20v20H6z']
  function drawing(name) {
    var known = TROOPERS[name]
    if (known) return [['circle', { cx: 16, cy: 16, r: 16, fill: known[0] }]].concat(known.slice(1))
    var n = hash(name), hue = n % 360
    return [['circle', { cx: 16, cy: 16, r: 16, fill: 'hsl(' + hue + ' 62% 28%)' }],
      ['path', { d: EMBLEMS[(n >>> 9) % EMBLEMS.length], fill: 'hsl(' + ((hue + 40) % 360) + ' 70% 42%)' }],
      ['text', { x: 16, y: 20, 'text-anchor': 'middle', fill: '#fff', 'font-size': 11, 'font-weight': 700 }, monogram(name)]]
  }
  function label(r) { return r.agentName + ' \u00b7 ' + r.status + (r.durationMs === null ? '' : ' \u00b7 ' + B.time(r.durationMs)) }
  function avatar(r, size) {
    var box = h('span', 'av ' + r.status); box.setAttribute('data-tip', label(r))
    if (size) box.style.setProperty('--av', size + 'px')
    B.tree(['svg', { viewBox: '0 0 32 32', role: 'img', 'aria-label': label(r) }].concat(drawing(r.agentName)), box)
    return box
  }
  // The overlapping cluster on a session: its own button, so it is never nested inside another.
  function stack(agents, sessionId) {
    if (!agents || !agents.length) return null
    var b = h('button', 'stack-av'); b.type = 'button'; b.setAttribute('data-tip', agents.map(label).join('\n'))
    b.setAttribute('aria-label', B.plural(agents.length, 'agent run') + ': open in Agents')
    agents.slice(0, 5).forEach(function (r) { b.append(avatar(r)) })
    if (agents.length > 5) b.append(h('span', 'plus', '+' + (agents.length - 5)))
    b.addEventListener('click', function (e) { e.stopPropagation(); show({ session: sessionId }) })
    return b
  }
  B.avatar = avatar; B.agentStack = stack
  // For the Sessions tab: the cached result of one run, or with 'fresh' its rerun prompt.
  B.reuseRun = function (runId, mode) { drawer(runId, mode) }

  // ---- state ----

  var VIEWS = [['roster', 'Roster'], ['runs', 'Runs'], ['cache', 'Reuse Cache'], ['library', 'Templates']]
  var view = 'roster', sort = { key: 'newest', dir: -1, base: 'newest' }, showIdle = true, selected = '', expanded = '', zoom = 'fit', laneSession = ''
  var panel = 0, rail = 0, summaries = {}
  data.definitions = saved.definitions || []

  // ---- data ----

  function api(url, method, body, signal) {
    var options = { method: method || 'GET', headers: {}, signal: signal }
    if (method && method !== 'GET') options.headers['x-bandana-token'] = TOKEN
    if (body) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(body) }
    return fetch(url, options).then(function (r) { return r.json() }).catch(function () { return { ok: false, error: 'The board server has stopped. Open it again from Dashboard in the band.' } })
  }
  function runUrl(id, action) { return '/api/agents/runs/' + encodeURIComponent(id) + (action ? '/' + action : '') }
  function say(text, bad) { var s = byId('ag-status'); s.textContent = text || ''; s.className = 's-status' + (bad ? ' down' : ''); s.hidden = !text }
  function load() {
    if (!TOKEN) return Promise.resolve(draw())
    var mine = ++turn
    var query = ['q', 'project', 'session', 'status', 'days'].filter(function (k) { return filters[k] }).map(function (k) { return k + '=' + encodeURIComponent(filters[k]) }).join('&')
    if (asking) asking.abort()
    asking = new AbortController()
    return api('/api/agents' + (query ? '?' + query : ''), 'GET', null, asking.signal).then(function (r) {
      if (mine !== turn) return
      if (!r.ok) return say(r.error, true)
      data = r; summaries = {}; draw()
    })
  }
  var SCORE = { reuse: 3, delta: 2, rerun: 1 }
  function standing(r) { return (r.freshness && r.freshness.decision) || '' }
  function total(r) { return r.tokens ? r.tokens.total : 0 }
  var ORDER = {
    newest: function (a, b) { return b.startedAt - a.startedAt },
    duration: function (a, b) { return (b.durationMs || 0) - (a.durationMs || 0) },
    tokens: function (a, b) { return total(b) - total(a) },
    reuse: function (a, b) { return (SCORE[standing(b)] || 0) - (SCORE[standing(a)] || 0) || b.startedAt - a.startedAt }
  }
  // What each heading of the runs table sorts by. The list above the table offers four of the same.
  var BY = {
    agent: function (r) { return r.agentName }, status: function (r) { return r.status }, model: function (r) { return r.model || null }, newest: function (r) { return r.startedAt },
    duration: function (r) { return r.durationMs }, tokens: function (r) { return r.tokens ? r.tokens.total : null }, reuse: function (r) { return SCORE[standing(r)] || 0 }
  }
  // A saved copy has no server: the filters it can apply are applied here.
  function visible() {
    var q = filters.q.toLowerCase(), since = filters.days ? Date.now() - filters.days * 86400000 : 0
    return data.runs.filter(function (r) {
      if (filters.agent && r.agentType !== filters.agent) return false
      if (TOKEN) return true
      return (!filters.project || r.project === filters.project) && (!filters.session || r.sessionId.indexOf(filters.session) === 0) &&
        (!filters.status || r.status === filters.status) && r.startedAt >= since &&
        (!q || [r.agentName, r.scopeKey].concat(r.filesRead, r.filesEdited).join(' ').toLowerCase().indexOf(q) >= 0)
    }).sort(function (a, b) { return B.compare(BY[sort.key](a), BY[sort.key](b), sort.dir) || b.startedAt - a.startedAt })
  }
  // The result worth reusing: the freshest finished run, not merely the newest, which may have failed.
  function best(list) { return list.filter(function (r) { return r.status === 'done' }).sort(ORDER.reuse)[0] }
  function byRun(id) { return data.runs.filter(function (r) { return r.runId === id })[0] }
  function definition(type) { return (data.definitions || []).filter(function (d) { return d.agentType === type })[0] }

  // ---- small pieces ----

  function el(parent, tag, cls, text) { var e = h(tag, cls, text); parent.append(e); return e }
  function button(parent, text, act, cls, title) {
    var b = el(parent, 'button', 'btn small' + (cls ? ' ' + cls : ''), text); b.type = 'button'; if (title) b.title = title
    b.addEventListener('click', function (e) { e.stopPropagation(); act(b) }); return b
  }
  function fact(parent, name, value) { var row = el(parent, 'div', 'fact'); el(row, 'span', '', name); el(row, 'span', '', value) }
  function options(id, values, first, now, text) {
    var s = byId(id); s.textContent = ''
    if (first) el(s, 'option', '', first).value = ''
    values.forEach(function (v) { var o = el(s, 'option', '', text ? text(v) : v); o.value = v })
    s.value = values.indexOf(now) >= 0 ? now : first ? '' : values[0] || ''
  }
  function when(ts) { if (!ts) return 'time not recorded'; var d = new Date(ts); return B.dayKey(ts) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }
  function ago(ts) { return ts ? B.time(Math.max(0, Date.now() - ts)) + ' ago' : 'time not recorded' }
  function percent(v) { return v === null ? '\u2013' : Math.round(v * 100) + '%' }
  function ms(v) { return v === null || v === undefined ? 'not recorded' : B.time(v) }
  function tokens(r) { return r.tokens ? B.tok(r.tokens.total) : 'not recorded' }
  function model(name) { return name ? B.modelName(name) : 'not recorded' }
  var PROOF = 'Fresh means the files this run covered, its agent rules and (for a review) HEAD are unchanged.'
  function badgeFor(parent, r) {
    var f = r.freshness, d = standing(r)
    var look = { reuse: ['ok', 'Fresh'], delta: ['info', 'Delta (' + (f && f.changedCount) + ')'], rerun: ['warn', 'Stale'], error: ['bad', 'Error'], running: ['', 'Running'], superseded: ['', 'Older'] }[d] || ['', '\u2013']
    var p = el(parent, 'span', 'pill' + (look[0] ? ' ' + look[0] : ''), look[1])
    p.title = f ? f.reason + '. ' + PROOF : 'Freshness is checked only on the served page.'
    return p
  }
  function copy(text, done, b) { B.copy(b, text, done) }

  // ---- sub-tabs, figures ----

  function cacheRuns(runs) { return runs.filter(function (r) { return ['reuse', 'delta', 'rerun'].indexOf(standing(r)) >= 0 }) }
  function subtabs(runs) {
    var box = byId('ag-subtabs'); box.textContent = ''
    var counts = { roster: new Set(runs.map(function (r) { return r.agentType }).concat((data.definitions || []).map(function (d) { return d.agentType }))).size, runs: runs.length,
      cache: cacheRuns(runs).filter(function (r) { return standing(r) !== 'rerun' }).length, library: data.reusable.length }
    VIEWS.forEach(function (v) {
      var b = el(box, 'button', '', v[1]); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(view === v[0])); b.setAttribute('data-view', v[0])
      el(b, 'em', '', TOKEN || v[0] === 'roster' || v[0] === 'runs' ? String(counts[v[0]]) : '\u2013')
      b.addEventListener('click', function () { view = v[0]; draw() })
    })
  }

  var MARKS = {
    total: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 5v5l4 2', active: 'M3 12h4l3 8 4-16 3 8h4', success: 'M20 6L9 17l-5-5', duration: 'M12 8v5l3 2M9 2h6M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
    tokens: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5', reuse: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5'
  }
  function kpi(box, tone, mark, label_, value, note, series) {
    var card = el(box, 'div', 'ag-kpi ' + tone)
    B.tree(['svg', { viewBox: '0 0 24 24', 'class': 'mark-bg', 'aria-hidden': 'true' }, ['path', { d: MARKS[mark], 'stroke-width': 2 }]], card)
    el(card, 'span', 'l', label_); el(card, 'span', 'v', value); el(card, 'span', 'n', note).title = note
    if (series.length > 1) {
      var max = Math.max.apply(null, series.concat([1]))
      var points = series.map(function (v, i) { return (i / (series.length - 1) * 100).toFixed(1) + ',' + (19 - v / max * 18).toFixed(1) }).join(' ')
      B.tree(['svg', { viewBox: '0 0 100 20', preserveAspectRatio: 'none', 'class': 'spark', 'aria-hidden': 'true' }, ['polyline', { points: points, 'vector-effect': 'non-scaling-stroke' }]], card)
    }
  }
  function perDay(runs) {
    var days = []
    for (var i = 13; i >= 0; i--) { var key = B.dayKey(Date.now() - i * 86400000); days.push(runs.filter(function (r) { return B.dayKey(r.startedAt) === key }).length) }
    return days
  }
  function kpis(runs) {
    var box = byId('ag-kpis'); box.textContent = ''
    var oldest = runs.slice().sort(ORDER.newest).slice(0, 16).reverse()
    var active = runs.filter(function (r) { return r.status === 'running' }), ended = runs.filter(function (r) { return r.status !== 'running' })
    var good = ended.filter(function (r) { return r.status === 'done' }).length, rate = ended.length ? good / ended.length : null
    var times = ended.filter(function (r) { return r.durationMs !== null }).map(function (r) { return r.durationMs }).sort(function (a, b) { return a - b })
    var today = runs.filter(function (r) { return B.dayKey(r.startedAt) === B.dayKey(Date.now()) }).length
    var hits = runs.reduce(function (n, r) { return n + (r.reuseCount || 0) }, 0), saved_ = runs.reduce(function (n, r) { return n + (r.tokensSavedEst || 0) }, 0)
    var counted = runs.filter(function (r) { return r.tokens })
    var fresh = runs.filter(function (r) { return standing(r) === 'reuse' }).length
    kpi(box, 'k-slate', 'total', 'Total runs', String(runs.length), today + ' today \u00b7 ' + B.plural(hits, 'cached hit'), perDay(runs))
    kpi(box, active.length ? 'k-good' : 'k-idle', 'active', 'Active now', String(active.length), active.length ? active.map(function (r) { return r.agentName }).join(', ') + ' running' : 'nothing running', [])
    kpi(box, rate === null ? 'k-idle' : rate >= .9 ? 'k-good' : rate >= .7 ? 'k-mid' : 'k-low', 'success', 'Success rate', percent(rate), good + '/' + ended.length + ' ok', oldest.map(function (r) { return r.status === 'done' ? 1 : 0 }))
    kpi(box, 'k-indigo', 'duration', 'Avg duration', times.length ? B.time(times.reduce(function (a, b) { return a + b }, 0) / times.length) : '\u2013',
      'P90 ' + (times.length ? B.time(times[Math.min(times.length - 1, Math.ceil(times.length * .9) - 1)]) : '\u2013'), oldest.map(function (r) { return r.durationMs || 0 }))
    kpi(box, 'k-teal', 'tokens', 'Tokens used', counted.length ? B.tok(counted.reduce(function (n, r) { return n + total(r) }, 0)) : '\u2013',
      saved_ ? 'est. ' + B.tok(saved_) + ' avoided by reuse' : 'no reuse counted yet', oldest.map(total))
    kpi(box, 'k-amber', 'reuse', 'Reusable and templates', TOKEN ? String(fresh + data.reusable.length) : '\u2013', TOKEN ? fresh + ' fresh \u00b7 ' + data.reusable.length + ' saved' : 'served page only', oldest.map(function (r) { return r.reuseCount || 0 }))
  }

  // ---- roster ----

  var ROLES = { 'trooper-reviewer': 'Read-only / Review', 'trooper-scout': 'Read-only / Search', 'trooper-builder': 'Edits / Build' }
  function role(type, name) {
    if (ROLES[name]) return 'Bandana Trooper \u00b7 ' + ROLES[name]
    if (/guide/i.test(name)) return 'Built-in Guide \u00b7 Subagent'
    var from = type.indexOf(':') > 0 ? type.slice(0, type.indexOf(':')) : ''
    return from ? from + ' plugin \u00b7 Subagent' : /^(general-purpose|Explore|Plan|claude)$/.test(type) ? 'Built-in \u00b7 Subagent' : 'Subagent'
  }
  function agents(runs) {
    var groups = [], by = {}
    runs.forEach(function (r) {
      if (!by[r.agentType]) groups.push(by[r.agentType] = { type: r.agentType, name: r.agentName, runs: [] })
      by[r.agentType].runs.push(r)
    })
    // Installed troopers with nothing to show still get a card, unless a filter could never match them.
    if (showIdle && !filters.q && !filters.status) (data.definitions || []).forEach(function (d) {
      if (!by[d.agentType] && (!filters.agent || filters.agent === d.agentType)) groups.push({ type: d.agentType, name: d.name, runs: [] })
    })
    return groups
  }
  function dispatchText(d) { return 'Use the ' + d.agentType + ' agent for this task: <describe it>.\nReturn only a compact report. It does the work itself and does not start another subagent.' }
  function select(type) { selected = type; roster(visible()); spotlight(visible()) }
  function cached(type) { view = 'cache'; filters.agent = type; byId('ag-agent').value = type; draw() }

  function card(box, a) {
    var newest = a.runs.slice().sort(ORDER.newest), last = newest[0], d = definition(a.type), good_ = best(a.runs)
    var c = el(box, 'section', 'card pad ag-card' + (last ? '' : ' idle') + (selected === a.type ? ' on' : ''))
    c.tabIndex = 0; c.setAttribute('aria-label', a.name); c.setAttribute('data-agent', a.type)
    c.addEventListener('click', function () { select(a.type) })
    c.addEventListener('keydown', function (e) { if (e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(a.type) } })
    var head = el(c, 'header')
    head.append(avatar({ agentName: a.name, status: !last ? 'idle' : last.status, durationMs: null }, 44))
    var who = el(head, 'div'); el(who, 'b', '', a.name); el(who, 'div', 'sub', role(a.type, a.name))
    var mine = d ? d.model : last && last.model
    if (mine) el(head, 'span', 'pill', d ? mine : B.modelName(mine)).title = d ? 'Model set in the agent definition' : 'Model of the latest run'
    if (!last) {
      el(c, 'div', 'sub', 'Ready \u00b7 0 runs')
      var none = el(c, 'footer')
      button(none, 'Reuse', function () {}, '', 'Nothing cached yet').disabled = true
      button(none, 'Check cache', function () { cached(a.type) })
      button(none, 'Copy dispatch', function (b) { copy(dispatchText(d), 'Dispatch text copied.', b) })
      return c
    }
    var ended = a.runs.filter(function (r) { return r.status !== 'running' }), good = ended.filter(function (r) { return r.status === 'done' }).length
    var tags = el(c, 'div', 'ag-row')
    el(tags, 'span', 'pill', B.plural(a.runs.length, 'run'))
    el(tags, 'span', 'pill' + (!ended.length ? '' : good / ended.length >= .9 ? ' ok' : ' warn'), percent(ended.length ? good / ended.length : null) + ' success')
    badgeFor(tags, last)
    var recent = newest.slice(0, 8).reverse(), longest = Math.max.apply(null, recent.map(function (r) { return r.durationMs || 0 }).concat([1]))
    var bars = el(c, 'div', 'ag-bars'); bars.setAttribute('role', 'img'); bars.setAttribute('aria-label', 'Duration of the last ' + recent.length + ' runs')
    recent.forEach(function (r) { var slot = el(bars, 'i'); slot.title = ms(r.durationMs) + ' \u00b7 ' + tokens(r) + ' tokens \u00b7 ' + r.status; el(slot, 'b').style.width = Math.max(8, (r.durationMs || 0) / longest * 100) + '%' })
    for (var i = recent.length; i < 8; i++) el(bars, 'i', 'empty')
    var times = ended.filter(function (r) { return r.durationMs !== null }).map(function (r) { return r.durationMs })
    el(c, 'div', 'sub', ago(last.startedAt) + ' \u00b7 avg ' + (times.length ? B.time(times.reduce(function (x, y) { return x + y }, 0) / times.length) : 'not recorded') + ' \u00b7 last ' + (last.tokens ? tokens(last) + ' tok' : 'run has no token record'))
    el(c, 'div', 'sub', last.scopeKey)
    if (good_ && good_ !== last) { var other = el(c, 'div', 'ag-row'); el(other, 'span', 'sub', 'Reusable: ' + good_.scopeKey); badgeFor(other, good_) }
    if (total(last) > 300000) el(c, 'div', 'pill warn', B.tok(total(last)) + ' tok \u00b7 High: reuse recommended')
    if (last.tierHint) el(c, 'div', 'pill warn', last.tierHint)
    var foot = el(c, 'footer'), usable = good_ && (standing(good_) === 'reuse' || standing(good_) === 'delta')
    button(foot, 'Inspect', function () { inspect(last.runId) })
    if (!TOKEN) return c
    button(foot, 'Reuse', function () { drawer(good_.runId) }, usable ? 'primary' : '', good_ ? 'Open the cached result' : 'No finished run to reuse').disabled = !good_
    button(foot, 'Re-run', function () { drawer(last.runId, 'fresh') }, usable || last.status === 'running' ? '' : 'primary', 'Prepare a prompt to paste')
    return c
  }
  function roster(runs) {
    var box = byId('ag-roster'); box.textContent = ''
    var list = agents(runs)
    if (!list.some(function (a) { return a.type === selected })) selected = list.length ? list[0].type : ''
    B.pagedList(box, 'agents-roster', list, JSON.stringify(filters), function (a) { return card(h('div'), a) })
    if (!list.length) el(box, 'p', 'none', 'No agent run matches. Runs appear after Claude launches a subagent.')
  }

  function suggestions() {
    var box = byId('ag-suggest'); box.textContent = ''; box.hidden = view !== 'roster' || !data.suggestions.length
    if (box.hidden) return
    el(box, 'h3', '', 'Reuse suggestions')
    data.suggestions.slice(0, 3).forEach(function (s) {
      var row = el(box, 'div', 'fact'); el(row, 'span', '', s.text + (s.repeats ? ' It already ran ' + (s.repeats + 1) + ' times on these files.' : ''))
      if (TOKEN) button(row, 'Open cached result', function () { drawer(s.runId) })
    })
  }

  // ---- spotlight ----

  function summary(runId) {
    if (!summaries[runId]) summaries[runId] = api(runUrl(runId, 'summary'))
    return summaries[runId]
  }
  function spotlight(runs) {
    var box = byId('ag-rail'); box.textContent = ''
    box.hidden = view !== 'roster' || !selected
    byId('ag-work').className = 'ag-work' + (box.hidden ? '' : ' railed')
    if (box.hidden) return
    var mine = runs.filter(function (r) { return r.agentType === selected }).sort(ORDER.newest), last = best(mine) || mine[0], d = definition(selected), turn_ = ++rail
    var head = el(box, 'div', 'ag-row')
    var name = last ? last.agentName : d ? d.name : selected
    head.append(avatar({ agentName: name, status: last ? last.status : 'idle', durationMs: null }, 34))
    var who = el(head, 'div'); el(who, 'b', '', name); el(who, 'div', 'sub', role(selected, name))
    if (!last) {
      if (d) { el(box, 'p', 'sub', d.description); fact(box, 'Model', d.model); fact(box, 'Tools', d.tools || 'all') ; button(box, 'Copy dispatch', function (b) { copy(dispatchText(d), 'Dispatch text copied.', b) }, 'primary') }
      return
    }
    var state = el(box, 'div', 'ag-row'); badgeFor(state, last); el(state, 'span', 'sub', last.freshness ? last.freshness.reason : 'freshness needs the served page')
    fact(box, 'Scope', last.scopeKey)
    fact(box, 'Ran', ago(last.startedAt) + ' \u00b7 ' + ms(last.durationMs))
    fact(box, 'Commit', last.head || 'not recorded')
    if (last.freshness && last.freshness.changedCount) { el(box, 'div', 'sub', 'Changed since'); el(box, 'pre', 'ag-preview', last.freshness.changedFiles.join('\n')) }
    if (TOKEN && last.status !== 'done') button(box, 'Re-run fresh', function () { drawer(last.runId, 'fresh') }, 'primary')
    if (TOKEN && last.status === 'done') {
      el(box, 'div', 'sub', 'Cached result (redacted)')
      var preview = el(box, 'pre', 'ag-preview', 'Loading\u2026')
      summary(last.runId).then(function (out) {
        if (turn_ !== rail) return
        preview.textContent = out.ok ? out.summary.slice(0, 700) || 'No result was recorded.' : out.error
      })
      var actions = el(box, 'div', 'ag-row')
      button(actions, 'Copy cached result', function (b) { summary(last.runId).then(function (out) { if (out.ok && out.summary) { copy(out.summary, 'Cached result copied.', b); count(last.runId, 'copy-' + Date.now()) } else say('No cached result.', true) }) }, standing(last) === 'reuse' ? 'primary' : '')
      button(actions, 'Re-run fresh', function () { drawer(last.runId, 'fresh') })
      if (standing(last) === 'delta') button(actions, 'Re-run delta', function () { drawer(last.runId, 'delta') }, 'primary')
    }
    var files = last.filesRead.concat(last.filesEdited).slice(0, 8)
    if (files.length) { el(box, 'div', 'sub', 'Files it touched'); el(box, 'pre', 'ag-preview', files.join('\n')) }
  }
  function count(runId, key) { return api(runUrl(runId, 'mark-reused'), 'POST', { key: key }).then(function (r) { if (!r.ok) return say(r.error, true); load() }) }

  // ---- swimlane ----

  function lanes(runs) {
    var box = byId('ag-lanes'); box.textContent = ''
    var sessions = []
    runs.slice().sort(ORDER.newest).forEach(function (r) { if (sessions.indexOf(r.sessionId) < 0) sessions.push(r.sessionId) })
    var latest = sessions[0] || ''
    if (filters.session) laneSession = filters.session
    var session = sessions.filter(function (s) { return laneSession && s.indexOf(laneSession) === 0 })[0] || latest
    options('ag-lane-session', sessions, '', session, function (s) { return (s === latest ? 'Latest: ' : '') + s.slice(0, 8) })
    var mine = runs.filter(function (r) { return r.sessionId === session && r.startedAt }).sort(function (a, b) { return a.startedAt - b.startedAt }).slice(-40)
    var sub = byId('ag-lane-sub')
    if (!mine.length) { sub.textContent = ''; return el(box, 'p', 'none', 'No run to plot.') }
    var end = function (r) { return r.endedAt || Date.now() }
    var start = mine[0].startedAt, whole = Math.max(1000, zoom === 'fit' ? Math.max.apply(null, mine.map(end)) - start : Math.max.apply(null, mine.map(function (r) { return end(r) - r.startedAt })))
    var overlapping = mine.some(function (r, i) { return mine.slice(i + 1).some(function (o) { return o.startedAt < end(r) }) })
    sub.textContent = 'Session ' + session.slice(0, 8) + ' \u00b7 ' + B.plural(mine.length, 'run') + (overlapping ? '' : ' \u00b7 No overlapping parallel runs in this session')
    mine.forEach(function (r) {
      var row = el(box, 'button', 'ag-lane ' + r.status); row.type = 'button'
      var title = label(r) + ' \u00b7 ' + (r.label || r.scopeKey) + ' \u00b7 ' + model(r.model) + ' \u00b7 ' + tokens(r) + ' tokens'
      row.title = title; row.setAttribute('aria-label', title)
      row.append(avatar(r, 28))
      var track = el(row, 'span', 'ag-track')
      var left = zoom === 'fit' ? (r.startedAt - start) / whole * 100 : 0, width = Math.min(100 - left, (end(r) - r.startedAt) / whole * 100)
      var bar = el(track, 'i'); bar.style.left = Math.min(left, 99) + '%'; bar.style.width = width + '%'
      var text = el(track, 'span', '', r.agentName + (r.label ? ': ' + r.label : '') + ' \u00b7 ' + model(r.model) + ' \u00b7 ' + tokens(r) + ' tok')
      // Inside a long bar, else beside it on whichever side has the room.
      if (width >= 45) { text.className = 'in'; text.style.left = left + '%'; text.style.maxWidth = width + '%' }
      else if (left + width <= 55) { text.style.left = left + width + '%'; text.style.maxWidth = 100 - left - width + '%' }
      else { text.style.right = 100 - left + '%'; text.style.maxWidth = left + '%' }
      el(row, 'span', 'dur num', ms(r.durationMs))
      row.addEventListener('click', function () { inspect(r.runId) })
    })
    var axis = el(box, 'div', 'ag-axis num')
    ;[0, .25, .5, .75, 1].forEach(function (p) { el(axis, 'span', '', p ? B.time(whole * p) : '0s') })
  }

  // ---- runs table ----

  // One order for the headings and the list above: the list shows the ones it knows, largest or newest first.
  function sorted() { byId('ag-sort').value = sort.dir < 0 && ORDER[sort.key] ? sort.key : ''; draw() }

  function table(runs) {
    var head = byId('ag-head'), body = byId('ag-runs'); head.textContent = ''; body.textContent = ''
    var comparing = TOKEN && runs.length >= 2, columns = (comparing ? ['Compare'] : []).concat(['Agent and task / scope', 'Reuse status', 'Status', 'Duration', 'Tokens', 'Model', 'When', 'Actions'])
    var hr = el(head, 'tr'), keys = { 'Agent and task / scope': 'agent', 'Reuse status': 'reuse', Status: 'status', Duration: 'duration', Tokens: 'tokens', Model: 'model', When: 'newest' }
    columns.forEach(function (c) {
      var th = el(hr, 'th', c === 'Duration' || c === 'Tokens' ? 'r' : '', c)
      if (keys[c]) B.sortHead(th, keys[c], sort, sorted, ['reuse', 'duration', 'tokens', 'newest'].indexOf(keys[c]) >= 0)
    })
    var pager = B.createPaginator('runs'), foot = byId('ag-pager'); foot.textContent = ''
    pager.slice(runs, JSON.stringify([filters, sort.key, sort.dir])).forEach(function (r) {
      var tr = el(body, 'tr', 'open-row'); tr.tabIndex = 0; tr.setAttribute('aria-expanded', String(expanded === r.runId))
      var toggle = function () { expanded = expanded === r.runId ? '' : r.runId; table(visible()) }
      tr.addEventListener('click', toggle)
      tr.addEventListener('keydown', function (e) { if (e.target === tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle() } })
      if (comparing) {
        var cell = el(tr, 'td'), check = el(cell, 'input'); check.type = 'checkbox'; check.checked = picked.indexOf(r.runId) >= 0
        check.setAttribute('aria-label', 'Compare ' + label(r))
        cell.addEventListener('click', function (e) { e.stopPropagation() })
        check.addEventListener('change', function () {
          picked = picked.filter(function (id) { return id !== r.runId })
          if (check.checked) picked = picked.concat([r.runId]).slice(-2)
          table(visible())
        })
      }
      var name = el(tr, 'td', 'task'), row = el(name, 'div', 'ag-row'); row.append(avatar(r)); el(row, 'b', '', r.agentName); el(row, 'span', 'pill', r.scopeKey)
      el(name, 'div', 'sub', (r.label ? r.label + ' \u00b7 ' : '') + r.project)
      badgeFor(el(tr, 'td'), r)
      el(el(tr, 'td'), 'span', 'pill' + (r.status === 'done' ? ' ok' : r.status === 'error' ? ' bad' : r.status === 'interrupted' ? ' warn' : ''), r.status)
      el(tr, 'td', 'r num', ms(r.durationMs)); el(tr, 'td', 'r num', tokens(r)); el(tr, 'td', '', model(r.model)); el(tr, 'td', 'num', when(r.startedAt))
      var acts = el(el(tr, 'td'), 'div', 'ag-row')
      button(acts, 'View', function () { inspect(r.runId) })
      if (TOKEN) {
        button(acts, 'Reuse', function () { drawer(r.runId) }, standing(r) === 'reuse' ? 'primary' : '', r.status === 'done' ? '' : 'Nothing to reuse: it did not finish cleanly').disabled = r.status !== 'done'
        button(acts, 'Re-run', function () { drawer(r.runId, 'fresh') })
        if (r.status === 'done') button(acts, 'Save', function () { save(r) })
      }
      if (expanded === r.runId) more(body, r, columns.length)
    })
    if (!runs.length) { var td = el(el(body, 'tr'), 'td', 'empty', 'No run matches these filters.'); td.colSpan = columns.length }
    var bar = B.renderPaginationBar(pager, function () { table(visible()) }, byId('ag-runs-box')); if (bar) foot.append(bar)
    var two = picked.map(byRun).filter(Boolean), compareButton = byId('ag-compare')
    compareButton.hidden = !TOKEN
    compareButton.disabled = !(runs.length >= 2 && two.length === 2 && two[0].agentType === two[1].agentType)
    compareButton.title = runs.length < 2 ? 'Need 2+ runs to compare' : 'Tick two runs of the same agent'
  }
  function more(body, r, span) {
    var td = el(el(body, 'tr'), 'td', 'more-cell'); td.colSpan = span
    fact(td, 'Commit', r.head || 'not recorded')
    fact(td, 'Files', r.filesRead.concat(r.filesEdited).join(', ') || 'none recorded')
    if (!TOKEN) return
    var preview = el(td, 'pre', 'ag-preview', 'Loading\u2026')
    Promise.all([api(runUrl(r.runId)), summary(r.runId)]).then(function (out) {
      preview.textContent = out[1].ok ? out[1].summary.slice(0, 900) || 'No result was recorded.' : out[1].error
      if (!out[0].ok) return
      fact(td, 'Full commit and branch', (out[0].run.head || 'not recorded') + (out[0].run.branch ? ' on ' + out[0].run.branch : ''))
      if (out[0].run.scopeFiles.length) fact(td, 'Fingerprinted', out[0].run.scopeCount + ' files: ' + out[0].run.scopeFiles.slice(0, 20).join(', '))
    })
    var acts = el(td, 'div', 'ag-row')
    if (r.status === 'done') button(acts, 'Reuse', function () { drawer(r.runId) }, 'primary')
    button(acts, 'Re-run', function () { drawer(r.runId, 'fresh') })
  }

  // ---- reuse cache ----

  function cache(runs) {
    var box = byId('ag-cache'); box.textContent = ''
    box.append(B.about('Reuse cache', 'The newest result for each agent and scope. ' + PROOF + ' Lookups by a guide agent expire after a day.'))
    if (!TOKEN) return el(box, 'p', 'none', 'Freshness is checked only on the served page. Open the board from the band.')
    var list = cacheRuns(runs).sort(ORDER.reuse)
    if (!list.length) el(box, 'p', 'none', filters.agent ? 'Nothing cached for this agent yet.' : 'Nothing cached yet. A successful run appears here.')
    B.pagedList(box, 'cache', list, JSON.stringify(filters), function (r) {
      var item = h('div', 'cp'); item.append(avatar(r, 30))
      var body = el(item, 'div', 'cp-body'), top = el(body, 'div', 'cp-head')
      el(top, 'b', '', r.scopeKey); badgeFor(top, r); el(top, 'span', 'pill', r.agentName)
      el(body, 'div', 'sub', (r.label ? r.label + ' \u00b7 ' : '') + r.project + ' \u00b7 ' + ago(r.startedAt) + ' \u00b7 ' + (r.head ? 'at ' + r.head : 'no commit') + ' \u00b7 ' + r.freshness.reason)
      el(body, 'div', 'sub', 'reused ' + (r.reuseCount || 0) + ' \u00d7' + (r.tokensSavedEst ? ' \u00b7 est. ' + B.tok(r.tokensSavedEst) + ' tokens saved' : ''))
      var acts = el(body, 'div', 'ag-row')
      button(acts, 'Reuse', function () { drawer(r.runId) }, standing(r) === 'reuse' ? 'primary' : '')
      if (standing(r) === 'delta') button(acts, 'Re-run delta', function () { drawer(r.runId, 'delta') }, 'primary')
      button(acts, 'Re-run', function () { drawer(r.runId, 'fresh') })
      return item
    })
  }

  // ---- templates ----

  function library() {
    var box = byId('ag-library'); box.textContent = ''
    box.append(B.about('Templates', 'Ranked for the project of the latest run in view. Saved in your Bandana config folder.'))
    if (!TOKEN) return el(box, 'p', 'none', 'Templates are managed on the served page.')
    if (!data.reusable.length) return el(box, 'p', 'none', 'Nothing saved yet. Use Save on a successful run, or + New Template.')
    B.pagedList(box, 'templates', data.reusable, filters.project, function (t) {
      var item = h('div', 'cp'), body = el(item, 'div', 'cp-body'), head = el(body, 'div', 'cp-head')
      el(head, 'b', '', t.name); el(head, 'span', 'pill', t.baseAgent); if (t.modelHint) el(head, 'span', 'pill', B.modelName(t.modelHint)); if (t.pinned) el(head, 'span', 'pill ok', 'pinned')
      el(body, 'div', 'sub', 'used ' + t.successCount + ' \u00d7 \u00b7 last ' + (t.lastUsedAt ? when(t.lastUsedAt) : 'never') + ' \u00b7 score ' + t.score)
      var actions = el(body, 'div', 'ag-row')
      button(actions, 'Copy dispatch prompt', function (b) { copy(t.dispatch, 'Dispatch prompt copied.', b) }, 'primary')
      button(actions, 'Mark used', function () { change('PATCH', t.id, { used: true }, 'Counted.') })
      button(actions, 'Edit / Pin', function () { edit(t) })
      var link = el(actions, 'a', 'btn small', 'Export .md draft'); link.href = '/api/agents/reusable/' + t.id + '/export-md'; link.download = ''
      button(actions, 'Delete', function (b) {
        if (b.textContent === 'Delete') { b.textContent = 'Delete this template?'; b.classList.add('danger'); return }
        change('DELETE', t.id, null, 'Template deleted.')
      })
      return item
    })
  }

  // ---- everything ----

  function draw() {
    var projects = TOKEN ? data.projects || [] : Array.from(new Set(data.runs.map(function (r) { return r.project })))
    var sessions = TOKEN ? data.sessions || [] : Array.from(new Set(data.runs.map(function (r) { return r.sessionId })))
    if (filters.session) filters.session = sessions.filter(function (s) { return s.indexOf(filters.session) === 0 })[0] || filters.session
    options('ag-project', projects, 'All projects', filters.project)
    options('ag-session', sessions, 'All sessions', filters.session, function (s) { return s.slice(0, 8) })
    var types = Array.from(new Set(data.runs.map(function (r) { return r.agentType }).concat((data.definitions || []).map(function (d) { return d.agentType }))))
    options('ag-agent', types, 'All agents', filters.agent)
    byId('ag-reset').hidden = !Object.keys(filters).some(function (k) { return filters[k] }) && sort.key === 'newest' && sort.dir < 0
    var runs = visible()
    subtabs(runs); kpis(runs)
    byId('ag-roster').hidden = view !== 'roster'
    byId('ag-lane-card').hidden = view !== 'roster' && view !== 'runs'
    byId('ag-table-card').hidden = view !== 'runs'
    byId('ag-cache').hidden = view !== 'cache'
    byId('ag-library').hidden = view !== 'library'
    suggestions(); roster(runs); lanes(runs); table(runs); cache(runs); library(); spotlight(runs)
    badge(data.runs)
  }
  function badge(runs) {
    var b = byId('agents-badge'); if (!b) return
    var active = runs.filter(function (r) { return r.status === 'running' }).length
    b.textContent = runs.length ? active + '/' + runs.length : ''
    b.title = active + ' active of ' + runs.length + ' runs'
  }

  // ---- slide-over: inspector, compare, reuse drawer, editor ----

  function dialog(title) {
    var d = byId('ag-inspect'), body = byId('ag-inspect-body')
    byId('ag-inspect-title').textContent = title; body.textContent = ''
    if (!d.open) d.showModal()
    return body
  }
  function close() { byId('ag-inspect').close() }
  function entries(r) {
    var out = [['info', 'Task', r.taskPrompt || 'not recorded'], ['info', 'Result', r.resultSummary || 'not recorded']]
    if (r.errorText) out.push(['error', 'Error', r.errorText])
    if (r.status === 'interrupted') out.push(['warn', 'Status', 'Stopped without a recorded finish.'])
    return out
  }
  function facts(r) {
    var out = [['Agent', r.agentType], ['Status', r.status], ['Project', r.project], ['Session', r.sessionId.slice(0, 8)], ['Started', when(r.startedAt)], ['Duration', ms(r.durationMs)],
      ['Model', r.model || 'not recorded'], ['Tokens', r.tokens ? B.tok(r.tokens.total) + ' (input ' + B.tok(r.tokens.input) + ', output ' + B.tok(r.tokens.output) + ', cache read ' + B.tok(r.tokens.cacheRead) + ', cache write ' + B.tok(r.tokens.cacheWrite) + ')' : 'not recorded'],
      ['Cost', r.estCost === null ? 'not recorded' : 'est. ' + B.money(r.estCost) + ' at list price'], ['ReCAP step', r.recapStep || 'none']]
    if (r.toolCalls) out.push(['Tool calls', r.toolCalls.total + ': ' + Object.keys(r.toolCalls.names).map(function (n) { return n + ' \u00d7 ' + r.toolCalls.names[n] }).join(', ')])
    if (r.tierHint) out.push(['Model tier', r.tierHint])
    if (r.supersedesRunId) out.push(['Supersedes run', r.supersedesRunId])
    if (r.reusedFromRunId) out.push(['Delta of run', r.reusedFromRunId])
    return out
  }
  function inspect(runId) {
    var body = dialog('Run log'), mine = ++panel
    if (!TOKEN) {
      var kept = byRun(runId)
      el(body, 'p', 'none', 'Prompts and results are not in this saved copy. Open the board from the band to read the redacted log.')
      if (kept) { fact(body, 'Agent', kept.agentType); fact(body, 'Status', kept.status); fact(body, 'Scope', kept.scopeKey); fact(body, 'Duration', ms(kept.durationMs)) }
      return
    }
    el(body, 'p', 'none', 'Loading\u2026')
    api(runUrl(runId)).then(function (out) {
      if (mine !== panel) return
      body.textContent = ''
      if (!out.ok) return el(body, 'p', 'down', out.error)
      var r = out.run
      byId('ag-inspect-title').textContent = r.agentName + (r.label ? ': ' + r.label : '')
      var actions = el(body, 'div', 'ag-row')
      button(actions, 'Reuse', function () { drawer(r.runId) }, 'primary')
      button(actions, 'Copy redacted log', function () {
        copy(facts(r).map(function (f) { return f[0] + ': ' + f[1] }).concat(entries(r).map(function (e) { return '\n' + e[1] + ':\n' + e[2] })).join('\n'), 'Redacted log copied.')
        close()
      })
      button(actions, 'Open session (checkpoints and diffs)', function () { close(); B.openSession(r.sessionId.slice(0, 8)) })
      if (r.recapStep) button(actions, 'ReCAP plan', function () { close(); B.go('memory') })
      if (r.status === 'done') button(actions, 'Save for reuse', function () { close(); save(r) })
      var seg = el(body, 'div', 'seg'), content = el(body, 'div', 'stack')
      var tabs = [['Summary', summaryTab], ['Prompt & Result', textTab], ['Files & Fingerprint', filesTab], ['Compare', compareTab]]
      var pick = function (i) {
        Array.prototype.forEach.call(seg.children, function (b, n) { b.classList.toggle('on', n === i) })
        content.textContent = ''; tabs[i][1](content, r)
      }
      tabs.forEach(function (t, i) { var b = el(seg, 'button', '', t[0]); b.type = 'button'; b.addEventListener('click', function () { pick(i) }) })
      pick(0)
    })
  }
  function summaryTab(box, r) { facts(r).forEach(function (f) { fact(box, f[0], f[1]) }) }
  function textTab(box, r) {
    var wrap = el(box, 'span', 'find'), find = el(wrap, 'input', 'search'), list = el(box, 'div', 'stack')
    wrap.append(B.clearButton(find)); find.type = 'text'; find.placeholder = 'Search this log'; find.setAttribute('aria-label', 'Search this log')
    var show = function () {
      list.textContent = ''
      var q = find.value.toLowerCase()
      entries(r).filter(function (e) { return (e[1] + ' ' + e[2]).toLowerCase().indexOf(q) >= 0 }).forEach(function (e) { var row = el(list, 'div', 'log ' + e[0]); el(row, 'b', '', e[1] + '\n'); row.append(document.createTextNode(e[2])) })
      if (!list.firstChild) el(list, 'p', 'none', 'Nothing matches.')
    }
    find.addEventListener('input', show); show()
  }
  function filesTab(box, r) {
    fact(box, 'Scope', r.scopeKey); fact(box, 'Commit', (r.head || 'not recorded') + (r.branch ? ' on ' + r.branch : ''))
    ;[['Files read', r.filesRead], ['Files edited', r.filesEdited], ['Fingerprinted files' + (r.scopeCount ? ' (' + r.scopeCount + ')' : ''), r.scopeFiles]].forEach(function (g) {
      el(box, 'div', 'sub', g[0]); el(box, 'pre', 'ag-preview', g[1].join('\n') || 'none')
    })
  }
  function compareTab(box, r) {
    var others = data.runs.filter(function (o) { return o.agentType === r.agentType && o.runId !== r.runId })
    if (!others.length) return el(box, 'p', 'none', 'Need 2+ runs of this agent to compare.')
    var choose = el(box, 'select'), out = el(box, 'div', 'stack'); choose.setAttribute('aria-label', 'Run to compare with')
    others.forEach(function (o) { el(choose, 'option', '', when(o.startedAt) + ' \u00b7 ' + (o.label || o.scopeKey)).value = o.runId })
    var show = function () { sideBySide(out, [r.runId, choose.value]) }
    choose.addEventListener('change', show); show()
  }
  function sideBySide(body, ids) {
    var mine = panel
    Promise.all(ids.map(function (id) { return api(runUrl(id)) })).then(function (out) {
      if (mine !== panel) return
      body.textContent = ''
      if (!out[0].ok || !out[1].ok) return el(body, 'p', 'down', out[0].error || out[1].error)
      var runs = [out[0].run, out[1].run].sort(function (a, b) { return a.startedAt - b.startedAt })
      var files = runs.map(function (r) { return r.filesRead.concat(r.filesEdited) })
      var text = runs.map(function (r) { return r.resultSummary.split('\n').filter(function (l) { return l.trim() }) })
      var two = el(body, 'div', 'ag-two')
      runs.forEach(function (r, i) {
        var col = el(two, 'div'), other = 1 - i
        el(col, 'b', '', (i ? 'Newer' : 'Older') + ' \u00b7 ' + when(r.startedAt))
        ;[['Status', r.status], ['Duration', ms(r.durationMs)], ['Tokens', tokens(r)], ['Model', r.model || 'not recorded']].forEach(function (f) { fact(col, f[0], f[1]) })
        var only = files[i].filter(function (f) { return files[other].indexOf(f) < 0 }), both = files[i].filter(function (f) { return files[other].indexOf(f) >= 0 })
        el(col, 'div', 'sub', 'Files only here'); el(col, 'pre', 'ag-preview', only.join('\n') || 'none')
        el(col, 'div', 'sub', 'Files in both: ' + both.length)
        el(col, 'div', 'sub', 'Summary (highlighted lines differ)')
        text[i].forEach(function (l) { el(col, 'div', 'log' + (text[other].indexOf(l) < 0 ? ' warn' : ''), l) })
      })
    })
  }
  function compare() { var body = dialog('Compare two runs'); panel++; sideBySide(body, picked) }

  // The cached result, where it came from, and the prompts to run it again. Nothing here starts an agent.
  function drawer(runId, mode) {
    var body = dialog('Reuse'), mine = ++panel, key = 'open-' + Date.now() + '-' + mine
    if (!TOKEN) return void el(body, 'p', 'none', 'Open the board from the band to reuse a result.')
    el(body, 'p', 'none', 'Loading\u2026')
    Promise.all([api(runUrl(runId)), api(runUrl(runId, 'summary'))]).then(function (out) {
      if (mine !== panel) return
      body.textContent = ''
      if (!out[0].ok || !out[1].ok) return el(body, 'p', 'down', out[0].error || out[1].error)
      var r = out[0].run, s = out[1], f = s.freshness || {}
      byId('ag-inspect-title').textContent = 'Reuse: ' + r.agentName + ' \u00b7 ' + r.scopeKey
      var state = el(body, 'div', 'ag-row'); badgeFor(state, { freshness: f }); el(state, 'span', 'sub', f.reason || '')
      fact(body, 'From run', r.runId)
      fact(body, 'Commit', r.head || 'not recorded')
      fact(body, 'Age', B.time(s.ageMs))
      fact(body, 'Files fingerprinted', r.scopeCount === null ? 'none recorded' : r.scopeCount + (f.changedCount ? ', ' + f.changedCount + ' changed since' : ', all matching'))
      if (f.changedCount) el(body, 'pre', 'ag-preview', f.changedFiles.join('\n'))
      var actions = el(body, 'div', 'ag-row')
      if (s.summary) {
        button(actions, 'Copy cached summary', function (b) { copy(s.summary, 'Cached summary copied.', b); count(r.runId, key) }, f.decision === 'reuse' ? 'primary' : '')
        button(actions, 'Mark reused', function (b) { b.disabled = true; count(r.runId, key) })
      }
      var again = el(body, 'div', 'ag-row'), prepared = el(body, 'div', 'stack')
      var prepare = function (which) {
        prepared.textContent = ''
        api(runUrl(r.runId, 'prepare-rerun'), 'POST', { mode: which }).then(function (p) {
          if (mine !== panel) return
          if (!p.ok) return el(prepared, 'p', 'down', p.error)
          el(prepared, 'div', 'sub', (p.mode === 'delta' ? 'Delta' : 'Fresh') + ' prompt: paste it into Claude Code.')
          el(prepared, 'pre', 'ag-preview', p.prompt)
          button(prepared, 'Copy prompt', function (b) { copy(p.prompt, 'Prompt copied. Paste it into Claude Code.', b) }, 'primary')
          if (p.command) { el(prepared, 'div', 'sub', 'Or check freshness from a terminal:'); el(prepared, 'pre', 'ag-preview', p.command) }
        })
      }
      var NOTE = 'The browser cannot start an agent in your chat. This prepares the prompt for you to paste.'
      if (f.decision === 'delta') button(again, 'Re-run delta', function () { prepare('delta') }, 'primary', NOTE)
      button(again, 'Re-run', function () { prepare('fresh') }, f.decision === 'reuse' || f.decision === 'delta' ? '' : 'primary', NOTE)
      el(body, 'div', 'sub', NOTE)
      el(body, 'div', 'sub', 'Cached result (redacted)' + (s.truncated ? ', cut: the rest is in the transcript' : ''))
      el(body, 'pre', 'ag-preview', s.summary || 'No result was recorded.').style.maxHeight = 'none'
      if (mode) prepare(mode)
    })
  }

  function change(method, id, input, done) {
    return api('/api/agents/reusable' + (id ? '/' + id : ''), method, input).then(function (r) {
      if (!r.ok) { B.toast(r.error, true); return say(r.error, true) }
      B.toast(done)
      return load().then(function () { say(done) })
    })
  }
  function save(r) { change('POST', '', { runId: r.runId }, 'Saved to templates.') }
  function edit(t) {
    var body = dialog(t ? 'Edit ' + t.name : 'New template'); panel++
    function field(text, control) { var l = el(body, 'label', 'field'); el(l, 'span', 'sub', text); l.append(control); return control }
    var name = field('Name', h('input')), agent = t ? null : field('Agent', h('input')), hint = field('Model hint', h('input')), prompt = field('Prompt template (use {{target}} for what changes each time)', h('textarea')), pin = field('Pinned', h('input'))
    name.type = hint.type = 'text'; name.value = t ? t.name : ''; hint.value = (t && t.modelHint) || ''; prompt.rows = 12; prompt.value = t ? t.promptTemplate : ''; pin.type = 'checkbox'; pin.checked = Boolean(t && t.pinned)
    if (agent) { agent.type = 'text'; agent.value = 'bandana:trooper-scout' }
    button(body, 'Save', function () {
      if (!name.value.trim() || !prompt.value.trim()) return say('A template needs a name and a prompt.', true)
      var input = { name: name.value, modelHint: hint.value, promptTemplate: prompt.value, pinned: pin.checked }
      if (agent) input.baseAgent = agent.value.trim()
      close(); view = 'library'; change(t ? 'PATCH' : 'POST', t ? t.id : '', input, 'Saved.')
    }, 'primary')
  }

  // ---- wiring ----

  function clearFilters() {
    filters = { q: '', project: '', session: '', agent: '', status: '', days: 0 }
    byId('ag-q').value = ''; byId('ag-state').value = ''; byId('ag-days').value = '0'
    sort.key = sort.base; sort.dir = -1; byId('ag-sort').value = sort.key; laneSession = ''
  }
  function show(next) {
    clearFilters()
    Object.assign(filters, next)
    // A session's avatar cluster asks for its runs.
    view = 'runs'
    if (byId('tab-agents').hidden) B.go('agents'); else load()
  }
  function open() {
    byId('ag-offline').hidden = Boolean(TOKEN)
    byId('ag-new').hidden = byId('ag-refresh').hidden = !TOKEN
    // The header's quick links belong to the Sessions tab.
    byId('nav-tabs').hidden = true
    opened = true; if (TOKEN) requestAnimationFrame(function () { if (!byId('tab-agents').hidden) draw() })
    load()
  }
  byId('ag-q').addEventListener('input', function (e) { filters.q = e.target.value; clearTimeout(typing); typing = setTimeout(load, 200) })
  ;[['ag-project', 'project'], ['ag-session', 'session'], ['ag-state', 'status'], ['ag-days', 'days']].forEach(function (f) {
    byId(f[0]).addEventListener('change', function (e) { filters[f[1]] = f[1] === 'days' ? Number(e.target.value) : e.target.value; if (f[1] === 'session') laneSession = ''; load() })
  })
  byId('ag-agent').addEventListener('change', function (e) { filters.agent = e.target.value; draw() })
  byId('ag-sort').addEventListener('change', function (e) { sort.key = e.target.value; sort.dir = -1; draw() })
  byId('ag-idle').addEventListener('change', function (e) { showIdle = e.target.checked; draw() })
  byId('ag-reset').addEventListener('click', function () { clearFilters(); load() })
  byId('ag-new').addEventListener('click', function () { edit(null) })
  byId('ag-refresh').addEventListener('click', function () { var b = byId('ag-refresh'); B.busy(b, true); load().then(function () { B.busy(b, false) }) })
  byId('ag-lane-session').addEventListener('change', function (e) { laneSession = e.target.value; if (filters.session) { filters.session = ''; load() } else lanes(visible()) })
  Array.prototype.forEach.call(byId('ag-zoom').children, function (b) {
    b.addEventListener('click', function () {
      zoom = b.getAttribute('data-zoom')
      Array.prototype.forEach.call(byId('ag-zoom').children, function (o) { o.classList.toggle('on', o === b) })
      lanes(visible())
    })
  })
  byId('ag-compare').addEventListener('click', compare)
  byId('ag-inspect-close').addEventListener('click', close)
  badge(data.runs)
  B.shown.push(function (tab) { if (tab === 'agents') return open(); byId('nav-tabs').hidden = false; turn++; clearTimeout(typing); if (asking) asking.abort() })
  if (!byId('tab-agents').hidden && !opened) open()
})()`
