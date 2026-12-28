// The "Git & Issues" view of the Sessions tab, for the repository of the picked session. The script is added only
// to the page the local server serves, and every request it makes carries the page's token. Repository and host
// text only reaches the page as text.

export const GIT_CSS = `.g-switch{align-self:flex-start}.g-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.g-bar .grow{flex:1;min-width:0;overflow-wrap:anywhere}
.g-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--line);min-width:0;border-radius:4px;transition:background-color var(--ease)}.g-row:hover{background:var(--bg-hover)}.g-row .g-name{flex:1 1 180px;min-width:0;overflow-wrap:anywhere;text-align:left;background:none;border:0;padding:0;font:12px/1.6 ui-monospace,Consolas,monospace;color:var(--text)}button.g-name{cursor:pointer}button.g-name:hover{text-decoration:underline}
#g-body{display:flex;flex-direction:column;gap:12px;min-width:0}#g-body p{margin:0}#g-panel input,#g-panel select,#g-body textarea{max-width:100%}
.g-stack{display:flex;flex-direction:column;gap:8px;min-width:0}.g-stack>input,.g-stack>textarea,.g-stack>select,.g-wide{width:100%}
.g-sides{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.g-sides pre,.g-pre{font:12px/1.6 ui-monospace,Consolas,monospace;background:var(--track);border-radius:6px;padding:8px;margin:4px 0 0;max-height:320px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
/* One height for the whole branch and sync toolbar. */
.g-tool{padding-top:8px;border-top:1px solid var(--line)}.g-tool .btn,.g-tool select,.g-tool input{height:var(--ctl);min-height:var(--ctl);font-size:13px}.g-tool input{width:180px}.g-tool .ref{display:inline-flex;align-items:center;height:var(--ctl);padding:0 12px;border:1px solid var(--line);border-radius:var(--radius);background:var(--bg-subtle);color:var(--head);font:600 12.5px ui-monospace,Consolas,monospace;white-space:pre}.g-tool .ref.warn{background:var(--warnbg);color:var(--warn)}
.g-sort>:first-child{width:46px}.g-sort>:last-child{margin-left:auto}.g-sort.staged{padding-right:75px}.g-sort.changes{padding-right:131px}.g-sort+div .st{margin-right:22px}.st{min-width:24px;justify-content:center;font-family:ui-monospace,Consolas,monospace;font-weight:700;border-radius:6px}.st-q,.st-r{color:var(--info);background:var(--infobg)}.st-m{color:var(--warn);background:var(--warnbg)}.st-a{color:var(--ok);background:var(--okbg)}.st-d{color:var(--bad);background:var(--badbg)}.st-u{color:var(--coral);background:var(--coralbg)}
.g-sort{display:flex;gap:8px;padding:2px 0 7px;font-size:11px;font-weight:600;text-transform:uppercase;color:var(--faint)}
.g-m1{color:var(--info);background:var(--infobg)}.g-m2{color:var(--faint);background:var(--line)}.g-m3{color:var(--warn);background:var(--warnbg)}
@media (max-width:760px){.g-sides{grid-template-columns:minmax(0,1fr)}}`

export const GIT_TAB = `<section id="g-panel" class="stack" hidden aria-label="Git and issues">
<p class="s-status" id="g-offline">Git actions and issues need the live board. Open it with Dashboard in the band.</p>
<p class="s-status" id="g-status" role="status" hidden></p>
<div id="g-live" class="stack" hidden><section class="card pad g-stack" id="g-head"></section>
<div class="seg g-switch" id="g-tabs" role="tablist" aria-label="Git views"></div><div id="g-body"></div></div>
<div class="stack" id="g-saved"></div></section>`

