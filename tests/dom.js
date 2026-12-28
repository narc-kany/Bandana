// A small stand-in for the DOM, to run the board's page script in Node. Not a test file itself.
const assert = require('node:assert/strict');
const { band } = require('./helpers');

// ---- the stand-in DOM: only what the page script calls ----

function dom(html) {
  const frames = [];
  const inside = (n) => { const out = []; const go = (c) => { if (c.tag) { out.push(c); c.childNodes.forEach(go); } }; n.childNodes.forEach(go); return out; };
  const matches = (n, sel) => {
    const part = sel.trim().split(/\s+/).pop();
    const tag = /^[a-z][\w-]*/i.exec(part);
    if (tag && n.tag !== tag[0]) return false;
    for (const [, id] of part.matchAll(/#([\w-]+)/g)) if (n.attrs.id !== id) return false;
    for (const [, cls] of part.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) if (!n.classList.contains(cls)) return false;
    for (const [, key, , value] of part.matchAll(/\[([\w-]+)(=["']?([^"'\]]*)["']?)?\]/g)) {
      if (n.attrs[key] === undefined || (value !== undefined && n.attrs[key] !== value)) return false;
    }
    return true;
  };
  function element(tag) {
    const node = {
      tag, attrs: {}, childNodes: [], listeners: {}, style: { setProperty() {} }, parentNode: null,
      scrollIntoView() {}, scrollTo() {}, select() {}, attachShadow() { return element('shadow'); }, get tagName() { return this.tag.toUpperCase(); }, focus() {}, blur() {}, click() { this.fire('click'); }, showModal() { this.open = true; }, close() { this.open = false; }, reset() {},
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'value') this.value = String(v); },
      getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; },
      removeAttribute(k) { delete this.attrs[k]; },
      hasAttribute(k) { return this.attrs[k] !== undefined; },
      append(...items) { for (const item of items) { const c = typeof item === 'object' ? item : { text: String(item) }; c.parentNode = this; this.childNodes.push(c); } },
      appendChild(c) { this.append(c); return c; },
      prepend(...items) { this.append(...items); },
      replaceChildren(...items) { this.childNodes = []; this.append(...items); },
      insertBefore(c) { this.append(c); return c; },
      remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this); },
      get children() { return this.childNodes.filter((c) => c.tag); },
      get firstChild() { return this.childNodes[0] || null; },
      get textContent() { return this.childNodes.map((c) => (c.tag ? c.textContent : c.text)).join(''); },
      set textContent(v) { this.childNodes = []; if (v !== '') this.append(String(v)); },
      get className() { return this.attrs.class || ''; },
      set className(v) { this.attrs.class = v; },
      get id() { return this.attrs.id || ''; },
      set id(v) { this.attrs.id = v; },
      classList: {
        contains: (c) => (node.attrs.class || '').split(' ').includes(c),
        add: (c) => { if (!node.classList.contains(c)) node.attrs.class = ((node.attrs.class || '') + ' ' + c).trim(); },
        remove: (c) => { node.attrs.class = (node.attrs.class || '').split(' ').filter((x) => x !== c).join(' '); },
        toggle: (c, on) => { const want = on === undefined ? !node.classList.contains(c) : !!on; node.classList[want ? 'add' : 'remove'](c); return want; },
      },
      addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
      removeEventListener() {},
      fire(type, e) { const event = Object.assign({ type, target: this, preventDefault() {}, stopPropagation() {} }, e); (this.listeners[type] || []).forEach((f) => f(event)); if (this['on' + type]) this['on' + type](event); },
      dispatchEvent(e) { this.fire(e.type); },
      querySelectorAll(sel) { const parts = sel.split(','); return inside(this).filter((n) => parts.some((p) => matches(n, p))); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      closest(sel) { let n = this; while (n && !(n.tag && matches(n, sel))) n = n.parentNode; return n; },
      contains(other) { return inside(this).includes(other); },
      getBoundingClientRect: () => ({ width: 900, height: 300, left: 0, top: 0, x: 0, y: 0 }),
      cloneNode() { const c = element(tag); Object.assign(c.attrs, this.attrs); this.childNodes.forEach((n) => c.append(n.tag ? n.cloneNode() : n.text)); return c; },
      options: [], files: [],
    };
    return node;
  }

  // Enough of a parser for the board's own well-formed markup.
  const root = element('html');
  const stack = [root];
  const source = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<!doctype[^>]*>/i, '');
  const token = /<script([^>]*)>([\s\S]*?)<\/script>|<\/([\w-]+)>|<([\w-]+)((?:\s+[^\s=/>]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
  const scripts = [];
  for (const m of source.matchAll(token)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) {
      const s = element('script');
      for (const [, k, v] of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) s.attrs[k] = v;
      s.append(m[2]);
      top.append(s);
      if (!s.attrs.type) scripts.push(m[2]);
    } else if (m[3]) {
      if (stack.length > 1 && top.tag === m[3]) stack.pop();
    } else if (m[4]) {
      const e = element(m[4]);
      for (const [, k, v] of m[5].matchAll(/\s+([^\s=/>]+)(?:="([^"]*)")?/g)) e.setAttribute(k, v === undefined ? '' : v);
      if ('hidden' in e.attrs) e.hidden = true;
      top.append(e);
      if (!m[6] && !/^(meta|link|input|br|img)$/.test(e.tag)) stack.push(e);
    } else if (m[7].trim()) top.append(m[7]);
  }

  const document = {
    documentElement: root, body: root.querySelector('body'),
    getElementById: (id) => inside(root).find((n) => n.attrs.id === id) || null,
    createElement: element,
    createElementNS: (ns, tag) => element(tag),
    createTextNode: (text) => ({ text: String(text) }),
    querySelectorAll: (sel) => root.querySelectorAll(sel),
    querySelector: (sel) => root.querySelector(sel),
    addEventListener() {},
  };
  const window = { innerWidth: 1280, innerHeight: 800, addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const storage = new Map();
  const globals = {
    window, document, location: { hash: '', protocol: 'file:' }, history: { replaceState() {} },
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
    requestAnimationFrame: (f) => frames.push(f), setTimeout: () => 0, clearTimeout() {}, Event: function (type) { this.type = type; },
    navigator: { clipboard: { writeText: () => Promise.resolve() } }, fetch: () => Promise.reject(new Error('offline')),
  };
  const flush = () => { for (let i = 0; frames.length && i < 20; i++) frames.splice(0).forEach((f) => f()); };
  return { document, window, globals, scripts, flush };
}

const NOW = Date.UTC(2026, 11, 20, 12);
const task = (i, extra) => Object.assign({
  key: 'sess' + String(i).padStart(4, '0') + '-' + (NOW - i * 86400000), started: new Date(NOW - i * 86400000).toISOString(), project: i % 2 ? 'alpha' : 'beta',
  name: 'Task ' + i, cost: 0.25 * (i + 1), turns: 2 + i, agentMinutes: 3 + i * i, tokens: 1000 + 700 * i, tokensOut: 100 + 30 * i, reuse: 40 + i,
  callersOpen: 0, tests: null, level: 'full', model: 'claude-sonnet-5-6', unpriced: false,
}, extra);
const summary = (t, extra) => Object.assign({
  id: t.key.slice(0, 8) + '-full', shortId: t.key.slice(0, 8), project: t.project, title: t.name, started: t.started, lastActive: t.started, active: false,
  turns: t.turns, cost: t.cost, tokens: t.tokens, agentMinutes: t.agentMinutes, estimated: false, level: t.level, model: t.model,
  checkpoints: 1, screenshots: 0, loops: 1, steps: null, shrunk: { tokens: 500, calls: 2 }, live: false,
}, extra);

// api, when given, is the served page: (path, options) => the JSON the server would answer, or nothing for a 404.
// Storage can be made to throw, as it does on file:// pages in some browsers.
async function run(tasks, sessions, state = '', saved = null, { api, noStorage, hash, graph } = {}) {
  const { boardHtml } = await band('board');
  const html = boardHtml(tasks, NOW, state, { sessions, checkpoints: [] }, Boolean(api), graph);
  const page = dom(html);
  assert.equal(page.scripts.length, 1);
  if (hash) page.globals.location.hash = hash;
  if (noStorage) page.globals.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  if (api) {
    page.window.BANDANA_API_TOKEN = 'test-token';
    page.calls = [];
    page.globals.fetch = async (url, options = {}) => {
      page.calls.push([options.method || 'GET', url, options.body && JSON.parse(options.body), options.headers]);
      const body = await api(url, options);
      return { status: body ? 200 : 404, headers: { get: () => null }, json: async () => structuredClone(body || { ok: false, error: 'not found' }) };
    };
  }
  if (saved) page.globals.localStorage.setItem('bandana-board-charts', JSON.stringify(saved));
  const names = Object.keys(page.globals);
  new Function(...names, page.scripts[0])(...names.map((n) => page.globals[n]));
  page.flush();
  const byId = (id) => page.document.getElementById(id);
  const open = (tab) => { page.document.querySelector('[data-tab="' + tab + '"]').click(); page.flush(); };
  // The answers of the stand-in server, and what they draw.
  const settle = async () => { for (let i = 0; i < 30; i++) { await new Promise(setImmediate); page.flush(); } };
  const count = (id, sel) => byId(id).querySelectorAll(sel).length;
  const visible = () => ['kpis', 'heat-ov', 'rail-ov', 'wf-mini', 'heat-perf', 'wf-cost', 'wf-save', 'corr', 'corr-note', 'kanban', 'digest', 'nav-tabs'].map((id) => byId(id).textContent).join('|');
  return { page, html, byId, open, count, visible, settle };
}

module.exports = { dom, run, task, summary, NOW };
