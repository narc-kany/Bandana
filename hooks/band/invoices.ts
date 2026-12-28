// The board's Invoices tab: the form on the left, the server's rendering of the invoice on the right. It is
// added only to the page the local server serves; every other copy shows the note in the markup. The browser
// computes no money: each change asks the server, which also renders the print and download versions.

export const INVOICES_CSS = `.inv-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:var(--gap);margin-bottom:var(--gap)}.inv-card{border-top:5px solid var(--c);padding:12px 16px;display:flex;flex-direction:column;gap:6px}.inv-card b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inv-grid{display:grid;grid-template-columns:minmax(300px,400px) minmax(0,1fr);gap:16px;align-items:start}#inv-form{display:flex;flex-direction:column;gap:10px;border:0;margin:0;padding:0;min-width:0}
#inv-form details{background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow-card)}#inv-form summary{display:flex;justify-content:space-between;align-items:center;gap:8px;list-style:none;cursor:pointer;font-weight:600;color:var(--head);padding:10px 14px;border-radius:11px}#inv-form summary::-webkit-details-marker{display:none}#inv-form summary:hover{background:var(--bg-subtle)}
#inv-form summary::after{content:"";flex:none;width:7px;height:7px;margin:0 3px;border:solid var(--faint);border-width:0 2px 2px 0;transform:rotate(45deg);transition:transform var(--ease)}#inv-form details[open]>summary::after{transform:rotate(225deg)}#inv-form>details[open]>summary{border-bottom:1px solid var(--line);border-radius:11px 11px 0 0}
#inv-form details>div{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 10px;padding:14px}#inv-form details details{box-shadow:none}#inv-form details details>*:not(summary){margin:0 14px 6px}#inv-form details details>.rows{margin:0}#inv-form details details .check{display:flex;margin:0 14px 7px}#inv-form details details .check span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (prefers-reduced-motion:no-preference){#inv-form{interpolate-size:allow-keywords}#inv-form>details::details-content{height:0;overflow:clip;transition:height .2s cubic-bezier(.2,0,0,1),content-visibility .2s allow-discrete}#inv-form>details[open]::details-content{height:auto}}
#inv-form .btn{align-self:end;min-height:var(--ctl);font-size:13px}#inv-form .btn.wide{justify-self:start}
#inv-form .wide{grid-column:1/-1}#inv-form .field input,#inv-form .field select,#inv-form textarea{width:100%}
.drop{display:flex;flex-direction:column;align-items:center;gap:6px;border:1.5px dashed var(--line2);border-radius:10px;padding:14px 12px;text-align:center;cursor:pointer;transition:background-color var(--ease),border-color var(--ease),box-shadow var(--ease)}.drop *{pointer-events:none}.drop:hover{background:var(--bg-subtle);border-color:var(--green)}.drop.over{background:var(--okbg);border-color:var(--green);box-shadow:inset 0 0 0 1px var(--green)}.drop svg{width:22px;height:22px;fill:none;stroke:var(--faint);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.drop:hover svg,.drop.over svg{stroke:var(--ok)}.drop img{display:block;max-height:56px;max-width:100%}
.sw{width:26px;height:26px;border-radius:50%;border:2px solid var(--card);box-shadow:0 0 0 1px var(--line2);cursor:pointer;background:var(--c)}.sw.on{box-shadow:0 0 0 3px var(--text)}
#inv-paper{padding:2px}.inv-actions{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;align-items:center;margin:16px 0;padding:8px;background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow-card)}
.inv-actions button{display:inline-flex;align-items:center;min-height:var(--ctl);padding:0 12px;background:transparent;border:1px solid transparent;border-radius:var(--radius);font:inherit;font-size:13px;font-weight:600;color:var(--head);cursor:pointer;text-decoration:underline transparent;text-underline-offset:4px;transition:background-color var(--ease),border-color var(--ease),color var(--ease),text-decoration-color var(--ease),transform var(--ease)}.inv-actions button:hover:not(:disabled){background:var(--track);text-decoration-color:var(--accent)}
.inv-actions button.out{background:var(--okbg);color:var(--ok);border-color:color-mix(in srgb,var(--ok) 30%,transparent)}.inv-actions button.out:hover:not(:disabled){background:var(--okbg);border-color:var(--ok)}.inv-actions button.main,.inv-actions button.main:hover:not(:disabled){background:var(--green);border-color:var(--green);color:#fff;text-decoration-color:transparent}.inv-actions button.main:hover:not(:disabled){background:#116932}.inv-actions button:disabled{color:var(--faint);background:transparent;border:1px dashed var(--line2);opacity:.65;cursor:not-allowed}
#inv-history h3{margin-bottom:10px}#inv-history .fact{align-items:center;flex-wrap:wrap;padding:8px;border-radius:6px;transition:background-color var(--ease)}#inv-history .fact:hover{background:var(--bg-hover)}#inv-history .fact .ag-row{margin-left:auto}#inv-history .fact b{color:var(--head)}
@media (max-width:1100px){.inv-grid{grid-template-columns:minmax(0,1fr)}}
@media print{body:has(#tab-invoices:not([hidden])) .sidebar,body:has(#tab-invoices:not([hidden])) .top,body:has(#tab-invoices:not([hidden])) footer,body:has(#tab-invoices:not([hidden])) #float,#toasts,#to-top,#tab-invoices #inv-form,#tab-invoices .inv-actions,#tab-invoices #inv-history,#tab-invoices .s-status{display:none!important}body:has(#tab-invoices:not([hidden])),body:has(#tab-invoices:not([hidden])) main{background:#fff!important;min-height:0;margin:0}body:has(#tab-invoices:not([hidden])) .site-wrap{display:block;min-height:0}#tab-invoices{padding:0!important}#tab-invoices .inv-grid{display:block}#inv-paper{padding:0}@page{margin:12mm}}`