export const GIT = String.raw`(function () {
  var B = window.bandana, h = B.h, byId = B.byId
  var TOKEN = window.BANDANA_API_TOKEN || ''
  if (!TOKEN) return
  var GONE = 'The board server has stopped. Open it again from Dashboard in the band.'
  var TABS = [['changes', 'Changes & Sync'], ['conflicts', 'Conflicts'], ['issues', 'Issues'], ['pipeline', 'PR Pipeline'], ['history', 'PRs / History'], ['accounts', 'Account & Hosts']]
  var tab = B.query() === 'view=pipeline' ? 'pipeline' : 'changes', projects = [], project = '', info = null, draw = 0
  var draft = { message: '', description: '', issue: '', mode: 'fixes' }
  var filters = { state: 'open', q: '', label: '', assignee: '' }
  var orders = { staged: { key: '', dir: -1 }, changes: { key: '', dir: -1 } }
  var pullMode = 'ff-only', pullState = 'open', shownPipeline = ''

  function el(tag, cls, text) { return h(tag, cls, text) }
  function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.append(arguments[i]); return parent }
  function button(text, cls, act) { var b = el('button', 'btn small' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', function () { act(b) }); return b }
  // A second click is the confirmation.
  function twoStep(text, act, cls) {
    return button(text, cls || '', function (b) {
      if (b.textContent === text) { b.textContent = 'Confirm: ' + text; b.classList.add('danger'); return }
      act(b)
    })
  }
  // Git's status letter: untracked, modified, added, deleted, unmerged, or renamed and the rest.
  function badge(status) { return el('span', 'pill st st-' + ({ '?': 'q', M: 'm', T: 'm', A: 'a', D: 'd', U: 'u' }[status] || 'r'), status) }
  function pill(text, tone) { return el('span', 'pill' + (tone ? ' ' + tone : ''), text) }
  function note(text, cls) { return el('p', cls === undefined ? 'sub' : cls, text) }
  function input(value, label, type) { var i = el('input'); i.type = type || 'text'; i.value = value || ''; i.placeholder = label; i.setAttribute('aria-label', label); return i }
  function area(value, label, rows) { var t = el('textarea'); t.value = value || ''; t.rows = rows || 3; t.placeholder = label; t.setAttribute('aria-label', label); return t }
  function select(label, options, value) {
    var s = el('select'); s.setAttribute('aria-label', label)
    options.forEach(function (o) { var option = el('option', '', o[1]); option.value = o[0]; s.append(option) })
    s.value = value
    return s
  }
  function tick(text) { var label = el('label', 'check'), box = el('input'); box.type = 'checkbox'; add(label, box, el('span', '', text)); label.box = box; return label }
  // Only a web address the server offered becomes a link.
  function link(url, text) {
    if (!/^https?:\/\//.test(url || '')) return null
    var a = el('a', 'btn small', text); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a
  }
  function say(text, bad) { var s = byId('g-status'); s.textContent = text || ''; s.className = 's-status' + (bad ? ' down' : ''); s.hidden = !text }
  // The outcome of something the user asked for: said in the line above the view, and as a toast.
  function tell(text, bad) { say(text, bad); B.toast(text, bad) }
  function copy(field, b) {
    var byHand = function () { field.select(); say('Copy the selected text by hand.', true) }
    B.copy(b, field.value, 'Copied', byHand)
  }

  function api(route, method, body) {
    var options = { method: method || 'GET', headers: { 'x-bandana-token': TOKEN } }
    if (body) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(body) }
    return fetch('/api/git/' + route, options).then(function (r) {
      return r.json().then(function (j) { j.status = r.status; return j })
    }).catch(function () { return { status: 0, ok: false, error: GONE } })
  }
  function read(route, extra) { return api(route + '?project=' + project + (extra || '')) }
  // The status already says when there is no host to ask, in the server's own words.
  function readHost(route, extra) { return info && !info.host ? Promise.resolve({ ok: false, error: 'this repository has no remote on a Git host' }) : read(route, extra) }
  function write(route, body, method) { return api(route, method || 'POST', Object.assign({ project: project, session: B.picked() || undefined }, body)) }

  // One change at a time: the button stays off until the answer is in. A dialog shows its own refusal.
  function act(b, route, body, done) {
    B.busy(b, true)
    say('Working…')
    return write(route, body).then(function (r) {
      B.busy(b, false)
      if (!r.ok) return refused(b, route, body, r, done)
      say('')
      done(r)
    })
  }

  function problem(b, text) {
    tell(text, true)
    var dlg = b && b.closest && b.closest('dialog')
    if (!dlg || !dlg.open) return
    var old = dlg.querySelector('.g-problem'); if (old) old.remove()
    byId('s-dialog-body').append(el('p', 'down g-problem', text))
  }

  function findings(scan) {
    var box = el('div', 'g-stack')
    scan.hard.concat(scan.soft).forEach(function (f) { box.append(note(f.path + (f.line ? ':' + f.line : '') + ' · ' + (f.kind === 'file' ? 'holds credentials by convention' : f.kind === 'key' ? 'private key' : 'looks like a secret'))) })
    if (scan.tooLarge) box.append(note('Too large to scan completely.'))
    return box
  }

  // A refusal that has a way on.
  function refused(b, route, body, r, done) {
    if (r.scan) {
      say('')
      var box = dialog(r.blocked ? 'Blocked by the secret gate' : 'Check these before going on')
      add(box, note(r.error, 'down'), findings(r.scan))
      if (r.override) {
        var sure = tick('I checked these lines: they are not secrets')
        add(box, sure, add(el('div', 'g-bar'), twoStep('Go on anyway', function (go) {
          if (!sure.box.checked) return problem(go, 'Tick the box first.')
          close(); act(null, route, Object.assign({}, body, { override: r.override }), done)
        }), button('Cancel', '', close)))
      }
      return
    }
    if (route === 'push' && r.rejected) { say(''); return pushRefused(body, r) }
    problem(b, (r.error || 'Request failed (' + r.status + ')') + (r.rejected === 'diverged' ? ' (choose merge or rebase next to Pull)' : ''))
    // A stopped checkpoint or a moved branch changes what is on screen.
    if (r.status === 409 && !(b && b.closest('dialog'))) refresh(true)
  }

  // ---- dialogs: the Sessions tab's own ----

  function dialog(title, wide) { return B.dialog(title, wide) }
  function close() { byId('s-dialog').close() }

  // ---- loading ----

  // The strip's address names a view, and the server knows the project it came from. That one stays on show until
  // the person picks another session than the one the page opened with.
  var fromStrip = tab === 'pipeline', opened = '', asked = 0, pending = false, stale = true, shownFor
  function loading() { return add(el('div'), note('Loading…', 'none'), B.skeleton(3)) }
  function load() {
    var session = B.picked(), mine = ++asked
    if (session && !opened) opened = session
    if (session && session !== opened) fromStrip = false
    // Until the server names this session's repository, nothing of the last one stays on screen or can be pressed.
    if (stale || session !== shownFor) {
      shownFor = session; stale = false; pending = true; draw++
      ;['g-head', 'g-body'].forEach(function (id) { byId(id).textContent = ''; byId(id).append(loading()) })
      renderTabs()
    }
    return api('projects' + (session ? '?session=' + encodeURIComponent(session) : '')).then(function (r) {
      if (mine !== asked) return
      pending = false
      if (!r.ok) {
        stale = true; byId('g-head').textContent = ''; byId('g-body').textContent = ''
        return say(r.error, true)
      }
      projects = r.projects
      project = (fromStrip && r.pipeline) || r.current || (projects.some(function (p) { return p.id === project }) ? project : projects[0] && projects[0].id) || ''
      return refresh()
    })
  }

  function refresh(keepMessage) {
    if (pending) { renderTabs(); return Promise.resolve() }
    if (stale) return load()
    var mine = ++draw
    if (keepMessage !== true) say('')
    renderTabs()
    if (!project) {
      info = null
      renderHead()
      byId('g-body').textContent = ''
      if (tab === 'accounts') accounts(byId('g-body'), mine)
      else byId('g-body').append(note('This session has no Git repository on record. Pick another session, or add a folder to "gitRoots" in config.json.', 'none'))
      return Promise.resolve()
    }
    return read('status').then(function (r) {
      if (mine !== draw) return
      if (!r.ok) { info = null; renderHead(); byId('g-body').textContent = ''; return say(r.error, true) }
      info = r
      B.gitConflicts(info.conflicted.length)
      renderHead()
      renderTabs()
      renderBody(mine)
    })
  }

  function renderTabs() {
    var box = byId('g-tabs'); box.textContent = ''
    TABS.forEach(function (t) {
      var count = t[0] === 'conflicts' && info && info.conflicted.length
      var b = el('button', t[0] === tab ? 'on' : '', t[1] + (count ? ' (' + count + ')' : ''))
      b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(t[0] === tab))
      // The other tab's rows go at once, so none is clicked while this one loads.
      b.addEventListener('click', function () { tab = t[0]; byId('g-body').textContent = ''; byId('g-body').append(loading()); refresh() })
      box.append(b)
    })
  }

  function renderBody(mine) {
    var box = byId('g-body'); box.textContent = ''
    ;({ changes: changes, conflicts: conflicts, issues: issues, pipeline: pipeline, history: history, accounts: accounts })[tab](box, mine)
  }

  // ---- header ----

  function renderHead() {
    var box = byId('g-head'); box.textContent = ''
    var top = el('div', 'g-bar')
    if (projects.length > 1) {
      var choose = select('Repository', projects.map(function (p) { return [p.id, p.name] }), project)
      choose.addEventListener('change', function () { project = choose.value; refresh() })
      top.append(choose)
    } else top.append(el('h3', '', projects.length ? projects[0].name : 'Git'))
    box.append(top)
    if (!info) return
    var host = info.host
    var badge = el('span', 'g-bar')
    add(top, el('span', 'sub grow', host ? host.host + ' / ' + host.repo : 'no remote on a Git host'), badge, host && link(host.link, 'Open on Host'))
    if (host && host.known) account(badge, host.host, draw)
    else if (host) add(badge, pill('host not added', 'warn'))

    var bar = el('div', 'g-bar g-tool')
    add(bar, el('code', 'ref', info.branch || '(detached)'), el('span', 'ref' + (info.behind ? ' warn' : ''), '↑' + info.ahead + ' ↓' + info.behind),
      info.operation ? pill(info.operation + ' in progress', 'bad') : null)
    var branches = select('Switch branch', [['', 'Switch branch…']], '')
    var mine = draw
    read('branches').then(function (r) {
      if (mine !== draw || !r.ok) return
      r.branches.forEach(function (name) { if (name !== r.current) { var o = el('option', '', name); o.value = name; branches.append(o) } })
    })
    branches.addEventListener('change', function () { if (branches.value) act(null, 'branch/switch', { name: branches.value }, refresh) })
    var fresh = input('', 'New branch name')
    add(bar, branches, fresh, button('Create branch', '', function (b) { if (fresh.value.trim()) act(b, 'branch/create', { name: fresh.value.trim() }, refresh) }))
    var mode = select('Pull mode', [['ff-only', 'fast-forward only'], ['merge', 'merge'], ['rebase', 'rebase']], pullMode)
    mode.addEventListener('change', function () { pullMode = mode.value })
    var sync = el('div', 'g-bar g-tool')
    add(sync, button('Fetch', '', function (b) { act(b, 'fetch', {}, function () { refresh().then(function () { tell('Fetched.') }) }) }),
      button('Pull', '', function (b) { pull(b, pullMode) }), mode,
      button('Push', 'primary', function (b) { openPush('', b) }),
      button('Stash', '', function (b) { act(b, 'stash', {}, refresh) }),
      info.stashes ? button('Pop stash (' + info.stashes + ')', '', function (b) { act(b, 'stash/pop', {}, afterSync) }) : null)
    add(box, bar, sync)
  }

  function afterSync(r) {
    var message = 'Done.'
    if (r.conflict) { tab = 'conflicts'; message = 'Conflicts: resolve them below.' }
    else if (r.updated === false) message = 'Already up to date.'
    else if (r.updated) message = 'Pulled ' + r.commits + ' commit(s). Before the pull: ' + String(r.before || '').slice(0, 10) + '.'
    refresh().then(function () { tell(message, Boolean(r.conflict)) })
  }
  function pull(b, mode) { act(b, 'pull', { mode: mode }, afterSync) }

  // Who is signed in, and whether the organisation wants an SSO authorisation.
  function account(box, name, mine) {
    api('auth/status?host=' + encodeURIComponent(name) + '&project=' + project).then(function (r) {
      if (mine !== draw || !r.ok) return
      box.textContent = ''
      if (r.disconnected) return box.append(pill('disconnected', 'warn'))
      box.append(r.account ? pill('@' + r.account, 'ok') : pill(r.vault.stored || (r.cli && r.cli.signedIn) ? 'credential found' : 'not signed in', 'warn'))
      if (r.sso) add(box, pill('SSO Required', 'bad'), link(r.sso.url, 'Authorise SSO'))
      else if (r.account && !r.error && (r.type === 'ghes' || r.type === 'github')) box.append(pill('SSO OK', 'ok'))
      if (r.ssh && r.ssh.checked) box.append(pill(r.ssh.ok ? 'SSH OK' : 'SSH failed', r.ssh.ok ? 'ok' : 'bad'))
    })
  }

  // ---- changes ----

  function showDiff(path, staged) {
    var box = dialog(path, true)
    box.append(loading())
    read('diff', '&path=' + encodeURIComponent(path) + (staged ? '&staged=1' : '')).then(function (r) {
      box.textContent = ''
      if (!r.ok) return box.append(note(r.error, 'down'))
      if (r.note) box.append(note(r.note))
      if (r.masked) box.append(note('Secret-shaped values are masked.'))
      box.append(patchView(r.text))
      if (r.cut) box.append(note('Cut short.'))
    })
  }
  function patchView(text) {
    var view = el('div', 'diff')
    String(text || '').split('\n').forEach(function (l) {
      var c = l.charAt(0)
      view.append(el('div', 'dl' + (/^(@@|diff |index |\+\+\+|---)/.test(l) ? ' hunk' : c === '+' ? ' plus' : c === '-' ? ' minus' : ''), l))
    })
    return view
  }

  function fileList(title, files, staged, extra) {
    if (!files.length) return null
    var box = el('section', 'card pad')
    add(box, add(el('div', 'card-head'), el('h3', '', title + ' (' + files.length + ')'), extra || null))
    var free = !info.operation, name = staged ? 'staged' : 'changes', sort = orders[name], heads = el('div', 'g-sort ' + name), body = el('div')
    if (files.length > 1) {
      ['Status', 'File', 'Lines'].forEach(function (text) { heads.append(el('span', '', text)) })
      box.append(heads)
    }
    box.append(body)
    var by = { status: function (f) { return f.status }, file: function (f) { return f.path }, lines: function (f) { return f.added === null || f.added === undefined ? null : f.added + f.deleted } }
    var row = function (f) {
      var row = el('div', 'g-row'), name = el('button', 'g-name', (f.orig ? f.orig + ' → ' : '') + f.path); name.type = 'button'
      name.addEventListener('click', function () { showDiff(f.path, staged) })
      add(row, badge(f.status), name, B.diffStat(f.added, f.deleted),
        f.secretFile ? pill('secret file', 'bad') : f.secretHit ? pill('possible secret', 'warn') : null)
      if (free && staged) row.append(button('Unstage', '', function (b) { act(b, 'unstage', { paths: [f.path] }, function () { B.toast('Unstaged ' + f.path); refresh() }) }))
      else if (free) {
        if (!f.secretFile || f.status === 'D') row.append(button('Stage', '', function (b) { act(b, 'stage', { paths: [f.path] }, function () { B.toast('Staged ' + f.path); refresh() }) }))
        if (!f.secretFile && !f.submodule) row.append(twoStep('Discard', function (b) {
          act(b, 'discard', { path: f.path, confirm: true }, function (r) { refresh().then(function () { tell(f.path + ' discarded. Checkpoint ' + r.checkpoint + ' holds it.') }) })
        }))
      }
      return row
    }
    // Drawn again on a sort, without asking the server.
    var show = function () {
      if (files.length > 1) ['status', 'file', 'lines'].forEach(function (key, i) { B.sortHead(heads.children[i], key, sort, show, key === 'lines') })
      var list = sort.key ? files.slice().sort(function (a, b) { return B.compare(by[sort.key](a), by[sort.key](b), sort.dir) || a.path.localeCompare(b.path) }) : files
      body.textContent = ''
      B.pagedList(body, 'git-' + name, list, [project, sort.key, sort.dir].join('|'), row)
    }
    show()
    return box
  }

  function stageSafe(b, then) {
    act(b, 'stage', { all: true }, function (r) {
      if (then) return then(r)
      refresh().then(function () { tell(r.staged + ' staged.' + (r.skipped.length ? ' Left out as possible secrets: ' + r.skipped.join(', ') : ''), Boolean(r.skipped.length)) })
    })
  }

  function changes(box) {
    if (info.operation) {
      box.append(add(el('section', 'card pad g-stack'), note('A ' + info.operation + ' is in progress. Staging and committing are off until it is finished.', 'down'),
        button('Open Conflicts', 'primary', function () { tab = 'conflicts'; refresh() })))
    }
    var open = [].concat(info.unstaged, info.untracked)
    // The rule the server stages by: a deletion, or a file with nothing that looks like a secret.
    var safe = open.filter(function (f) { return f.status === 'D' || (!f.secretFile && !f.secretHit) }).length
    var all = info.operation ? null : button('Stage All Safe (' + safe + ')', '', function (b) { stageSafe(b) })
    if (all) { all.disabled = !safe; all.title = 'Every safe file, on this page and the others' }
    add(box, fileList('Staged', info.staged, true), fileList('Changes', open, false, all))
    if (!info.staged.length && !open.length && !info.operation) box.append(B.blank('Nothing to commit.'))
    if (info.operation || (!info.staged.length && !open.length)) return

    var form = el('section', 'card pad g-stack')
    var message = input(draft.message, 'Commit message'), description = area(draft.description, 'Description (optional)'), issue = input(draft.issue, 'Issue number')
    var mode = select('Link type', [['fixes', 'Fixes'], ['refs', 'Refs']], draft.mode)
    var keep = function () { draft = { message: message.value, description: description.value, issue: issue.value.trim(), mode: mode.value } }
    ;[message, description, issue, mode].forEach(function (c) { c.addEventListener('input', keep) })
    var commit = function (b, then) {
      if (!draft.message.trim()) return say('Write a commit message first.', true)
      act(b, 'commit', draft, function (r) {
        draft = { message: '', description: '', issue: '', mode: 'fixes' }
        refresh().then(function () { tell('Committed ' + r.sha.slice(0, 10) + '.'); if (then) then() })
      })
    }
    add(form, el('h3', '', 'Commit'), message, description, add(el('div', 'g-bar'), el('span', 'sub', 'Link issue'), mode, issue),
      add(el('div', 'g-bar'),
        button('Commit staged', '', function (b) { keep(); commit(b) }),
        button('Stage & Commit', '', function (b) {
          keep()
          if (!draft.message.trim()) return say('Write a commit message first.', true)
          stageSafe(b, function () { commit(null) })
        }),
        button('Commit & Push', 'primary', function (b) {
          keep()
          if (!draft.message.trim()) return say('Write a commit message first.', true)
          if (info.staged.length) commit(b, openPush)
          else stageSafe(b, function () { commit(null, openPush) })
        })))
    box.append(form)
  }

  // ---- push ----

  function openPush(branch, b) {
    var box = dialog('Push'), sent = false
    if (b) B.busy(b, true)
    box.append(note('Checking what would be sent…', 'none'))
    read('push/preview', branch ? '&branch=' + encodeURIComponent(branch) : '').then(function (r) {
      if (b) B.busy(b, false)
      box.textContent = ''
      if (!r.ok) return box.append(note(r.error, 'down'))
      add(box, note(r.commits + ' commit(s), ' + r.files + ' file(s): ' + r.from + ' → ' + r.remote + '/' + r.branch, ''),
        note('Destination: ' + r.urls.join(', ')),
        r.behind ? note('The branch on the host is ' + r.behind + ' commit(s) ahead: pull first.', 'down') : null)
      r.subjects.forEach(function (s) { box.append(el('div', 's-file', s)) })
      var clean = !r.scan.hard.length && !r.scan.soft.length && !r.scan.tooLarge
      add(box, add(el('div', 'g-bar'), el('span', 'sub', 'Secret scan'), pill(clean ? 'clean' : r.scan.hard.length ? 'blocked' : 'needs a look', clean ? 'ok' : r.scan.hard.length ? 'bad' : 'warn')), clean ? null : findings(r.scan))
      if (!r.commits) return box.append(B.blank('Nothing new to push.'))
      if (r.scan.hard.length) return
      var send = function () {
        if (sent) return
        sent = true; close()
        act(b || null, 'push', { remote: r.remote, branch: r.branch, head: r.head, confirm: r.protected }, function () { refresh().then(function () { tell('Pushed to ' + r.remote + '/' + r.branch + '.') }) })
      }
      var go = r.protected ? twoStep('Push to ' + r.branch, send, 'primary') : button('Push', 'primary', send)
      add(box, r.protected ? note(r.branch + ' is a protected or default branch: confirm with a second click.', 'down') : null, add(el('div', 'g-bar'), go, button('Cancel', '', close)))
    })
  }

  // The host said no: the commit is kept, and these are the ways on.
  function pushRefused(body, r) {
    var box = dialog('Push refused')
    var name = input('', 'New branch name')
    add(box, note(r.error, 'down'), note('Your commit is kept. Nothing is ever force-pushed.'),
      r.rejected === 'behind' ? add(el('div', 'g-bar'), button('Pull & Reconcile (rebase)', 'primary', function () { close(); pull(null, 'rebase') }), button('Pull & Reconcile (merge)', '', function () { close(); pull(null, 'merge') })) : null,
      add(el('div', 'g-bar'), name, button('Push to New Branch', '', function () { if (name.value.trim()) openPush(name.value.trim()) })),
      add(el('div', 'g-bar'), button('Open a pull request', '', function () { openPull(name.value.trim() || body.branch) })))
  }

  // ---- conflicts ----

  function marked(text) {
    var pre = el('pre'), side = ''
    String(text).split('\n').forEach(function (l) {
      var cls = ''
      if (/^<<<<<<<( |$)/.test(l)) side = cls = 'g-m1'
      else if (/^\|\|\|\|\|\|\|( |$)/.test(l)) side = cls = 'g-m2'
      else if (/^=======\r?$/.test(l) && side) side = cls = 'g-m3'
      else if (/^>>>>>>>( |$)/.test(l)) { cls = side ? 'g-m3' : ''; side = '' }
      else cls = side
      pre.append(el('div', cls, l || ' '))
    })
    return pre
  }

  function viewSides(c, f) {
    var box = dialog(f.path, true), grid = el('div', 'g-sides')
    if (f.secretFile) return box.append(note('Not shown: this file holds credentials by convention. Resolve it in your editor.'))
    if (f.binary) return box.append(note('Binary file: choose a side.'))
    ;[['base', 'Base'], ['ours', c.labels[0]], ['theirs', c.labels[1]], ['working', 'Working file']].forEach(function (s) {
      var body = typeof f[s[0]] !== 'string' ? note('Not on this side.', 'none') : s[0] === 'working' ? marked(f[s[0]]) : el('pre', '', f[s[0]])
      grid.append(add(el('div'), el('b', '', s[1]), body))
    })
    add(box, f.masked ? note('Secret-shaped values are masked here; the file itself is unchanged.') : null, f.cut ? note('Cut short.') : null, grid)
  }

  function conflicts(box, mine) {
    read('conflicts').then(function (r) {
      if (mine !== draw) return
      if (!r.ok) return box.append(note(r.error, 'down'))
      var c = r.current
      if (!c) {
        box.append(B.blank('No merge, rebase or cherry-pick is waiting.'))
        if (r.recent.length) {
          var past = el('section', 'card pad'); past.append(el('h3', '', 'Earlier conflicts'))
          B.pagedList(past, 'git-recent', r.recent, project, function (s) { return add(el('div', 'g-row'), pill(s.status, s.status === 'resolved' ? 'ok' : ''), el('span', '', s.operation + ' · ' + s.files + ' file(s)'), el('span', 'sub', new Date(s.at).toLocaleString())) })
          box.append(past)
        }
        return
      }
      var live = info.conflicted.map(function (f) { return f.path })
      var card = el('section', 'card pad')
      add(card, el('h3', '', c.operation + ' on ' + (c.branch || '(detached)') + ' · ' + live.length + ' unmerged'))
      var verified = el('div', 'g-stack')
      B.pagedList(card, 'git-conflicts', c.files, project + c.id, function (f) {
        var row = el('div', 'g-row'), name = el('button', 'g-name', f.path); name.type = 'button'
        name.addEventListener('click', function () { viewSides(c, f) })
        var open = live.indexOf(f.path) >= 0
        add(row, pill(open ? 'unmerged' : 'staged', open ? 'bad' : 'ok'), name,
          f.hunks ? el('span', 'sub', f.hunks + ' hunk(s)') : null, f.binary ? pill('binary') : null, f.secretFile ? pill('secret file', 'bad') : null,
          !f.hasOurs || !f.hasTheirs ? pill('deleted on one side', 'warn') : null, button('View', '', function () { viewSides(c, f) }))
        if (open) {
          var accept = function (side) { return function (b) { act(b, 'conflicts/' + c.id + '/accept', { path: f.path, side: side }, refresh) } }
          add(row, twoStep('Accept ' + c.labels[0], accept('ours')), twoStep('Accept ' + c.labels[1], accept('theirs')), button('Mark Resolved', '', accept('resolved')))
        }
        return row
      })
      var recheck = button('Recheck & Verify', 'primary', function (b) {
        act(b, 'conflicts/' + c.id + '/verify', {}, function (v) {
          verified.textContent = ''
          if (v.problems.length) v.problems.forEach(function (p) { verified.append(note(p.problem, 'down')) })
          else verified.append(note(v.canComplete ? 'No markers left and nothing unmerged.' : 'No markers left. Stage the resolution next.', 'up'))
          if (v.diff) verified.append(add(el('details', 'data'), el('summary', '', 'Changes against HEAD'), patchView(v.diff)))
          if (v.canStage) verified.append(add(el('div', 'g-bar'), button('Stage Resolved', 'primary', function (s) { act(s, 'conflicts/' + c.id + '/stage', {}, function () { refresh() }) })))
          if (v.canComplete && c.operation !== 'stash') {
            verified.append(add(el('div', 'g-bar'), button('Complete ' + c.operation, 'primary', function (s) {
              act(s, 'conflicts/' + c.id + '/complete', {}, function (done) {
                if (done.completed === false) return refresh().then(function () { say('The next commit conflicts too.', true) })
                refresh().then(function () { tell(done.operation + ' complete.'); openPush() })
              })
            })))
          }
        })
      })
      add(card, add(el('div', 'g-bar'), button('Resolve with Claude', '', function (b) { resolveWithClaude(b, c) }), recheck,
        c.operation === 'stash' ? null : twoStep('Abort ' + c.operation, function (b) {
          act(b, 'conflicts/abort', { confirm: true }, function (a) { refresh().then(function () { tell(a.aborted + ' aborted. Checkpoint ' + a.checkpoint + ' holds the files as they were.') }) })
        })), verified)
      box.append(card)
      box.append(note(c.operation === 'stash' ? 'A stash conflict has no abort. The stash is kept until you drop it.'
        : 'Checkpoints save files only, never HEAD, the index or secret files. Abort is what undoes the ' + c.operation + '.'))
    })
  }

  function resolveWithClaude(b, c) {
    act(b, 'conflicts/' + c.id + '/handoff', {}, function (r) {
      var box = dialog('Resolve with Claude', true), text = area(r.prompt, 'Resolution prompt', 16); text.readOnly = true; text.className = 'g-wide'
      add(box, note('Paste this into the chat, or stage it for the Resolve button on the strip. The strip starts a builder for 1 or 2 files; for more it fills the prompt box, unsent.'),
        r.skipped.length ? note('Left out, resolve by hand: ' + r.skipped.join(', '), 'down') : null, text,
        add(el('div', 'g-bar'), button('Copy Resolution Prompt', 'primary', function (c) { copy(text, c) }),
          button('Stage Handoff for Strip', '', function (s) { act(s, 'conflicts/' + c.id + '/handoff', { stage: true }, function () { close(); tell('Handoff staged. It is cleared when resolved, or after 24 hours.') }) })))
    })
  }

  // ---- issues ----

  // The host is missing, or has no API the board knows.
  function needs(box, r) {
    if (!r.needsHost && !r.needsProvider) return box.append(note(r.error, 'down'))
    var name = r.needsHost || r.needsProvider
    box.append(add(el('div', 'g-stack'), el('h3', '', r.needsProvider ? 'Connect API provider profile' : 'Add this host'), note(r.error),
      add(el('div', 'g-bar'), button((r.needsProvider ? 'Configure ' : 'Add ') + name, 'primary', function () {
        tab = 'accounts'
        refresh().then(function () { openHost({ host: name, id: r.needsProvider ? name : '' }) })
      }))))
  }

  function issues(box, mine) {
    var bar = el('div', 'g-bar')
    var state = select('State', [['open', 'Open'], ['closed', 'Closed'], ['all', 'All']], filters.state)
    var q = input(filters.q, 'Search'), label = input(filters.label, 'Label'), assignee = input(filters.assignee, 'Assignee')
    var list = el('section', 'card pad')
    var run = function () {
      filters = { state: state.value, q: q.value.trim(), label: label.value.trim(), assignee: assignee.value.trim() }
      list.textContent = ''; list.append(loading())
      readHost('issues', '&state=' + filters.state + '&q=' + encodeURIComponent(filters.q) + '&label=' + encodeURIComponent(filters.label) + '&assignee=' + encodeURIComponent(filters.assignee)).then(function (r) {
        if (mine !== draw) return
        list.textContent = ''
        if (!r.ok) return needs(list, r)
        // GitHub's list takes no search words, so they are matched here too.
        var wanted = filters.q.toLowerCase()
        var rows = r.issues.filter(function (i) { return !wanted || (i.title + ' #' + i.number).toLowerCase().indexOf(wanted) >= 0 })
        if (!rows.length) list.append(B.blank('No issues match.'))
        // The host sends its newest 50, so the count is of those.
        B.pagedList(list, 'git-issues', rows, project + JSON.stringify(filters), function (i) {
          var row = el('div', 'g-row'), name = el('button', 'g-name', '#' + i.number + '  ' + i.title); name.type = 'button'
          name.addEventListener('click', function () { openIssue(i.number) })
          add(row, pill(i.state, i.state === 'open' ? 'ok' : ''), name)
          i.labels.slice(0, 4).forEach(function (l) { row.append(pill(l)) })
          if (i.assignees.length) row.append(el('span', 'sub', i.assignees.join(', ')))
          row.append(el('span', 'sub', 'by ' + i.author + (i.updated ? ' · updated ' + new Date(i.updated).toLocaleDateString() : '')))
          if (i.state === 'open') row.append(button('Task to PR', '', function () { openComposer(i.number) }))
          return row
        }, r.issues.length >= 50 ? '(newest 50 from the host)' : '')
      })
    }
    ;[state, q, label, assignee].forEach(function (c) { c.addEventListener('change', run) })
    q.className = 'search'
    add(bar, state, add(el('span', 'find'), q, B.clearButton(q)), label, assignee, button('Search', '', run), button('+ New issue', 'primary', openNewIssue))
    add(box, bar, list)
    run()
  }

  function openIssue(number) {
    var box = dialog('Issue #' + number, true)
    box.append(loading())
    read('issues/' + number).then(function (r) {
      box.textContent = ''
      if (!r.ok) return needs(box, r)
      var i = r.issue
      add(box, el('h3', '', i.title), add(el('div', 'g-bar'), pill(i.state, i.state === 'open' ? 'ok' : ''), el('span', 'sub', 'by ' + i.author), link(i.url, 'Open on Host')),
        el('div', 'g-pre', i.body || '(no description)'))
      i.comments.forEach(function (c) { box.append(add(el('div'), el('b', '', c.author), el('div', 'g-pre', c.body))) })
      var comment = area('', 'Write a comment', 3); comment.className = 'g-wide'
      var labels = input(i.labels.join(', '), 'Labels, separated by commas'); labels.className = 'g-wide'
      var patch = function (b, body) {
        B.busy(b, true)
        write('issues/' + number, body, 'PATCH').then(function (out) {
          B.busy(b, false)
          if (!out.ok) return problem(b, out.error)
          close(); refresh()
        })
      }
      var toggles = el('div', 'g-bar')
      read('labels').then(function (l) {
        if (!l.ok) return
        var list = function () { return labels.value.split(',').map(function (x) { return x.trim() }).filter(Boolean) }
        l.labels.slice(0, 40).forEach(function (name) {
          var b = button(name, list().indexOf(name) >= 0 ? 'primary' : '', function () {
            var now = list(), at = now.indexOf(name)
            if (at < 0) now.push(name); else now.splice(at, 1)
            labels.value = now.join(', ')
            b.classList.toggle('primary', at < 0); b.setAttribute('aria-pressed', String(at < 0))
          })
          b.setAttribute('aria-pressed', String(list().indexOf(name) >= 0))
          toggles.append(b)
        })
      })
      add(box, comment, add(el('div', 'g-bar'),
        button('Comment', '', function (b) { if (comment.value.trim()) act(b, 'issues/' + number + '/comments', { body: comment.value }, function () { openIssue(number) }) }),
        twoStep(i.state === 'open' ? 'Close issue' : 'Reopen issue', function (b) { patch(b, { state: i.state === 'open' ? 'closed' : 'open', confirm: true, comment: comment.value }) }),
        button('Work on Issue', 'primary', function (b) { workOn(b, number) })),
        labels, toggles, add(el('div', 'g-bar'), button('Save labels', '', function (b) { patch(b, { labels: labels.value }) })))
    })
  }

  function workOn(b, number) {
    act(b, 'issues/' + number + '/prompt', {}, function (r) {
      var box = dialog('Work on issue #' + number, true), text = area(r.prompt, 'Prompt', 16); text.readOnly = true; text.className = 'g-wide'
      add(box, note('The issue text is fenced as untrusted. Paste this into the chat; it asks for a ReCAP plan first.'), text,
        add(el('div', 'g-bar'), button('Copy prompt', 'primary', function (c) { copy(text, c) }),
          button('Create branch ' + r.branch, '', function (s) { act(s, 'branch/create', { name: r.branch }, function () { s.disabled = true; refresh().then(function () { tell('On branch ' + r.branch + '.') }) }) })))
    })
  }

  // Starting points from what the session already recorded; the server redacted all of it.
  function sources() {
    var d = B.sessionDetail()
    var out = [['', 'Empty', '', '']]
    if (!d) return out
    out.push(['s', 'This session', d.title, 'Session ' + d.shortId + ': ' + d.title + (d.files && d.files.length ? '\n\nFiles touched:\n' + d.files.slice(0, 40).map(function (f) { return '- ' + f }).join('\n') : '')])
    ;(d.timeline || []).filter(function (e) { return e.kind === 'marker' || e.kind === 'risk' || e.kind === 'failed' }).slice(-15).forEach(function (e, n) {
      out.push(['t' + n, (e.kind === 'marker' ? 'Debt: ' : e.kind === 'risk' ? 'Risk: ' : 'Failed: ') + e.title.slice(0, 60), e.title, e.title + (e.detail ? '\n\n' + e.detail : '') + '\n\nFrom session ' + d.shortId + '.'])
    })
    return out
  }

  function openNewIssue() {
    var box = dialog('New issue', true), from = sources()
    var choose = select('Prefill from', from.map(function (s) { return [s[0], s[1]] }), '')
    var title = input('', 'Title'), body = area('', 'Description', 10), labels = input('', 'Labels, separated by commas'), assignees = input('', 'Assignees, separated by commas')
    ;[choose, title, body, labels, assignees].forEach(function (c) { c.className = 'g-wide' })
    choose.addEventListener('change', function () {
      var s = from.filter(function (x) { return x[0] === choose.value })[0]
      title.value = s ? s[2] : ''; body.value = s ? s[3] : ''
    })
    var session = B.picked()
    if (session) {
      fetch('/api/agents?session=' + encodeURIComponent(session)).then(function (r) { return r.json() }).then(function (r) {
        var review = (r.runs || []).filter(function (x) { return /review/i.test(x.agentName) && x.resultSummary })[0]
        if (!review) return
        from.push(['r', 'Latest review finding', 'Review finding', review.resultSummary])
        var option = el('option', '', 'Latest review finding'); option.value = 'r'; choose.append(option)
      }).catch(function () {})
    }
    add(box, choose, title, body, labels, assignees, add(el('div', 'g-bar'), button('Create issue', 'primary', function (b) {
      if (!title.value.trim()) return problem(b, 'A title is needed.')
      act(b, 'issues', { title: title.value, body: body.value, labels: labels.value, assignees: assignees.value }, function (r) { close(); refresh().then(function () { tell('Issue #' + r.issue.number + ' created.') }) })
    })))
  }

  // ---- Task-to-PR pipelines ----

  // A long step may outlive the page: the picture is read again while it runs, but never under a dialog or a field in use.
  function later(p, mine, box) {
    setTimeout(function () {
      if (mine !== draw || !box.isConnected) return
      var typing = box.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)
      if (document.hidden || byId('g-panel').hidden || byId('s-dialog').open || typing) return later(p, mine, box)
      api('pipelines/' + p.id).then(function (r) {
        if (mine !== draw) return
        if (!r.ok || r.pipeline.rev === p.rev) return later(p, mine, box)
        refresh(true)
      })
    }, 8000)
  }

  function pipeline(box, mine) {
    var pager = B.createPaginator('git-pipelines')
    var top = el('div', 'g-bar'), picks = el('div', 'g-stack grow'), view = el('div')
    add(box, add(top, picks, button('+ New Task-to-PR', 'primary', function () { openComposer('') })), view)
    view.append(loading())
    read('pipelines', '&page=' + pager.page).then(function (r) {
      if (mine !== draw) return
      if (!r.ok || !r.total) view.textContent = ''
      if (!r.ok) return view.append(note(r.error, 'down'))
      pager.page = r.page; pager.total = r.total
      if (!r.total) return view.append(B.blank('No pipeline yet. Start one from a task here, or from an issue under Issues.', ['New Task-to-PR', function () { openComposer('') }]))
      var here = r.pipelines.some(function (p) { return p.id === shownPipeline })
      if (!here) shownPipeline = r.pipelines[0].id
      picks.append(B.pipelinePicks(r.pipelines, shownPipeline, function (id) { shownPipeline = id; renderBody(++draw) }))
      var bar = B.renderPaginationBar(pager, function () { shownPipeline = ''; refresh() }, picks); if (bar) picks.append(bar)
      api('pipelines/' + shownPipeline).then(function (one) {
        if (mine !== draw) return
        view.textContent = ''
        if (!one.ok) return view.append(note(one.error, 'down'))
        B.pipelineView(view, one.pipeline, ACTS)
        if (['merged', 'aborted'].indexOf(one.pipeline.state) < 0) later(one.pipeline, mine, view)
      })
    })
  }

  function send(p, b, action, body, then) { act(b, 'pipelines/' + p.id + '/' + action, body, function (r) { refresh(true).then(function () { then(r.pipeline) }) }) }
  // What to paste into the chat, in a field too, in case the clipboard is blocked.
  function handOver(title, text, why) {
    var box = dialog(title, true), field = area(text, 'Prompt', 4); field.readOnly = true; field.className = 'g-wide'
    add(box, note(why), field, add(el('div', 'g-bar'), button('Copy', 'primary', function (b) { copy(field, b) }), button('Close', '', close)))
  }

  // The buttons of a pipeline. The page shows a plan and sends back its hash, so a plan changed since is not approved.
  var ACTS = {
    approve: function (p) {
      if (p.goApprovedAt) return null
      return button('Approve & Copy Go', 'primary', function (b) {
        send(p, b, 'approve', { confirm: true, planHash: p.planHash }, function () {
          handOver('Approved', p.command + ' go', 'Paste this into the chat. Claude then makes the worktree and starts.')
          B.copy(null, p.command + ' go', 'Approved. The go is on the clipboard.', function () {})
        })
      })
    },
    revise: function (p) {
      return button('Revise Plan', '', function () {
        var box = dialog('Revise the plan', true), wish = area('', 'What should change?', 4); wish.className = 'g-wide'
        add(box, note('Claude writes a new plan from this. It needs a new go.'), wish, add(el('div', 'g-bar'), button('Copy request', 'primary', function () {
          if (!wish.value.trim()) return
          handOver('Revise the plan', p.command + ' revise the plan: ' + wish.value.trim(), 'Paste this into the chat.')
        })))
      })
    },
    merge: function (p) {
      return button('Merge PR', '', function () {
        var box = dialog('Merge #' + p.pr.number), posted = p.findings.filter(function (f) { return f.sync !== 'local' })
        add(box, note('This merges pull request #' + p.pr.number + ' on ' + p.pr.host + ' into ' + p.base + '.', ''), note('Checks: ' + p.pr.ci.state + (p.pr.ci.state === 'passing' ? '' : '. Look at the host first.'), p.pr.ci.state === 'passing' ? 'sub' : 'down'),
          note('Threads resolved: ' + posted.filter(function (f) { return f.threadResolved }).length + ' of ' + posted.length), note('Commit: ' + String(p.cleanSha).slice(0, 10) + '. The host is asked again before the merge.'),
          add(el('div', 'g-bar'), twoStep('Merge into ' + p.base, function (b) { send(p, b, 'merge', { confirm: true }, function () { close(); tell('#' + p.pr.number + ' merged.') }) }, 'primary'), link(p.pr.url, 'Open on Host'), button('Cancel', '', close)))
      })
    },
    override: function (p, f) {
      if (f.status === 'fixed' || ['merged', 'aborted'].indexOf(p.state) >= 0 || !p.worktree || p.worktree.removedAt) return null
      return button('Override', '', function () {
        var box = dialog('Override ' + f.id), why = area('', 'Your reason (goes to the next reviewer and the pull request)', 3); why.className = 'g-wide'
        var set = function (action, said) { return function (b) { send(p, b, 'override-finding', { finding: f.id, action: action, note: why.value }, function () { close(); tell(said) }) } }
        add(box, note(f.title, ''), why, add(el('div', 'g-bar'),
          f.status === 'open' ? null : button('It must be fixed', 'primary', set('reopen', f.id + ' is open again.')),
          f.status === 'rejected' ? null : button('Leave it as it is', '', set('dismiss', f.id + ' is closed by you.')), button('Cancel', '', close)))
      })
    },
    // What stopped the loop has a way on: more rounds, more money, or a second look.
    stop: function (p) {
      var bar = el('div', 'g-bar'), rounds = input(String(p.limits.maxRounds), 'Most rounds', 'number'), money = input(String(p.limits.maxBudgetUsd), 'Budget in USD', 'number')
      rounds.min = 1; rounds.max = 10; money.min = 0.1; money.step = 0.1
      add(bar, el('span', '', 'Rounds'), rounds, el('span', '', 'Budget $'), money, button('Go on', 'primary', function (b) {
        send(p, b, 'resume', { maxRounds: rounds.value, maxBudgetUsd: money.value }, function () { handOver('Go on', p.command + ' continue', 'Paste this into the chat to go on.') })
      }))
      return bar
    },
    step: function (p, id) {
      var bar = el('div', 'g-bar'), over = ['merged', 'aborted'].indexOf(p.state) >= 0, gone = !p.worktree || p.worktree.removedAt
      if (id === 'code' && ['worktree_ready', 'implementing', 'pre_review_gate', 'pr_open', 'judging'].indexOf(p.state) >= 0) {
        var gate = function (body) { return function (b) { send(p, b, 'pre-gate', body, function (now) { tell(now.gate.passed ? 'The pre-gate passed.' : 'The pre-gate found something: ' + now.gate.problems[0], !now.gate.passed) }) } }
        bar.append(button('Run Pre-gate', '', gate({})))
        if (p.gate && p.gate.secrets.status === 'check') bar.append(twoStep('I checked these lines: no secrets', gate({ override: p.gate.sha })))
      }
      if (p.pr && !over && (id === 'pr' || id === 'comments' || id === 'merge')) bar.append(button('Read again from the host', '', function (b) { send(p, b, 'sync-pr', {}, function () { tell('Up to date.') }) }))
      if (id === 'merge' || (id === 'tree' && !gone && (over || p.state === 'clean_pr' || p.state === 'awaiting_human'))) if (!gone) bar.append(button('Cleanup Worktree', '', function (b) { cleanUp(p, b) }))
      if (!over) bar.append(button('Copy command', '', function (b) { B.copy(b, p.command, 'Copied') }), twoStep('Stop pipeline', function (b) { send(p, b, 'abort', { confirm: true }, function () { tell('Stopped. The branch and its worktree are still there.') }) }))
      return bar
    },
  }

  // Asked without a confirm first: the server answers with what would be lost.
  function cleanUp(p, b) {
    var done = function () { close(); refresh().then(function () { tell('Worktree removed. The branch ' + p.worktree.branch + ' is kept.') }) }
    B.busy(b, true)
    write('pipelines/' + p.id + '/cleanup-worktree', {}).then(function (r) {
      B.busy(b, false)
      if (r.ok) return done()
      if (r.needsConfirm !== 'cleanup') return problem(b, r.error)
      var box = dialog('Remove the worktree?')
      if (r.files.length) add(box, note('These files are not committed and would be lost:', 'down'), el('pre', 'g-pre', r.files.join('\n')))
      if (r.commits.length) add(box, note('These commits are on no remote. They stay on the branch ' + p.worktree.branch + ':', ''), el('pre', 'g-pre', r.commits.join('\n')))
      add(box, add(el('div', 'g-bar'), twoStep('Remove', function (go) { act(go, 'pipelines/' + p.id + '/cleanup-worktree', { confirm: true }, done) }), button('Cancel', '', close)))
    })
  }

  function openComposer(number) {
    var box = dialog('New Task-to-PR', true)
    var issue = input(number ? String(number) : '', 'Issue number', 'number'), task = area('', 'Or describe the task', 5); task.className = 'g-wide'
    var rounds = input('6', 'Most review rounds, 1 to 10', 'number'), money = input('2', 'Budget in USD', 'number')
    rounds.min = 1; rounds.max = 10; money.min = 0.1; money.step = 0.1
    var floor = select('Act on findings from', [['all', 'every severity'], ['medium', 'medium and up'], ['high', 'high and up']], 'medium')
    var base = select('Base branch', [['', 'default branch']], '')
    read('branches').then(function (r) { if (r.ok) r.branches.forEach(function (name) { var o = el('option', '', name); o.value = name; base.append(o) }) })
    add(box, note('Claude plans first and waits for your go. Nothing is merged for you.'), add(el('div', 'g-bar'), el('span', 'sub', 'Issue #'), issue), task,
      add(el('div', 'g-bar'), el('span', 'sub', 'Rounds'), rounds, el('span', 'sub', 'Budget $'), money, el('span', 'sub', 'Act on'), floor, el('span', 'sub', 'Into'), base),
      add(el('div', 'g-bar'), button('Create pipeline', 'primary', function (b) {
        if (!issue.value.trim() && !task.value.trim()) return problem(b, 'Give an issue number or a task.')
        act(b, 'pipelines', { issue: issue.value.trim() || undefined, task: task.value, maxRounds: rounds.value, maxBudgetUsd: money.value, severityFloor: floor.value, base: base.value || undefined }, function (r) {
          tab = 'pipeline'; shownPipeline = r.pipeline.id; B.createPaginator('git-pipelines').page = 1
          refresh().then(function () { handOver('Start it in the chat', r.pipeline.command, 'Paste this into the chat. Claude reads the task, writes a plan and waits for your go.') })
        })
      }), button('Cancel', '', close)))
  }

  // ---- history and pull requests ----

  function history(box, mine) {
    var pulls = el('section', 'card pad'), commits = el('section', 'card pad'), wait = loading()
    var shown = select('Pull request state', [['open', 'Open'], ['closed', 'Closed'], ['all', 'All']], pullState)
    shown.addEventListener('change', function () { pullState = shown.value; refresh() })
    add(pulls, add(el('div', 'card-head'), el('h3', '', 'Pull requests'), add(el('div', 'g-bar'), shown, button('+ New pull request', 'primary', function () { openPull() }))), wait)
    add(commits, el('h3', '', 'Commits'))
    add(box, pulls, commits)
    readHost('pulls', '&state=' + pullState).then(function (r) {
      if (mine !== draw) return
      wait.remove()
      if (!r.ok) return needs(pulls, r)
      if (!r.pulls.length) pulls.append(B.blank('No pull requests here.'))
      B.pagedList(pulls, 'git-pulls', r.pulls, project + pullState, function (p) {
        var row = el('div', 'g-row'), checks = el('span', 'g-bar')
        add(row, pill(p.merged ? 'merged' : p.draft ? 'draft' : p.state, p.state === 'open' && !p.draft ? 'ok' : ''), el('span', 'g-name', '#' + p.number + '  ' + p.title + '  (' + p.head + ' → ' + p.base + ')'), checks,
          p.sha ? button('Checks', '', function (b) {
            B.busy(b, true)
            read('checks/' + encodeURIComponent(p.sha)).then(function (c) {
              checks.textContent = ''; B.busy(b, false, true)
              if (!c.ok) return checks.append(el('span', 'down', c.error))
              if (!c.checks.length) checks.append(el('span', 'sub', 'no checks'))
              c.checks.slice(0, 8).forEach(function (k) { checks.append(pill(k.name + ': ' + k.state, /^(success|passed)$/.test(k.state) ? 'ok' : /fail|error/.test(k.state) ? 'bad' : 'warn')) })
            })
          }) : null, link(p.url, 'Open'))
        return row
      }, r.pulls.length >= 30 ? '(newest 30 from the host)' : '')
    })
    read('log').then(function (r) {
      if (mine !== draw) return
      if (!r.ok) return commits.append(note(r.error, 'down'))
      if (!r.commits.length) commits.append(B.blank('No commits yet.'))
      B.pagedList(commits, 'git-commits', r.commits, project, function (c) {
        var row = el('div', 'g-row'), name = el('button', 'g-name', c.subject); name.type = 'button'
        name.addEventListener('click', function () {
          var view = dialog(c.short + ' · ' + c.subject, true)
          view.append(loading())
          read('commit/' + c.sha).then(function (out) {
            view.textContent = ''
            if (!out.ok) return view.append(note(out.error, 'down'))
            add(view, patchView(out.text), out.cut ? note('Cut short.') : null)
          })
        })
        add(row, B.copyBadge(c.short, c.sha, 'commit SHA'), name, el('span', 'sub', c.author + ' · ' + new Date(c.ts).toLocaleString()), link(c.url, 'Open'))
        return row
      }, r.commits.length >= 40 ? '(newest 40)' : '')
    })
  }

  function openPull(from) {
    var box = dialog('New pull request', true)
    var head = input(from || (info && info.branch) || '', 'Branch to merge'), base = input((info && info.host && info.host.defaultBranch) || 'main', 'Into branch')
    var title = input('', 'Title'), body = area('', 'Description', 8), issue = input('', 'Fixes issue number'), draftBox = tick('Draft')
    ;[title, body].forEach(function (c) { c.className = 'g-wide' })
    add(box, note('The branch must already be pushed.'), title, body, add(el('div', 'g-bar'), head, el('span', 'sub', '→'), base, issue, draftBox),
      add(el('div', 'g-bar'), button('Create pull request', 'primary', function (b) {
        if (!title.value.trim()) return problem(b, 'A title is needed.')
        act(b, 'pulls', { title: title.value, body: body.value, head: head.value.trim(), base: base.value.trim(), issue: issue.value.trim(), draft: draftBox.box.checked }, function (r) {
          box.textContent = ''
          add(box, note('Pull request #' + r.pull.number + ' created.', ''), link(r.pull.url, 'Open on Host'))
        })
      })))
  }

  // ---- accounts and hosts ----

  function accounts(box, mine) {
    api('hosts').then(function (r) {
      if (mine !== draw) return
      if (!r.ok) return box.append(note(r.error, 'down'))
      add(box, add(el('div', 'g-bar'), button('+ Add Host', 'primary', function () { openHost({}) })),
        note('Sign-ins come from gh, glab, your Git credential manager or SSH. Bandana never writes a token to a file.'))
      var current = info && info.host && info.host.host
      r.hosts.slice().sort(function (a, b) { return (b.host === current) - (a.host === current) }).forEach(function (p) {
        var card = el('section', 'card pad g-stack'), state = el('div', 'g-stack')
        add(card, add(el('div', 'g-bar'), el('h3', 'grow', p.host), pill(p.type), p.host === current ? pill('this repository', 'ok') : null, p.disconnected ? pill('disconnected', 'warn') : null),
          note((p.apiBase || 'no API profile') + ' · default branch ' + p.defaultBranch),
          add(el('div', 'g-bar'), button('Check sign-in', '', function () { authCard(state, p) }), button('Configure', '', function () { openHost(p) }),
            p.builtin ? null : twoStep('Remove host', function (b) { api('hosts/' + p.id, 'DELETE').then(function (out) { if (!out.ok) return problem(b, out.error); refresh() }) })), state)
        box.append(card)
        if (p.host === current) authCard(state, p)
      })
    })
  }

  function authCard(box, p, polls) {
    var mine = draw
    if (!polls) { box.textContent = ''; box.append(note('Checking…', 'none')) }
    api('auth/status?host=' + encodeURIComponent(p.host) + (project ? '&project=' + project : '')).then(function (r) {
      if (mine !== draw || !box.isConnected) return
      box.textContent = ''
      if (!r.ok) return box.append(note(r.error, 'down'))
      var rows = []
      if (r.account) rows.push('Signed in as @' + r.account)
      if (r.cli) rows.push(r.cli.name + ': ' + (r.cli.installed ? (r.cli.signedIn ? 'signed in' : 'installed, not signed in') : 'not installed'))
      rows.push('Credential helper: ' + (r.vault.helpers.join(', ') || 'none') + (r.vault.usable ? ' (OS vault)' : ' (not an OS vault: tokens are not saved from here)'))
      rows.push('Stored credential: ' + (r.vault.stored ? 'yes' + (r.vault.account ? ' (' + r.vault.account + ')' : '') : 'no'))
      if (r.ssh) rows.push('SSH: ' + (r.ssh.checked ? (r.ssh.ok ? 'works' : 'failed: ' + r.ssh.note) : 'not checked'))
      rows.forEach(function (t) { box.append(note(t)) })
      if (r.error) box.append(note(r.error, 'down'))
      if (r.sso) add(box, note('This organisation needs SAML single sign-on for your token.', 'down'), add(el('div', 'g-bar'), link(r.sso.url, 'Authorise SSO')))
      var login = r.login || {}
      if (login.running) {
        box.append(note('Waiting for the browser sign-in…' + (login.code ? ' Enter the code ' + login.code : ''), ''))
        // The server gives up after five minutes, and so does this.
        if ((polls || 0) < 100) setTimeout(function () { if (box.isConnected && mine === draw) authCard(box, p, (polls || 0) + 1) }, 3000)
        return
      }
      if (login.message) box.append(note(login.message))
      box.append(note('Token scopes: ' + r.scopes))
      var token = input('', 'Paste a token', 'password'); token.autocomplete = 'off'
      var user = input('', 'User name (optional)')
      var bar = el('div', 'g-bar')
      add(bar, button('Connect (browser sign-in)', 'primary', function (b) {
        b.disabled = true
        api('auth/connect', 'POST', { host: p.host, browser: true }).then(function (out) {
          b.disabled = false
          if (!out.ok) return say(out.error, true)
          if (out.started === false) return say(out.message + ' ' + out.manual, true)
          authCard(box, p, 1)
        })
      }), r.disconnected ? button('Reconnect', '', function () { api('auth/connect', 'POST', { host: p.host }).then(function () { refresh() }) }) : null)
      var save = el('div', 'g-bar')
      add(save, user, token, button('Save to OS vault', '', function (b) {
        var secret = token.value
        // Cleared at once, whatever the answer.
        token.value = ''
        if (!secret) return say('Paste a token first.', true)
        b.disabled = true
        api('auth/connect', 'POST', { host: p.host, token: secret, username: user.value.trim() }).then(function (out) {
          b.disabled = false
          if (!out.ok) return say(out.error + (out.command ? ' Run: ' + out.command : ''), true)
          tell('Saved to the OS vault.'); authCard(box, p)
        })
      }))
      add(box, bar, save)
      if (!r.disconnected) {
        var forget = tick('Also remove the stored Git credential'), signOut = tick('Also run gh auth logout (signs gh out for every program)')
        add(box, forget, r.cli && r.cli.name === 'gh' && r.cli.signedIn ? signOut : null, add(el('div', 'g-bar'), twoStep('Disconnect', function (b) {
          b.disabled = true
          api('auth/disconnect', 'POST', { host: p.host, confirm: true, forget: forget.box.checked, signOutCli: signOut.box.checked }).then(function (out) {
            if (!out.ok) return say(out.error, true)
            refresh()
          })
        })))
      }
    })
  }

  function openHost(p) {
    var box = dialog(p.id ? 'Configure ' + p.host : 'Add Host')
    var host = input(p.host, 'Host, such as git.company.example'); host.readOnly = Boolean(p.id)
    var type = select('Type', [['github', 'GitHub'], ['ghes', 'GitHub Enterprise Server'], ['gitlab', 'GitLab'], ['gitea', 'Gitea / Forgejo'], ['generic', 'Generic Git host']], p.type || 'ghes')
    var apiBase = input(p.apiBase, 'API base URL (empty for the usual one)'), branch = input(p.defaultBranch || 'main', 'Default branch'), remote = input(p.remote || 'origin', 'Remote name')
    var local = tick('Local development (allows a loopback address)'), plain = tick('Allow plain http (sends the token unencrypted)')
    local.box.checked = Boolean(p.localDev); plain.box.checked = Boolean(p.allowHttp)
    var confirmApi = tick('Send this host’s credential to the other API host named above')
    confirmApi.hidden = true
    ;[host, type, apiBase, branch, remote].forEach(function (c) { c.className = 'g-wide' })
    var wrong = note('', 'down')
    var ca = note('A private certificate authority: add it to the system trust store, set git config --global http.https://<host>/.sslCAInfo <ca.pem>, or start Bandana with NODE_EXTRA_CA_CERTS=<ca.pem>. Verification is never turned off. Single sign-on is authorised on the host after signing in.')
    add(box, host, type, apiBase, branch, remote, local, plain, ca, confirmApi, wrong, add(el('div', 'g-bar'), button('Save', 'primary', function (b) {
      var body = { host: host.value.trim(), type: type.value, apiBase: apiBase.value.trim(), defaultBranch: branch.value.trim(), remote: remote.value.trim(), localDev: local.box.checked, allowHttp: plain.box.checked, confirmApiHost: confirmApi.box.checked }
      b.disabled = true
      api(p.id ? 'hosts/' + p.id : 'hosts', p.id ? 'PATCH' : 'POST', body).then(function (r) {
        b.disabled = false
        if (!r.ok) {
          wrong.textContent = r.error
          if (r.needsConfirm === 'apiHost') confirmApi.hidden = false
          return
        }
        close(); refresh()
      })
    })))
  }

  // ---- with the Sessions tab ----

  byId('g-offline').hidden = true
  byId('g-live').hidden = false
  // Called when the view is shown or another session is picked.
  B.git = function (conflictsFirst) {
    if (conflictsFirst) tab = 'conflicts'
    load()
  }
  // An address that opens this view shows it before this script has run.
  if (!byId('g-panel').hidden) load()
})()`
