const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { isolate } = require('./helpers');

const box = isolate();
const config = require('../hooks/bandana-config');
const { writeDefaultPersona } = require('../hooks/bandana-persona');
const file = config.getConfigPath();
const put = (text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('the config lives in the temp folder', () => assert.ok(file.startsWith(box.root)));

test('a corrupt config is read as defaults and never rewritten', () => {
  for (const broken of ['{"defaultMode": "lite",', '[1, 2]', 'not json']) {
    put(broken);
    assert.equal(config.readConfigState().state, 'corrupt');
    assert.equal(config.getDefaultMode(), 'full');
    assert.equal(config.getStartBudget(), 2500);
    assert.match(config.configWarning(), /not valid JSON/);
    assert.deepEqual(config.updateConfig((c) => { c.memory = 'on'; }), { ok: false, reason: 'corrupt_config', path: file });
    assert.equal(config.writeDefaultMode('ultra'), null);
    assert.equal(writeDefaultPersona('barbarian'), null);
    assert.equal(fs.readFileSync(file, 'utf8'), broken);
  }
});

test('writes keep unrelated keys and accept a BOM or a blank file', () => {
  put('\uFEFF{"startBudget": 900}');
  assert.equal(config.writeDefaultMode('lite'), 'lite');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { startBudget: 900, defaultMode: 'lite' });
  put('  \n');
  assert.equal(config.readConfigState().state, 'missing');
  assert.equal(config.writeDefaultMode('full'), 'full');
});

test('writeFileAtomic replaces the file and leaves no temp file', () => {
  const target = path.join(box.root, 'deep', 'a.txt');
  config.writeFileAtomic(target, 'one');
  config.writeFileAtomic(target, 'two');
  assert.equal(fs.readFileSync(target, 'utf8'), 'two');
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ['a.txt']);
});

test('the review mode is gone', () => {
  assert.ok(!config.VALID_MODES.includes('review'));
  assert.equal(config.normalizeConfigMode('review'), null);
  assert.equal(config.normalizePersistedMode('review'), null);
});

test('memory settings: env over config over default', () => {
  put(JSON.stringify({ mem: { budgetChars: 100, maxDepth: 'x', remindEvery: 0 } }));
  let settings = config.getMemSettings();
  assert.deepEqual([settings.budgetChars, settings.maxDepth, settings.remindEvery, settings.maxSubtasks], [100, 5, 0, 12]);
  process.env.BANDANA_MEM_BUDGET = '300';
  assert.equal(config.getMemSettings().budgetChars, 300);
  delete process.env.BANDANA_MEM_BUDGET;
});
