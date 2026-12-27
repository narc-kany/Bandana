#!/usr/bin/env node
// One hook entry for every agent harness: --harness <name> --event <event>, the harness's own JSON on stdin.
//
// It turns that JSON into the payload the Bandana hooks read, asks the hook that already does the work, and answers
// in the harness's format. No rule lives here. Input it cannot read gives no output and status 0, so a harness never
// loses a session to this file; only a guard that refuses a call ends with status 2, where the harness wants that.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { runHook, startedAsHook } = require('./bandana-stdin');

const EVENTS = ['session-start', 'prompt', 'pre-tool', 'post-tool', 'pre-compact', 'subagent', 'stop'];
// Variables that would make bandana-runtime.js take this for a native run of another host.
const NATIVE = ['PLUGIN_DATA', 'COPILOT_PLUGIN_DATA', 'QODER_SESSION_ID', 'CODEBUDDY_PLUGIN_ROOT', 'CURSOR_VERSION', 'CLAUDE_PLUGIN_ROOT'];
const CHILD_MS = 14000;

// ---- answers ----

const specific = (event, fields) => ({ hookSpecificOutput: { hookEventName: event, ...fields } });
const permission = (verdict, why) => specific('PreToolUse', { permissionDecision: verdict, permissionDecisionReason: why });
const added = (event, text) => specific(event, { additionalContext: text });
const plain = (event, text) => text;

// verdict: how a refusal is said, or 'exit' for status 2 with the reason on stderr. asks: "ask" reaches the person.
// context: how text for the model is said. ranges: its read tool takes line ranges, so a large file may be refused once.
// output: how a trimmed tool result is handed back; without it the harness cannot replace one.
const HARNESSES = {
  claude: { verdict: permission, asks: () => true, context: (event, text) => (event === 'SubagentStart' ? added(event, text) : text), ranges: true, output: (out) => out },
  codex: { verdict: permission, context: added },
  cursor: {
    verdict: (verdict, why) => ({ permission: verdict, user_message: why, agent_message: why }),
    asks: (raw) => raw.hook_event_name === 'beforeShellExecution',
    context: (event, text) => ({ additional_context: text, ...(event === 'UserPromptSubmit' ? { continue: true } : {}) }),
  },
  copilot: {
    verdict: (verdict, why, raw) => (raw.tool_name ? permission(verdict, why) : { permissionDecision: verdict, permissionDecisionReason: why }),
    context: (event, text) => ({ additionalContext: text }),
    output: (out, stdout, raw) => (raw.toolResult && typeof raw.toolResult === 'object' ? { modifiedResult: { ...raw.toolResult, textResultForLlm: stdout } } : null),
  },
  devin: { verdict: (verdict, why) => ({ decision: 'block', reason: why }), context: added },
  grok: { verdict: (verdict, why) => ({ decision: 'deny', reason: why }), context: added },
  kimi: { verdict: permission, context: added, output: (out, stdout) => specific('PostToolUse', { updatedToolOutput: stdout }) },
  kiro: { verdict: 'exit', context: plain },
  openclaw: { verdict: (verdict, why) => ({ decision: 'deny', reason: why }), context: (event, text) => ({ context: text }), output: (out, stdout) => ({ output: stdout }) },
  opencode: { verdict: (verdict, why) => ({ decision: 'deny', reason: why }), context: (event, text) => ({ context: text }), ranges: true, output: (out, stdout) => ({ output: stdout }) },
  qoder: { verdict: permission, asks: () => true, context: added, ranges: true, output: (out) => out },
  // Its hook output is shown to the person and not to the model, so one line is enough. The rules come from .windsurf/rules.
  windsurf: { verdict: 'exit', context: (event, text) => /^BANDANA MODE.*$/m.exec(text)?.[0] || '' },
};

