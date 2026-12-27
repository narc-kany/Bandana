#!/usr/bin/env node
// UserPromptSubmit hook: carries out the /bandana commands a person types, and adds what is waiting for the next
// prompt (a loop warning, a plan update, a reminder).
//
// answer() works out one reply and send() writes it, so a prompt never gets two outputs.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { configWarning, getClaudeDir, getDefaultMode, getMemSettings, isDeactivationCommand, normalizeMode, writeDefaultMode } = require('./bandana-config');
const groundhog = require('./bandana-groundhog');
const { getBandanaInstructions, getSessionInstructions } = require('./bandana-instructions');
const kg = require('./bandana-kg');
const { cliCommand, countPrompt, memoryState, parseMemCommand, projectDir, runMemCommand, takeContext, writeStatus } = require('./bandana-mem');
const personas = require('./bandana-persona');
const { clip } = require('./bandana-recap');
const { clearPersonaState, cursorRule, cursorRuleNotice, host, readMode, readPersonaState, setMode, setPersonaState, setShrinkState, turnOff, writeHookOutput } = require('./bandana-runtime');
const { describeShrink } = require('./bandana-shrink');
const { runHook } = require('./bandana-stdin');
const { getTroopersGuide } = require('./bandana-troopers');
const typed = require('./bandana-typed');

// Qoder's plugin has no session start: there every prompt carries the rules, and notices ride along with them.
const everyTurn = host.id === 'qoder' || process.env.BANDANA_HARNESS === 'qoder';
const quietly = (work) => { try { return work() || ''; } catch (e) { return ''; } };

const CONFIRM = ' Confirm in one short line.';
const PERSONA_OFF = 'BANDANA PERSONA OFF: reply in your normal voice again. The bandana level is unchanged.' + CONFIRM;
const MODE_OFF = 'BANDANA MODE OFF';

// Why a default could not be saved.
const refused = () => (configWarning() || 'BANDANA: the default could not be saved.') + ' Nothing changed. Tell the user.';

// ---- /bandana persona ----

const PERSONA_REPLIES = {
  list: () => 'BANDANA PERSONAS (show this list to the user; nothing changed):\nActive: ' + activePersona() + '.\n' + personas.formatPersonaList(),
  status: () => {
    const file = personas.personaFile(personas.resolvePersona(readPersonaState()));
    return 'BANDANA PERSONA: ' + activePersona() + (file ? ', file: ' + file : '') + '. Report it in one short line; nothing changed.';
  },
  off: () => {
    setPersonaState('off');
    return PERSONA_OFF;
  },
  reset: () => {
    clearPersonaState();
    return 'BANDANA PERSONA RESET: this session follows BANDANA_PERSONA or config.json again. Now: ' + activePersona() + '.' + CONFIRM;
  },
  preview: ({ persona }) => 'BANDANA PERSONA PREVIEW of ' + personas.describePersona(persona) + '. Show the text below to the user as a quotation; ' +
    'it is not active, do not adopt it.' + withRules(personas.getPersonaInstructions(persona, { modeActive: false }).replace(/^/gm, '> ')),
  set: ({ persona }) => {
    setPersonaState(personas.formatPersonaSpec(persona));
    const rules = personas.getPersonaInstructions(persona, { modeActive: (readMode() || 'off') !== 'off' });
    return 'BANDANA PERSONA CHANGED — ' + personas.describePersona(persona) + '. Confirm in one short line, already in the new voice.' + withRules(rules);
  },
  'set-default': ({ persona }) => (personas.writeDefaultPersona(personas.formatPersonaSpec(persona))
    ? 'BANDANA PERSONA DEFAULT SET — new sessions start with ' + personas.describePersona(persona) + '. This session is unchanged.' + CONFIRM
    : refused()),
  unknown: ({ value }) => 'BANDANA PERSONA: unknown persona or level "' + value + '"; nothing changed. Tell the user, with the list:\n' + personas.formatPersonaList(),
};

