// Invoices: temp config folders only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { HOOKS, isolate, everything } = require('./helpers');

const box = isolate();
const inv = require(path.join(HOOKS, 'bandana-invoices.js'));

const row = (key, extra) => ({ key, started: '2026-12-10 10:00', project: 'demo', name: 'Fix login', cost: 1.005, turns: 3, agentMinutes: 5, tokens: 1000, tokensOut: 100, level: 'full', model: 'claude-opus-5-5', unpriced: false, ...extra });
const rows = [
  row('aaaaaaaa-1'),
  row('bbbbbbbb-1', { cost: 0.1, level: 'import', started: '2026-12-11 10:00' }),
  row('cccccccc-1', { cost: 0, unpriced: true, tokens: 2000000, model: 'claude-x' }),
  row('dddddddd-1', { project: 'other', cost: 99 }),
];
const usage = (input) => inv.build({ project: 'demo', ...input }, rows);
const png = (extra = 0) => 'data:image/gif;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d', 'hex'), Buffer.alloc(8 + extra)]).toString('base64');

test('the project is aggregated, and estimated and unpriced rows are said as they are', () => {
  const excluded = usage({ grouping: 'model' });
  assert.deepStrictEqual(excluded.lineItems.map((l) => [l.amount, l.flags.join()]), [[111, 'est.']]);
  assert.deepStrictEqual([excluded.summary.sessions, excluded.summary.unpriced, excluded.summary.estimated], [2, 1, 1]);
  assert.match(excluded.warnings.join(' '), /1 unpriced record\(s\) excluded/);
  const zero = usage({ unpricedMode: 'zero' });
  assert.deepStrictEqual(zero.lineItems.map((l) => [l.amount, l.flags.join()]), [[111, 'est.'], [0, 'unpriced']]);
  const manual = usage({ unpricedMode: 'manual', manualRate: 3 });
  assert.deepStrictEqual(manual.lineItems.map((l) => [l.amount, l.flags.join()]), [[111, 'est.'], [600, 'manual rate']]);
  assert.strictEqual(usage({ from: '2026-12-11' }).lineItems[0].amount, 10);
  assert.strictEqual(usage({ sessionIds: ['aaaaaaaa'] }).lineItems[0].amount, 101);
  assert.strictEqual(usage({ grouping: 'day' }).lineItems.length, 2);
});

test('markup, FX, discount and tax are worked in minor units', () => {
  const out = usage({ grouping: 'session', markupPct: 10, currency: 'INR', fxRate: 83.5, discount: { type: 'percent', value: 10 }, taxRate: 18, customLines: [{ description: 'Review', qty: 2, unitPrice: 0.1 }] });
  assert.deepStrictEqual(out.lineItems.map((l) => l.amount), [9231, 919, 20]);
  assert.deepStrictEqual([out.subtotal, out.discount, out.taxAmount, out.total], [10170, 1017, 1648, 10801]);
  assert.strictEqual(usage({ discount: { type: 'fixed', value: 1000 } }).total, 0);
  for (const bad of [{ taxRate: -1 }, { fxRate: 'x', currency: 'EUR' }, { markupPct: Infinity }, { from: '12/01' }]) assert.throws(() => usage(bad), (e) => e.status === 400);
  assert.match(usage({ currency: 'EUR' }).warnings.join(' '), /No FX rate/);
});

test('agent grouping never adds money to the session cost', () => {
  const runs = [{ sessionId: 'aaaaaaaa-full-id', agentName: 'trooper-scout', model: 'claude-haiku-5-5', tokens: { total: 500 } }];
  const out = inv.build({ project: 'demo', grouping: 'agent' }, rows, runs);
  assert.strictEqual(out.subtotal, usage({ grouping: 'session' }).subtotal);
  assert.deepStrictEqual(out.lineItems.filter((l) => l.kind === 'agent').map((l) => [l.amount, l.flags[0]]), [[null, 'included']]);
});

