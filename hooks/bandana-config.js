#!/usr/bin/env node
// Settings every Bandana script shares: where files live, config.json, and the values read from it.
//
// An environment variable beats config.json, and config.json beats the built-in value.
// config.json sits in the bandana folder of $XDG_CONFIG_HOME when that is set, else of %APPDATA% on
// Windows and ~/.config elsewhere.
//
// A config.json that exists but cannot be parsed is never rewritten: reads fall back to the
// defaults and writes refuse, so a hand edit with a typo is not lost.

const fs = require('fs');
const path = require('path');
const os = require('os');

const VALID_MODES = ['off', 'lite', 'full', 'ultra'];
const DEFAULT_MODE = 'full';

// A level as the rest of the code spells it, or null.
function normalizeMode(value) {
  const level = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return VALID_MODES.includes(level) ? level : null;
}

// Only a message that is nothing but the phrase counts, so "add a normal mode toggle" stays a request.
const isDeactivationCommand = (message) => /^\s*(?:stop bandana|normal mode)[\s.!?]*$/i.test(String(message || ''));

// Whether a path can go inside double quotes in any shell as it is. Everything unusual is refused, not escaped.
const isShellSafe = (file) => typeof file === 'string' && file !== '' && !/[^\w .:~/\\-]/.test(file);

const inHome = (...parts) => path.join(os.homedir(), ...parts);

function getConfigDir() {
  const { XDG_CONFIG_HOME: xdg, APPDATA: roaming } = process.env;
  const base = xdg || (process.platform === 'win32' ? roaming || inHome('AppData', 'Roaming') : inHome('.config'));
  return path.join(base, 'bandana');
}

const getConfigPath = () => path.join(getConfigDir(), 'config.json');
const getClaudeDir = () => process.env.CLAUDE_CONFIG_DIR || inHome('.claude');
const getQoderDir = () => process.env.QODER_CONFIG_DIR || inHome('.qoder');

// missing (absent or blank), ok, or corrupt (unreadable, unparsable, or not an object).
function readConfigState() {
  const file = getConfigPath();
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    return { state: e.code === 'ENOENT' ? 'missing' : 'corrupt', config: {}, path: file };
  }
  if (!raw.trim()) return { state: 'missing', config: {}, path: file };
  try {
    const config = JSON.parse(raw);
    if (config && typeof config === 'object' && !Array.isArray(config)) return { state: 'ok', config, path: file };
  } catch (e) { /* corrupt */ }
  return { state: 'corrupt', config: {}, path: file };
}

const readConfig = () => readConfigState().config;

// One line for a config that is being ignored, or ''.
function configWarning() {
  const { state, path: file } = readConfigState();
  return state === 'corrupt'
    ? 'BANDANA: ' + file + ' is not valid JSON, so defaults are in use and nothing will be written to it. Fix or delete it.'
    : '';
}

// Temp file beside the target, then rename: a reader sees the old file or the new one, never half.
// Windows refuses the rename while another process has the target open, so retry briefly.
function writeFileAtomic(filePath, content) {
  let target = filePath;
  try { target = fs.realpathSync(filePath); } catch (e) { /* not there yet */ }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.tmp.' + process.pid + '.' + Math.random().toString(36).slice(2, 8);
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600, flag: 'wx' });
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmp, target);
        return;
      } catch (e) {
        if (attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { /* renamed */ }
  }
}

const getDefaultMode = () =>
  normalizeMode(process.env.BANDANA_DEFAULT_MODE) || normalizeMode(readConfig().defaultMode) || DEFAULT_MODE;

// A yes/no setting: the variable decides when it is set at all, else only a literal true in config.json counts.
function isOn(variable, key) {
  const said = process.env[variable];
  if (said === undefined) return readConfig()[key] === true;
  return !['', '0', 'false', 'no'].includes(said.trim().toLowerCase());
}

// quietStartup drops the statusline setup offer; hideStatus empties the status badge. Neither changes the level.
const getQuietStartup = () => isOn('BANDANA_QUIET_STARTUP', 'quietStartup');
const getHideStatus = () => isOn('BANDANA_HIDE_STATUS', 'hideStatus');

// One token budget (estimated) for everything SessionStart injects.
// BANDANA_START_BUDGET > config.startBudget > 2500 (rules ~700, a persona up to ~650, map, memory).
const DEFAULT_START_BUDGET = 2500;
function getStartBudget() {
  const valid = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const env = process.env.BANDANA_START_BUDGET;
  if (env !== undefined && env.trim() !== '' && valid(env)) return valid(env);
  return valid(readConfig().startBudget) || DEFAULT_START_BUDGET;
}

// config.json "mem": the memory store's limits. The three with an env var let it win.
const MEM_DEFAULTS = {
  budgetChars: [2400, 'BANDANA_MEM_BUDGET'],
  remindEvery: [10, 'BANDANA_MEM_REMIND_EVERY'], // 0 = no reminders
  maxDepth: [5, 'BANDANA_MEM_MAX_DEPTH'],
  maxSubtasks: [12],
  compactAfterEvents: [500],
  compactAfterBytes: [2097152],
  closedActionTtlDays: [30],
  maxClosedActions: [1000],
};
function getMemSettings() {
  const mem = readConfig().mem || {};
  const out = {};
  for (const [key, [fallback, envName]] of Object.entries(MEM_DEFAULTS)) {
    const valid = (v) => {
      const n = typeof v === 'string' && !v.trim() ? NaN : Number(v);
      return (typeof v === 'number' || typeof v === 'string') && Number.isInteger(n) && n >= (key === 'remindEvery' ? 0 : 1) ? n : null;
    };
    const env = envName ? valid(process.env[envName]) : null;
    const config = valid(mem[key]);
    out[key] = env !== null ? env : config !== null ? config : fallback;
  }
  return out;
}

// Read config.json, let change() edit it, write it back. Keeps unrelated keys, and leaves a
// corrupt file exactly as it is.
function updateConfig(change) {
  const { state, config, path: file } = readConfigState();
  if (state === 'corrupt') return { ok: false, reason: 'corrupt_config', path: file };
  change(config);
  writeFileAtomic(file, JSON.stringify(config, null, 2));
  return { ok: true, path: file };
}

// The saved level, or null when it is not a level or config.json is corrupt.
function writeDefaultMode(value) {
  const level = normalizeMode(value);
  const saved = level !== null && updateConfig((config) => { config.defaultMode = level; }).ok;
  return saved ? level : null;
}

module.exports = {
  DEFAULT_MODE, VALID_MODES, isDeactivationCommand, isShellSafe,
  // A level is written the same way in the config, in the state files and in a command.
  normalizeMode, normalizeConfigMode: normalizeMode, normalizePersistedMode: normalizeMode,
  getConfigDir, getConfigPath, getClaudeDir, getQoderDir,
  readConfigState, configWarning, updateConfig, writeFileAtomic,
  getDefaultMode, writeDefaultMode, getHideStatus, getQuietStartup, getStartBudget, getMemSettings,
};
