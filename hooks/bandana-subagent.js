#!/usr/bin/env node
// SubagentStart and SubagentStop hook (the second runs with the argument "stop").
//
// A subagent does not see what SessionStart added to the main conversation, so the active rules and persona are
// sent to it here. Troopers are the exception: the scout and the reviewer follow their own output contract and
// get no rules, and the builder gets the rules without the persona. All three get a slice of the knowledge graph.
//
// BANDANA_SUBAGENT_MATCHER, a case-insensitive regex, limits this to the agent types it matches anywhere in the
// name. When the type or the regex cannot be used, the rules are sent.
//
// Every start and stop with an agent id also goes to the agent log (bandana-agent-logs.js), at any level.
// BANDANA_AGENT_LOGS=0 or config "agentLogs": false turns that off.
//
// While a ReCAP plan is running, the subagent is also filed under the current step, and when it stops its result
// is queued for the parent's next prompt. Nothing is printed on stop.

const fs = require('fs');
const vm = require('vm');
const { getBandanaInstructions, getSessionInstructions } = require('./bandana-instructions');
const { resolvePersona } = require('./bandana-persona');
const { readMode, readPersonaState, writeHookOutput } = require('./bandana-runtime');
const { runHook } = require('./bandana-stdin');
const { trooperRole } = require('./bandana-troopers');
const mem = require('./bandana-mem');
const recap = require('./bandana-recap');
const agentLogs = require('./bandana-agent-logs');
const kg = require('./bandana-kg');

const attempt = (work, fallback) => { try { return work(); } catch (e) { return fallback; } };

// The subagent as a child of the current step; its result goes back up when it stops.
function track(data, agentType, isStop) {
  const sessionId = data.session_id;
  const agent = String(data.agent_id || '');
  if (!sessionId || !agent) return;
  const tree = mem.openTree(sessionId);
  const at = recap.activePath(tree);
  if (!at.length) return;
  if (!isStop) {
    const parent = at[at.length - 1];
    if (tree.childLimit(parent.id, { step: false })) return;
    const id = tree.saveNode({
      type: 'task', label: 'subagent ' + (agentType || agent), scope: 'session', status: 'active',
      tags: ['subagent', agent], unique: false,
    });
    tree.saveEdge(parent.id, id, 'DECOMPOSES_INTO');
    return;
  }
  const child = tree.all().find((n) => (n.tags || []).includes('subagent') && n.tags.includes(agent) && n.status === 'active');
  if (!child) return;
  const summary = String(data.last_assistant_message || '');
  tree.update(child.id, { status: 'done', summary });
  const parentId = tree.parentOf(child.id);
  const parent = parentId === null ? null : tree.getNode(parentId);
  if (!parent) return;
  mem.queueContext(sessionId, recap.nonLeafBacktrack({
    child: child.label, summary: tree.getNode(child.id).summary, parentGoal: parent.label, think: parent.think,
    remaining: recap.steps(tree, parent.id).filter(recap.isWaiting).map((n) => '#' + n.id + ' ' + n.label),
  }));
}

// A pattern may backtrack for ever, so it runs in a context that can be stopped.
function matches(pattern, agentType) {
  if (!pattern || !agentType) return true;
  return attempt(() => vm.runInNewContext('new RegExp(pattern, "i").test(agentType)', { pattern, agentType }, { timeout: 100 }), true);
}

function rulesFor(agentType, mode, persona) {
  const role = trooperRole(agentType);
  if (role === 'builder') return mode ? getBandanaInstructions(mode) : '';
  if (role || !matches(process.env.BANDANA_SUBAGENT_MATCHER, agentType)) return '';
  return getSessionInstructions(mode, persona);
}

const saved = readMode();
const mode = saved === 'off' ? null : saved;
const persona = resolvePersona(readPersonaState());
const planned = attempt(() => mem.memoryState().on && fs.existsSync(mem.sessionDir()), false);
const logging = attempt(() => agentLogs.enabled(), false);
const graphed = attempt(() => kg.enabled() && kg.hasGraph(), false);

if (!mode && !persona && !planned && !logging && !graphed) process.exit(0); // nothing to do, so stdin is not read

runHook((payload) => {
  const data = payload || {};
  const agentType = String(data.agent_type || '').trim();
  const isStop = process.argv.includes('stop') || data.hook_event_name === 'SubagentStop';
  // Neither the log nor the plan may cost the subagent its rules.
  if (logging) attempt(() => {
    const step = planned && !isStop && data.session_id ? recap.activePath(mem.openTree(data.session_id)).pop() : null;
    agentLogs.record(data, isStop, { recapStep: step ? step.label : '' });
  });
  if (planned) attempt(() => track(data, agentType, isStop));
  if (isStop) return;
  // A trooper starts with what its task depends on, instead of searching the repository for it.
  const slice = graphed && trooperRole(agentType) ? kg.subagentContext(data.session_id) : '';
  const text = [rulesFor(agentType, mode, persona), slice].filter(Boolean).join('\n\n');
  if (text) writeHookOutput('SubagentStart', text);
});
