// How a Task-to-PR pipeline looks: the picker, the three lanes, the findings and the ledger. It only draws, so the
// saved page can use it too. What a button does comes from its caller, and without a caller there are no buttons.
// Everything a repository or a host wrote reaches the page as text.

// Lane colours: you, the agent, the fresh reviewer.
const DARK = '--l1:#5eead4;--l1bg:#12332f;--l2:#b9acff;--l2bg:#272348;--l3:#f9a8d4;--l3bg:#421f35'

export const PIPELINE_CSS = `:root{--l1:#0f766e;--l1bg:#e3f6f3;--l2:#5036c9;--l2bg:#edeafd;--l3:#b3175c;--l3bg:#fdeaf3}:root[data-theme=dark]{${DARK}}@media (prefers-color-scheme:dark){:root[data-theme=system]{${DARK}}}
.pl{display:flex;flex-direction:column;gap:12px;min-width:0}.pl p{margin:0}.pl-picks{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.pl-pick{max-width:100%;border:1px solid var(--line2);background:var(--card);color:var(--text);font:inherit;font-size:12.5px;padding:5px 12px;border-radius:999px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:background-color var(--ease),border-color var(--ease)}.pl-pick:hover{background:var(--bg-hover)}.pl-pick.on{border-color:var(--l2);background:var(--l2bg);color:var(--l2);font-weight:600}
.pl-stats{display:flex;flex-wrap:wrap;gap:8px}.pl-stat{flex:1 1 110px;border:1px solid var(--line);border-radius:var(--radius);padding:8px 10px;background:var(--bg-subtle);min-width:0;overflow-wrap:anywhere}.pl-stat b{display:block;color:var(--head);font-size:14px;font-variant-numeric:tabular-nums}.pl-stat .up{color:var(--ok)}.pl-stat .down{color:var(--bad)}
.pl-scroll{overflow-x:auto}.pl-lanes{position:relative;min-width:540px;padding-bottom:12px;isolation:isolate}.pl-lanes::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:10px;background:linear-gradient(to right,var(--l1bg) 0 33.333%,var(--l2bg) 33.333% 66.667%,var(--l3bg) 66.667%);opacity:.55}
.pl-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.pl-heads{padding:10px 0 12px;text-align:center;font-weight:700;font-size:13px}.pl-heads .l1{color:var(--l1)}.pl-heads .l2{color:var(--l2)}.pl-heads .l3{color:var(--l3)}
.pl-node{margin:0 22px;border:1px solid var(--line2);border-left:4px solid var(--lane);border-radius:10px;background:var(--card);padding:8px 10px;min-width:0;box-shadow:var(--shadow-sm);transition:border-color var(--ease),box-shadow var(--ease),opacity var(--ease)}.pl-node.l1{--lane:var(--l1);grid-column:1}.pl-node.l2{--lane:var(--l2);grid-column:2}.pl-node.l3{--lane:var(--l3);grid-column:3}
.pl-node:hover{box-shadow:var(--shadow-card)}.pl-node.todo{border-style:dashed;border-left-style:solid;box-shadow:none}.pl-node.todo .pl-name{color:var(--faint)}.pl-node.picked{border-color:var(--lane)}.pl-node.active{border-color:var(--lane);animation:plpulse 2.4s ease-in-out infinite}.pl-node.paused{border-color:var(--warn);background:var(--warnbg)}.pl-node .actions{margin-top:8px;gap:6px}.pl-node .sub{display:block;overflow-wrap:anywhere}.pl-node.paused .sub{color:var(--warn)}
.pl-name{display:flex;align-items:center;gap:6px;width:100%;border:0;padding:0;background:none;color:var(--head);font:inherit;font-size:13px;font-weight:600;text-align:left;cursor:pointer;overflow-wrap:anywhere}.pl-name svg{width:15px;height:15px;flex:none;fill:none;stroke:var(--ok);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}.pl-name i{width:8px;height:8px;margin:0 3px;flex:none;border-radius:50%;background:var(--line2)}.active .pl-name i{background:var(--lane)}.paused .pl-name i{background:var(--warn)}
@keyframes plpulse{50%{box-shadow:0 0 0 5px color-mix(in srgb,var(--lane) 22%,transparent)}}
.pl-flow{position:relative;height:28px}.pl-flow>svg{position:absolute;inset:0;width:100%;height:22px;overflow:visible;fill:none;stroke:var(--faint);stroke-width:1.6}.pl-flow .pl-tip{position:absolute;top:auto;right:auto;bottom:0;width:10px;height:8px;transform:translateX(-50%);fill:var(--faint)}.pl-flow.done>svg{stroke:var(--ok)}.pl-flow.done .pl-tip{fill:var(--ok)}
.pl-loop{position:relative;border:2px dashed var(--l3);border-radius:12px;padding:30px 0 14px}.pl-loop>b{position:absolute;top:6px;left:12px;font-size:12px;color:var(--l3)}.pl-back{position:absolute;right:8px;top:48px;bottom:34px;width:13px;border:1.6px dashed var(--l3);border-left:0;border-radius:0 8px 8px 0}.pl-back svg{position:absolute;left:-2px;top:-5px;width:8px;height:10px;fill:var(--l3)}
.pl-find{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)}.pl-find>.grow{flex:1 1 260px;min-width:0;overflow-wrap:anywhere}.pl-find code{font:12px/1.6 ui-monospace,Consolas,monospace;color:var(--muted)}.pl-find blockquote{margin:4px 0;padding:2px 0 2px 10px;border-left:3px solid var(--line2);color:var(--muted);font-size:13px;white-space:pre-wrap}.pl-find .btn{margin-left:auto}.pl .sev-critical{background:var(--bad);color:var(--card)}
.pl-pre{font:12px/1.6 ui-monospace,Consolas,monospace;background:var(--track);border-radius:6px;padding:8px;max-height:280px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}.pl-list{margin:0;padding-left:18px;overflow-wrap:anywhere}.pl-stop{border:1px solid var(--warn);background:var(--warnbg);color:var(--warn);border-radius:var(--radius);padding:10px 12px;display:flex;flex-direction:column;gap:8px}
@media (max-width:760px){.pl-node{margin:0 14px}.pl-back{right:3px;width:9px}}`

