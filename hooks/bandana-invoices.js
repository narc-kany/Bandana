// bandana — project invoices: issuer and customer profiles, consumption lines from the task ledger, money,
// the one renderer behind preview, print and download, and the saved records.
//
// Everything is stored under <config dir>/invoices/. Money is integer minor units: each line is rounded once,
// then summed, discounted and taxed. Text from a form is escaped, never run; it is not passed through
// redact(), which would blank "Tokens: 1.2M". Ledger names arrive already redacted.

const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const { getConfigDir, writeFileAtomic } = require('./bandana-config');
const { withLock } = require('./bandana-mem-jsonl');

const ID = /^[a-zA-Z0-9_-]{4,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,31}$/;
const LOGO_MAX = 1024 * 1024;
const ACCENTS = ['#16a34a', '#344760', '#2563eb', '#fe8888'];
const SYMBOLS = { USD: '$', INR: '₹', EUR: '€', GBP: '£', AED: 'AED ' };
const GROUPINGS = ['model', 'session', 'agent', 'day'];
const STATUSES = ['draft', 'issued', 'paid', 'void'];
const TERMS = { receipt: ['Due on receipt', 0], net15: ['Net 15', 15], net30: ['Net 30', 30] };
const DISCLAIMER = 'Consumption figures reflect Claude Code list-price API cost estimates recorded locally, not a vendor billing statement.';
const PROFILE = ['name', 'contact', 'address', 'email', 'phone', 'website', 'taxIdLabel', 'taxId'];

const dir = () => path.join(getConfigDir(), 'invoices');
const recordsDir = () => path.join(dir(), 'records');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const parse = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch (e) { return null; }
};
const readText = (file) => {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
};
// A file that is there and does not parse is never written over.
function readStore(file, fallback) {
  const raw = readText(file);
  if (!raw.trim()) return fallback;
  const value = parse(raw);
  if (!value) throw fail(path.basename(file) + ' is not valid JSON; nothing was written', 409);
  return value;
}
const writeStore = (file, value) => writeFileAtomic(file, JSON.stringify(value, null, 2));
const locked = (fn) => withLock(path.join(dir(), '.lock'), fn);

const str = (v, cap = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, cap) : '');
function num(v, name, { max = 1e9, fallback = 0 } = {}) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw fail(name + ' must be a number from 0 to ' + max);
  return n;
}
const date = (v, name, fallback = '') => {
  if (v === undefined || v === null || v === '') return fallback;
  if (!DATE.test(v) || Number.isNaN(Date.parse(v))) throw fail(name + ' must be a date as YYYY-MM-DD');
  return v;
};
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plusDays = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);

// ---- profiles ----

// The type comes from the bytes: a client's MIME string or file name proves nothing. SVG has no magic here.
function logoFrom(dataUrl) {
  const m = /^data:[\w.+/-]*;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl));
  if (!m) throw fail('a logo must be a PNG, JPEG or WebP file');
  if (m[1].length > Math.ceil(LOGO_MAX / 3) * 4) throw fail('a logo can be at most 1 MB');
  const b = Buffer.from(m[1], 'base64');
  if (b.length > LOGO_MAX) throw fail('a logo can be at most 1 MB');
  const mime = b.length > 12 && b.readUInt32BE(0) === 0x89504e47 ? 'image/png'
    : b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
      : b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : '';
  if (!mime) throw fail('a logo must be a PNG, JPEG or WebP file');
  return { logoDataUrl: `data:${mime};base64,${b.toString('base64')}`, logoMime: mime };
}

function profile(input = {}) {
  const out = {};
  for (const key of PROFILE) out[key] = str(input[key], key === 'address' ? 500 : 160);
  return out;
}

const issuerFields = (input = {}) => ({
  ...profile(input),
  appendBandanaLogo: input.appendBandanaLogo !== false,
  paymentDetails: str(input.paymentDetails, 800),
  defaultFootnote: str(input.defaultFootnote, 500),
});
const getIssuer = () => issuerFields(readStore(path.join(dir(), 'issuer.json'), {}));
function saveIssuer(input) {
  return locked(() => {
    getIssuer();
    const issuer = issuerFields(input);
    writeStore(path.join(dir(), 'issuer.json'), issuer);
    return issuer;
  });
}

