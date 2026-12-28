#!/usr/bin/env node
// PostToolUse, PostToolUseFailure and SessionEnd hook: notes what a tool call did for the knowledge graph.
//
// It appends one redacted line and prints nothing; bandana-kg.js turns the lines into nodes and edges when the graph is
// next read. claude-band.json runs it with "async": true, so no tool call waits for it. That is also why the index of
// imports and definitions is refreshed here, every few hours, and never at session start.

const kg = require('./bandana-kg');
const mem = require('./bandana-mem');
const { redact } = require('./bandana-redact');
const { runHook, startedAsHook } = require('./bandana-stdin');

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SHELLS = new Set(['Bash', 'PowerShell']);
const END_MS = 200; // Claude Code gives SessionEnd hooks about 1.5 s in all

const textOf = (value) => (typeof value === 'string' ? value : value ? JSON.stringify(value) : '');

// The event for one tool call, or null when there is nothing to keep.
function eventOf(payload, root) {
  const { tool_name: tool, tool_input: input = {}, session_id: session } = payload;
  if (!session || payload.is_interrupt) return null;
  const failed = payload.hook_event_name === 'PostToolUseFailure';
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : root;
  const event = { s: String(session).slice(0, 64) };
  const file = input.file_path || input.notebook_path || (tool === 'Grep' && input.path);
  const rel = typeof file === 'string' ? kg.relative(root, file, cwd) : '';
  if (SHELLS.has(tool) && typeof input.command === 'string') {
    const typed = redact(input.command).slice(0, 2000);
    event.c = kg.commandOf(typed, root, cwd);
    // Only moving or looking around: nothing to keep, unless it failed.
    if (!failed) return event.c ? { ...event, k: 'run', files: kg.filesIn(typed, root, cwd) } : null;
    const error = redact(textOf(payload.error)); // whole, then cut: half a secret matches no pattern
    return { ...event, k: 'fail', e: error.slice(0, 4000), files: kg.filesIn(error, root, cwd) };
  }
  if (EDITS.has(tool)) {
    if (!rel) return null;
    return failed ? { ...event, k: 'fail', f: rel, e: redact(textOf(payload.error)).slice(0, 1000) } : { ...event, k: 'edit', f: rel };
  }
  // A search in a folder names no file that was read.
  if ((tool === 'Read' || tool === 'Grep') && !failed && rel && /\.\w+$/.test(rel)) return { ...event, k: 'read', f: rel };
  return null;
}

function handle(payload) {
  if (!payload || !kg.enabled()) return;
  const root = mem.projectDir();
  const base = mem.storeBase();
  if (payload.hook_event_name === 'SessionEnd') {
    if (!payload.session_id || !kg.hasGraph(base)) return;
    kg.record({ s: String(payload.session_id).slice(0, 64), k: 'end' }, base);
    kg.onStop(payload.session_id, { deadline: Date.now() + END_MS });
    return;
  }
  const event = eventOf(payload, root);
  if (!event) return;
  kg.record(event, base);
  if (process.env.BANDANA_KG_INDEX !== '0' && kg.claimIndex(base)) kg.withGraph((graph) => { kg.rebuildStatic(graph, root); kg.prune(graph); });
}

module.exports = { eventOf, handle };

if (startedAsHook(module)) runHook(handle);