// ---- input ----

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const first = (from, names) => names.map((n) => from[n]).find((v) => v !== undefined && v !== null && v !== '');
const text = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v));
const parsed = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (e) { return v; } };
// Cursor on Windows sends /c:/work, and Kiro may send file:// URIs.
const local = (file) => String(file).replace(/^file:\/\//, '').replace(/^\/(?=[a-z]:)/i, '');
const quoted = (word) => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : "'" + word.replace(/'/g, "'\\''") + "'");

// A list of words as one command line. ["bash", "-lc", "..."] is the script itself.
function commandText(value) {
  if (!Array.isArray(value)) return typeof value === 'string' ? value : '';
  const words = value.map(String);
  return /(?:^|[\\/])(?:ba|z|da)?sh(?:\.exe)?$/.test(words[0]) && /^-\w*c$/.test(words[1] || '') ? words.slice(2).join(' ') : words.map(quoted).join(' ');
}

const PATHS = ['file_path', 'filePath', 'path', 'target_file', 'notebook_path', 'absolute_path', 'absolutePath', 'filename', 'file', 'uri'];
const RUNS = /bash|shell|terminal|exec|powershell|pwsh|command|cmd/i;
const WRITES = /edit|write|patch|creat|replace|insert|delete|remove|rename/i;
const SEARCHES = /grep|search|glob|find/i;

// The calls inside one tool event, as { tool_name, tool_input } the guard knows. Kiro may read several files at once.
function callsOf(raw) {
  const found = parsed(first(raw, ['tool_input', 'toolInput', 'tool_args', 'toolArgs', 'input', 'args', 'params', 'arguments', 'tool_info']));
  const input = isObject(found) ? found : typeof found === 'string' ? { command: found } : raw;
  const name = text(first(raw, ['tool_name', 'toolName', 'tool', 'name', 'agent_action_name', 'hook_event_name']));
  const paths = [first(input, PATHS), ...[input.operations, input.files, input.paths].flat().map((one) => (isObject(one) ? first(one, PATHS) : one))]
    .filter((p) => typeof p === 'string').map(local);
  const command = commandText(first(input, ['command', 'cmd', 'command_line', 'commandLine', 'script']));
  const range = { offset: first(input, ['offset', 'start_line', 'startLine', 'view_range']), limit: first(input, ['limit', 'end_line', 'endLine']) };

  // An editor tool names its action in "command"; a patch tool puts the patch there. Neither runs anything.
  if (/^(?:view|create|str_replace|insert|undo_edit|append)$/.test(command) && paths.length) {
    return paths.map((file) => ({ tool_name: command === 'view' ? 'Read' : 'Edit', tool_input: { file_path: file, ...range } }));
  }
  if (command && (RUNS.test(name) || !WRITES.test(name))) {
    return [{ tool_name: /powershell|pwsh/i.test(name) ? 'PowerShell' : 'Bash', tool_input: { command } }];
  }
  if (WRITES.test(name)) {
    const patched = [...text(first(input, ['patch', 'patchText', 'command'])).matchAll(/^\*\*\* (?:Update|Add) File: (.+)$/gm)].map((m) => m[1].trim());
    return [...paths, ...patched].map((file) => ({ tool_name: 'Edit', tool_input: { file_path: file } }));
  }
  if (SEARCHES.test(name) || input.pattern !== undefined || input.regex !== undefined) {
    const glob = [first(input, ['glob', 'include', 'includePattern', 'include_pattern', 'file_pattern'])].flat().filter(Boolean).join(' ');
    return (paths.length ? paths : ['.']).map((dir) => ({ tool_name: 'Grep', tool_input: { path: dir, pattern: text(input.pattern), ...(glob ? { glob } : {}), type: input.type } }));
  }
  return paths.map((file) => ({ tool_name: 'Read', tool_input: { file_path: file, ...range } }));
}

function commonOf(raw) {
  const info = isObject(raw.tool_info) ? raw.tool_info : {};
  const root = first(raw, ['cwd', 'workspaceRoot', 'workspace_root', 'directory']) || [raw.workspace_roots, raw.workspaceRoots].flat().find(Boolean) || info.cwd;
  const cwd = typeof root === 'string' ? local(root) : '';
  return {
    session_id: text(first(raw, ['session_id', 'sessionId', 'conversation_id', 'conversationId', 'trajectory_id', 'sessionID', 'sessionKey', 'chat_id'])).slice(0, 200),
    cwd: cwd && fs.existsSync(cwd) ? path.resolve(cwd) : process.cwd(),
  };
}

// What a call printed, and whether it failed.
function resultOf(raw) {
  const got = parsed(first(raw, ['tool_response', 'toolResponse', 'tool_result', 'toolResult', 'tool_output', 'toolOutput', 'result', 'output']));
  const box = isObject(got) ? got : {};
  const stdout = typeof got === 'string' ? got : text(first(box, ['stdout', 'textResultForLlm', 'output', 'text', 'content']));
  const code = first(box, ['exit_code', 'exitCode', 'code']) ?? first(raw, ['exit_code', 'exitCode']);
  const error = first(raw, ['error', 'error_message', 'errorMessage']) ?? box.error;
  const failed = Boolean(error) || (Number.isInteger(code) && code !== 0) || box.success === false || box.resultType === 'failure' ||
    /fail/i.test(text(first(raw, ['hook_event_name', 'hookEventName'])));
  return { stdout, stderr: text(box.stderr), failed, error: text(isObject(error) ? error.message || error : error) || (failed ? [stdout, box.stderr].filter(Boolean).join('\n') : '') };
}

// ---- the hooks that do the work ----

// The scripts that answer on their own stdout run as they do in Claude Code. Gives the text meant for the model.
function script(name, payload, args = []) {
  const ran = spawnSync(process.execPath, [path.join(__dirname, name), ...args], { input: JSON.stringify(payload), encoding: 'utf8', cwd: payload.cwd, timeout: CHILD_MS, windowsHide: true, maxBuffer: 1 << 22 });
  const out = (ran.stdout || '').trim();
  const said = parsed(out);
  return isObject(said) ? text(said.hookSpecificOutput && said.hookSpecificOutput.additionalContext) : out;
}

// Imports and definitions for the knowledge graph, every few hours, in a process nobody waits for.
function refreshIndex(project) {
  const kg = require('./bandana-kg');
  if (process.env.BANDANA_KG_INDEX === '0' || !kg.enabled() || !kg.claimIndex(require('./bandana-mem').storeBase())) return;
  // On Windows a folder that is some process's cwd cannot be renamed, so the project goes in as an argument.
  spawn(process.execPath, [path.join(__dirname, 'bandana-mem.js'), '--project', project, 'kg', 'rebuild-static'], { cwd: os.homedir(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

const ROUTES = {
  'session-start': (style, raw, common) => {
    const source = text(first(raw, ['source', 'reason', 'trigger']));
    const said = script('bandana-activate.js', { ...common, source: ['resume', 'clear', 'compact', 'fork'].includes(source) ? source : 'startup' });
    return { context: ['SessionStart', said] };
  },
  prompt: (style, raw, common) => {
    const prompt = first(raw, ['prompt', 'user_prompt', 'userPrompt', 'message', 'text']) ?? (raw.tool_info || {}).user_prompt ?? process.env.USER_PROMPT; // Kiro may send it in the variable
    return { context: ['UserPromptSubmit', script('bandana-mode-tracker.js', { ...common, prompt: text(prompt) })] };
  },
  'pre-tool': (style, raw, common) => {
    require('./bandana-runtime').host.canAsk = Boolean(style.asks && style.asks(raw));
    const { judge } = require('./bandana-guard');
    const verdicts = callsOf(raw).map((call) => {
      if (call.tool_name === 'Read' && !style.ranges) call.tool_input.offset = 0; // it could not read the file in parts
      try { return judge({ ...common, ...call }); } catch (e) { return null; }
    }).filter(Boolean);
    return { verdict: verdicts.find((v) => v[0] === 'deny') || verdicts[0] };
  },
  'post-tool': (style, raw, common) => {
    const result = resultOf(raw);
    const calls = callsOf(raw).map((call) => ({
      ...common, ...call, hook_event_name: result.failed ? 'PostToolUseFailure' : 'PostToolUse', is_interrupt: raw.is_interrupt,
      ...(result.failed ? { error: result.error } : { tool_response: { stdout: result.stdout, stderr: result.stderr } }),
    }));
    const [call] = calls;
    if (!call) return {};
    const shell = call.tool_name === 'Bash' || call.tool_name === 'PowerShell';
    const answer = {};
    if (shell && result.failed) answer.context = ['PostToolUseFailure', require('./bandana-groundhog').failed(call)];
    else if (shell && style.output) {
      const native = isObject(raw.tool_response) && typeof raw.tool_response.stdout === 'string';
      const out = require('./bandana-shrink').handle(native ? { ...call, tool_response: raw.tool_response } : call);
      if (out) answer.output = [JSON.parse(out), JSON.parse(out).hookSpecificOutput.updatedToolOutput.stdout];
    }
    // The harness waits for this process, so the index of imports is left to refreshIndex() at the end of the turn.
    const asked = process.env.BANDANA_KG_INDEX;
    process.env.BANDANA_KG_INDEX = '0';
    const { handle } = require('./bandana-kg-capture');
    for (const one of calls) try { handle(one); } catch (e) { /* the graph misses one call */ }
    if (asked === undefined) delete process.env.BANDANA_KG_INDEX; else process.env.BANDANA_KG_INDEX = asked;
    return answer;
  },
  'pre-compact': (style, raw, common) => {
    const said = require('./bandana-precompact').instructions(common.session_id);
    require('./bandana-kg').saveFrontier(common.session_id);
    return { context: ['PreCompact', said] };
  },
  subagent: (style, raw, common) => {
    const input = parsed(first(raw, ['tool_input', 'toolInput', 'toolArgs'])) || {};
    const type = first(raw, ['agent_type', 'agentType', 'subagent_type', 'subagentType', 'agentName', 'agent_name']) || first(isObject(input) ? input : {}, ['subagent_type', 'agent_type', 'name']);
    const ended = /stop|end/i.test(text(first(raw, ['hook_event_name', 'hookEventName'])));
    const said = script('bandana-subagent.js', {
      ...common, agent_type: text(type), agent_id: text(first(raw, ['agent_id', 'agentId', 'subagent_id', 'subagentId'])),
      hook_event_name: ended ? 'SubagentStop' : 'SubagentStart', last_assistant_message: text(first(raw, ['last_assistant_message', 'result', 'summary'])),
    }, ended ? ['stop'] : []);
    return { context: ['SubagentStart', said] };
  },
  stop: (style, raw, common, harness) => {
    // Only these keep the transcript in the format the capture reads.
    const transcript = ['claude', 'codex', 'qoder'].includes(harness) ? raw.transcript_path : undefined;
    script('bandana-mem-capture.js', { ...common, transcript_path: transcript, last_assistant_message: raw.last_assistant_message });
    refreshIndex(common.cwd);
    return {};
  },
};

// The answer to one event: { out: text for stdout, refuse: reason for stderr with status 2 }.
function respond(harness, event, raw) {
  const style = Object.hasOwn(HARNESSES, harness) ? HARNESSES[harness] : null;
  if (!style || !EVENTS.includes(event) || !isObject(raw)) return {};
  const common = commonOf(raw);
  for (const name of NATIVE) delete process.env[name];
  if (harness === 'claude') delete process.env.BANDANA_HARNESS;
  else process.env.BANDANA_HARNESS = harness;
  process.env.CLAUDE_PROJECT_DIR = common.cwd;
  process.env.CURSOR_PROJECT_DIR = common.cwd;
  const { verdict, context, output } = ROUTES[event](style, raw, common, harness);
  if (verdict) return style.verdict === 'exit' ? { refuse: verdict[1] } : { out: JSON.stringify(style.verdict(verdict[0], verdict[1], raw)) };
  const said = output ? style.output(output[0], output[1], raw) : context && context[1] ? style.context(...context) : '';
  return said ? { out: typeof said === 'string' ? said : JSON.stringify(said) } : {};
}

function option(name, argv = process.argv) {
  const at = argv.indexOf('--' + name);
  return at < 0 ? '' : String(argv[at + 1] || '');
}

module.exports = { EVENTS, HARNESSES, callsOf, respond };

if (startedAsHook(module)) {
  runHook((raw) => {
    const { out, refuse } = respond(option('harness'), option('event'), raw);
    if (refuse) {
      fs.writeSync(2, refuse + '\n');
      process.exit(2);
    }
    if (out) fs.writeSync(1, out);
  });
}