export const INVOICES_TAB = `<div class="tab stack" id="tab-invoices" hidden>
<p class="s-status" id="inv-offline">Invoices need the live board. Open it with Dashboard in the band.</p>
<p class="s-status" id="inv-status" role="status" hidden></p>
<div class="inv-grid" id="inv-grid" hidden><fieldset id="inv-form" aria-label="Invoice details"></fieldset>
<div><div id="inv-paper"></div><div class="inv-actions" id="inv-actions"></div><section class="card pad" id="inv-history"></section></div></div></div>`

export const INVOICES = String.raw`(function () {
  var B = window.bandana, h = B.h, byId = B.byId, D = B.data
  var TOKEN = window.BANDANA_API_TOKEN || ''
  if (!TOKEN) return
  var ACCENTS = [['#16a34a', 'Bandana emerald'], ['#344760', 'Slate navy'], ['#2563eb', 'Tactical blue'], ['#fe8888', 'Coral']]
  var PROFILE = [['name', 'Company'], ['contact', 'Contact name'], ['address', 'Address'], ['email', 'Email'], ['phone', 'Phone'], ['website', 'Website'], ['taxIdLabel', 'Tax ID label (GSTIN, VAT, EIN)'], ['taxId', 'Tax ID']]
  var meta = null, state = null, seq = 0, timer, shadow, built = false, last = null, wanted = null

  function fresh(project) {
    return { id: null, status: 'draft', project: project || '', days: 30, from: '', to: '', sessionIds: [], grouping: 'model', unpricedMode: 'exclude', manualRate: '',
      currency: 'USD', customSymbol: '', fxRate: '', markupPct: '', discount: { type: 'percent', value: '' }, taxLabel: '', taxRate: '', customLines: [],
      customerId: '', customer: {}, logo: undefined, issuer: Object.assign({}, meta && meta.issuer), invoiceNumber: '', issueDate: B.dayKey(Date.now()), terms: 'receipt', dueDate: '', poNumber: '', notes: '',
      disclaimer: undefined, accent: ACCENTS[0][0], layout: 'standard' }
  }
  function api(url, method, body) {
    var options = { method: method || 'GET', headers: {} }
    if (method && method !== 'GET') options.headers['x-bandana-token'] = TOKEN
    if (body) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(body) }
    return fetch(url, options).then(function (r) { return r.json() }).catch(function () { return { ok: false, error: 'The board server has stopped. Open it again from Dashboard in the band.' } })
  }
  function say(text, bad) { var s = byId('inv-status'); s.textContent = text || ''; s.className = 's-status' + (bad ? ' down' : ''); s.hidden = !text }

  // What the server is asked: the form, with the period turned into dates.
  function payload() {
    var out = {}
    Object.keys(state).forEach(function (k) { if (k !== 'id' && k !== 'days' && k !== 'logo' && k !== 'status') out[k] = state[k] })
    if (state.days !== 'custom') { out.from = state.days ? B.days(state.days)[0] : ''; out.to = state.days ? B.dayKey(Date.now()) : '' }
    out.customer = Object.assign({}, state.customer)
    if (state.logo !== undefined) out.customer.logoDataUrl = state.logo
    return out
  }
  function frozen() { return state.status !== 'draft' }

  // ---- preview ----

  function paper(r) {
    last = r
    if (!shadow) shadow = byId('inv-paper').attachShadow({ mode: 'open' })
    // Server-rendered and escaped there; the shadow root keeps page and paper styles apart.
    shadow.innerHTML = '<style>' + r.style + '@media print{.sheet{box-shadow:none!important}}</style>' + r.body
  }
  function preview() {
    clearTimeout(timer)
    if (frozen()) return
    var mine = ++seq
    timer = setTimeout(function () {
      api('/api/invoices/preview', 'POST', payload()).then(function (r) {
        if (mine !== seq || frozen()) return
        if (!r.ok) return say(r.error, true)
        say(r.warnings.join(' '))
        paper(r)
      })
    }, 120)
  }
  function set(key, value) { state[key] = value; preview() }

  // ---- the form ----

  function el(parent, tag, cls, text) { var e = h(tag, cls, text); parent.append(e); return e }
  function button(parent, text, act, cls) { var b = el(parent, 'button', 'btn small' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', act); return b }
  function tell(text, bad) { say(text, bad); B.toast(text, bad) }
  function group(title, open) { var d = el(byId('inv-form'), 'details'); d.open = open; el(d, 'summary', '', title); return el(d, 'div') }
  function field(box, text, control, wide) { var l = el(box, 'label', 'field' + (wide ? ' wide' : '')); el(l, 'span', 'sub', text); l.append(control); return control }
  function input(value, on, type, max) {
    var i = h(type === 'area' ? 'textarea' : 'input'); if (type !== 'area') i.type = type || 'text'; else i.rows = 2
    i.maxLength = max || 200; i.value = value === undefined || value === null ? '' : value
    i.addEventListener('input', function () { on(i.value) }); return i
  }
  function select(value, list, on) {
    var s = h('select'); list.forEach(function (o) { var e = el(s, 'option', '', o[1]); e.value = o[0] })
    s.value = value; s.addEventListener('change', function () { on(s.value) }); return s
  }
  function tick(box, text, value, on, wide) { var l = el(box, 'label', 'check' + (wide ? ' wide' : '')), i = el(l, 'input'); i.type = 'checkbox'; i.checked = value; i.addEventListener('change', function () { on(i.checked) }); el(l, 'span', '', text); return i }

  function projects() { return Array.from(new Set(D.tasks.map(function (t) { return t.project }))).sort() }

  function scopeGroup() {
    var box = group('Scope', true)
    field(box, 'Project', select(state.project, [['', 'All projects']].concat(projects().map(function (p) { return [p, p] })), function (v) { state.project = v; state.sessionIds = []; form(); preview(); saved() }), true)
    field(box, 'Period', select(String(state.days), [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['0', 'All time'], ['custom', 'Custom']], function (v) { state.days = v === 'custom' ? v : Number(v); form(); preview() }))
    field(box, 'Group by', select(state.grouping, [['model', 'Model'], ['session', 'Session'], ['agent', 'Agent'], ['day', 'Day']], function (v) { set('grouping', v) }))
    if (state.days === 'custom') {
      field(box, 'From', input(state.from, function (v) { set('from', v) }, 'date'))
      field(box, 'To', input(state.to, function (v) { set('to', v) }, 'date'))
    }
    field(box, 'Unpriced sessions', select(state.unpricedMode, [['exclude', 'Exclude and note'], ['zero', 'Include at 0.00'], ['manual', 'Apply manual rate']], function (v) { state.unpricedMode = v; form(); preview() }), state.unpricedMode !== 'manual')
    if (state.unpricedMode === 'manual') field(box, 'Manual rate per 1M tokens', input(state.manualRate, function (v) { set('manualRate', v) }, 'number'))
    var pick = el(box, 'details', 'wide'); el(pick, 'summary', 'sub', 'Choose sessions (none ticked means all)')
    var seen = {}, runs = []
    D.tasks.filter(function (t) { return !state.project || t.project === state.project }).slice().sort(function (a, b) { return b.started.localeCompare(a.started) }).forEach(function (t) {
      var id = t.key.slice(0, t.key.lastIndexOf('-'))
      if (!seen[id]) { seen[id] = 1; runs.push([id, t]) }
    })
    B.pagedList(pick, 'inv-sessions', runs, state.project, function (run) {
      var id = run[0], t = run[1], line = h('div')
      tick(line, t.started.slice(0, 10) + ' \u00b7 ' + (t.name || id), state.sessionIds.indexOf(id) >= 0, function (on) {
        set('sessionIds', state.sessionIds.filter(function (x) { return x !== id }).concat(on ? [id] : []))
      })
      return line
    })
  }

  function issuerGroup() {
    var box = group('From (your business)', false)
    tick(box, 'Append Bandana logo', state.issuer.appendBandanaLogo !== false, function (on) { state.issuer.appendBandanaLogo = on; preview() }, true)
    PROFILE.forEach(function (f) {
      field(box, f[0] === 'name' ? 'Business name' : f[1], input(state.issuer[f[0]], function (v) { state.issuer[f[0]] = v; preview() }, f[0] === 'address' ? 'area' : 'text'), f[0] === 'address')
    })
    field(box, 'Payment details / bank instructions', input(state.issuer.paymentDetails, function (v) { state.issuer.paymentDetails = v; preview() }, 'area', 800), true)
    field(box, 'Default footnote', input(state.issuer.defaultFootnote, function (v) { state.issuer.defaultFootnote = v; preview() }, 'area', 500), true)
    button(box, 'Save as default', function (e) {
      var b = e.currentTarget; B.busy(b, true)
      api('/api/invoices/issuer', 'POST', state.issuer).then(function (r) { B.busy(b, false); if (!r.ok) return tell(r.error, true); meta.issuer = r.issuer; tell('Saved as your default.') })
    }, 'primary')
  }

  function customerOf(id) { return meta.customers.filter(function (c) { return c.id === id })[0] }
  function chooseCustomer(id) {
    var c = customerOf(id) || {}
    state.customerId = c.id || ''; state.customer = {}; state.logo = undefined
    PROFILE.forEach(function (f) { if (c[f[0]]) state.customer[f[0]] = c[f[0]] })
    if (c.defaultCurrency) state.currency = c.defaultCurrency
    if (c.defaultTerms) state.terms = c.defaultTerms
    form(); preview()
  }
  function readLogo(file) {
    if (!file) return
    if (['image/png', 'image/jpeg', 'image/webp'].indexOf(file.type) < 0) return tell('A logo must be a PNG, JPEG or WebP file.', true)
    if (file.size > 1048576) return tell('A logo can be at most 1 MB.', true)
    var reader = new FileReader()
    reader.onload = function () { state.logo = reader.result; form(); preview() }
    reader.readAsDataURL(file)
  }
  function customerGroup() {
    var box = group('Bill To (customer)', true)
    field(box, 'Saved customer', select(state.customerId, [['', 'New customer']].concat(meta.customers.map(function (c) { return [c.id, c.name] })), chooseCustomer), true)
    var drop = el(box, 'label', 'drop wide')
    var logo = state.logo !== undefined ? state.logo : (customerOf(state.customerId) || {}).logoDataUrl
    if (logo) { var img = el(drop, 'img'); img.src = logo; img.alt = 'Customer logo' }
    else B.tree(['svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, ['path', { d: 'M12 16V5m0 0L7.5 9.5M12 5l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3' }]], drop)
    el(drop, 'span', 'sub', 'Drop a logo here or click: PNG, JPEG or WebP, up to 1 MB')
    var file = el(drop, 'input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp'; file.hidden = true
    file.addEventListener('change', function () { readLogo(file.files[0]) })
    drop.tabIndex = 0
    drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click() } })
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over') })
    drop.addEventListener('dragleave', function () { drop.classList.remove('over') })
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); readLogo(e.dataTransfer.files[0]) })
    if (logo) button(box, 'Remove logo', function () { state.logo = ''; form(); preview() }, 'wide')
    PROFILE.forEach(function (f) {
      field(box, f[1], input(state.customer[f[0]], function (v) { state.customer[f[0]] = v; preview() }, f[0] === 'address' ? 'area' : f[0] === 'email' ? 'email' : 'text'), f[0] === 'address')
    })
    button(box, 'Save customer', function (e) {
      var b = e.currentTarget; B.busy(b, true)
      var body = Object.assign({}, state.customer, { defaultCurrency: state.currency, defaultTerms: state.terms })
      if (state.logo !== undefined) body.logoDataUrl = state.logo
      var id = state.customerId
      api('/api/invoices/customers' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', body).then(function (r) {
        B.busy(b, false)
        if (!r.ok) return tell(r.error, true)
        meta.customers = meta.customers.filter(function (c) { return c.id !== r.customer.id }).concat([r.customer])
        chooseCustomer(r.customer.id); tell('Customer saved.')
      })
    }, 'primary')
    if (state.customerId) {
      var del = button(box, 'Delete customer', function () {
        if (del.textContent === 'Delete customer') { del.textContent = 'Delete this customer?'; del.classList.add('danger'); return }
        api('/api/invoices/customers/' + state.customerId, 'DELETE').then(function (r) {
          if (!r.ok) return say(r.error, true)
          meta.customers = meta.customers.filter(function (c) { return c.id !== state.customerId }); chooseCustomer(''); B.toast('Customer deleted')
        })
      })
    }
  }

  function pricingGroup() {
    var box = group('Pricing and adjustments', false)
    field(box, 'Currency', select(state.currency, [['USD', 'USD $'], ['INR', 'INR \u20b9'], ['EUR', 'EUR \u20ac'], ['GBP', 'GBP \u00a3'], ['AED', 'AED'], ['CUSTOM', 'Custom symbol']], function (v) { state.currency = v; form(); preview() }))
    if (state.currency !== 'USD') field(box, 'FX rate: 1 USD = (you enter it)', input(state.fxRate, function (v) { set('fxRate', v) }, 'number'))
    if (state.currency === 'CUSTOM') field(box, 'Symbol', input(state.customSymbol, function (v) { set('customSymbol', v) }, 'text', 6))
    field(box, 'Markup on API cost %', input(state.markupPct, function (v) { set('markupPct', v) }, 'number'))
    field(box, 'Discount type', select(state.discount.type, [['percent', 'Percent'], ['fixed', 'Fixed amount']], function (v) { state.discount.type = v; preview() }))
    field(box, 'Discount', input(state.discount.value, function (v) { state.discount.value = v; preview() }, 'number'))
    field(box, 'Tax label', input(state.taxLabel, function (v) { set('taxLabel', v) }, 'text', 40))
    field(box, 'Tax % (GST, VAT, sales tax)', input(state.taxRate, function (v) { set('taxRate', v) }, 'number'))
    state.customLines.forEach(function (line, i) {
      var row = el(box, 'div', 'wide s-tools')
      ;[['description', 'Description', 'text'], ['qty', 'Qty', 'number'], ['unit', 'Unit', 'text'], ['unitPrice', 'Unit price', 'number']].forEach(function (f) {
        var c = input(line[f[0]], function (v) { line[f[0]] = v; preview() }, f[2]); c.placeholder = f[1]; c.setAttribute('aria-label', f[1] + ' of line ' + (i + 1)); c.style.width = f[0] === 'description' ? '100%' : '30%'; row.append(c)
      })
      button(row, 'Remove', function () { state.customLines.splice(i, 1); form(); preview() })
    })
    button(box, '+ Add custom line item', function () { state.customLines.push({ description: '', qty: 1, unit: '', unitPrice: '' }); form() })
  }

  function invoiceGroup() {
    var box = group('Invoice', false)
    var number = input(state.invoiceNumber, function (v) { set('invoiceNumber', v) }, 'text', 32)
    number.placeholder = meta.nextNumber
    field(box, 'Invoice number', number)
    field(box, 'PO / reference', input(state.poNumber, function (v) { set('poNumber', v) }, 'text', 60))
    field(box, 'Issue date', input(state.issueDate, function (v) { set('issueDate', v) }, 'date'))
    field(box, 'Payment terms', select(state.terms, [['receipt', 'Due on receipt'], ['net15', 'Net 15'], ['net30', 'Net 30']], function (v) { state.terms = v; state.dueDate = ''; form(); preview() }))
    field(box, 'Due date (blank follows the terms)', input(state.dueDate, function (v) { set('dueDate', v) }, 'date'))
    field(box, 'Notes', input(state.notes, function (v) { set('notes', v) }, 'area', 1000), true)
    var note = input(state.disclaimer === undefined ? state.issuer.defaultFootnote || meta.disclaimer : state.disclaimer, function (v) { set('disclaimer', v) }, 'area', 500)
    field(box, 'Disclaimer', note, true)
    var sw = el(box, 'div', 'wide s-tools'); el(sw, 'span', 'sub', 'Accent')
    ACCENTS.forEach(function (a) {
      var b = el(sw, 'button', 'sw' + (state.accent === a[0] ? ' on' : '')); b.type = 'button'; b.style.setProperty('--c', a[0]); b.title = a[1]; b.setAttribute('aria-label', a[1]); b.setAttribute('aria-pressed', String(state.accent === a[0]))
      b.addEventListener('click', function () { state.accent = a[0]; form(); preview() })
    })
    var seg = el(box, 'div', 'wide seg')
    ;[['standard', 'Standard (A4 / Letter)'], ['receipt', 'Receipt (420px)']].forEach(function (o) {
      var b = el(seg, 'button', state.layout === o[0] ? 'on' : '', o[1]); b.type = 'button'
      b.addEventListener('click', function () { state.layout = o[0]; form(); preview() })
    })
  }

  // Redrawn whole on a choice that changes which fields show; open sections stay open.
  function form() {
    var box = byId('inv-form'), open = Array.from(box.querySelectorAll(':scope > details')).map(function (d) { return d.open })
    var y = window.scrollY
    box.textContent = ''
    scopeGroup(); issuerGroup(); customerGroup(); pricingGroup(); invoiceGroup()
    box.querySelectorAll(':scope > details').forEach(function (d, i) { if (open[i] !== undefined) d.open = open[i] })
    box.disabled = frozen()
    window.scrollTo(0, y)
    actions()
  }

  // ---- saving and downloading ----

  function actions() {
    var box = byId('inv-actions'); box.textContent = ''
    var add = function (text, act, off, cls) { var b = el(box, 'button', cls || '', text); b.type = 'button'; b.disabled = Boolean(off); b.addEventListener('click', function () { act(b) }) }
    add('New', function () { open(fresh(state.project)) })
    add('Save Draft', function (b) { save('draft', b) }, frozen())
    add('Issue', function (b) { save('issued', b) }, state.status !== 'draft')
    add('Mark Paid', function (b) { save('paid', b) }, state.status === 'paid' || state.status === 'void')
    add('Print / PDF', function () { window.print() }, false, 'main')
    add('Download HTML', function (b) { download('html', b) }, false, 'out')
    add('Export CSV', function (b) { download('csv', b) }, false, 'out')
    add('Save JSON', function (b) { download('json', b) }, !state.id)
  }
  function save(status, b) {
    B.busy(b, true)
    var mine = frozen() ? { status: status } : Object.assign(payload(), { status: status })
    if (!frozen() && !state.invoiceNumber) delete mine.invoiceNumber
    api('/api/invoices' + (state.id ? '/' + state.id : ''), state.id ? 'PATCH' : 'POST', mine).then(function (r) {
      B.busy(b, false)
      if (!r.ok) return tell(r.error, true)
      var message = 'Saved ' + r.invoice.invoiceNumber + ' as ' + r.invoice.status + '.'
      B.toast(message)
      if (r.invoice.status !== 'draft') return load(r.invoice.id, message)
      // A draft keeps the form as it is ("Last 30 days" stays that, not the two dates it meant today).
      state.id = r.invoice.id; state.invoiceNumber = r.invoice.invoiceNumber
      state.customerId = r.invoice.customerId; state.logo = r.invoice.customerSnapshot.logoDataUrl || ''
      form(); preview(); history(); say(message)
    })
  }
  function file(text, type, name) { B.download(new Blob([text], { type: type }), name) }
  function download(format, b) {
    // An issued invoice is what was saved; a draft is what is on screen.
    var saved = state.id && (frozen() || format === 'json')
    if (saved) { var a = h('a'); a.href = '/api/invoices/' + state.id + '/download?format=' + format; a.download = ''; a.click(); B.toast('Invoice downloaded'); return }
    B.busy(b, true)
    api('/api/invoices/preview', 'POST', Object.assign(payload(), { format: format })).then(function (r) {
      B.busy(b, false)
      if (!r.ok) return tell(r.error, true)
      file(r.file, format === 'html' ? 'text/html' : 'text/csv', r.fileName)
      B.toast('Invoice downloaded')
    })
  }
  function open(next) {
    state = next; ++seq; say('')
    form(); preview()
  }
  // A saved invoice back into the form.
  function fromRecord(r) {
    var s = fresh(r.project)
    ;['grouping', 'unpricedMode', 'manualRate', 'currency', 'markupPct', 'taxLabel', 'taxRate', 'issueDate', 'terms', 'dueDate', 'poNumber', 'notes', 'disclaimer', 'customerId', 'from', 'to'].forEach(function (k) { s[k] = r[k] })
    s.days = r.from || r.to ? 'custom' : 0
    s.sessionIds = r.sessionIds.slice(); s.customLines = r.customLines.map(function (l) { return Object.assign({}, l) })
    s.discount = { type: r.discountType, value: r.discountValue || '' }
    s.customSymbol = r.currency === 'CUSTOM' ? r.symbol : ''
    s.fxRate = r.fxEntered ? r.fxRate : ''
    s.issuer = Object.assign({}, r.issuerSnapshot); s.accent = r.themeAccent; s.layout = r.layoutMode
    PROFILE.forEach(function (f) { s.customer[f[0]] = r.customerSnapshot[f[0]] })
    s.logo = r.customerSnapshot.logoDataUrl || ''
    s.id = r.id; s.status = r.status; s.invoiceNumber = r.invoiceNumber
    return s
  }
  function load(id, message, copy) {
    api('/api/invoices/' + id).then(function (r) {
      if (!r.ok) return say(r.error, true)
      var s = fromRecord(r.invoice)
      if (copy) { s.id = null; s.status = 'draft'; s.invoiceNumber = ''; s.issueDate = B.dayKey(Date.now()); s.dueDate = '' }
      state = s; ++seq
      form()
      if (copy) preview(); else paper(r)
      say(message || (frozen() ? 'This invoice is ' + state.status + ', so it is read-only. Duplicate it to change it.' : ''))
      history()
    })
  }
  function history() {
    api('/api/invoices/meta').then(function (r) {
      if (!r.ok) return say(r.error, true)
      meta = r; saved()
    })
  }
  // The saved invoices of the chosen project, from the list last read.
  function saved() {
    var box = byId('inv-history'); box.textContent = ''
    el(box, 'h3', '', 'Invoice history')
    var list = meta.invoices.filter(function (i) { return !state.project || i.project === state.project })
    if (!list.length) return box.append(B.blank('No saved invoice for this project yet.'))
    B.pagedList(box, 'invoices', list, state.project, function (i) {
      var row = h('div', 'fact'), what = el(row, 'span')
      el(what, 'b', '', i.invoiceNumber + ' '); el(what, 'span', 'pill' + (i.status === 'paid' ? ' ok' : i.status === 'void' ? ' bad' : i.status === 'issued' ? ' warn' : ''), i.status)
      el(what, 'span', 'sub', ' ' + i.issueDate + ' \u00b7 ' + (i.customer || 'no customer') + ' \u00b7 ' + i.total)
      var act = el(row, 'span', 'ag-row')
      button(act, 'Open', function () { load(i.id) })
      button(act, 'Duplicate', function () { load(i.id, 'Copied into a new draft.', true) })
      if (i.status !== 'void' && i.status !== 'draft') button(act, 'Void', function () {
        api('/api/invoices/' + i.id, 'PATCH', { status: 'void' }).then(function (out) { if (!out.ok) return say(out.error, true); if (state.id === i.id) load(i.id); else history(); B.toast(i.invoiceNumber + ' voided') })
      })
      var del = button(act, 'Delete', function () {
        if (del.textContent === 'Delete') { del.textContent = 'Delete this invoice?'; del.classList.add('danger'); return }
        api('/api/invoices/' + i.id, 'DELETE').then(function (out) { if (!out.ok) return say(out.error, true); if (state.id === i.id) open(fresh(state.project)); history(); B.toast(i.invoiceNumber + ' deleted') })
      })
      return row
    })
  }

  // ---- showing ----

  function requested() { var m = /(?:^|&)project=([^&]*)/.exec(B.query()); try { return m ? decodeURIComponent(m[1]) : null } catch (e) { return null } }
  function show() {
    byId('inv-offline').hidden = true; byId('inv-grid').hidden = false
    var asked = requested()
    if (built) { if (asked !== null && asked !== wanted) { wanted = asked; open(fresh(asked)); history() } return }
    built = true; wanted = asked
    var parts = ['inv-form', 'inv-paper', 'inv-history'].map(byId)
    parts.forEach(function (box) { box.textContent = ''; box.append(B.skeleton(6)) })
    api('/api/invoices/meta').then(function (r) {
      parts.forEach(function (box) { box.textContent = '' })
      if (!r.ok) { built = false; return say(r.error, true) }
      meta = r
      open(fresh(asked !== null ? asked : B.project()))
      history()
    })
  }
  B.shown.push(function (tab) { if (tab === 'invoices') show() })
  if (!byId('tab-invoices').hidden) show()
})()`
