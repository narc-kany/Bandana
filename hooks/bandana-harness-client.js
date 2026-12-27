// For harnesses that load plugins into their own process (OpenCode, OpenClaw): asks bandana-harness-adapter.js in a
// separate Node process. The host may run on Bun, and a hook must not be able to take the host down with it.

const path = require('path');
const { spawn } = require('child_process');
const { which } = require('./bandana-which');

const ADAPTER = path.join(__dirname, 'bandana-harness-adapter.js');

// Resolves to { decision, reason, context, output }, or {} when there is nothing to say or anything went wrong.
function ask(harness, event, payload, { timeout = 15000 } = {}) {
  return new Promise((done) => {
    let out = '';
    const finish = () => { try { done(JSON.parse(out) || {}); } catch (e) { done({}); } };
    try {
      const node = which('node', payload.cwd); // never one that lies in the project
      if (!node) return done({});
      const child = spawn(node, [ADAPTER, '--harness', harness, '--event', event], { stdio: ['pipe', 'pipe', 'ignore'], timeout, windowsHide: true });
      child.on('error', () => done({}));
      child.stdin.on('error', () => {});
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.on('close', finish);
      child.stdin.end(JSON.stringify(payload));
    } catch (e) { done({}); }
  });
}

module.exports = { ask };