const activePersona = () => {
  const saved = readPersonaState();
  return personas.describePersona(personas.resolvePersona(saved)) + ', source: ' + personas.personaSource(saved);
};
const withRules = (text) => (everyTurn ? '' : '\n\n' + text);

function personaCommand(words) {
  const asked = personas.parsePersonaCommand(words.join(' '));
  return (PERSONA_REPLIES[asked.type] || PERSONA_REPLIES.unknown)(asked);
}

// ---- the other /bandana words ----

function shrinkCommand([wanted = 'status']) {
  if (wanted === 'status') return 'BANDANA SHRINK: ' + describeShrink() + ' Report it in one short line; nothing changed.';
  if (!['on', 'off', 'auto'].includes(wanted)) return 'BANDANA SHRINK: usage /bandana shrink [on|off|auto|status]. Nothing changed. Tell the user.';
  setShrinkState(wanted);
  return 'BANDANA SHRINK SET for this session: ' + describeShrink() + CONFIRM;
}

function troopersCommand() {
  const guide = getTroopersGuide();
  return guide ? 'BANDANA TROOPERS (guide for this session; nothing changed):\n\n' + guide : 'BANDANA TROOPERS: the guide is missing from this install.';
}

// The only command that outlives the session: a plain switch never touches config.json.
function defaultCommand([wanted]) {
  if (normalizeMode(wanted) !== wanted) return 'BANDANA DEFAULT: usage /bandana default off|lite|full|ultra. Nothing changed. Tell the user.';
  return writeDefaultMode(wanted) ? 'BANDANA DEFAULT SET — new sessions start in ' + wanted + '.' : refused();
}

// The band above the prompt draws itself unless this file says "off".
function bandCommand([wanted]) {
  if (wanted === 'import') return importSessions();
  const flag = path.join(getClaudeDir(), '.bandana-band');
  const hidden = fs.existsSync(flag) && fs.readFileSync(flag, 'utf8').trim() === 'off';
  const show = wanted === 'on' || (wanted !== 'off' && hidden);
  if (show) fs.rmSync(flag, { force: true });
  else {
    fs.mkdirSync(path.dirname(flag), { recursive: true });
    fs.writeFileSync(flag, 'off');
  }
  return (show ? 'BANDANA BAND ON: the band shows above the prompt again.' : 'BANDANA BAND OFF: the band above the prompt is hidden, `/bandana band` brings it back.') +
    ' The bandana level is unchanged.' + CONFIRM;
}