export const PIPELINE = String.raw`(function () {
  var B = window.bandana, h = B.h
  var WHERE = { github: 'GitHub', ghes: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea', local: 'this machine' }
  // id, label, lane: 1 you, 2 the agent, 3 the fresh reviewer. The four from review to next repeat.
  var STEPS = [['task', 'Task', 1], ['plan', 'Plan', 2], ['go', 'You say go', 1], ['tree', 'Worktree + branch', 2], ['code', 'Code + tests + Pre-gate', 2], ['pr', 'Open PR', 2],
    ['review', 'Fresh Review', 3], ['comments', 'Inline Comments', 3], ['judge', 'Judge Each Finding', 2], ['next', 'Next Round', 3], ['clean', 'Clean PR', 2], ['merge', 'You press merge', 1]]
  var STATES = { draft: 'Reading the task', planned: 'Planning', awaiting_go: 'Waiting for your go', worktree_ready: 'Coding', implementing: 'Coding', pre_review_gate: 'Pre-gate passed', pr_open: 'PR open', reviewing: 'Reviewing', judging: 'Judging', awaiting_human: 'Needs you', clean_pr: 'Clean PR', merged: 'Merged', aborted: 'Stopped' }
  // The step on show, by pipeline, so drawing again keeps it.
  var picked = {}

  function el(tag, cls, text) { return h(tag, cls, text) }
  function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.append(arguments[i]); return parent }
  function pill(text, tone) { return el('span', 'pill' + (tone ? ' ' + tone : ''), text) }
  function note(text, cls) { return el('p', cls === undefined ? 'sub' : cls, text) }
  function when(ms) { return ms ? new Date(ms).toLocaleString() : '' }
  function icon(d, box, cls) { var s = B.svg('svg', { viewBox: box, 'aria-hidden': 'true' }); if (cls) s.setAttribute('class', cls); B.svg('path', { d: d }, s); return s }
  function link(url, text) {
    if (!/^https?:\/\//.test(url || '')) return null
    var a = el('a', 'btn small', text); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a
  }
  function bullets(items) { var ul = el('ul', 'pl-list'); items.forEach(function (t) { ul.append(el('li', '', t)) }); return ul }
  function fact(name, value) { return value === null || value === undefined || value === '' ? null : add(el('div', 'fact'), el('span', '', name), el('span', '', String(value))) }

  function label(s) {
    var state = STATES[s.state] || s.state
    if (s.state === 'awaiting_go' && s.approved) state = 'Approved'
    return (s.issue ? '#' + s.issue + ' ' : '') + s.title + ' · ' + (s.round && ['clean_pr', 'merged', 'aborted'].indexOf(s.state) < 0 ? 'Round ' + s.round + '/' + s.maxRounds + ' · ' : '') + state
  }

  // ---- where it is ----

  function at(p) {
    var state = p.state
    if (state === 'aborted') state = p.history.filter(function (x) { return x.state !== 'aborted' }).pop().state
    if (state === 'awaiting_go') return p.goApprovedAt ? 'tree' : 'go'
    if (state === 'implementing') return p.rounds.length ? 'judge' : 'code'
    if (state === 'pre_review_gate') return !p.pr ? 'pr' : p.rounds.length ? 'next' : 'review'
    return { draft: 'plan', planned: 'plan', worktree_ready: 'code', pr_open: 'review', reviewing: 'review', judging: 'judge', awaiting_human: 'judge', clean_pr: 'merge', merged: '' }[state]
  }
  function order(id) { return STEPS.map(function (s) { return s[0] }).indexOf(id) }

  function entered(p, state) { var x = p.history.filter(function (e) { return e.state === state })[0]; return x ? x.at : 0 }
  // Time spent in a state, all visits together.
  function spent(p, states) {
    return p.history.reduce(function (sum, e, i) { var end = p.history[i + 1]; return sum + (end && states.indexOf(e.state) >= 0 ? end.at - e.at : 0) }, 0)
  }
  function took(p, id) {
    var ms = { plan: spent(p, ['draft', 'planned']), go: p.goApprovedAt ? p.goApprovedAt - entered(p, 'awaiting_go') : 0, tree: p.goApprovedAt ? entered(p, 'worktree_ready') - p.goApprovedAt : 0,
      code: entered(p, 'pre_review_gate') - entered(p, 'worktree_ready'), pr: entered(p, 'pr_open') - entered(p, 'pre_review_gate'), review: spent(p, ['reviewing']), judge: spent(p, ['judging']) }[id]
    return ms > 0 ? B.time(ms) : ''
  }
  function reviewCost(p) { return p.spend.entries.reduce(function (n, e) { return n + (e.round && typeof e.usd === 'number' && (!e.agent || /review/i.test(e.agent)) ? e.usd : 0) }, 0) }

  // ---- the lanes ----

  function flow(from, to, done) {
    var x = function (lane) { return lane * 200 - 100 }
    var box = el('div', 'pl-flow' + (done ? ' done' : '')), line = B.svg('svg', { viewBox: '0 0 600 22', preserveAspectRatio: 'none', 'aria-hidden': 'true' })
    B.svg('path', { d: 'M' + x(from) + ' 0V10H' + x(to) + 'V22', 'vector-effect': 'non-scaling-stroke' }, line)
    var tip = icon('M0 0H10L5 8Z', '0 0 10 8', 'pl-tip'); tip.setAttribute('style', 'left:' + (x(to) / 6) + '%')
    return add(box, line, tip)
  }

  function lanes(p, acts, pick) {
    var now = at(p), here = now ? order(now) : STEPS.length, box = el('div', 'pl-lanes'), into = box, last = 0
    var heads = el('div', 'pl-row pl-heads')
    add(box, add(heads, el('span', 'l1', 'You'), el('span', 'l2', 'Agent'), el('span', 'l3', 'Fresh Reviewer')))
    STEPS.forEach(function (s, i) {
      var id = s[0], done = i < here, live = id === now, tone = done ? 'done' : !live ? 'todo' : p.state === 'aborted' ? 'todo' : p.stop ? 'paused' : 'active'
      if (id === 'clean') into = box
      if (last && id !== 'review') into.append(flow(last, s[2], done || live))
      if (id === 'review') {
        box.append(flow(last, s[2], done || live))
        into = el('div', 'pl-loop')
        add(into, el('b', '', 'Review Loop · Round ' + p.rounds.length + ' / ' + p.limits.maxRounds), add(el('span', 'pl-back'), icon('M8 0V10L0 5Z', '0 0 8 10')))
        box.append(into)
      }
      var node = el('div', 'pl-node l' + s[2] + ' ' + tone + (picked[p.id] === id ? ' picked' : '')), name = el('button', 'pl-name')
      name.type = 'button'; name.setAttribute('aria-pressed', String(picked[p.id] === id))
      if (live) name.setAttribute('aria-current', 'step')
      add(name, done ? icon('M4 12l5 5L20 6', '0 0 24 24') : el('i'), el('span', '', s[1]))
      name.addEventListener('click', function () { pick(id) })
      var cost = id === 'review' && reviewCost(p), told = [done || id === 'review' || id === 'judge' ? took(p, id) : '', cost ? B.money(cost) : ''].filter(Boolean).join(' · ')
      add(node, name)
      if (live && p.stop) node.append(el('span', 'sub', p.stop.message))
      else if (live && p.busy) node.append(el('span', 'sub', 'Running ' + p.busy + '…'))
      else if (told) node.append(el('span', 'sub', told))
      if (live && acts) add(node, stepButtons(p, id, acts))
      add(into, add(el('div', 'pl-row'), node))
      last = s[2]
    })
    return add(el('div', 'pl-scroll'), box)
  }

  function row() { var box = el('div', 'actions'), any = false; for (var i = 0; i < arguments.length; i++) if (arguments[i]) { box.append(arguments[i]); any = true } return any ? box : null }
  function stepButtons(p, id, acts) {
    if (p.state === 'aborted') return null
    if (id === 'go') return row(acts.approve(p), acts.revise(p))
    if (id === 'merge') return row(link(p.pr && p.pr.url, 'Open on Host ↗'), p.pr && p.pr.mode === 'remote' ? acts.merge(p) : null)
    return null
  }

  // ---- one step in full ----

  function planOf(p) {
    if (!p.plan) return [note('No plan yet.', 'none')]
    return [note(p.plan.goal, ''), p.plan.steps.length ? bullets(p.plan.steps) : null, fact('Files', p.plan.files.join(', ')), fact('Tests', p.plan.testCommand || 'none: ' + p.plan.noTests), p.plan.risks.length ? fact('Risks', p.plan.risks.join('; ')) : null]
  }
  function threads(p) { return p.findings.filter(function (f) { return f.sync !== 'local' }) }
  function resolved(p) { return threads(p).filter(function (f) { return f.threadResolved }).length + ' of ' + threads(p).length }

  function gateOf(p) {
    var g = p.gate
    if (!g) return [note('The pre-gate has not run yet. It costs no tokens.', 'none')]
    return [
      g.problems.length ? bullets(g.problems) : note('Passed at ' + String(g.sha).slice(0, 10) + '.', 'up'),
      fact('Change', B.plural(g.stats.files, 'file') + ', +' + g.stats.added + ' -' + g.stats.deleted + (g.stats.debt ? ', ' + B.plural(g.stats.debt, 'new debt marker') : '')),
      fact('Outside the plan', g.scope.unexpected.join(', ')),
      fact('Lines that look like secrets', g.secrets.hard.concat(g.secrets.soft).map(function (x) { return x.path + (x.line ? ':' + x.line : '') }).join(', ')),
      g.tests.command ? fact('Tests', g.tests.command + ' · ' + g.tests.status.replace('_', ' ') + (g.tests.durationMs ? ' in ' + B.time(g.tests.durationMs) : '')) : null,
      g.tests.tail && !g.passed ? el('pre', 'pl-pre', g.tests.tail) : null,
    ]
  }

  var DETAILS = {
    task: function (p) { return [fact('From', p.task.issue ? 'issue #' + p.task.issue : 'a typed task'), fact('Base branch', p.base), p.task.text ? el('pre', 'pl-pre', p.task.text) : null, p.task.untrusted ? note('Written on the host. Claude gets it fenced as untrusted text.') : null, link(p.task.url, 'Open issue ↗')] },
    plan: planOf,
    go: function (p) { return (p.goApprovedAt ? [note('Approved ' + when(p.goApprovedAt) + (p.approval && p.approval.via === 'chat' ? ' in the chat.' : ' on the Dashboard.'), 'up')] : [note('Nothing is created or changed before you say go.', '')]).concat(planOf(p)) },
    tree: function (p) {
      var w = p.worktree, live = p.live || {}
      if (!w) return [note('Made after you say go. Your own checkout is never touched.', 'none')]
      return [fact('Branch', w.branch), fact('Folder', w.path + (w.removedAt ? ' (removed)' : '')), fact('Started from', p.base + ' at ' + String(w.baseSha).slice(0, 10)), fact('Checkpoint', w.checkpoint), w.warnings.length ? bullets(w.warnings) : null,
        fact('Uncommitted files', (live.files || []).join(', ')), fact('Commits only on this machine', (live.commits || []).length || '')]
    },
    code: gateOf,
    pr: function (p) {
      if (!p.pr) return [note('Opened once the pre-gate passes.', 'none')]
      if (p.pr.mode === 'local') return [note('Local review: the branch ' + p.worktree.branch + ' stays on this machine, ready to push.', '')]
      var checks = el('div', 'actions'); p.pr.ci.checks.slice(0, 12).forEach(function (c) { checks.append(pill(c.name + ': ' + c.state)) })
      return [fact('Pull request', '#' + p.pr.number + ' on ' + p.pr.host + (p.pr.draft ? ' (draft)' : '')), fact('Into', p.base), fact('Checks', p.pr.ci.state), checks, fact('Read', when(p.pr.syncedAt)), link(p.pr.url, 'Open on Host ↗')]
    },
    review: function (p) {
      if (!p.rounds.length) return [note('Each round starts a new reviewer. It gets the task, the plan, the diff and the rejected findings, and nothing from the chat.', 'none')]
      return p.rounds.slice().reverse().map(function (r) { return fact('Round ' + r.n, r.endedAt ? B.plural(r.raised, 'finding') + (r.belowFloor ? ', ' + r.belowFloor + ' below the floor' : '') + ' · ' + B.time(r.endedAt - r.startedAt) : 'reviewing now') })
    },
    comments: function (p) {
      var others = p.pr ? p.pr.others : []
      return [note(p.pr && p.pr.mode === 'remote' ? 'One comment per finding on ' + WHERE[p.pr.type] + '. Threads resolved: ' + resolved(p) + '.' : 'Kept on this machine: there is no pull request on a host.', '')]
        .concat(others.length ? [note('Still open, by other people:', 'down')] : [], others.map(function (o) { return fact(o.author + (o.file ? ' on ' + o.file + (o.line ? ':' + o.line : '') : ''), o.body || '(text only on the live board)') }))
    },
    judge: function (p) { var c = p.counts; return [note('Each finding is fixed, rejected with a reason, or handed to you.', ''), fact('Open', c.open), fact('Fixed', c.fixed), fact('Rejected', c.rejected), fact('Needs you', c.needs_human)] },
    next: function (p) { return [fact('Rounds', p.rounds.length + ' of at most ' + p.limits.maxRounds), fact('Findings below this are only logged', p.limits.severityFloor), fact('Budget', B.money(p.limits.maxBudgetUsd) + (p.limits.maxTokens ? ' or ' + B.tok(p.limits.maxTokens) + ' tokens' : '')), note('The loop also stops when two rounds raise the same finding, or a fix undoes an earlier one.')] },
    clean: function (p) { return p.cleanSha ? [note('A fresh reviewer found nothing more at ' + p.cleanSha.slice(0, 10) + '.', 'up')] : [note('Reached when a fresh round finds nothing, every thread is answered, the tests pass and the secret scan is clean.', 'none')] },
    merge: function (p) { return [note(p.state === 'merged' ? 'Merged.' : p.pr && p.pr.mode === 'local' ? 'Merge ' + p.worktree.branch + ' into ' + p.base + ' yourself, or push it.' : 'Only you merge. Bandana never does it on its own.', '')] },
  }

  function detail(p, acts) {
    var id = picked[p.id], box = el('section', 'card pad pl')
    add(box, el('h3', '', STEPS[order(id)][1]))
    DETAILS[id](p).forEach(function (n) { if (n) box.append(n) })
    var more = acts && acts.step(p, id); if (more) box.append(more)
    return box
  }

  // ---- the strip of numbers ----

  function stat(name, value, tone, more) { return add(el('div', 'pl-stat'), el('span', 'sub', name), el('b', tone || '', value), more ? el('span', 'sub', more) : null) }
  function strip(p) {
    var c = p.counts, g = p.gate, s = p.spend, over = s.usd !== null && s.usd >= p.limits.maxBudgetUsd
    var tests = g ? { passed: 'pass', none: 'none', skipped: 'not run', failed: 'fail', timed_out: 'too slow' }[g.tests.status] : 'not run'
    var ci = p.pr && p.pr.mode === 'remote' ? p.pr.ci.state : 'local'
    return add(el('div', 'pl-stats'),
      stat('Rounds', p.rounds.length + ' / ' + p.limits.maxRounds),
      stat('Findings', c.open + c.needs_human + ' open', c.open + c.needs_human ? 'down' : '', c.fixed + ' fixed, ' + c.rejected + ' rejected'),
      stat('Tests', tests, tests === 'pass' ? 'up' : tests === 'fail' || tests === 'too slow' ? 'down' : ''),
      stat('Secret scan', g ? { clean: 'clean', check: 'needs a look', blocked: 'blocked' }[g.secrets.status] : 'not run', g ? (g.secrets.status === 'clean' ? 'up' : 'down') : ''),
      stat('Scope', g ? (g.scope.count ? B.plural(g.scope.count, 'file') + ' outside' : 'as planned') : 'not run', g && g.scope.count ? 'down' : ''),
      stat('CI', ci, ci === 'passing' ? 'up' : ci === 'failing' ? 'down' : ''),
      stat('Subagent spend', (s.usd === null ? 'unknown' : B.money(s.usd)) + ' of ' + B.money(p.limits.maxBudgetUsd), over ? 'down' : '', s.tokens === null ? 'your chat is not counted' : B.tok(s.tokens) + ' tokens, your chat not counted'))
  }

  // ---- findings ----

  function synced(p, f) {
    var host = WHERE[p.pr ? p.pr.type : 'local'], answered = f.status === 'fixed' || f.status === 'rejected'
    if (f.sync === 'resolved') return pill('Resolved on ' + host, 'ok')
    if (f.sync === 'replied') return pill('Replied on ' + host, 'ok')
    if (f.sync === 'posted') return pill(answered ? 'Answer not sent yet' : 'Comment on ' + host, answered ? 'warn' : '')
    return pill(answered ? 'Replied locally' : 'Only here')
  }
  function verdict(f) {
    if (f.status === 'fixed') return pill('Fixed in ' + String(f.resolutionCommit).slice(0, 10), 'ok')
    return f.status === 'rejected' ? pill('Rejected') : f.status === 'needs_human' ? pill('Needs Human', 'warn') : pill('Open', 'bad')
  }
  function findings(p, acts) {
    var box = el('section', 'card pad'), list = p.findings.slice().reverse()
    box.append(el('h3', '', 'Findings (' + list.length + ')'))
    if (!list.length) box.append(note('No findings yet.', 'none'))
    B.pagedList(box, 'pl-findings', list, p.id, function (f) {
      var text = add(el('div', 'grow'), el('b', '', f.title), el('div', '', '')), low = f.severity === 'low'
      text.childNodes[1].append(el('code', '', f.file + (f.line ? ':' + f.line : '')), el('span', 'sub', ' round ' + f.round))
      if (f.detail) text.append(el('blockquote', '', f.detail))
      if (f.suggestedFix) text.append(note('Suggested: ' + f.suggestedFix))
      if (f.replyText) text.append(note(f.replyText, ''))
      if (f.repeatOf) text.append(note('Looks like ' + f.repeatOf + ', which was rejected earlier.'))
      if (f.humanNote) text.append(note('You: ' + f.humanNote))
      return add(el('div', 'pl-find'), pill(f.severity, f.severity === 'critical' ? 'sev-critical' : f.severity === 'high' ? 'bad' : low ? '' : 'warn'), text, verdict(f), synced(p, f), acts ? acts.override(p, f) : null)
    })
    return box
  }
  function ledger(p) {
    var box = el('section', 'card pad')
    add(box, el('h3', '', 'Rejected Findings Ledger (' + p.ledger.length + ')'), note('Each new reviewer gets this list, so a rejected finding is not raised again.'))
    B.pagedList(box, 'pl-ledger', p.ledger.slice().reverse(), p.id, function (l) {
      return add(el('div', 'pl-find'), add(el('div', 'grow'), el('b', '', l.summary), el('div', 'sub', l.file + (l.line ? ':' + l.line : '') + ' · round ' + l.round), note('Rejected: ' + l.rejectionReason, '')),
        l.by === 'human' ? pill('by you') : l.by === 'floor' ? pill('below the floor') : null, l.overriddenByHuman ? pill('overridden by you', 'warn') : null)
    })
    return box
  }

  // ---- the whole ----

  B.pipelinePicks = function (list, current, pick) {
    var box = el('div', 'pl-picks')
    list.forEach(function (s) {
      var b = el('button', 'pl-pick' + (s.id === current ? ' on' : ''), label(s)); b.type = 'button'; b.title = label(s)
      b.setAttribute('aria-pressed', String(s.id === current))
      b.addEventListener('click', function () { pick(s.id) })
      box.append(b)
    })
    return box
  }
  // acts makes the buttons of the live board: approve, revise, merge, override, step and stop. Without it nothing acts.
  B.pipelineView = function (box, p, acts) {
    var now = at(p) || 'merge'
    // The view follows the work until another step is picked.
    if (!picked[p.id] || picked[p.id + ':at'] !== now) { picked[p.id] = now; picked[p.id + ':at'] = now }
    var body = el('div', 'pl')
    function draw() {
      body.textContent = ''
      var title = add(el('div', 'actions'), el('h3', '', (p.task.issue ? '#' + p.task.issue + ' ' : '') + p.title), pill(STATES[p.state] || p.state, p.stop ? 'warn' : p.state === 'clean_pr' || p.state === 'merged' ? 'ok' : ''))
      add(body, title, strip(p))
      if (p.stop) body.append(add(el('div', 'pl-stop'), el('b', '', p.stop.message), acts ? acts.stop(p) : null))
      p.notices.slice(-3).forEach(function (n) { body.append(note(n.text)) })
      add(body, lanes(p, acts, function (id) { picked[p.id] = id; draw() }), detail(p, acts), findings(p, acts), ledger(p))
    }
    box.append(body); draw()
  }
  // The saved copy of the board: the same picture, read-only.
  B.pipelineSaved = function (box, list) {
    if (!list || !list.length) return
    var card = el('section', 'card pad pl'), current = list[0].id
    function draw() {
      card.textContent = ''
      add(card, el('h3', '', 'PR Pipeline'), note('A saved copy, read-only. Host and worktree actions need the live board at 127.0.0.1: open it with Dashboard in the band.', 'down'))
      card.append(B.pipelinePicks(list.map(function (p) { return { id: p.id, title: p.project + ': ' + p.title, issue: p.task.issue, state: p.state, approved: Boolean(p.goApprovedAt), round: p.rounds.length, maxRounds: p.limits.maxRounds } }), current, function (id) { current = id; draw() }))
      B.pipelineView(card, list.filter(function (p) { return p.id === current })[0], null)
    }
    box.append(card); draw()
  }
})()`
