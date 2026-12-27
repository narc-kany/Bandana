#!/usr/bin/env node
// bandana — persona registry and loader.
//
// A persona is an interaction technique layered on the session: it shapes how
// replies read (barbarian condenses them), never what gets built, so it stacks
// on any bandana level and also runs with bandana off.
//
// Layout: personas/registry.json lists the enabled ids; each persona is a
// folder personas/<id>/ with a persona.json manifest and one Markdown prompt
// per level. Adding a persona = drop in the folder, add its id to the registry.
//
// Selection, highest first: the session (/bandana persona ...), then
// BANDANA_PERSONA, then config.json "persona". Values look like "barbarian"
// or "barbarian:berserker"; "off" or "none" means no persona.

const fs = require('fs');
const path = require('path');
const { getConfigPath, updateConfig } = require('./bandana-config');

const PERSONAS_DIR = path.join(__dirname, '..', 'personas');
// Ids and levels become path segments and come from env, config and commands.
const NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

const inside = (root, target) => path.resolve(target).startsWith(path.resolve(root) + path.sep);

// Registered personas with a valid manifest. A broken one is skipped, never fatal.
function listPersonas(dir = PERSONAS_DIR) {
  let ids;
  try {
    ids = readJson(path.join(dir, 'registry.json')).personas;
  } catch (e) {
    return [];
  }
  if (!Array.isArray(ids)) return [];

  const personas = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !NAME_RE.test(id)) continue;
    if (!inside(dir, path.join(dir, id))) continue;
    try {
      const manifest = readJson(path.join(dir, id, 'persona.json'));
      if (!manifest || manifest.id !== id || !manifest.levels || typeof manifest.levels !== 'object') continue;
      // A level file must sit in the persona folder: no separators, no "..".
      const levels = Object.keys(manifest.levels).filter((level) => {
        const file = manifest.levels[level] && manifest.levels[level].file;
        return NAME_RE.test(level) && typeof file === 'string' && path.basename(file) === file && inside(path.join(dir, id), path.join(dir, id, file));
      });
      if (!levels.length) continue;
      personas.push({
        id,
        name: manifest.name || id,
        technique: manifest.technique || '',
        description: manifest.description || '',
        defaultLevel: levels.includes(manifest.defaultLevel) ? manifest.defaultLevel : levels[0],
        levels,
        dir: path.join(dir, id),
        manifest,
      });
    } catch (e) {
      // unreadable or invalid persona.json: not offered
    }
  }
  return personas;
}

function findPersona(id, dir) {
  return listPersonas(dir).find((p) => p.id === id) || null;
}

// "barbarian", "barbarian:berserker", "barbarian berserker" -> { id, level };
// "off" / "none" -> 'off'; unknown persona or level -> null.
function parsePersonaSpec(value, dir) {
  const parts = String(value == null ? '' : value).trim().toLowerCase().split(/[\s:]+/).filter(Boolean);
  if (!parts.length || parts.length > 2) return null;
  if (parts[0] === 'off' || parts[0] === 'none') return parts.length === 1 ? 'off' : null;
  const persona = findPersona(parts[0], dir);
  if (!persona) return null;
  const level = parts[1] || persona.defaultLevel;
  return persona.levels.includes(level) ? { id: persona.id, level } : null;
}

// Stored form: the id alone at the default level, else id:level. 'off' for none.
function formatPersonaSpec(spec, dir) {
  if (!spec || spec === 'off') return 'off';
  const persona = findPersona(spec.id, dir);
  return persona && persona.defaultLevel === spec.level ? spec.id : spec.id + ':' + spec.level;
}

function describePersona(spec) {
  return spec && spec !== 'off' ? spec.id + ' (level: ' + spec.level + ')' : 'none';
}

// Default for new sessions: BANDANA_PERSONA, else config.json "persona".
// An unknown value falls through, like BANDANA_DEFAULT_MODE; "off" stops here.
function getDefaultPersona(dir) {
  const env = process.env.BANDANA_PERSONA;
  if (env !== undefined && env.trim() !== '') {
    const spec = parsePersonaSpec(env, dir);
    if (spec === 'off') return null;
    if (spec) return spec;
  }
  try {
    const config = readJson(getConfigPath());
    if (typeof config.persona === 'string') {
      const spec = parsePersonaSpec(config.persona, dir);
      if (spec && spec !== 'off') return spec;
    }
  } catch (e) {
    // no config file
  }
  return null;
}

// The session value (what /bandana persona stored) wins; absent -> default.
function resolvePersona(sessionValue, dir) {
  if (sessionValue != null && String(sessionValue).trim() !== '') {
    const spec = parsePersonaSpec(sessionValue, dir);
    if (spec === 'off') return null;
    if (spec) return spec;
  }
  return getDefaultPersona(dir);
}

