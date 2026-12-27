#!/usr/bin/env node
// SessionStart hook: sets the level and persona the session begins with, and gives the model its context.
//
// The context is, in this order: the rules of the level, saved guardrails, the open plan, the codebase map,
// recalled notes, and the persona. Rules and persona always go out whole. The rest shares what the start budget
// leaves. Each part is optional, and one that fails is left out.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { configWarning, getClaudeDir, getDefaultMode, getHideStatus, getStartBudget } = require('./bandana-config');
const { loadGuardrails } = require('./bandana-groundhog');
const { getSessionInstructions } = require('./bandana-instructions');
const { startContext } = require('./bandana-kg');
const { estimate, recapContext, sessionRecall, writeStatus } = require('./bandana-mem');
const { formatPersonaSpec, getDefaultPersona, getPersonaInstructions, resolvePersona } = require('./bandana-persona');
const { lastCheckpoint } = require('./bandana-precompact');
const { clearMode, clearPersonaState, cursorRule, cursorRuleNotice, host, readMode, readPersonaState, setMode, setPersonaState, writeHookOutput } = require('./bandana-runtime');
const { statuslineNote } = require('./bandana-statusline-setup');
const { runHook } = require('./bandana-stdin');

const MAP_SCRIPT = path.join(__dirname, 'bandana-map.js');
const MAP_MS = 3000; // of the 15 seconds the host allows this hook

const optional = (make) => { try { return make() || ''; } catch (e) { return ''; } };

// core (rules) is never cut, even over budget; each optional block keeps whole lines
// until the budget is spent, and a block cut down to its header line is dropped. Anything left
// out is named in one line, so a trimmed context is never silent.
function fitStartBudget(core, optional, budget) {
  const parts = core ? [core] : [];
  let used = estimate(core);
  let dropped = 0;
  for (const block of optional) {
    if (!block) continue;
    const lines = block.split('\n');
    let n = 0;
    let cost = 0;
    while (n < lines.length && used + cost + estimate(lines[n] + '\n') <= budget) cost += estimate(lines[n++] + '\n');
    if (n === 1 && lines.length > 1) n = cost = 0; // a header alone says nothing
    const kept = lines.slice(0, n);
    // A trimmed block's "(~N tokens, estimated)" label counts what is left, not what was cut.
    if (n && n < lines.length) kept[0] = kept[0].replace(/\(~\d+ tokens, estimated\)/, '(~' + estimate(kept.slice(1).join('\n')) + ' tokens, estimated)');
    if (n) { parts.push(kept.join('\n')); used += cost; }
    dropped += lines.length - n;
  }
  if (dropped) {
    parts.push('(Session-start context capped at ~' + budget + ' tokens, estimated: ' + dropped +
      ' lines of the plan, codebase map or recalled memory left out. BANDANA_START_BUDGET or "startBudget" raises it.)');
  }
  return parts.join('\n\n');
}

// A child process builds the map, so a slow disk can be cut off. It reads only files that changed. When it is cut
// off anyway, the last map is used and a detached run finishes the work for the next session.
function codebaseMap() {
  if (process.env.BANDANA_MAP === '0') return '';
  try {
    return execFileSync(process.execPath, [MAP_SCRIPT], { encoding: 'utf8', timeout: MAP_MS, maxBuffer: 1 << 16, stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd();
  } catch (error) {
    if (error.code === 'ETIMEDOUT') {
      // The project goes in as an argument: on Windows a folder that is some process's cwd cannot be renamed.
      spawn(process.execPath, [MAP_SCRIPT, process.cwd()], { cwd: os.homedir(), detached: true, stdio: 'ignore' }).unref();
    }
    const last = require(MAP_SCRIPT).cachedMap();
    return last && last + '\n(cached from an earlier session; a refresh is running)';
  }
}

// The badge scripts look for this file, so hideStatus needs no edit of settings.json.
function markHidden() {
  const marker = path.join(getClaudeDir(), '.bandana-hide-status');
  if (!getHideStatus()) return fs.rmSync(marker, { force: true });
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, '1');
}

function planBlock(sessionId, compacted) {
  // After a compaction the block stays short, and first says which checkpoint leads back.
  const plan = optional(() => recapContext({ sessionId, budget: compacted ? 1100 : undefined }));
  const checkpoint = compacted ? optional(() => lastCheckpoint(sessionId)) : '';
  return [checkpoint, plan].filter(Boolean).join('\n');
}

function begin({ mode, persona, sessionId, compacted, source }) {
  const inClaude = host.id === 'claude';
  // State files are best effort: a read-only home costs the badge, not the context.
  optional(() => (persona ? setPersonaState(formatPersonaSpec(persona)) : clearPersonaState()));
  optional(markHidden);
  if (inClaude) writeStatus(sessionId);

  const rule = cursorRule();
  if (mode === 'off') optional(clearMode);
  else if (!rule) optional(() => setMode(mode));

  // These have switches of their own, so they go out with bandana off as well.
  const recalled = optional(sessionRecall);
  const plan = planBlock(sessionId, compacted);
  const guardrails = optional(loadGuardrails);
  const graph = optional(() => startContext(source, sessionId));
  const warning = configWarning();
  if (mode === 'off' && !persona && ![recalled, plan, guardrails, graph, warning].some(Boolean)) return;
  if (rule) return writeHookOutput('SessionStart', cursorRuleNotice(rule));

  const voice = getPersonaInstructions(persona, { modeActive: mode !== 'off' });
  const map = mode === 'off' ? '' : optional(codebaseMap);
  const context = fitStartBudget(getSessionInstructions(mode, null), [guardrails, plan, graph, map, recalled], getStartBudget() - estimate(voice));
  const badge = inClaude ? optional(statuslineNote) : '';
  writeHookOutput('SessionStart', [warning, context, voice, badge].filter(Boolean).join('\n\n'));
}

// A compaction starts the session again in the same conversation: what was switched during it stays switched.
runHook((payload) => {
  const { source, session_id: sessionId } = payload || {};
  const compacted = source === 'compact';
  begin({
    sessionId,
    compacted,
    source,
    mode: compacted ? readMode() || 'off' : getDefaultMode(),
    persona: compacted ? resolvePersona(readPersonaState()) : getDefaultPersona(),
  });
});