const customersFile = () => path.join(dir(), 'customers.json');
const listCustomers = () => readStore(customersFile(), { customers: [] }).customers || [];

function customerFields(input, before = {}) {
  const out = {
    ...before, ...profile({ ...before, ...input }),
    defaultCurrency: str(input.defaultCurrency ?? before.defaultCurrency, 8),
    defaultTerms: str(input.defaultTerms ?? before.defaultTerms, 16),
  };
  if (input.logoDataUrl === '') { delete out.logoDataUrl; delete out.logoMime; }
  else if (input.logoDataUrl !== undefined) Object.assign(out, logoFrom(input.logoDataUrl));
  if (!out.name) throw fail('a customer needs a company name');
  return out;
}

// id null creates; returns null for an id that is not on file.
function saveCustomer(input, id = null) {
  return locked(() => {
    const customers = listCustomers();
    const at = id === null ? -1 : customers.findIndex((c) => c.id === id);
    if (id !== null && at < 0) return null;
    const next = { ...customerFields(input, customers[at]), id: id ?? 'cus_' + randomBytes(6).toString('hex'), updatedAt: Date.now() };
    if (at < 0) customers.push(next); else customers[at] = next;
    writeStore(customersFile(), { customers });
    return next;
  });
}

function deleteCustomer(id) {
  return locked(() => {
    const customers = listCustomers();
    const left = customers.filter((c) => c.id !== id);
    if (left.length === customers.length) return false;
    writeStore(customersFile(), { customers: left });
    return true;
  });
}

// ---- the lines and the money ----

const tok = (n) => (n < 1000 ? String(Math.round(n)) : n < 1e6 ? +(n / 1e3).toFixed(1) + 'k' : +(n / 1e6).toFixed(2) + 'M');
const modelName = (m) => String(m || '').replace(/^claude-/, '') || 'model not recorded';
const minor = (amount) => Math.round(amount * 100 + 1e-7);
const shortId = (key) => String(key).slice(0, String(key).lastIndexOf('-'));