test('a logo is judged by its bytes: PNG, JPEG and WebP only, at most 1 MB, never SVG', () => {
  const data = (buf, mime = 'image/png') => `data:${mime};base64,` + buf.toString('base64');
  assert.strictEqual(inv.logoFrom(png()).logoMime, 'image/png');
  assert.strictEqual(inv.logoFrom(data(Buffer.from('ffd8ffe000104a464946', 'hex'), 'image/png')).logoMime, 'image/jpeg');
  assert.strictEqual(inv.logoFrom(data(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).logoMime, 'image/webp');
  assert.throws(() => inv.logoFrom(data(Buffer.from('GIF89a000000000'), 'image/png')), /PNG, JPEG or WebP/);
  assert.throws(() => inv.logoFrom(data(Buffer.from('<svg onload="x()"/>'), 'image/svg+xml')), /PNG, JPEG or WebP/);
  assert.throws(() => inv.logoFrom('data:image/svg+xml;utf8,<svg/>'), /PNG, JPEG or WebP/);
  assert.throws(() => inv.logoFrom(png(inv.LOGO_MAX)), /at most 1 MB/);
});

test('the downloaded invoice carries both logos, escapes text and fetches nothing', () => {
  const customer = inv.saveCustomer({ name: '<script>alert(1)</script> Ltd', website: 'https://acme.example/', email: 'a@acme.example', phone: '+91 98765', logoDataUrl: png() });
  const record = inv.save({ project: 'demo', customerId: customer.id, issuer: { name: 'Bandana Co', website: 'http://bandana.example' }, notes: 'Tokens: 1.2M' }, rows);
  const html = inv.documentHtml(record);
  assert.match(html, /<img alt="Bandana" src="data:image\/png;base64,/);
  assert.strictEqual(html.match(/<img /g).length, 2);
  assert.ok(!html.includes('<script'));
  assert.ok(!/https?:\/\/|BANDANA_API_TOKEN|@import|url\(/.test(html), 'nothing outside');
  assert.match(html, /acme\.example/);
  assert.match(html, /Tokens: 1\.2M/);
  assert.ok(!inv.documentHtml({ ...record, issuerSnapshot: { ...record.issuerSnapshot, appendBandanaLogo: false } }).includes('alt="Bandana"'));
});

test('an invoice of more than 20 lines is whole on paper and in the CSV, and a missing model reads as words', () => {
  const customLines = Array.from({ length: 45 }, (_, i) => ({ description: 'Line item no ' + (i + 1) + '.', unitPrice: 1 }));
  const record = inv.save({ project: 'demo', customLines }, [...rows, row('eeeeeeee-1', { model: '' })]);
  const html = inv.documentHtml(record), csv = inv.csv(record);
  for (const { description } of customLines) assert.ok(html.includes(description) && csv.includes(description), description);
  assert.strictEqual(html.match(/<td class="r rate">/g).length, record.lineItems.length);
  assert.strictEqual(record.lineItems.reduce((n, l) => n + (l.amount || 0), 0), record.total);
  assert.ok(!/https?:\/\/|BANDANA_API_TOKEN|<script|url\(|pager|Showing 1-20/.test(html + csv));
  assert.match(html, /<span class="tag">opus-5-5<\/span><small>main model of 2 sessions<\/small>/);
  assert.match(html, /<span class="tag none">model name unavailable<\/span><small>from 1 session<\/small>/);
  assert.match(csv, /Model usage: model not recorded/);
  // Only a line the app wrote gets the tag: a custom line that looks like one stays plain text.
  const plain = inv.compose({ customLines: [{ description: 'Model usage: x (main model of 1 session)', unitPrice: 1 }] }, []);
  assert.ok(!inv.sheet(plain).includes('class="tag"'));
});

test('CSV cannot start a formula', () => {
  const record = inv.compose({ project: 'demo', customLines: ['=1+1', '+cmd', '-2+3', '@x'].map((description) => ({ description, unitPrice: 1 })) }, rows);
  const out = inv.csv(record).split('\n');
  for (const bad of ['=1+1', '+cmd', '-2+3', '@x']) assert.ok(out.some((l) => l.includes(",'" + bad + ',')), bad);
});

test('a draft can be edited, an issued invoice only changes status, numbers stay unique', () => {
  const draft = inv.save({ project: 'demo' }, rows);
  assert.match(draft.invoiceNumber, /^BND-\d{4}-\d{4}$/);
  assert.throws(() => inv.save({ project: 'demo', invoiceNumber: draft.invoiceNumber }, rows), (e) => e.status === 409);
  assert.strictEqual(inv.update(draft.id, { project: 'demo', taxRate: 5 }, rows).taxRate, 5);
  assert.strictEqual(inv.update(draft.id, { status: 'issued' }, rows).status, 'issued');
  assert.throws(() => inv.update(draft.id, { notes: 'x' }, rows), /cannot be edited/);
  assert.throws(() => inv.update(draft.id, { status: 'draft' }, rows), /cannot be edited/);
  assert.strictEqual(inv.update(draft.id, { status: 'paid' }, rows).status, 'paid');
  assert.strictEqual(inv.remove(draft.id), true);
  assert.strictEqual(inv.get('../../etc'), null);
});

test('saves from several processes never share a number', async () => {
  const script = `const i=require(${JSON.stringify(path.join(HOOKS, 'bandana-invoices.js'))});for(let n=0;n<5;n++)i.save({},[])`;
  await Promise.all([0, 1, 2].map(() => new Promise((done, fail) => {
    spawn(process.execPath, ['-e', script], { env: box.env, stdio: 'ignore' }).on('exit', (code) => (code ? fail(new Error('exit ' + code)) : done()));
  })));
  const numbers = inv.list().map((r) => r.invoiceNumber);
  assert.ok(numbers.length >= 15);
  assert.strictEqual(new Set(numbers).size, numbers.length);
});

test('a broken store is not overwritten, and invoices live in the config folder', () => {
  const file = path.join(inv.dir(), 'customers.json');
  fs.writeFileSync(file, '{broken');
  assert.throws(() => inv.saveCustomer({ name: 'x' }), /not valid JSON/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{broken');
  assert.ok(inv.dir().startsWith(box.configDir));
  assert.ok(everything(inv.dir()).length > 0);
});
