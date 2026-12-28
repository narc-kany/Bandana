// The board's Sessions tab: the session list, one session's timeline and checkpoints, and the checkpoint
// actions. Runs after the board's script. It is live only on the page the local server served, which carries
// its token; any other copy shows the summaries written into it. Names, prompts and file contents only reach
// the page as text.

export const SESSIONS = String.raw`(function () {
  var B = window.bandana, h = B.h, byId = B.byId, D = B.data
  var TOKEN = window.BANDANA_API_TOKEN || ''
  var OFFLINE = 'Open via the Dashboard button in the band (live server) to create checkpoints, view live diffs, or roll back.'
  var GONE = 'The board server has stopped. Open it again from Dashboard in the band.'
  var cached = D.history || { sessions: [], checkpoints: [] }
  var list = cached.sessions, saved = cached.checkpoints
  var picked = null, detail = null, compare = [], loaded = false, split = false
  // Counts dialogs: a late reply draws only into the dialog that asked for it.
  var turn = 0
  // The task log of the picked session, and what stops its requests when another one is picked.
  var log = null, asking = null
  var filters = { q: '', project: '', days: 0, checkpoints: false, screenshot: false, active: false }
  var KINDS = { start: 'Start', prompt: 'Prompt', checkpoint: 'Checkpoint', rollback: 'Rollback backup', plan: 'Plan', push: 'Step', pop: 'Done', failed: 'Failed', refine: 'Refined', subagent: 'Subagent', loop: 'Loop', waste: 'Waste', marker: 'Marker', risk: 'Risk', conflict: 'Conflict' }
  var view = 'session'

  function el(tag, cls, text) { return h(tag, cls, text) }
  function button(text, cls, act) { var b = el('button', 'btn small' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', act); return b }
  function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.append(arguments[i]); return parent }
  function when(ts) { if (!ts) return 'time not recorded'; var d = new Date(ts); return B.dayKey(ts) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }
  function span(ms) { var m = Math.round(ms / 60000); return m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h ' + m % 60 + 'm' : Math.floor(m / 1440) + 'd ' + Math.floor(m % 1440 / 60) + 'h' }
  function plural(count, noun) { return count + ' ' + (count === 1 ? noun : noun + 's') }

  function api(path, method, body, signal) {
    var options = { method: method || 'GET', headers: {}, signal: signal }
    if (signal || (method && method !== 'GET')) options.headers['x-bandana-token'] = TOKEN
    if (body) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(body) }
    return fetch(path, options).then(function (r) {
      return r.json().then(function (j) { j.status = r.status; return j })
    }).catch(function () { return { status: 0, ok: false, error: GONE, stale: Boolean(signal && signal.aborted) } })
  }
  function failed(r) { return r.status === 202 ? 'Still running. Check back in a moment.' : r.status !== 200 ? (r.error || 'Request failed (' + r.status + ')') : '' }
  // A change runs in a detached worker: after a 202 or a lost connection it may still be going, so its button stays off.
  function unsettled(r) { return r.status === 202 || r.status === 0 }
  function outcome(r) { return r.status === 0 ? 'No answer, so the result is unknown. Open the board again from the band and check before repeating it.' : failed(r) }
  function say(text, bad) { var s = byId('s-status'); s.textContent = text || ''; s.className = 's-status' + (bad ? ' down' : ''); s.hidden = !text }

  // ---- the list ----

  function shown() {
    var q = filters.q.toLowerCase(), since = filters.days ? Date.now() - filters.days * 86400000 : 0
    return list.filter(function (s) {
      return (!filters.project || s.project === filters.project) && s.lastActive >= since &&
        (!filters.checkpoints || s.checkpoints > 0) && (!filters.screenshot || s.screenshots > 0) && (!filters.active || s.active) &&
        (!q || (s.title + ' ' + s.project + ' ' + s.id).toLowerCase().indexOf(q) >= 0)
    })
  }

  function meter(label, value, max, text) {
    var row = el('span', 'meter'), track = el('span', 'track'), fill = el('i')
    fill.style.width = (max ? Math.min(100, value / max * 100) : 0) + '%'
    track.append(fill)
    return add(row, el('span', '', label), track, el('span', 'num', text))
  }

  function renderList() {
    var box = byId('s-list'), rows = shown(); box.textContent = ''
    var most = function (key) { return Math.max.apply(null, rows.map(function (s) { return s[key] }).concat([1])) }
    var turns = most('turns'), cps = most('checkpoints'), loops = most('loops')
    B.pagedList(box, 'sessions', rows, JSON.stringify(filters), function (s) {
      // A container, not a button: the agent avatars are a button of their own inside it.
      var item = el('div', 's-item' + (s.id === picked ? ' on' : '')), main = el('button', 's-main'); main.type = 'button'
      var head = add(el('span', 's-title'), el('b', '', B.plainTitle(s.title)), s.conflicts ? el('span', 'pill warn', 'Conflicts (' + s.conflicts + ')') : null, s.active ? el('span', 'pill ok', 'active') : null)
      add(main, head, el('span', 'sub', s.project + ' · ' + s.shortId + ' · ' + when(s.lastActive)),
        add(el('span', 'meters'), meter('turns', s.turns, turns, String(s.turns)),
        meter('checkpoints', s.checkpoints, cps, String(s.checkpoints)),
        s.steps ? meter('plan steps', s.steps.done, s.steps.total, s.steps.done + '/' + s.steps.total) : null,
        meter('loops caught', s.loops, loops, String(s.loops))))
      main.addEventListener('click', function () { if (view !== 'session') show('session'); pick(s.id) })
      var graph = el('button', 'kg-jump', 'Graph'); graph.type = 'button'; graph.setAttribute('aria-label', 'Knowledge graph of ' + B.plainTitle(s.title))
      graph.addEventListener('click', function () { B.go('kg?session=' + encodeURIComponent(s.id)) })
      add(item, main, add(el('div', 's-foot'), B.agentStack && B.agentStack(s.agents, s.id), graph))
      return item
    })
    if (!rows.length) box.append(B.blank(list.length ? 'No session matches these filters.' : 'No sessions recorded yet.', list.length ? ['Clear filters', clearFilters] : null))
    // How many of the sessions the other filters leave would pass each chip.
    ;[['checkpoints', function (s) { return s.checkpoints > 0 }], ['screenshot', function (s) { return s.screenshots > 0 }], ['active', function (s) { return s.active }]].forEach(function (f) { byId('s-n-' + f[0]).textContent = String(rows.filter(f[1]).length) })
  }

  function clearFilters() {
    ;['s-q', 's-project', 's-days'].forEach(function (id) { var i = byId(id); i.value = id === 's-days' ? '0' : ''; i.dispatchEvent(new Event(id === 's-q' ? 'input' : 'change')) })
    ;['s-has-checkpoints', 's-has-screenshot', 's-has-active'].forEach(function (id) { var i = byId(id); i.checked = false; i.dispatchEvent(new Event('change')) })
  }

  function options() {
    var select = byId('s-project'), now = select.value
    select.textContent = ''
    var all = el('option', '', 'All projects'); all.value = ''; select.append(all)
    Array.from(new Set(list.map(function (s) { return s.project }))).sort().forEach(function (p) { var o = el('option', '', p); o.value = p; select.append(o) })
    select.value = filters.project = list.some(function (s) { return s.project === now }) ? now : ''
  }

  // ---- one session ----

  function summaryOf(id) { return list.filter(function (s) { return s.id === id })[0] }

  function pick(id) {
    if (id !== picked) { compare = []; say('') }
    var moved = id !== picked
    picked = id
    renderList()
    if (moved) gitShow()
    var s = summaryOf(id)
    if (asking) asking.abort()
    if (!TOKEN) {
      log = { id: id, entries: [], reason: 'A saved copy holds no task log: it is read from the transcript on the machine where the session ran. Open the board with Dashboard in the band.' }
      detail = s && Object.assign({}, s, { timeline: null, files: null, saved: saved.filter(function (c) { return c.sessionId === id }) })
      return Promise.resolve(renderDetail())
    }
    // What the list already knows is on screen at once; the rest fills in.
    if (moved || !detail) { log = null; if (s) { detail = Object.assign({}, s, { timeline: null, files: null, saved: saved.filter(function (c) { return c.sessionId === id }) }); renderDetail() } }
    var stop = asking = new AbortController()
    api('/api/sessions/log?id=' + encodeURIComponent(id), 'GET', null, stop.signal).then(function (r) {
      if (r.stale || picked !== id) return
      var problem = failed(r)
      log = problem ? { id: id, entries: [], reason: problem } : r
      var box = byId('s-log'); if (box) renderLog(box)
    })
    return api('/api/sessions?id=' + encodeURIComponent(id), 'GET', null, stop.signal).then(function (r) {
      if (r.stale || picked !== id) return
      var problem = failed(r)
      if (problem) return say(problem, true)
      detail = r; renderDetail()
    })
  }

  // ---- the task log ----

  var LOG_KINDS = { prompt: 'Prompt', reply: 'Reply', agent: 'Subagent', compact: 'Compacted' }
  var LOG_STATUS = { ok: ' ok', failed: ' bad', running: ' warn', interrupted: ' warn' }
  function took(ms) { return ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : span(ms) }
  function spent(e) {
    return [e.durationMs ? took(e.durationMs) : '',
      e.tokens ? '+' + B.tok(e.tokens.fresh) + ' in, +' + B.tok(e.tokens.out) + ' out' + (e.tokens.cached ? ', ' + B.tok(e.tokens.cached) + ' cached' : '') : '',
      e.tokens ? (typeof e.cost === 'number' ? '+' + B.money(e.cost) + ' est.' : 'unpriced') : '',
      e.agentTokens ? 'agent used ' + B.tok(e.agentTokens) + ' tokens' + (typeof e.agentCost === 'number' ? ', ' + B.money(e.agentCost) + ' est.' : '') : ''].filter(Boolean)
  }
  // The colour family of a tool. A call the guard refused is the guard's, whatever tool asked for it.
  function family(e) {
    if (e.status === 'failed' && /^(?:PreToolUse:\S+ hook error: )?bandana guard: /.test(e.output || '')) return 'guard'
    if (e.kind !== 'tool') return e.kind
    return /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(e.tool) ? 'edit' : /^(Read|Grep|Glob|LS|NotebookRead)$/.test(e.tool) ? 'read' : /^(Bash|PowerShell|BashOutput)$/.test(e.tool) ? 'bash' : 'other'
  }
  function logRow(e) {
    var kind = family(e), row = el('div', 'event tl t-' + kind), what = el('div'), top = add(el('div', 'tl-top'), el('span', 'tool', kind === 'guard' ? 'Guard \u00b7 ' + e.tool : LOG_KINDS[e.kind] || e.tool), el('span', 'sub num', when(e.ts)))
    spent(e).forEach(function (part) { top.append(el('span', 'delta', part)) })
    add(what, top, el('div', 'tl-title' + (e.kind === 'tool' ? ' code' : ''), e.title), e.file && e.title.indexOf(e.file) < 0 ? B.copyBadge(e.file, e.file, 'path') : null)
    if (e.input || e.output) {
      var more = add(el('details', 'data'), el('summary', '', 'Details'))
      ;[['Input', e.input], [e.kind === 'reply' ? 'Text' : 'Result', e.output]].forEach(function (p) { if (p[1]) add(more, el('div', 'sub', p[0]), el('pre', 's-log-text', p[1])) })
      what.append(more)
    }
    return add(row, el('span', 'tl-dot'), what, e.status ? add(el('span', 'pill' + (LOG_STATUS[e.status] || '')), el('i'), e.status) : null)
  }
  function renderLog(box) {
    box.textContent = ''
    box.append(el('h3', '', 'Task log'))
    if (!log || log.id !== picked) return box.append(el('p', 'none', 'Reading the transcript…'), B.skeleton(6))
    if (!log.entries.length) return box.append(B.blank(log.reason))
    var sum = log.sum || {}
    box.append(el('div', 'sub', [log.total + (log.total === 1 ? ' entry' : ' entries') + (log.total > log.entries.length ? ', newest ' + log.entries.length + ' shown' : ''), plural(sum.calls || 0, 'tool call'), (sum.failed || 0) + ' failed',
      B.tok(sum.tokensNew || 0) + ' tokens in, ' + B.tok(sum.tokensOut || 0) + ' out, ' + B.tok(sum.tokensCached || 0) + ' cached', typeof sum.cost === 'number' ? B.money(sum.cost) + ' est.' : ''].filter(Boolean).join(' · ') + ' \u00b7 redacted and cut short'))
    B.pagedList(box, 'tasklog', log.entries, picked, logRow)
  }

  function stat(value, label) { return add(el('div'), el('b', 'num', value), el('span', 'sub', label)) }

  function renderDetail() {
    var box = byId('s-detail'); box.textContent = ''
    var d = detail
    if (!d) return box.append(add(el('section', 'card pad'), B.blank('Pick a session to see its checkpoints and timeline.')))
    compare = compare.filter(find)
    var head = el('section', 'card'), top = el('div', 'pad')
    add(top, el('h3', '', B.plainTitle(d.title)), add(el('div', 'sub'), d.project + ' · ', B.copyBadge(d.shortId, d.id, 'session ID'), ' · started ' + when(d.started) + (d.estimated ? ' · figures imported and estimated' : '')), B.agentStack && B.agentStack(d.agents, d.id))
    var waiting = summaryOf(d.id)
    if (TOKEN && waiting && waiting.conflicts) top.append(add(el('div', 'actions'), button('Resolve ' + waiting.conflicts + ' conflicts', 'primary', function () { show('git', true) })))
    var percent = d.steps ? Math.round(d.steps.done / d.steps.total * 100) + '%' : '–'
    add(head, top, add(el('div', 'strip'),
      stat(percent, 'plan steps done'),
      stat(span(d.elapsedMs === undefined ? d.lastActive - d.started : d.elapsedMs), 'elapsed'),
      stat(d.files ? String(d.files.length) : '–', 'files touched'),
      stat(String(d.saved.length), 'checkpoints')))
    box.append(head)
    var logs = el('section', 'card pad'); logs.id = 's-log'; renderLog(logs); box.append(logs)

    var points = el('section', 'card pad')
    add(points, add(el('div', 'card-head'), el('h3', '', 'Checkpoints'),
      compare.length === 2 ? add(el('div', 'actions'), button('Compare the two', 'primary', function () { openCompare(compare[0], compare[1]) })) : null))
    if (!d.saved.length) points.append(B.blank('No checkpoint in this session yet.', TOKEN ? ['Create Checkpoint', openCreate] : null))
    B.pagedList(points, 'checkpoints', d.saved, d.id, card)
    box.append(points)

    if (d.agents && d.agents.length && B.reuseRun && window.BANDANA_API_TOKEN) {
      var runs = el('section', 'card pad')
      add(runs, B.about('Agent runs', 'Reuse opens the cached result; Re-run prepares a prompt to paste.'))
      d.agents.forEach(function (r) {
        var reuse = button('Reuse', 'small', function () { B.reuseRun(r.runId) })
        reuse.disabled = r.status !== 'done'
        add(runs, add(el('div', 'fact'), el('span', '', r.agentName + ' · ' + r.status), add(el('span', 'actions'), reuse, button('Re-run', 'small', function () { B.reuseRun(r.runId, 'fresh') }))))
      })
      box.append(runs)
    }

    if (d.timeline) {
      var line = el('section', 'card pad')
      add(line, B.about('Timeline', d.promptCount > 200 ? 'The newest 200 of ' + d.promptCount + ' prompts, redacted and cut short' : 'Prompts are redacted and cut short'))
      B.pagedList(line, 'timeline', d.timeline, d.id, function (e) {
        var row = el('div', 'event ' + e.kind), what = el('div')
        add(what, el('div', '', e.title), e.detail ? el('div', 'sub', e.detail) : null)
        add(row, el('span', 'sub num', when(e.ts)), el('span', 'pill', KINDS[e.kind] || e.kind), what,
          e.screenshot ? el('span', 'pill ok', 'screenshot') : null)
        return row
      })
      box.append(line)
    }
    if (d.files && d.files.length) {
      var files = el('section', 'card pad')
      add(files, el('h3', '', 'Files touched'))
      B.pagedList(files, 'files', d.files, d.id, function (f) { return add(el('div', 's-file'), B.copyBadge(f, f, 'path')) })
      box.append(files)
    }
  }

  function shotOf(c, cls) { var img = el('img', cls); img.src = '/api/checkpoints/' + c.id + '/screenshot'; img.alt = 'Screen at checkpoint ' + c.shortId; return img }

  function card(c) {
    var box = el('div', 'cp')
    if (TOKEN && c.screenshot) {
      var open = el('button', 'shot-button'); open.type = 'button'; open.append(shotOf(c, 'shot')); open.addEventListener('click', function () { openShot(c) })
      box.append(open)
    }
    var body = el('div', 'cp-body')
    add(body, add(el('div', 'cp-head'), B.copyBadge(c.shortId, c.id, 'checkpoint ID'), el('b', '', c.label || 'no label'),
      el('span', 'pill' + (c.kind === 'manual' ? ' ok' : ' warn'), c.kind === 'manual' ? 'manual' : 'auto'),
      c.pinned ? el('span', 'pill', 'pinned') : null),
      add(el('div', 'sub'), el('span', '', when(c.ts) + ' · ' + c.backend + (c.branch ? ' · ' + c.branch : '') + ' · ' + plural(c.changedCount, 'changed file') + ' '), B.diffStat(c.added, c.deleted),
        c.skipped ? el('span', '', ' · ' + c.skipped + ' left out') : null,
        !c.screenshot && c.screenshotReason ? el('span', '', ' · no screenshot: ' + c.screenshotReason) : null),
      c.note ? el('div', '', c.note) : null)
    if (!TOKEN && c.filesChanged.length) {
      var files = add(el('details', 'data'), el('summary', '', 'Changed files when it was taken'))
      c.filesChanged.forEach(function (f) { files.append(el('div', 's-file', typeof f === 'string' ? f : f.path)) })
      body.append(files)
    }
    if (TOKEN) {
      var mark = el('label', 'check'), check = el('input'); check.type = 'checkbox'; check.checked = compare.indexOf(c.id) >= 0
      check.addEventListener('change', function () {
        compare = compare.filter(function (id) { return id !== c.id })
        if (check.checked) compare = compare.concat([c.id]).slice(-2)
        renderDetail()
      })
      add(mark, check, el('span', '', 'compare'))
      var del = button('Delete', '', function () {
        if (del.textContent === 'Delete') { del.textContent = 'Delete this checkpoint?'; del.classList.add('danger'); return }
        api('/api/checkpoints/' + c.id, 'DELETE').then(function (r) { done(r, 'Checkpoint ' + c.shortId + ' deleted.') })
      })
      add(body, add(el('div', 'actions'),
        button('Diff', '', function () { openDiff(c.id, 'working') }),
        button('Rollback', '', function () { openRollback(c) }),
        button('Download .patch', '', function () { patch(c) }),
        button('Edit', '', function () { openEdit(c) }),
        del, mark))
    }
    box.append(body)
    return box
  }

  // ---- dialogs ----

  function dialog(title, wide) {
    var d = byId('s-dialog'), body = byId('s-dialog-body')
    byId('s-dialog-title').textContent = title
    body.textContent = ''
    turn++
    d.classList.toggle('wide', Boolean(wide))
    if (!d.open) d.showModal()
    return body
  }
  function close() { byId('s-dialog').close() }
  function still(mine) { return mine === turn && byId('s-dialog').open }
  byId('s-dialog-close').addEventListener('click', close)

  function find(id) { return detail.saved.filter(function (c) { return c.id === id })[0] }

  function openShot(c) { dialog('Screen at ' + c.shortId + ' · ' + when(c.ts), true).append(shotOf(c, 'full')) }

  function openCompare(a, b) {
    var older = find(a), newer = find(b)
    if (older.ts > newer.ts) { var swap = older; older = newer; newer = swap }
    var body = dialog('Compare ' + older.shortId + ' and ' + newer.shortId, true), pair = el('div', 'grid2')
    ;[older, newer].forEach(function (c) {
      pair.append(add(el('div'), el('b', '', c.shortId + ' · ' + (c.label || 'no label')), el('div', 'sub', when(c.ts)),
        c.screenshot ? shotOf(c, 'full') : el('p', 'none', 'No screenshot.')))
    })
    add(body, pair, add(el('div', 'actions'), button('Diff these two', 'primary', function () { openDiff(older.id, newer.id) })))
  }

  function diffLines(box, hunks, two) {
    var lines = hunks ? hunks.split('\n') : []
    var cell = function (row, text, cls) { row.append(el('span', cls, text)) }
    var i = 0
    while (i < lines.length) {
      var l = lines[i], kind = l.charAt(0)
      if (kind === '@' || kind === '\\') { box.append(el('div', 'dl hunk', l)); i++; continue }
      if (!two) { box.append(el('div', 'dl' + (kind === '+' ? ' plus' : kind === '-' ? ' minus' : ''), l)); i++; continue }
      var gone = [], came = []
      while (i < lines.length && lines[i].charAt(0) === '-') gone.push(lines[i++].slice(1))
      while (i < lines.length && lines[i].charAt(0) === '+') came.push(lines[i++].slice(1))
      if (!gone.length && !came.length) { var same = el('div', 'dl split'); cell(same, l.slice(1)); cell(same, l.slice(1)); box.append(same); i++; continue }
      for (var n = 0; n < Math.max(gone.length, came.length); n++) {
        var row = el('div', 'dl split')
        cell(row, gone[n] === undefined ? '' : gone[n], gone[n] === undefined ? '' : 'minus')
        cell(row, came[n] === undefined ? '' : came[n], came[n] === undefined ? '' : 'plus')
        box.append(row)
      }
    }
  }

  function openDiff(id, target) {
    var c = find(id), body = dialog('Diff from ' + c.shortId, true), mine = turn
    body.append(el('p', 'none', 'Comparing…'))
    api('/api/checkpoints/' + id + '/diff?target=' + encodeURIComponent(target)).then(function (r) {
      if (!still(mine)) return
      body.textContent = ''
      var against = el('select'); against.setAttribute('aria-label', 'Compare with')
      ;[{ id: 'working', text: 'the files as they are now' }].concat(detail.saved.filter(function (o) { return o.id !== id }).map(function (o) {
        return { id: o.id, text: o.shortId + ' · ' + (o.label || 'no label') }
      })).forEach(function (o) { var option = el('option', '', 'with ' + o.text); option.value = o.id; against.append(option) })
      against.value = target
      against.addEventListener('change', function () { openDiff(id, against.value) })
      var mode = button(split ? 'Unified view' : 'Split view', '', function () { split = !split; openDiff(id, target) })
      add(body, add(el('div', 'actions'), against, mode))
      var problem = failed(r)
      if (problem) return body.append(el('p', 'down', problem))
      if (r.masked) body.append(el('p', 'sub', plural(r.masked, 'line') + ' with secret-shaped values masked.'))
      if (!r.files.length) body.append(el('p', 'none', 'No differences.'))
      r.files.forEach(function (f, index) {
        var file = el('details', 'diff-file'); file.open = index < 5
        file.append(add(el('summary'), el('code', '', f.path), el('span', 'pill', f.status), el('span', 'pill ok', '+' + f.added), el('span', 'pill bad', '-' + f.deleted)))
        if (target === 'working') file.append(add(el('div', 'actions'), restoreButton(c, f)))
        var view = el('div', 'diff')
        if (f.binary) view.append(el('div', 'dl hunk', 'Binary file.'))
        else if (f.tooLarge) view.append(el('div', 'dl hunk', 'Too large to show.'))
        else diffLines(view, f.hunks, split)
        if (f.truncated) view.append(el('div', 'dl hunk', 'Cut short. Download the patch for the rest.'))
        file.append(view); body.append(file)
      })
    })
  }

  function restoreButton(c, f) {
    var label = f.status === 'added' ? 'Remove (not in checkpoint)' : 'Restore this file'
    var b = button(label, '', function () {
      if (b.textContent === label) { b.textContent = 'Confirm: ' + label.toLowerCase(); b.classList.add('danger'); return }
      B.busy(b, true)
      api('/api/checkpoints/' + c.id + '/restore-file', 'POST', { confirm: true, path: f.path }).then(function (r) {
        var problem = failed(r)
        B.busy(b, false, true)
        if (unsettled(r)) return say(outcome(r), true)
        if (problem) { b.disabled = false; b.textContent = label; return say(problem, true) }
        close()
        done(r, f.path + ' restored from ' + c.shortId + '. Undo with backup ' + r.backupShortId + '.')
      })
    })
    return b
  }

  function listing(title, rows) {
    if (!rows.length) return null
    var box = add(el('details', 'data'), el('summary', '', title + ' (' + rows.length + ')'))
    box.open = rows.length <= 20
    rows.forEach(function (r) { box.append(el('div', 's-file', typeof r === 'string' ? r : r.path + (r.reason ? ' · ' + r.reason : ''))) })
    return box
  }

  function openRollback(c) {
    var body = dialog('Roll back to ' + c.shortId), mine = turn
    body.append(el('p', 'none', 'Checking what would change…'))
    api('/api/checkpoints/' + c.id + '/preview').then(function (r) {
      if (!still(mine)) return
      body.textContent = ''
      var problem = failed(r)
      if (problem) return body.append(el('p', 'down', problem))
      add(body, el('p', '', 'The whole project goes back to ' + (c.label || c.shortId) + ', taken ' + when(c.ts) + '.'),
        el('p', 'sub', 'A backup checkpoint of the files as they are now is taken first, so this can be undone.'),
        listing('Files to write', r.write), listing('Files to remove', r.remove), listing('Left as they are', r.kept), listing('Not included', r.skipped))
      if (!r.write.length && !r.remove.length) return body.append(el('p', 'none', 'Nothing differs from this checkpoint.'))
      var go = button('Roll back', 'danger', function () {
        B.busy(go, true); go.textContent = 'Rolling back…'; say('')
        api('/api/checkpoints/' + c.id + '/rollback', 'POST', { confirm: true }).then(function (out) {
          var bad = outcome(out)
          B.busy(go, false, true)
          if (bad) {
            if (unsettled(out)) go.textContent = out.status === 202 ? 'Still running' : 'Result unknown'
            else { go.textContent = 'Roll back'; go.disabled = false }
            return still(mine) ? body.append(el('p', 'down', bad)) : say(bad, true)
          }
          var summary = out.written.length + ' written, ' + out.removed.length + ' removed, ' + out.skipped.length + ' skipped.'
          if (still(mine)) add(dialog('Rolled back to ' + c.shortId), el('p', out.skipped.length ? 'down' : '', summary), el('p', 'sub', 'Backup of the previous files: ' + out.backupShortId + '.'),
            listing('Skipped, not rolled back', out.skipped), listing('Left as they are', out.kept), listing('Written', out.written), listing('Removed', out.removed))
          done(out, 'Rolled back to ' + c.shortId + ': ' + summary)
        })
      })
      body.append(add(el('div', 'actions'), go, button('Cancel', '', close)))
    })
  }

  function field(label, control) { return add(el('label', 'field'), el('span', 'sub', label), control) }
  function textbox(value, max) { var i = el('input'); i.type = 'text'; i.maxLength = max; i.value = value || ''; return i }
  function tickbox(value) { var i = el('input'); i.type = 'checkbox'; i.checked = value; return i }

  function openEdit(c) {
    var body = dialog('Edit ' + c.shortId), label = textbox(c.label, 120), note = textbox(c.note, 2000), pinned = tickbox(c.pinned)
    add(body, field('Label', label), field('Note', note), field('Pinned (never pruned)', pinned), add(el('div', 'actions'), button('Save', 'primary', function () {
      api('/api/checkpoints/' + c.id, 'PATCH', { label: label.value, note: note.value, pinned: pinned.checked }).then(function (r) {
        var problem = failed(r)
        if (problem) return body.append(el('p', 'down', problem))
        close(); done(r, 'Saved.')
      })
    })))
  }

  function openCreate() {
    var live = list.filter(function (s) { return s.live })
    var body = dialog('Create checkpoint')
    if (!live.length) return body.append(el('p', 'none', 'No session has a project folder on record yet. The band records it after a prompt.'))
    var session = el('select')
    live.forEach(function (s) { var o = el('option', '', s.project + ' · ' + s.shortId + ' · ' + B.plainTitle(s.title)); o.value = s.id; session.append(o) })
    if (live.some(function (s) { return s.id === picked })) session.value = picked
    var label = textbox('', 120), note = textbox('', 2000), shot = tickbox(true)
    var mine = turn
    var go = button('Create', 'primary', function () {
      B.busy(go, true); go.textContent = 'Creating…'
      api('/api/checkpoints', 'POST', { sessionId: session.value, label: label.value, note: note.value, screenshot: shot.checked }).then(function (r) {
        var problem = failed(r)
        B.busy(go, false, true)
        if (unsettled(r)) { go.textContent = r.status === 202 ? 'Still running' : 'Result unknown'; return body.append(el('p', 'down', outcome(r))) }
        if (problem) { go.disabled = false; go.textContent = 'Create'; return body.append(el('p', 'down', problem)) }
        if (still(mine)) close()
        picked = session.value; done(r, 'Checkpoint ' + r.shortId + ' created.')
      })
    })
    add(body, field('Session', session), field('Label', label), field('Note', note), field('Include a screenshot of the primary screen', shot), add(el('div', 'actions'), go))
  }

  function patch(c) {
    fetch('/api/checkpoints/' + c.id + '/patch').then(function (r) {
      if (r.status !== 200) return say('No patch: the server answered ' + r.status + '.', true)
      var masked = Number(r.headers.get('x-bandana-masked')) || 0, omitted = Number(r.headers.get('x-bandana-omitted')) || 0
      return r.blob().then(function (blob) {
        if (!blob.size) return say('No differences from ' + c.shortId + ', so there is no patch.')
        B.download(blob, 'bandana-' + c.id + '.patch')
        B.toast('Patch downloaded')
        say('Patch downloaded.' + (masked ? ' ' + plural(masked, 'line') + ' masked, so those hunks will not apply.' : '') + (omitted ? ' ' + plural(omitted, 'binary or large file') + ' left out.' : ''))
      })
    }).catch(function () { say(GONE, true) })
  }

  // ---- the Git view ----

  // The live panel draws itself; any other copy lists what was cached when the panel was last open.
  function gitShow(conflicts) { if (view === 'git' && B.git) B.git(conflicts) }
  function show(next, conflicts) {
    view = next
    byId('s-detail').hidden = view !== 'session'
    byId('g-panel').hidden = view !== 'git'
    ;['session', 'git'].forEach(function (name) {
      var b = byId('s-view-' + name)
      b.className = name === view ? 'on' : ''; b.setAttribute('aria-selected', String(name === view))
    })
    gitShow(conflicts)
  }
  function renderSaved() {
    var box = byId('g-saved'); box.textContent = ''
    B.pipelineSaved(box, cached.pipelines)
    ;(cached.git || []).forEach(function (p, n) {
      var card = el('section', 'card pad')
      add(card, el('h3', '', p.project), el('div', 'sub', 'As seen ' + when(p.at)))
      p.conflicts.forEach(function (c) { card.append(add(el('div', 'fact'), el('span', '', c.operation + ' conflict, ' + c.status), el('span', '', c.files.join(', ')))) })
      B.pagedList(card, 'saved-commits-' + n, p.commits, '', function (c) { return add(el('div', 'fact'), el('span', '', c.short + ' ' + c.subject), el('span', '', c.author + ' · ' + when(c.ts))) })
      box.append(card)
    })
  }
  B.picked = function () { return picked }
  // The list is read again when the panel sees conflicts it does not show, or none where it shows some.
  B.gitConflicts = function (count) { var s = summaryOf(picked); if (s && Boolean(s.conflicts) !== Boolean(count)) refresh() }
  B.sessionDetail = function () { return detail && detail.id === picked ? detail : null }
  B.dialog = dialog
  byId('s-view-session').addEventListener('click', function () { show('session') })
  byId('s-view-git').addEventListener('click', function () { show('git') })

  // ---- loading ----

  function refresh() {
    return api('/api/sessions').then(function (r) {
      var problem = failed(r)
      if (problem) return say(problem, true)
      list = r.sessions; saved = r.checkpoints; cached = r
      options(); renderList()
      if (summaryOf(picked)) return pick(picked)
      if (list.length) return pick(list[0].id)
      detail = null; renderDetail()
    })
  }
  function done(r, message) {
    var problem = outcome(r)
    if (problem) { B.toast(problem, true); return say(problem, true) }
    B.toast(message)
    refresh().then(function () { say(message) })
  }

  function open() {
    if (loaded) return
    loaded = true
    byId('s-create').hidden = !TOKEN
    byId('s-offline').hidden = Boolean(TOKEN)
    byId('s-offline').textContent = OFFLINE
    if (!TOKEN) renderSaved()
    options(); renderList()
    if (TOKEN) refresh()
    else if (list.length) pick(list[0].id)
    else renderDetail()
    if (B.query() === 'view=pipeline') show('git')
  }

  byId('s-create').addEventListener('click', openCreate)
  byId('s-q').addEventListener('input', function (e) { filters.q = e.target.value; renderList() })
  byId('s-project').addEventListener('change', function (e) { filters.project = e.target.value; renderList() })
  byId('s-days').addEventListener('change', function (e) { filters.days = Number(e.target.value); renderList() })
  ;['checkpoints', 'screenshot', 'active'].forEach(function (key) {
    byId('s-has-' + key).addEventListener('change', function (e) { filters[key] = e.target.checked; renderList() })
  })
  // Another tab's chart asks for one session, by the first 8 characters of its id: it is made visible, then opened.
  B.openSession = function (short) {
    var s = list.filter(function (o) { return o.shortId === short })[0]
    B.go('sessions', true)
    if (view !== 'session') show('session')
    if (!s) return say('No saved history for session ' + short + '.', true)
    if (shown().indexOf(s) < 0) {
      filters = { q: '', project: '', days: 0, checkpoints: false, screenshot: false, active: false }
      byId('s-q').value = byId('s-project').value = ''; byId('s-days').value = '0'
      ;['checkpoints', 'screenshot', 'active'].forEach(function (key) { byId('s-has-' + key).checked = false })
    }
    B.createPaginator('sessions').reveal(shown().indexOf(s), JSON.stringify(filters))
    pick(s.id)
    var item = byId('s-list').querySelector('.s-item.on'); if (item) item.scrollIntoView({ block: 'nearest' })
  }
  B.shown.push(function (tab) { if (tab === 'sessions') open() })
  if (!byId('tab-sessions').hidden) open()
})()`
