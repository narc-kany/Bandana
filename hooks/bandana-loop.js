#!/usr/bin/env node
// PostToolUseFailure hook: says so when a command fails the same way twice inside one turn.
// The count and the switch are groundhog's (bandana-groundhog.js). Any error prints nothing.

const fs = require('fs');
const { failed } = require('./bandana-groundhog');
const { runHook } = require('./bandana-stdin');

runHook((payload) => {
  const text = payload && failed(payload);
  if (text) fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: text } }));
});
