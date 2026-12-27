// Which host runs this hook, where its state lives, and how it wants to be answered.
//
// HOSTS is ordered: the first entry whose test passes wins. The variables overlap (Cursor sets
// CURSOR_VERSION next to CLAUDE_PLUGIN_ROOT when it runs a Claude plugin), so the narrow tests come first
// and Claude Code, which needs no proof, comes last.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { createHash } = require('crypto');
const { getClaudeDir, getConfigDir, getDefaultMode, getQoderDir } = require('./bandana-config');

const inHome = (name) => path.join(os.homedir(), name);

// ---- answers ----

const asEvent = (event, text) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const ANSWERS = {
  // Plain stdout is context in Claude Code, except for a subagent, which only takes the JSON form.
  text: (event, text) => (event === 'SubagentStart' ? JSON.stringify(asEvent(event, text)) : text),
  event: (event, text) => JSON.stringify(text ? asEvent(event, text) : {}),
  copilot: (event, text) => JSON.stringify(text && event === 'SessionStart' ? { additionalContext: text } : {}),
  // Cursor reads no output as "nothing to add". A prompt hook must also say that the prompt may go on.
  cursor: (event, text) => {
    if (!text) return '';
    return JSON.stringify({ additional_context: text, ...(event === 'UserPromptSubmit' ? { continue: true } : {}) });
  },
};

// ---- hosts ----

// VS Code runs plugins for Copilot from .vscode/agent-plugins and sets no variable of its own.
const fromVsCode = (root = '') => /\.vscode/i.test(root) && /(?:^|[\\/])agent-plugins(?:[\\/]|$)/.test(root);

// switchSendsRules: the host has no skill that would load the rules of a newly chosen level.
// canAsk: a PreToolUse answer of "ask" reaches the person. Without it the guard has to refuse.
const HOSTS = [
  // Set by bandana-harness-adapter.js, which turns the answer into the harness's own format.
  { id: 'harness', test: (env) => /^[a-z]{2,20}$/.test(env.BANDANA_HARNESS || ''), dir: (env) => path.join(getConfigDir(), 'harness', env.BANDANA_HARNESS), answer: 'event', switchSendsRules: true, canAsk: true },
  { id: 'copilot', test: (env) => env.COPILOT_PLUGIN_DATA || fromVsCode(env.CLAUDE_PLUGIN_ROOT), dir: (env) => env.COPILOT_PLUGIN_DATA || getClaudeDir(), answer: 'copilot', canAsk: true },
  { id: 'codex', test: (env) => env.PLUGIN_DATA, dir: (env) => env.PLUGIN_DATA, answer: 'event', switchSendsRules: true, canAsk: false },
  { id: 'qoder', test: (env) => env.QODER_SESSION_ID, dir: getQoderDir, answer: 'event', canAsk: true },
  { id: 'codebuddy', test: (env) => env.CODEBUDDY_PLUGIN_ROOT, dir: (env) => env.CODEBUDDY_CONFIG_DIR || inHome('.codebuddy'), answer: 'event', canAsk: true },
  { id: 'cursor', test: (env) => env.CURSOR_VERSION, dir: () => inHome('.cursor'), answer: 'cursor', switchSendsRules: true, canAsk: true },
  { id: 'claude', test: () => true, dir: getClaudeDir, answer: 'text', canAsk: true },
];
const host = HOSTS.find((one) => one.test(process.env));
const stateDir = host.dir(process.env);

// Written in one blocking call, because the hook exits right after and a pending write would be lost.
function writeHookOutput(event, text = '') {
  fs.writeSync(1, ANSWERS[host.answer](event, text));
}

// ---- state ----

const project = (process.env.CLAUDE_PROJECT_DIR || '').trim();
const projectKey = project && createHash('sha256').update(path.normalize(project)).digest('hex');

// One word kept in a file. Hosts that name the project get a copy per project, and that copy is the one read,
// so two repositories open at once do not switch each other. The shared copy is what the statusline reads.
// tradeoff: two sessions in one repository share the setting, key it by session id if that matters.
function setting(sharedName, folder) {
  const shared = path.join(stateDir, sharedName);
  const files = projectKey ? [path.join(stateDir, folder, projectKey), shared] : [shared];
  return {
    get() {
      try { return fs.readFileSync(files[0], 'utf8').trim() || null; } catch (e) { return null; }
    },
    set(word) {
      files.forEach((file) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, word);
      });
    },
    clear: () => files.forEach((file) => fs.rmSync(file, { force: true })),
  };
}

const level = setting('.bandana-active', 'bandana-modes');
const persona = setting('.bandana-persona', 'bandana-personas'); // "id", "id:level" or "off"; none = the default
const shrink = setting('.bandana-shrink', 'bandana-shrinks'); // "on", "off" or "auto"; none = the configured value

// No file means off, except behind the adapter: a harness may never have run a session start, and the guard
// must not be silent because of that. There "off" is written out.
const readMode = () => level.get() || (host.id === 'harness' ? getDefaultMode() : null);
const clearMode = () => (host.id === 'harness' ? level.set('off') : level.clear());
// The person switched Bandana off. Qoder starts the default level when it finds no file, so it needs the word.
const turnOff = () => (host.id === 'qoder' ? level.set('off') : clearMode());

// ---- Cursor's project rule ----

// No hook can switch a rule off, so while .cursor/rules/bandana.mdc exists the native Cursor hooks add nothing.
// tradeoff: only the first workspace folder is checked, look in the others if multi-root workspaces need it.
function cursorRule() {
  if (host.id !== 'cursor' && process.env.BANDANA_HARNESS !== 'cursor') return null;
  const file = path.join(process.env.CURSOR_PROJECT_DIR || process.cwd(), '.cursor', 'rules', 'bandana.mdc');
  return fs.existsSync(file) ? file : null;
}

const cursorRuleNotice = (file) => 'BANDANA: this workspace has the Cursor rule ' + file + ', which is always on and holds the core bandana rules. ' +
  'The bandana hooks therefore added nothing, and /bandana lite|full|ultra|off and "stop bandana" have no effect. ' +
  'If the user wants to change or stop bandana, tell them to delete that file first.';

module.exports = {
  host, writeHookOutput,
  readMode, setMode: level.set, clearMode, turnOff,
  readPersonaState: persona.get, setPersonaState: persona.set, clearPersonaState: persona.clear,
  readShrinkState: shrink.get, setShrinkState: shrink.set,
  cursorRule, cursorRuleNotice,
};
