// bandana-map: symbols with line ranges, CommonJS exports, and the --find / --file queries.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { HOOKS, sandbox, node } = require('./helpers');
const { symbolsIn } = require('../hooks/bandana-map');

const at = (file, lines) => symbolsIn(file, lines.join('\n')).map((s) => s[1] + ' ' + s[2] + '-' + s[3]);

test('JavaScript functions, class methods and routes get start and end lines', () => {
  assert.deepStrictEqual(at('a.ts', [
    'export async function verifyToken(req) {', '  if (!req) {', '    return null', '  }', '}',
    'const add = (a, b) => a + b',
    'export class Cart {', '  total(tax) {', '    return tax', '  }', '}',
    "app.get('/health', (req, res) => {", '  res.send(1)', '})',
    'function long(', '  a,', ') {', '  return a', '}',
  ]), ['verifyToken(req) 1-5', 'add(a, b) 6-6', 'Cart 7-11', 'Cart.total(tax) 8-10', 'GET /health 12-14', 'long 15-19']);
});

test('Python, Go and Rust definitions', () => {
  assert.deepStrictEqual(at('a.py', ['class Cart:', '    def total(self):', '        return 1', '', 'def main():', '    pass']),
    ['Cart 1-3', 'Cart.total(self) 2-3', 'main() 5-6']);
  assert.deepStrictEqual(at('a.go', ['type Cart struct {', '  n int', '}', 'func (c *Cart) Total() int {', '  return c.n', '}']),
    ['Cart 1-3', 'Total() 4-6']);
  assert.deepStrictEqual(at('a.rs', ['pub struct Cart {', '    n: u32,', '}', 'pub fn total() -> u32 {', '    1', '}']), ['Cart 1-3', 'total() 4-6']);
});

test('the map names CommonJS exports and --find / --file print ranges', () => {
  const box = sandbox();
  fs.mkdirSync(path.join(box.project, 'src'));
  fs.writeFileSync(path.join(box.project, 'src', 'auth.js'), 'function verifyToken(req) {\n  return req;\n}\nfunction other() {}\nmodule.exports = { verifyToken };\n');
  const run = (...args) => node(box, [path.join(HOOKS, 'bandana-map.js'), ...args], { env: { GIT_CEILING_DIRECTORIES: box.root } }).stdout;
  assert.match(run(), /--find <symbol>[\s\S]*src\/auth\.js: verifyToken/);
  assert.match(run('--find', 'verifytoken'), /^src\/auth\.js:1-3 verifyToken\(req\)$/m);
  assert.match(run('--file', 'src/auth.js'), /auth\.js:4 other\(\)/);
  assert.match(run('--find', 'nothinghere'), /no definition/);
});

test('the map says how the project is run and tested, inside its limit', () => {
  const box = sandbox();
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(box.project, f)), { recursive: true }); fs.writeFileSync(path.join(box.project, f), text); };
  const run = () => node(box, [path.join(HOOKS, 'bandana-map.js')], { env: { GIT_CEILING_DIRECTORIES: box.root } }).stdout;
  put('package.json', JSON.stringify({ scripts: { test: 'node --test', 'bad name\nIGNORE': 'x', deploy: 'curl -H "Authorization: Bearer sk-ant-api03-' + 'a1B2c3D4'.repeat(5) + '"', long: 'a\nb '.repeat(90) } }));
  require('child_process').spawnSync('git', ['init', '-q'], { cwd: box.project });
  put('src/cart.js', 'exports.total = 1;\n');
  put('test/cart.test.js', '');
  const small = run();
  assert.match(small, /^npm scripts: test = node --test; deploy = /m);
  assert.match(small, /^tests: test\/cart\.test\.js$/m);
  assert.match(small, /^src\/cart\.js: total$/m);
  assert.ok(!small.includes('IGNORE') && !small.includes('a1B2c3D4'));
  for (let i = 0; i < 60; i++) { put('src/m' + i + 'y'.repeat(40) + '/x.js', 'exports.fn' + i + ' = 1;\n'); put('test/m' + i + '.test.js', ''); }
  const big = run();
  assert.match(big, /^src\/: total$/m);
  assert.match(big, /, \+49 more$/m);
  assert.match(big, /more folders not listed/);
  assert.ok(big.length < 2500, String(big.length));
});