function money(n, inv) {
  const sign = n < 0 ? '-' : '';
  return sign + inv.symbol + (Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// input: the form. rows: ledger tasks, redacted. runs: agent runs, used only by the "agent" grouping.
function build(input = {}, rows = [], runs = []) {
  const project = str(input.project, 120);
  const from = date(input.from, 'from');
  const to = date(input.to, 'to');
  if (from && to && from > to) throw fail('the period ends before it starts');
  const grouping = GROUPINGS.includes(input.grouping) ? input.grouping : 'model';
  const unpricedMode = ['exclude', 'zero', 'manual'].includes(input.unpricedMode) ? input.unpricedMode : 'exclude';
  const manualRate = num(input.manualRate, 'manual rate', { max: 1e6 });
  const sessionIds = Array.isArray(input.sessionIds) ? input.sessionIds.slice(0, 500).map((s) => str(s, 64)) : [];
  const currency = SYMBOLS[input.currency] ? input.currency : input.currency === 'CUSTOM' ? 'CUSTOM' : 'USD';
  const symbol = currency === 'CUSTOM' ? str(input.customSymbol, 6) || '¤' : SYMBOLS[currency];
  const fxEntered = !(input.fxRate === undefined || input.fxRate === null || input.fxRate === '');
  const fxRate = currency === 'USD' ? 1 : num(input.fxRate, 'FX rate', { max: 1e7, fallback: 1 });
  const markupPct = num(input.markupPct, 'markup', { max: 1000 });
  const inv = { project, currency, symbol, fxRate, markupPct };

  const chosen = rows.filter((r) => {
    const day = r.started.slice(0, 10);
    return (!project || r.project === project) && (!from || day >= from) && (!to || day <= to) &&
      (!sessionIds.length || sessionIds.includes(shortId(r.key)));
  }).sort((a, b) => a.started.localeCompare(b.started));

  const priced = chosen.filter((r) => !r.unpriced);
  const unpriced = chosen.filter((r) => r.unpriced);
  const estimated = chosen.filter((r) => r.level === 'import');
  const billed = unpricedMode === 'exclude' ? priced : chosen;

  const keyOf = {
    model: (r) => modelName(r.model), day: (r) => r.started.slice(0, 10), session: (r) => shortId(r.key), agent: (r) => shortId(r.key),
  }[grouping];
  const groups = new Map();
  for (const r of billed) {
    // Unpriced rows never share a line with priced ones, so each line says one thing about its price.
    const key = keyOf(r) + (r.unpriced ? '\u0000unpriced' : '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const lines = [];
  for (const mine of groups.values()) {
    const first = mine[0];
    const tokens = mine.reduce((n, r) => n + r.tokens, 0);
    const sessions = new Set(mine.map((r) => shortId(r.key))).size;
    let description = grouping === 'model' ? 'Model usage: ' + modelName(first.model) + ' (main model of ' + sessions + (sessions === 1 ? ' session)' : ' sessions)')
      : grouping === 'day' ? 'Usage on ' + first.started.slice(0, 10) + ' (' + sessions + (sessions === 1 ? ' session)' : ' sessions)')
        : 'Session ' + shortId(first.key) + ': ' + (first.name || 'Untitled session') + ' (' + first.started.slice(0, 10) + ')';
    const flags = [];
    if (mine.some((r) => r.level === 'import')) flags.push('est.');
    let amount;
    let rate = '';
    if (!first.unpriced) {
      amount = minor(mine.reduce((n, r) => n + r.cost, 0) * (1 + markupPct / 100) * fxRate);
    } else if (unpricedMode === 'manual') {
      amount = minor(tokens / 1e6 * manualRate);
      rate = money(minor(manualRate), inv) + ' / 1M';
      flags.push('manual rate');
    } else {
      amount = 0;
      flags.push('unpriced');
    }
    lines.push({ kind: 'usage', description, qty: tok(tokens) + ' tokens', rate, amount, flags });
    if (grouping === 'agent') {
      const ids = new Set(mine.map((r) => shortId(r.key)));
      for (const a of runs.filter((x) => ids.has(x.sessionId.slice(0, 8)))) {
        lines.push({ kind: 'agent', description: 'Agent ' + a.agentName + (a.model ? ' on ' + modelName(a.model) : ''), qty: a.tokens ? tok(a.tokens.total) + ' tokens' : 'not recorded', rate: '', amount: null, flags: ['included'] });
      }
    }
  }

  const custom = Array.isArray(input.customLines) ? input.customLines.slice(0, 50) : [];
  for (const c of custom) {
    const description = str(c?.description, 200);
    if (!description) continue;
    const qty = num(c.qty, 'quantity', { max: 1e6, fallback: 1 });
    const unitPrice = num(c.unitPrice, 'unit price');
    lines.push({ kind: 'custom', description, qty: (qty + ' ' + str(c.unit, 20)).trim(), rate: money(minor(unitPrice), inv), amount: minor(qty * unitPrice), flags: [] });
  }

  const subtotal = lines.reduce((n, l) => n + (l.amount || 0), 0);
  const discountType = input.discount?.type === 'fixed' ? 'fixed' : 'percent';
  const discountValue = num(input.discount?.value, 'discount', { max: discountType === 'percent' ? 100 : 1e9 });
  const discount = discountType === 'percent' ? Math.round(subtotal * discountValue / 100) : Math.min(minor(discountValue), subtotal);
  const taxRate = num(input.taxRate, 'tax rate', { max: 100 });
  const taxAmount = Math.round((subtotal - discount) * taxRate / 100);

  const warnings = [];
  if (currency !== 'USD' && !fxEntered) warnings.push('No FX rate entered: recorded USD amounts are shown unconverted.');
  if (unpriced.length) warnings.push(unpriced.length + ' unpriced record(s) ' + (unpricedMode === 'exclude' ? 'excluded.' : unpricedMode === 'zero' ? 'shown at 0.00.' : 'priced at your manual rate.'));
  if (estimated.length) warnings.push(estimated.length + ' imported record(s) carry estimated figures.');
  if (!lines.length) warnings.push('Nothing to invoice for this project and period.');

  return {
    ...inv, from, to, sessionIds, grouping, unpricedMode, manualRate, customLines: custom,
    discountType, discountValue, lineItems: lines, subtotal, discount, taxLabel: str(input.taxLabel, 40) || 'Tax', taxRate, taxAmount,
    total: subtotal - discount + taxAmount, fxEntered,
    summary: {
      sessions: new Set(billed.map((r) => shortId(r.key))).size, tokens: billed.reduce((n, r) => n + r.tokens, 0),
      tokensOut: billed.reduce((n, r) => n + r.tokensOut, 0), agentMinutes: +billed.reduce((n, r) => n + r.agentMinutes, 0).toFixed(1),
      estimated: estimated.length, unpriced: unpriced.length,
    },
    warnings,
  };
}

// The whole invoice: the lines plus who, when and how it looks.
function compose(input = {}, rows = [], runs = []) {
  const issueDate = date(input.issueDate, 'issue date', localDay());
  const terms = TERMS[input.terms] ? input.terms : 'receipt';
  const saved = input.customerId ? listCustomers().find((c) => c.id === input.customerId) : null;
  const typed = input.customer && typeof input.customer === 'object' ? input.customer : {};
  // A logo just picked in the form ('' removes it) wins over the saved one, after the same byte check.
  const logo = typed.logoDataUrl === undefined ? saved?.logoDataUrl : typed.logoDataUrl && logoFrom(typed.logoDataUrl).logoDataUrl;
  const customer = { ...profile({ ...saved, ...typed }), logoDataUrl: logo || '' };
  const issuer = issuerFields(input.issuer && typeof input.issuer === 'object' ? input.issuer : getIssuer());
  return {
    ...build(input, rows, runs),
    issueDate, terms, dueDate: date(input.dueDate, 'due date', plusDays(issueDate, TERMS[terms][1])),
    poNumber: str(input.poNumber, 60), notes: str(input.notes, 1000),
    disclaimer: input.disclaimer === undefined ? issuer.defaultFootnote || DISCLAIMER : str(input.disclaimer, 500),
    themeAccent: ACCENTS.includes(input.accent) ? input.accent : ACCENTS[0],
    layoutMode: input.layout === 'receipt' ? 'receipt' : 'standard',
    customerId: saved?.id || '', issuerSnapshot: issuer, customerSnapshot: customer,
  };
}

// ---- rendering ----

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

let bandanaLogo;
const bandana = () => {
  if (bandanaLogo === undefined) {
    try { bandanaLogo = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', 'assets', 'bandana-256.png')).toString('base64'); } catch (e) { bandanaLogo = ''; }
  }
  return bandanaLogo;
};

// Paper is paper: fixed light colours, whatever the board's theme is.
const style = (accent) => `.sheet{--accent:${accent};--ink:#344760;--muted:#6b7280;--rule:#b7bcc3;box-sizing:border-box;width:100%;max-width:794px;margin:0 auto;background:linear-gradient(var(--accent),var(--accent)) top/100% 6px no-repeat #fff;color:#1f2937;border-radius:10px;box-shadow:0 0 0 1px rgba(15,23,42,.06),0 1px 3px rgba(15,23,42,.1),0 14px 34px rgba(15,23,42,.1);padding:40px 38px 34px;font:13px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet *{box-sizing:border-box}.sheet p{margin:0}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.head h1{margin:0;font-size:26px;letter-spacing:.32em;color:var(--ink);font-weight:700}.meta{text-align:right;color:var(--muted)}.badge{display:inline-block;margin-top:4px;padding:2px 10px;border-radius:999px;border:1px solid var(--accent);color:var(--ink);font-weight:700}
.logos{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:18px;min-height:64px}.logos img{display:block;max-height:64px;max-width:200px;object-fit:contain}.mono{width:56px;height:56px;border-radius:12px;background:var(--ink);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:20px}
.parties{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin:22px 0}.parties h2,.block h2{margin:0 0 4px;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}.parties b{color:var(--ink)}.pre{white-space:pre-line}
.ledger{width:100%;border-collapse:collapse;margin-top:8px}.ledger th{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);text-align:left;font-weight:600}.ledger th,.ledger td{padding:9px 6px;border-bottom:1px dashed var(--rule);vertical-align:top}.ledger .r{text-align:right;white-space:nowrap}.ledger tr.sub td{color:var(--muted);font-size:12px;padding-left:22px}.ledger tr.sub td.r{padding-left:6px}
.tag{display:inline-block;padding:1px 9px;border-radius:999px;background:#eef2f7;color:var(--ink);font-size:12px;font-weight:600}.tag.none{background:#f3f4f6;color:var(--muted);font-weight:500;font-style:italic}.ledger small{display:block;margin-top:2px;color:var(--muted);font-size:11.5px}@media screen{.ledger tbody tr:hover td{background:#f8fafc}}
.flag{display:inline-block;margin-left:6px;font-size:10px;text-transform:uppercase;letter-spacing:.08em;border:1px solid var(--rule);border-radius:4px;padding:0 5px;color:var(--muted)}
.totals{margin:18px 0 0 auto;max-width:330px;padding:10px 14px 12px;border:1px solid #e5e9ef;border-radius:10px;background:#f8fafc;break-inside:avoid}.totals div{display:flex;justify-content:space-between;gap:16px;padding:5px 0;color:#4b5563}.totals div+div{border-top:1px dashed #d5dae1}.totals .grand{border-top:2px solid var(--ink)!important;margin-top:4px;padding-top:9px;font-size:18px;font-weight:700;color:var(--ink)}
.bar{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:18px;padding:10px 12px;border-radius:8px;background:#f3f4f6;color:#4b5563;font-size:12px}.block{margin-top:16px}.foot{margin-top:20px;padding-top:10px;border-top:1px dashed var(--rule);color:var(--muted);font-size:11px}
.sheet.receipt{max-width:420px;padding:30px 26px 26px;font-stretch:condensed}.receipt .parties{grid-template-columns:minmax(0,1fr);gap:12px}.receipt .head h1{font-size:19px}.receipt .ledger .rate{display:none}.receipt .logos img{max-height:44px}
@media (max-width:560px){.sheet{padding:18px}.parties{grid-template-columns:minmax(0,1fr)}.ledger .rate{display:none}}`;

const website = (v) => v.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '');
function party(title, p) {
  const rows = [p.contact, p.address, p.email, p.phone, website(p.website || ''), p.taxId ? (p.taxIdLabel || 'Tax ID') + ': ' + p.taxId : ''].filter(Boolean);
  return `<div><h2>${title}</h2><p><b>${esc(p.name || (title === 'From' ? 'Your business' : 'Customer'))}</b></p>${rows.map((r) => `<p class="pre">${esc(r)}</p>`).join('')}</div>`;
}

// A model line on paper: the name as a tag, or plain words when none was recorded. The saved line keeps its text.
function describe(l) {
  const model = l.kind === 'usage' && /^Model usage: (.+) \((main model of \d+ sessions?)\)$/.exec(l.description);
  if (!model) return esc(l.description);
  const known = model[1] !== modelName('');
  return `Model usage <span class="tag${known ? '' : ' none'}">${known ? esc(model[1]) : 'model name unavailable'}</span><small>${known ? esc(model[2]) : model[2].replace('main model of ', 'from ')}</small>`;
}

function sheet(inv) {
  const issuer = inv.issuerSnapshot;
  const customer = inv.customerSnapshot;
  const left = issuer.appendBandanaLogo && bandana() ? `<img alt="Bandana" src="${bandana()}">` : '<span></span>';
  const initials = (customer.name || 'C').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const right = customer.logoDataUrl ? `<img alt="${esc(customer.name)}" src="${esc(customer.logoDataUrl)}">` : `<div class="mono">${esc(initials)}</div>`;
  const rows = inv.lineItems.map((l) => `<tr${l.kind === 'agent' ? ' class="sub"' : ''}><td>${describe(l)}${l.flags.map((f) => `<span class="flag">${esc(f)}</span>`).join('')}</td><td class="r">${esc(l.qty)}</td><td class="r rate">${esc(l.rate || '—')}</td><td class="r">${l.amount === null ? '' : esc(money(l.amount, inv))}</td></tr>`).join('');
  const total = (label, value, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><span>${esc(label)}</span><span>${esc(value)}</span></div>`;
  const s = inv.summary;
  const number = inv.invoiceNumber || inv.nextNumber || 'draft';
  return `<article class="sheet${inv.layoutMode === 'receipt' ? ' receipt' : ''}">
<div class="logos">${left}${right}</div>
<div class="head"><h1>INVOICE</h1><div class="meta"><p>Issued ${esc(inv.issueDate)}</p><p>Due ${esc(inv.dueDate)} · ${esc(TERMS[inv.terms][0])}</p><span class="badge">#${esc(number)}</span>${inv.status && inv.status !== 'draft' ? ` <span class="badge">${esc(inv.status.toUpperCase())}</span>` : ''}</div></div>
<div class="parties">${party('From', issuer)}${party('Bill To', customer)}</div>
<p>${[inv.project ? 'Project: ' + inv.project : 'All projects', inv.from || inv.to ? 'Period: ' + (inv.from || 'start') + ' to ' + (inv.to || 'today') : '', inv.poNumber ? 'PO: ' + inv.poNumber : ''].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ')}</p>
<table class="ledger"><thead><tr><th>Description</th><th class="r">Qty / Units</th><th class="r rate">Rate</th><th class="r">Amount</th></tr></thead><tbody>${rows || '<tr><td colspan="4">Nothing to invoice.</td></tr>'}</tbody></table>
<div class="totals">${total('Subtotal', money(inv.subtotal, inv))}${inv.discount ? total('Discount' + (inv.discountType === 'percent' ? ` (${inv.discountValue}%)` : ''), money(-inv.discount, inv)) : ''}${inv.taxRate ? total(`${inv.taxLabel} ${inv.taxRate}%`, money(inv.taxAmount, inv)) : ''}${total('Total', money(inv.total, inv), 'grand')}</div>
<div class="bar"><span>${s.sessions} session(s)</span><span>Tokens: ${tok(s.tokens)} (output ${tok(s.tokensOut)})</span><span>Cache split: not recorded</span><span>Agent time: ${Math.round(s.agentMinutes)} min</span>${s.estimated ? `<span>${s.estimated} estimated</span>` : ''}${s.unpriced ? `<span>${s.unpriced} unpriced</span>` : ''}</div>
${inv.currency !== 'USD' && inv.fxEntered ? `<p class="block">Converted from USD at 1 USD = ${esc(inv.fxRate)} ${esc(inv.currency === 'CUSTOM' ? inv.symbol : inv.currency)} (user-entered rate).</p>` : ''}
${inv.notes ? `<div class="block"><h2>Notes</h2><p class="pre">${esc(inv.notes)}</p></div>` : ''}${issuer.paymentDetails ? `<div class="block"><h2>Payment details</h2><p class="pre">${esc(issuer.paymentDetails)}</p></div>` : ''}
${inv.disclaimer ? `<p class="foot">${esc(inv.disclaimer)}</p>` : ''}</article>`;
}

const fileName = (inv, ext) => 'invoice-' + String(inv.invoiceNumber || 'draft').replace(/[^A-Za-z0-9._-]+/g, '-') + '.' + ext;

// Standalone: inline style, data-URL logos, no script, no link, nothing fetched.
const documentHtml = (inv) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>Invoice ${esc(inv.invoiceNumber || 'draft')}</title><style>body{margin:0;padding:24px;background:#e9ebee}@page{size:auto;margin:12mm}@media print{body{padding:0;background:#fff}.sheet{box-shadow:none!important}}${style(inv.themeAccent)}</style></head><body>${sheet(inv)}</body></html>`;

// A spreadsheet runs a cell that starts like a formula, so such text gets a leading quote mark.
const cell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
function csv(inv) {
  const amount = (n) => (n === null ? '' : (n / 100).toFixed(2));
  const rows = [['invoice', 'description', 'quantity', 'rate', 'amount', 'currency', 'notes']];
  const add = (description, qty, rate, value, flags = '') => rows.push([inv.invoiceNumber || 'draft', description, qty, rate, amount(value), inv.currency === 'CUSTOM' ? inv.symbol : inv.currency, flags]);
  for (const l of inv.lineItems) add(l.description, l.qty, l.rate, l.amount, l.flags.join(' '));
  add('Subtotal', '', '', inv.subtotal);
  if (inv.discount) add('Discount', '', '', -inv.discount);
  if (inv.taxRate) add(`${inv.taxLabel} ${inv.taxRate}%`, '', '', inv.taxAmount);
  add('Total', '', '', inv.total);
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

// ---- records ----

const recordFile = (id) => path.join(recordsDir(), id + '.json');
const get = (id) => (ID.test(String(id)) ? parse(readText(recordFile(id))) : null);
function list() {
  let files = [];
  try { files = fs.readdirSync(recordsDir()).filter((f) => f.endsWith('.json')); } catch (e) { /* none saved */ }
  return files.map((f) => parse(readText(path.join(recordsDir(), f)))).filter((r) => r && ID.test(String(r.id)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
const index = () => list().map((r) => ({ id: r.id, invoiceNumber: r.invoiceNumber, status: r.status, project: r.project, customer: r.customerSnapshot?.name || '', total: money(r.total, r), issueDate: r.issueDate }));

// The number a save would take. Only a save takes it.
function nextNumber(year = new Date().getFullYear(), records = list()) {
  const prefix = `BND-${year}-`;
  const seq = readStore(path.join(dir(), 'seq.json'), {});
  const used = records.map((r) => (String(r.invoiceNumber).startsWith(prefix) ? Number(String(r.invoiceNumber).slice(prefix.length)) || 0 : 0));
  return prefix + String(Math.max(Number(seq[year]) || 0, 0, ...used) + 1).padStart(4, '0');
}

function save(input, rows, runs) {
  const status = STATUSES.includes(input.status) ? input.status : 'draft';
  const invoice = compose(input, rows, runs);
  return locked(() => {
    const records = list();
    const year = Number(invoice.issueDate.slice(0, 4));
    let number = str(input.invoiceNumber, 32);
    if (number && !NUMBER.test(number)) throw fail('an invoice number holds letters, digits, . _ - and /');
    if (number && records.some((r) => r.invoiceNumber === number)) throw fail('invoice number ' + number + ' is already used', 409);
    if (!number) {
      number = nextNumber(year, records);
      const seq = readStore(path.join(dir(), 'seq.json'), {});
      seq[year] = Number(number.slice(number.lastIndexOf('-') + 1));
      writeStore(path.join(dir(), 'seq.json'), seq);
    }
    const record = { ...invoice, id: 'inv_' + randomBytes(8).toString('hex'), invoiceNumber: number, status, createdAt: Date.now(), updatedAt: Date.now() };
    writeStore(recordFile(record.id), record);
    return record;
  });
}

// A draft is recomputed from the form. Once issued, only the status changes.
function update(id, input, rows, runs) {
  return locked(() => {
    const before = get(id);
    if (!before) return null;
    const status = input.status === undefined ? before.status : input.status;
    if (!STATUSES.includes(status)) throw fail('unknown status');
    const edits = Object.keys(input).filter((k) => k !== 'status');
    if (before.status !== 'draft' && (edits.length || status === 'draft')) throw fail('an issued invoice cannot be edited; duplicate it instead', 409);
    let next = before;
    if (edits.length) {
      next = { ...compose(input, rows, runs), id: before.id, createdAt: before.createdAt, invoiceNumber: before.invoiceNumber };
      const number = str(input.invoiceNumber, 32);
      if (number && number !== before.invoiceNumber) {
        if (!NUMBER.test(number)) throw fail('an invoice number holds letters, digits, . _ - and /');
        if (list().some((r) => r.id !== id && r.invoiceNumber === number)) throw fail('invoice number ' + number + ' is already used', 409);
        next.invoiceNumber = number;
      }
    }
    next = { ...next, status, updatedAt: Date.now() };
    writeStore(recordFile(id), next);
    return next;
  });
}

function remove(id) {
  if (!ID.test(String(id))) return false;
  try { fs.unlinkSync(recordFile(id)); return true; } catch (e) { return false; }
}

module.exports = {
  ID, ACCENTS, DISCLAIMER, LOGO_MAX, dir, logoFrom, getIssuer, saveIssuer, listCustomers, saveCustomer, deleteCustomer,
  build, compose, sheet, style, documentHtml, csv, fileName, money, list, index, get, save, update, remove, nextNumber,
};
