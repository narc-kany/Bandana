#!/usr/bin/env node
// bandana — PreCompact: what the summary must keep. Claude Code adds this stdout to the compaction
// instructions. Prints nothing when there is no plan, checkpoint or persona to keep.

const fs = require('fs');
const { listCheckpoints } = require('./bandana-checkpoints');
const { saveFrontier } = require('./bandana-kg');
const { recapContext } = require('./bandana-mem');
const { readPersonaState } = require('./bandana-runtime');
const { runHook, startedAsHook } = require('./bandana-stdin');

// "Last checkpoint: <short id> <label>", or ''.
function lastCheckpoint(sessionId) {
  const [newest] = sessionId ? listCheckpoints({ sessionId }) : [];
  return newest ? 'Last checkpoint: ' + (newest.shortId || newest.id) + (newest.label ? ' "' + newest.label + '"' : '') : '';
}

function instructions(sessionId) {
  const read = (get) => { try { return get() || ''; } catch (e) { return ''; } };
  const persona = read(readPersonaState);
  const state = [
    read(() => lastCheckpoint(sessionId)),
    persona && 'Active bandana persona: ' + persona,
    read(() => recapContext({ sessionId, budget: 1200 })),
  ].filter(Boolean);
  return state.length ? 'In the summary, keep the current plan step, every unresolved failure and these facts:\n' + state.join('\n') + '\n' : '';
}

module.exports = { instructions, lastCheckpoint };

// Nothing printed means compaction goes on as usual.
if (startedAsHook(module)) {
  runHook((payload) => {
    const out = payload ? instructions(payload.session_id) : '';
    if (out) fs.writeSync(1, out);
    if (payload) saveFrontier(payload.session_id); // the session start after the compaction reads it
  });
}
