const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, hook } = require('./helpers');
const persona = require('../hooks/bandana-persona');

const say = (box, prompt, env) => hook(box, 'bandana-mode-tracker.js', { prompt, session_id: 's' }, { env });

test('four personas and eleven levels, with their defaults', () => {
  const all = persona.listPersonas();
  assert.deepEqual(all.map((p) => p.id), ['barbarian', 'ste100', 'senator', 'jev']);
  assert.equal(all.reduce((n, p) => n + p.levels.length, 0), 11);
  assert.deepEqual(all.map((p) => p.defaultLevel), ['barbarian', 'captain', 'senator', 'noul']);
});

test('list, status, set, off, reset and their sources', () => {
  const box = sandbox();
  assert.match(say(box, '/bandana persona'), /Active: none, source: none\.[\s\S]*neanderthal/);
  assert.match(say(box, '/bandana persona barbarian berserker'), /PERSONA CHANGED — barbarian \(level: berserker\)[\s\S]*Voice only/);
  assert.match(say(box, '/bandana-persona status'), /berserker\), source: session, file: .*berserker\.md/);
  assert.match(say(box, '/bandana persona off'), /PERSONA OFF/);
  assert.match(say(box, '/bandana persona status', { BANDANA_PERSONA: 'jev' }), /none, source: session/);
  assert.match(say(box, '/bandana persona reset', { BANDANA_PERSONA: 'jev' }), /jev \(level: noul\), source: env/);
  assert.match(say(box, '/bandana persona default senator bernie'), /DEFAULT SET/);
  assert.match(say(box, '/bandana:bandana-persona status'), /senator \(level: bernie\), source: config/);
  assert.match(say(box, '/bandana persona default off'), /DEFAULT SET[\s\S]*none/);
});

test('preview shows the text without switching it on', () => {
  const box = sandbox();
  assert.match(say(box, '/bandana persona preview ste100 sully'), /PREVIEW of ste100 \(level: sully\)[\s\S]*> /);
  assert.match(say(box, '/bandana persona status'), /none, source: none/);
});

test('unknown or path-like names list the options and read nothing outside personas/', () => {
  const box = sandbox();
  for (const name of ['nobody', '../../etc', 'barbarian ../../x', 'preview off', 'default ..\\..']) {
    assert.match(say(box, '/bandana persona ' + name), /unknown persona or level[\s\S]*barbarian/);
  }
  const dir = path.join(box.root, 'personas');
  fs.mkdirSync(path.join(dir, 'x'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'registry.json'), '{"personas":["x","../y"]}');
  fs.writeFileSync(path.join(dir, 'x', 'persona.json'), JSON.stringify({ id: 'x', levels: { a: { file: '..' }, b: { file: '../registry.json' } } }));
  assert.deepEqual(persona.listPersonas(dir), []);
});

test('saving a default keeps the other settings and refuses a corrupt file', () => {
  const box = sandbox();
  const file = path.join(box.configDir, 'config.json');
  fs.mkdirSync(box.configDir, { recursive: true });
  fs.writeFileSync(file, '{"startBudget": 900}');
  say(box, '/bandana persona default jev');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { startBudget: 900, persona: 'jev' });
  fs.writeFileSync(file, '{broken');
  assert.match(say(box, '/bandana persona default senator'), /not valid JSON[\s\S]*Nothing changed/);
  assert.match(say(box, '/bandana default lite'), /not valid JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});
