// The strip reads the persona registry and trooper names with its own copies; they must agree with the hooks'.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { pathToFileURL } = require('url');
const { HOOKS } = require('./helpers');

// The band's modules import each other without an extension.
Module.registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\/[\w-]+$/.test(specifier) && /\/hooks\/band\//.test(context.parentURL || '')) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const metrics = () => import(pathToFileURL(path.join(HOOKS, 'band', 'metrics.ts')).href);

test('the strip offers every persona and level the hooks do', async () => {
  const { registryIds, parsePersona } = await metrics();
  const { listPersonas } = require(path.join(HOOKS, 'bandana-persona.js'));
  const dir = path.join(HOOKS, '..', 'personas');
  const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
  const mine = registryIds(read('registry.json')).map((id) => parsePersona(id, read(id + '/persona.json'))).filter(Boolean);
  const theirs = listPersonas().map(({ id, levels, defaultLevel }) => ({ id, levels, defaultLevel }));
  assert.ok(theirs.length > 0);
  assert.deepStrictEqual(mine.map(({ id, levels, defaultLevel }) => ({ id, levels, defaultLevel })), theirs);
});

test('a broken manifest or a level file outside its folder is not offered', async () => {
  const { registryIds, parsePersona } = await metrics();
  assert.deepStrictEqual(registryIds('not json'), []);
  assert.deepStrictEqual(registryIds('{"personas":["ok","../x",7]}'), ['ok']);
  assert.strictEqual(parsePersona('ok', '{"id":"other","levels":{"a":{"file":"a.md"}}}'), undefined);
  assert.strictEqual(parsePersona('ok', '{"id":"ok","levels":{"a":{"file":"../a.md"},"b":{"file":".."}}}'), undefined);
});

test('the strip and the hooks know the same trooper names', async () => {
  const { trooperRole } = await metrics();
  const theirs = require(path.join(HOOKS, 'bandana-troopers.js')).trooperRole;
  for (const name of ['trooper-scout', 'bandana:trooper-builder', 'x.y:Trooper-Reviewer', 'trooper-other', 'Explore', '']) {
    assert.strictEqual(trooperRole(name) ?? null, theirs(name) ?? null, name);
  }
});