// Where the active persona comes from: session, env, config or none.
function personaSource(sessionValue, dir) {
  const set = sessionValue != null && String(sessionValue).trim() !== '' && parsePersonaSpec(sessionValue, dir);
  // Session start copies the configured default into the session, so an equal value is not a choice.
  const preset = set && set !== 'off' ? getDefaultPersona(dir) : null;
  if (set && !(preset && preset.id === set.id && preset.level === set.level)) return 'session';
  const env = process.env.BANDANA_PERSONA;
  if (env !== undefined && env.trim() !== '' && parsePersonaSpec(env, dir)) return 'env';
  return getDefaultPersona(dir) ? 'config' : 'none';
}

// The level's prompt file, or '' for no persona.
function personaFile(spec, dir) {
  const persona = spec && spec !== 'off' && findPersona(spec.id, dir);
  if (!persona) return '';
  const level = persona.levels.includes(spec.level) ? spec.level : persona.defaultLevel;
  return path.join(persona.dir, persona.manifest.levels[level].file);
}

// `/bandana persona default <persona|off>`: saved for new sessions.
function writeDefaultPersona(value, dir) {
  const spec = parsePersonaSpec(value, dir);
  if (!spec) return null;
  const written = updateConfig((config) => {
    if (spec === 'off') delete config.persona;
    else config.persona = formatPersonaSpec(spec, dir);
  });
  return written.ok ? spec : null;
}

// The ruleset block for one persona level, or '' when there is none.
// modeActive adds the precedence line: bandana decides the content.
function getPersonaInstructions(spec, { modeActive = true } = {}, dir) {
  if (!spec || spec === 'off') return '';
  const persona = findPersona(spec.id, dir);
  if (!persona) return '';
  const level = persona.levels.includes(spec.level) ? spec.level : persona.defaultLevel;
  let body;
  try {
    body = fs.readFileSync(path.join(persona.dir, persona.manifest.levels[level].file), 'utf8')
      .replace(/^﻿/, '')
      .replace(/^\s*<!--[\s\S]*?-->\s*/, '') // attribution comment: for readers of the file, not the model
      .trim();
  } catch (e) {
    return '';
  }
  return 'BANDANA PERSONA ACTIVE — ' + persona.id + ' (level: ' + level + ')\n' +
    'Voice only, lowest precedence: this persona shapes how your chat replies read, not what you build.' +
    (modeActive
      ? ' Where it conflicts with the bandana rules above, the bandana rules win: keep the closing line on what was skipped and any risk, and write code, comments, commits and docs normally.'
      : '') +
    '\nOff: `/bandana persona off` or "stop ' + persona.id + '".\n\n' + body;
}

function formatPersonaList(dir) {
  const personas = listPersonas(dir);
  if (!personas.length) return 'No personas are registered.';
  return personas.map((p) =>
    '- ' + p.id + (p.technique ? ' (' + p.technique + ')' : '') + ': ' + p.description +
    ' Levels: ' + p.levels.map((l) => (l === p.defaultLevel ? l + ' (default)' : l)).join(', ') + '.',
  ).join('\n') + '\nSwitch: `/bandana persona <persona> [level]`. Off for this session: `/bandana persona off`; ' +
    'back to the configured default: `/bandana persona reset`.';
}

// The words after `/bandana persona`, shared by every host's command handler.
function parsePersonaCommand(text, dir) {
  const parts = String(text == null ? '' : text).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const [first, ...rest] = parts;
  if (!parts.length || (first === 'list' && !rest.length)) return { type: 'list' };
  if (first === 'status' && !rest.length) return { type: 'status' };
  if (first === 'reset' && !rest.length) return { type: 'reset' };
  const verb = first === 'default' || first === 'preview' ? first : '';
  const value = (verb ? rest : parts).join(' ');
  const spec = parsePersonaSpec(value, dir);
  if (!spec || (verb === 'preview' && spec === 'off')) return { type: 'invalid', value };
  if (verb) return { type: verb === 'default' ? 'set-default' : 'preview', persona: spec };
  return spec === 'off' ? { type: 'off' } : { type: 'set', persona: spec };
}

// "stop barbarian" as the whole message switches that persona off.
function isPersonaStopCommand(text, dir) {
  const match = String(text || '').trim().toLowerCase().replace(/[.!?\s]+$/, '').match(/^stop ([a-z][a-z0-9-]*)$/);
  return Boolean(match && match[1] !== 'bandana' && findPersona(match[1], dir));
}

module.exports = {
  PERSONAS_DIR,
  describePersona,
  findPersona,
  formatPersonaList,
  formatPersonaSpec,
  getDefaultPersona,
  getPersonaInstructions,
  isPersonaStopCommand,
  listPersonas,
  parsePersonaCommand,
  parsePersonaSpec,
  personaFile,
  personaSource,
  resolvePersona,
  writeDefaultPersona,
};
