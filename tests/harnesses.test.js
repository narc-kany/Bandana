// The other agent harnesses: their files, the shared adapter with each one's own payloads, and the installer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');
const { REPO, HOOKS, sandbox, node, everything } = require('./helpers');

const ADAPTER = path.join(HOOKS, 'bandana-harness-adapter.js');
const SYNC = path.join(REPO, 'scripts', 'sync-harnesses.js');
const DIRS = ['.codex-plugin', '.cursor', '.devin-plugin', '.github', '.grok-plugin', '.kimi-plugin', '.kiro', '.openclaw', '.opencode', '.qoder-plugin', '.qoder', '.windsurf'];
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, '.claude-plugin', 'plugin.json'), 'utf8'));
const sync = require(SYNC);

const project = (env) => {
  const box = sandbox(env);
  fs.writeFileSync(path.join(box.project, '.env'), 'KEY=1\n');
  fs.writeFileSync(path.join(box.project, 'a.js'), 'let a = 1\n');
  return box;
};
const ask = (box, harness, event, payload) => {
  const ran = node(box, [ADAPTER, '--harness', harness, '--event', event], { input: typeof payload === 'string' ? payload : JSON.stringify(payload) });
  return { status: ran.status, out: ran.stdout, err: ran.stderr };
};

// What each harness sends for a command, a read and a search.
const nested = (tool, key) => (box, kind) => ({
  session_id: 's1', cwd: box.project,
  ...{ run: { tool_name: tool, tool_input: { command: 'rm -rf /important' } }, read: { tool_name: 'Read', tool_input: { [key]: path.join(box.project, '.env') } }, grep: { tool_name: 'Grep', tool_input: { pattern: 'KEY', path: box.project, glob: '.env' } } }[kind],
});
const PAYLOADS = {
  claude: nested('Bash', 'file_path'), qoder: nested('Bash', 'file_path'), codex: nested('Bash', 'file_path'), kimi: nested('Bash', 'path'), devin: nested('exec', 'path'),
  cursor: (box, kind) => ({
    conversation_id: 's1', workspace_roots: [box.project.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')],
    ...{ run: { hook_event_name: 'beforeShellExecution', command: 'rm -rf /important' }, read: { hook_event_name: 'beforeReadFile', file_path: path.join(box.project, '.env'), content: 'KEY=1' }, grep: { hook_event_name: 'preToolUse', tool_name: 'Grep', tool_input: { pattern: 'KEY', glob: '.env' } } }[kind],
  }),
  copilot: (box, kind) => ({
    sessionId: 's1', cwd: box.project,
    ...{ run: { toolName: 'bash', toolArgs: JSON.stringify({ command: 'rm -rf /important' }) }, read: { toolName: 'view', toolArgs: JSON.stringify({ path: path.join(box.project, '.env') }) }, grep: { toolName: 'grep', toolArgs: { pattern: 'KEY', path: box.project, include: '.env' } } }[kind],
  }),
  grok: (box, kind) => ({
    hookEventName: 'PreToolUse', sessionId: 's1', workspaceRoot: box.project,
    ...{ run: { toolName: 'run_terminal_command', toolInput: { command: 'rm -rf /important' } }, read: { toolName: 'read_file', toolInput: { target_file: '.env' } }, grep: { toolName: 'grep', toolInput: { pattern: 'KEY', path: box.project, glob: '.env' } } }[kind],
  }),
  kiro: (box, kind) => ({
    hook_event_name: 'preToolUse', session_id: 's1', cwd: box.project,
    ...{ run: { tool_name: 'execute_bash', tool_input: { command: 'rm -rf /important' } }, read: { tool_name: 'fs_read', tool_input: { operations: [{ mode: 'Line', path: 'a.js' }, { mode: 'Line', path: path.join(box.project, '.env') }] } }, grep: { tool_name: 'grep', tool_input: { pattern: 'KEY', path: box.project, include: '.env' } } }[kind],
  }),
  windsurf: (box, kind) => ({
    trajectory_id: 's1',
    ...{ run: { agent_action_name: 'pre_run_command', tool_info: { command_line: 'rm -rf /important', cwd: box.project } }, read: { agent_action_name: 'pre_read_code', tool_info: { file_path: path.join(box.project, '.env') } }, grep: { agent_action_name: 'pre_run_command', tool_info: { command_line: 'grep KEY .env', cwd: box.project } } }[kind],
  }),
  opencode: (box, kind) => ({
    sessionID: 's1', cwd: box.project,
    ...{ run: { tool: 'bash', args: { command: 'rm -rf /important' } }, read: { tool: 'read', args: { filePath: path.join(box.project, '.env') } }, grep: { tool: 'grep', args: { pattern: 'KEY', path: box.project, include: '.env' } } }[kind],
  }),
  openclaw: (box, kind) => ({
    sessionKey: 's1', cwd: box.project,
    ...{ run: { toolName: 'exec', params: { command: ['bash', '-lc', 'rm -rf /important'] } }, read: { toolName: 'read', params: { path: '.env' } }, grep: { toolName: 'exec', params: { command: 'grep KEY .env' } } }[kind],
  }),
};
const permission = (r) => JSON.parse(r.out).hookSpecificOutput.permissionDecision;
const VERDICT = {
  claude: permission, qoder: permission, codex: permission, kimi: permission,
  cursor: (r) => JSON.parse(r.out).permission, copilot: (r) => JSON.parse(r.out).permissionDecision,
  grok: (r) => JSON.parse(r.out).decision, opencode: (r) => JSON.parse(r.out).decision, openclaw: (r) => JSON.parse(r.out).decision,
  devin: (r) => (JSON.parse(r.out).decision === 'block' ? 'deny' : 'none'),
  windsurf: (r) => (r.status === 2 && r.err && !r.out ? 'deny' : 'none'), kiro: (r) => (r.status === 2 && r.err && !r.out ? 'deny' : 'none'),
};

test('all twelve folders are there, and the generated files match their source', () => {
  for (const dir of DIRS) assert.ok(fs.statSync(path.join(REPO, dir)).isDirectory(), dir);
  const ran = spawnSync(process.execPath, [SYNC, '--check'], { encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  for (const [file, body] of Object.entries(sync.files())) {
    assert.ok(!/[A-Za-z]:[\\/]Users|\/home\/|\/Users\/|sk-[a-z0-9]{16}|ghp_|api[_-]?key"/i.test(body), file + ' holds a path of a machine or a key');
    if (!file.endsWith('.json')) continue;
    const data = JSON.parse(body);
    if (!file.endsWith('/plugin.json')) continue;
    assert.deepEqual([data.version, data.repository, typeof data.author === 'string' ? data.author : data.author.name], [manifest.version, 'https://github.com/narc-kany/Bandana', 'Sivanesh S'], file);
  }
  assert.equal(fs.readFileSync(path.join(REPO, 'AGENTS.md'), 'utf8'), fs.readFileSync(path.join(REPO, 'AGENT.md'), 'utf8'));
});

for (const harness of Object.keys(PAYLOADS)) {
  test(harness + ' refuses a destructive command and secret files in its own format, and lets the rest through', () => {
    const box = project();
    if (harness === 'claude') ask(box, harness, 'session-start', { session_id: 's1', cwd: box.project, source: 'startup' }); // Claude Code always sends one
    for (const kind of ['run', 'read', 'grep']) {
      const got = ask(box, harness, 'pre-tool', PAYLOADS[harness](box, kind));
      const verdict = VERDICT[harness](got);
      const may = kind === 'run' && ['claude', 'qoder', 'cursor'].includes(harness) ? 'ask' : 'deny';
      assert.equal(verdict, may, kind + ': ' + got.status + ' ' + got.out + got.err);
      if (!['windsurf', 'kiro'].includes(harness)) assert.equal(got.status, 0, kind);
    }
    const harmless = JSON.parse(JSON.stringify(PAYLOADS[harness](box, 'run')).replace('rm -rf /important', 'git status'));
    assert.deepEqual(ask(box, harness, 'pre-tool', harmless), { status: 0, out: '', err: '' });
  });
}

test('input that cannot be read never stops a harness', () => {
  const box = project();
  const bad = ['', '{bad', 'null', '[]', '"text"', '{}', '{"tool_name":7,"tool_input":[1]}', '{"toolArgs":"{bad","toolName":"view"}', '{"tool_input":{"operations":[null,3,{}]},"cwd":5}'];
  for (const [i, harness] of Object.keys(PAYLOADS).entries()) {
    const input = bad[i % bad.length];
    for (const event of ['pre-tool', 'post-tool']) assert.deepEqual(ask(box, harness, event, input), { status: 0, out: '', err: '' }, harness + ' ' + event + ' ' + input);
  }
  for (const input of bad) assert.equal(ask(box, 'kiro', 'pre-tool', input).status, 0, input);
  for (const [harness, event] of [['nope', 'pre-tool'], ['constructor', 'pre-tool'], ['kiro', 'nope'], ['', '']]) {
    assert.deepEqual(ask(box, harness, event, PAYLOADS.kiro(box, 'run')), { status: 0, out: '', err: '' });
  }
});

test('an editor or a patch tool runs nothing, and its text is no command', () => {
  const { callsOf } = require(ADAPTER);
  const names = (raw) => callsOf(raw).map((c) => [c.tool_name, c.tool_input.file_path || c.tool_input.command || c.tool_input.path]);
  assert.deepEqual(names({ tool_name: 'str_replace_editor', tool_input: { command: 'view', path: 'a' } }), [['Read', 'a']]);
  assert.deepEqual(names({ tool_name: 'str_replace_editor', tool_input: { command: 'create', path: 'a', file_text: 'rm -rf /' } }), [['Edit', 'a']]);
  assert.deepEqual(names({ tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: src/a.js\n+rm -rf /\n*** End Patch' } }), [['Edit', 'src/a.js']]);
  assert.deepEqual(names({ tool_name: 'powershell', tool_input: { command: 'dir' } }), [['PowerShell', 'dir']]);
  assert.deepEqual(names({ tool_name: 'shell', tool_input: { command: ['git', 'commit', '-m', 'a b'] } }), [['Bash', "git commit -m 'a b'"]]);
  assert.deepEqual(names({ tool_name: 'something_new', tool_input: { command: 'rm -rf /' } }), [['Bash', 'rm -rf /']], 'an unknown tool with a command is checked as one');
});

test('context, prompts, results and state go through the same hooks for every harness', () => {
  const box = project();
  const at = { session_id: 's1', cwd: box.project };
  const context = {
    codex: (o) => JSON.parse(o).hookSpecificOutput.additionalContext, devin: (o) => JSON.parse(o).hookSpecificOutput.additionalContext, grok: (o) => JSON.parse(o).hookSpecificOutput.additionalContext,
    kimi: (o) => JSON.parse(o).hookSpecificOutput.additionalContext, qoder: (o) => JSON.parse(o).hookSpecificOutput.additionalContext, cursor: (o) => JSON.parse(o).additional_context,
    copilot: (o) => JSON.parse(o).additionalContext, opencode: (o) => JSON.parse(o).context, openclaw: (o) => JSON.parse(o).context, kiro: (o) => o,
  };
  for (const [harness, read] of Object.entries(context)) assert.match(read(ask(box, harness, 'session-start', at).out), /Pragmatic Architect/, harness);
  assert.equal(ask(box, 'windsurf', 'session-start', at).out, 'BANDANA MODE ACTIVE \u2014 level: full');

  assert.match(context.codex(ask(box, 'codex', 'prompt', { ...at, prompt: '/bandana ultra' }).out), /level: ultra/);
  assert.match(context.codex(ask(box, 'codex', 'prompt', { ...at, prompt: '/bandana' }).out), /level: ultra/, 'the level is kept');
  assert.match(context.cursor(ask(box, 'cursor', 'prompt', { ...at, prompt: '/bandana' }).out), /level: full/, 'and is no other harness\'s');
  ask(box, 'grok', 'prompt', { ...at, prompt: 'stop bandana' });
  assert.equal(ask(box, 'grok', 'pre-tool', PAYLOADS.grok(box, 'run')).out, '', 'off is off');

  const long = Array.from({ length: 3000 }, (_, i) => 'line ' + i).join('\n');
  const trimmed = JSON.parse(ask(box, 'opencode', 'post-tool', { ...at, tool: 'bash', args: { command: 'cat big.log' }, result: long }).out).output;
  assert.ok(trimmed.length < long.length && /bandana-shrink/.test(trimmed));
  assert.equal(ask(box, 'grok', 'post-tool', { ...at, toolName: 'bash', toolInput: { command: 'cat big.log' }, result: long }).out, '', 'cannot replace output, so it says nothing');

  ask(box, 'devin', 'post-tool', { ...at, tool_name: 'edit', tool_input: { file_path: 'a.js' } });
  const failed = { ...at, hook_event_name: 'PostToolUseFailure', tool_name: 'exec', tool_input: { command: 'npm test' }, error: 'Exit code 1 token=ghp_' + 'q'.repeat(36) };
  assert.equal(ask(box, 'devin', 'post-tool', failed).out, '');
  assert.match(context.devin(ask(box, 'devin', 'post-tool', failed).out), /GROUNDHOG.*failed 2 times/);
  const kept = everything(box.configDir);
  assert.ok(/"k":"edit"/.test(kept) && /"k":"fail"/.test(kept) && !kept.includes('ghp_qqq'), 'the knowledge graph gets the calls, redacted');
});

test('the commands in the manifests run as written, from a plugin folder or a workspace', () => {
  const box = project();
  const shell = (command, env, cwd) => spawnSync(command, { shell: true, input: JSON.stringify(PAYLOADS.codex(box, 'read')), encoding: 'utf8', env: { ...box.env, ...env }, cwd });
  const load = (file) => JSON.parse(fs.readFileSync(path.join(REPO, file), 'utf8'));
  const cases = [
    [load('.codex-plugin/hooks.json').hooks.PreToolUse[0].hooks[0].command, { PLUGIN_ROOT: REPO }, box.project],
    [load('.devin-plugin/hooks.json').PreToolUse[0].hooks[0].command, { CLAUDE_PLUGIN_ROOT: REPO }, box.project],
    [load('.grok-plugin/hooks.json').hooks.PreToolUse[0].hooks[0].command, { GROK_PLUGIN_ROOT: REPO }, box.project],
    [load('.cursor/hooks.json').hooks.beforeReadFile[0].command, {}, REPO],
    [load('hooks/qoder-hooks.json').hooks.PreToolUse[1].hooks[0].command.replace('${QODER_PLUGIN_ROOT}', REPO), {}, box.project],
    [load('.kimi-plugin/plugin.json').hooks.find((h) => h.event === 'PreToolUse').command, {}, REPO],
  ];
  for (const [command, env, cwd] of cases) {
    const ran = shell(command, env, cwd);
    assert.match(ran.stdout, /credentials|secret/i, command + '\n' + ran.stderr);
  }
  const windsurf = shell(load('.windsurf/hooks.json').hooks.pre_read_code[0].command, {}, REPO);
  assert.equal(windsurf.status, 2);
});

test('the OpenCode and OpenClaw entries load in Node, block a secret read and let a harmless one pass', async (t) => {
  const box = project();
  const before = { ...process.env };
  Object.assign(process.env, box.env);
  t.after(() => { for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; Object.assign(process.env, before); });
  const load = (file) => import(pathToFileURL(path.join(REPO, file)).href);

  const opencode = (await load('.opencode/plugins/bandana/index.js')).default;
  const hooks = await opencode.server({ directory: box.project });
  await assert.rejects(hooks['tool.execute.before']({ tool: 'read', sessionID: 's1' }, { args: { filePath: '.env' } }), /credentials|secret/i);
  await hooks['tool.execute.before']({ tool: 'read', sessionID: 's1' }, { args: { filePath: 'a.js' } });
  const system = [];
  await hooks['experimental.chat.system.transform']({ sessionID: 's1' }, { system });
  assert.match(system[0], /Pragmatic Architect/);
  const v2 = {};
  await opencode.setup({ location: { directory: box.project }, tool: { hook: async (name, fn) => { v2[name] = fn; } } });
  await assert.rejects(v2['execute.before']({ tool: 'bash', input: { command: 'rm -rf /important' }, sessionID: 's1' }), /recursively/);

  const on = {};
  (await load('.openclaw/index.js')).register({ on: (name, fn) => { on[name] = fn; } });
  const ctx = { sessionKey: 's1', workspaceDir: box.project };
  assert.equal((await on.before_tool_call({ toolName: 'read', params: { path: '.env' } }, ctx)).block, true);
  assert.equal(await on.before_tool_call({ toolName: 'read', params: { path: 'a.js' } }, ctx), undefined);
  assert.match((await on.before_prompt_build({ prompt: 'hello there' }, ctx)).prependContext, /Pragmatic Architect/);
});

test('install adds to the files a person has, can run twice and changes nothing it cannot read', async () => {
  const box = project();
  const install = (harness, target = box.project) => node(box, [SYNC, 'install', '--harness', harness, '--target', target]);
  const put = (file, body) => { fs.mkdirSync(path.dirname(path.join(box.project, file)), { recursive: true }); fs.writeFileSync(path.join(box.project, file), body); };
  const get = (file) => fs.readFileSync(path.join(box.project, file), 'utf8');
  const theirs = { hooks: [{ type: 'command', command: 'echo mine' }] };
  put('.qoder/settings.json', JSON.stringify({ model: 'x', hooks: { PreToolUse: [theirs], Other: [theirs] } }));
  put('.windsurf/rules/bandana.md', 'my own rule\n');
  put('.cursor/hooks.json', '{ // a comment\n}');
  const first = install('all');
  assert.equal(first.status, 1, 'one file could not be changed');
  assert.match(first.stdout, /cursor: FAILED.*not plain JSON/);
  assert.equal(get('.cursor/hooks.json'), '{ // a comment\n}');
  assert.match(first.stdout, /Kept your own/);
  assert.equal(get('.windsurf/rules/bandana.md'), 'my own rule\n');
  const qoder = JSON.parse(get('.qoder/settings.json'));
  assert.deepEqual([qoder.model, qoder.hooks.PreToolUse[0], qoder.hooks.Other], ['x', theirs, [theirs]]);
  assert.equal(qoder.hooks.PreToolUse.length, 3);

  const files = ['.qoder/settings.json', '.codex/hooks.json', '.devin/hooks.v1.json', '.kiro/hooks/bandana.json', '.github/hooks/bandana.json', '.grok/hooks/bandana.json', '.windsurf/hooks.json', '.opencode/plugins/bandana.js'];
  const once = files.map(get);
  install('all');
  assert.deepEqual(files.map(get), once, 'a second install adds nothing');
  assert.equal((await import(pathToFileURL(path.join(box.project, '.opencode/plugins/bandana.js')).href)).default.id, 'bandana');

  const command = JSON.parse(get('.devin/hooks.v1.json')).PreToolUse[0].hooks[0].command;
  assert.match(spawnSync(command, { shell: true, input: JSON.stringify(PAYLOADS.devin(box, 'read')), encoding: 'utf8', env: box.env, cwd: box.project }).stdout, /"block"/);
  assert.equal(install('codex', path.join(box.project, 'none')).status, 2);
  assert.equal(install('codex', REPO).status, 2);
  assert.equal(install('nope').status, 2);
});