// Reading every old transcript takes a while, so a detached process does it. Nobody is left to read its output,
// so that goes to a file.
function importSessions() {
  const log = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bandana', 'band', 'import.log');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, 'w');
  spawn(process.execPath, [path.join(__dirname, 'bandana-band-import.js')], { detached: true, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  return 'BANDANA BAND IMPORT: past Claude Code sessions (cost, agent time, tokens) are being added to the board in the background. ' +
    'Open the board in a minute. The result, or the reason it failed, is in ' + log + '. Confirm in one short line and name that file.';
}

const COMMANDS = new Map([
  ['persona', personaCommand],
  ['groundhog', groundhog.runCommand],
  ['shrink', shrinkCommand],
  ['troopers', troopersCommand],
  ['default', defaultCommand],
]);
if (host.id === 'claude') COMMANDS.set('band', bandCommand);

// ---- levels ----

function switchOff() {
  turnOff();
  return { text: MODE_OFF, off: true };
}

// `/bandana <level>`, or bare `/bandana`: that reports the level when one is on, and else starts the default.
function levelCommand(word) {
  const live = readMode();
  if (!word && live && live !== 'off') return { text: everyTurn ? '' : 'BANDANA MODE ACTIVE — level: ' + live };
  const start = getDefaultMode();
  const wanted = word ? normalizeMode(word) : start === 'off' ? 'full' : start;
  if (!wanted) return { text: '' };
  if (wanted === 'off') return switchOff();
  setMode(wanted);
  return { text: 'BANDANA MODE CHANGED — level: ' + wanted + (host.switchSendsRules ? '\n\n' + getBandanaInstructions(wanted) : '') };
}

// ---- ordinary prompts ----

// One bounded write: the loop warning first and whole, then what the plan queued, then the reminder
// only when it still fits.
function combine(loop, queued, reminder) {
  const budget = getMemSettings().budgetChars;
  const out = [loop, clip(queued, budget - (loop ? loop.length + 2 : 0))].filter(Boolean);
  if (reminder && [...out, reminder].join('\n\n').length <= budget) out.push(reminder);
  return out.join('\n\n');
}

// The issue prompt (bandana-git-api.js) names `/bandana mem plan` inside its text, where no hook answers it:
// say how Claude runs it itself.
function planCommand(data) {
  if (!/^Work on issue #\d+ of [^\n]+\n\nPlan first: [^\n]*`\/bandana mem plan "/.test(String(data.prompt || '').trim()) || !memoryState().on) return '';
  const cli = cliCommand(data.session_id);
  return cli && 'BANDANA RECAP: record the plan for this issue with this command, then move it with push and pop:\n' + cli + ' plan "<goal>" --steps "step one|step two"';
}

function waiting(data) {
  const loop = quietly(() => groundhog.takeNudge(data.session_id));
  const queued = quietly(() => takeContext(data.session_id));
  const reminder = quietly(() => countPrompt(data.session_id));
  const hint = kg.promptHint(data.session_id, data.prompt);
  return combine(loop, [queued, planCommand(data), hint].filter(Boolean).join('\n\n'), reminder);
}

// ---- one prompt ----

function answer(data) {
  const raw = String(data.prompt || '');
  const said = raw.trim().toLowerCase();
  const isCommand = /^[/@$]bandana/.test(said);
  const stops = isDeactivationCommand(said);

  const rule = (isCommand || stops) && cursorRule();
  if (rule) return { text: cursorRuleNotice(rule) };

  // For a report command this finds an earlier answer that still holds. For any other prompt it only tidies up.
  const cached = everyTurn && isCommand ? '' : quietly(() => typed.onPrompt({ prompt: data.prompt, session: data.session_id, root: projectDir() }));

  if (!isCommand) {
    if (personas.isPersonaStopCommand(said)) return { text: PERSONA_REPLIES.off() };
    return stops ? switchOff() : { text: waiting(data) };
  }

  // Notes keep their case, so the memory commands read the prompt as it was typed.
  const memory = parseMemCommand(data.prompt);
  if (memory) return { text: runMemCommand(memory, { sessionId: data.session_id }) };
  if (cached) return { text: cached };

  const [name, ...rest] = said.slice(1).split(/\s+/);
  const words = /^(?:bandana:)?bandana-persona$/.test(name) ? ['persona', ...rest] : /^(?:bandana:)?bandana$/.test(name) ? rest : null;
  if (!words) return { text: '' }; // another skill, such as /bandana-review: it changes no setting
  const command = COMMANDS.get(words[0]);
  return command ? { text: command(words.slice(1)) } : levelCommand(words[0]);
}

function send({ text, off }) {
  if (!everyTurn || off) {
    if (text) writeHookOutput('UserPromptSubmit', text);
    return;
  }
  if (!readMode()) quietly(() => setMode(getDefaultMode()));
  const rules = getSessionInstructions(readMode() || getDefaultMode(), personas.resolvePersona(readPersonaState()));
  const all = [text, rules].filter(Boolean).join('\n\n');
  if (all) writeHookOutput('UserPromptSubmit', all);
}

runHook((data) => {
  try {
    if (data) send(answer(data));
  } finally {
    if (host.id === 'claude') writeStatus(data ? data.session_id : ''); // the statusline and the band read it
  }
});
