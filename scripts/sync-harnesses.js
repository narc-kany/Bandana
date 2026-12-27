#!/usr/bin/env node
// Writes the manifests, hook files and rule files of the twelve other agent harnesses from one source:
// .claude-plugin/plugin.json, AGENT.md and commands/*.toml. All hooks call hooks/bandana-harness-adapter.js.
//
//   node scripts/sync-harnesses.js --check      status 1 when a file is missing, changed by hand or out of date
//   node scripts/sync-harnesses.js --write
//   node scripts/sync-harnesses.js install --harness <name|all> --target <project or home folder>

const fs = require('fs');
const os = require('os');
const path = require('path');
const { isShellSafe, writeFileAtomic } = require('../hooks/bandana-config');

const ROOT = path.resolve(__dirname, '..');
const ADAPTER = 'hooks/bandana-harness-adapter.js';
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const pretty = (value) => JSON.stringify(value, null, 2) + '\n';

const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
const { name, version, description, homepage, repository, license, keywords } = plugin;
const author = { name: plugin.author.name, url: plugin.author.url };
const about = { name, version, description, author, homepage, repository, license, keywords };

// ---- commands ----

const flags = (harness, event) => '--harness ' + harness + ' --event ' + event;
// From a folder that holds this repository: '.' in its own files, the absolute path once installed elsewhere.
const direct = (harness, base = '.') => (event) => 'node ' + (base === '.' ? ADAPTER : '"' + base + '/' + ADAPTER + '"') + ' ' + flags(harness, event);
// From an installed plugin, whose folder is in one of these variables. Read inside Node, so that no shell has to expand it.
const launched = (harness, ...vars) => (event) => 'node -e "var e=process.env,r=(' + vars.map((v) => 'e.' + v + '||').join('') +
  "'.').split(String.fromCharCode(92)).join('/');require(require('path').resolve(r,'" + ADAPTER + "'))\" -- " + flags(harness, event);

// ---- hook files, by harness ----

// The nested form of Claude Code, which Codex, Devin, Grok and Qoder share. events: [name, adapter event, matcher, seconds]
const nested = (events, run) => {
  const hooks = {};
  for (const [event, to, matcher, timeout = 15] of events) (hooks[event] ||= []).push({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: run(to), timeout }] });
  return hooks;
};
const TURN = [['SessionStart', 'session-start'], ['UserPromptSubmit', 'prompt'], ['PreToolUse', 'pre-tool', '', 10], ['PostToolUse', 'post-tool']];

const HOOKS = {
  // Only the guard: hooks/claude-codex-hooks.json, which the plugin loads, has the rest.
  codex: (run) => ({ hooks: nested([['PreToolUse', 'pre-tool', '', 10]], run) }),
  cursor: (run) => ({
    version: 1,
    hooks: Object.fromEntries([
      ['sessionStart', 'session-start'], ['beforeSubmitPrompt', 'prompt'], ['beforeShellExecution', 'pre-tool'], ['beforeReadFile', 'pre-tool'],
      ['preToolUse', 'pre-tool', 'Grep'], ['postToolUse', 'post-tool'], ['postToolUseFailure', 'post-tool'], ['subagentStart', 'subagent'], ['preCompact', 'pre-compact'], ['stop', 'stop'],
    ].map(([event, to, matcher]) => [event, [{ command: run(to), ...(matcher ? { matcher } : {}), timeout: 15 }]])),
  }),
  devin: (run) => nested([...TURN, ['Stop', 'stop']], run),
  copilot: (run) => ({
    version: 1,
    hooks: Object.fromEntries([
      ['sessionStart', 'session-start'], ['userPromptSubmitted', 'prompt'], ['preToolUse', 'pre-tool'], ['postToolUse', 'post-tool'], ['postToolUseFailure', 'post-tool'],
      ['subagentStart', 'subagent'], ['preCompact', 'pre-compact'], ['agentStop', 'stop'],
    ].map(([event, to]) => [event, [{
      type: 'command', bash: run(to) + ' || exit 0', powershell: 'if (Get-Command node -ErrorAction SilentlyContinue) { ' + run(to) + ' }', timeoutSec: 15,
    }]])),
  }),
  grok: (run) => ({ hooks: nested([...TURN, ['PostToolUseFailure', 'post-tool'], ['PreCompact', 'pre-compact'], ['Stop', 'stop']], run) }),
  // No session start: the rules come from systemPromptPath.
  kimi: (run) => [['UserPromptSubmit', 'prompt'], ['PreToolUse', 'pre-tool'], ['PostToolUse', 'post-tool'], ['PostToolUseFailure', 'post-tool'], ['PreCompact', 'pre-compact'], ['Stop', 'stop']]
    .map(([event, to]) => ({ event, command: run(to), timeout: 15 })),
  kiro: (run) => ({
    version: 'v1',
    hooks: [['SessionStart', 'session-start', 'loads the rules, the plan and notes'], ['PreToolUse', 'pre-tool', 'stops destructive commands and reads of secret files'], ['PostToolUse', 'post-tool', 'records what a call did'], ['Stop', 'stop', 'saves notes of the turn']]
      .map(([trigger, to, what]) => ({ name: 'bandana-' + to, description: 'Bandana ' + what, trigger, action: { type: 'command', command: run(to) }, timeout: 15, enabled: true })),
  }),
  // The older form, kept in the agent settings.
  kiroSettings: (run) => ({
    hooks: Object.fromEntries([['agentSpawn', 'session-start'], ['userPromptSubmit', 'prompt'], ['preToolUse', 'pre-tool'], ['postToolUse', 'post-tool'], ['stop', 'stop']]
      .map(([event, to]) => [event, [{ command: run(to), timeout_ms: 15000 }]])),
  }),
  // No session start here either: every prompt carries the rules.
  qoder: (run) => ({ hooks: nested([['UserPromptSubmit', 'prompt'], ['PreToolUse', 'subagent', 'task|Task'], ['PreToolUse', 'pre-tool', 'Bash|PowerShell|Read|Grep', 10], ['PostToolUse', 'post-tool'], ['Stop', 'stop']], run) }),
  windsurf: (run) => ({
    hooks: Object.fromEntries([['pre_user_prompt', 'prompt'], ['pre_run_command', 'pre-tool'], ['pre_read_code', 'pre-tool'], ['post_run_command', 'post-tool'], ['post_write_code', 'post-tool'], ['post_cascade_response', 'stop']]
      .map(([event, to]) => [event, [{ command: run(to), show_output: event.startsWith('pre_') }]])),
  }),
};

// ---- rule and command files ----

const RULES = read('AGENT.md');
const ruled = (front) => (front ? '---\n' + front + '\n---\n\n' : '') + RULES;
const WINDSURF_RULE = ruled('trigger: always_on');

const commandFiles = () => fs.readdirSync(path.join(ROOT, 'commands')).filter((f) => f.endsWith('.toml')).sort().map((file) => {
  const field = (key) => JSON.parse(new RegExp('^' + key + ' = (".*")$', 'm').exec(read('commands/' + file))[1]);
  return ['.kimi-plugin/commands/' + file.replace('.toml', '.md'), '---\ndescription: ' + JSON.stringify(field('description')) + '\n---\n\n' + field('prompt').replaceAll('{{args}}', '$ARGUMENTS') + '\n'];
});

// ---- every generated file ----

function files() {
  const parts = { skills: './skills/', agents: './agents/' };
  const market = (source) => ({ name, description, owner: author, plugins: [{ name, source, description, version, author, homepage, repository }] });
  const copilotHooks = HOOKS.copilot(launched('copilot', 'PLUGIN_ROOT', 'COPILOT_PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT'));
  const out = {
    'AGENTS.md': RULES,

    '.codex-plugin/plugin.json': { ...about, ...parts, hooks: './hooks/claude-codex-hooks.json' },
    '.codex-plugin/hooks.json': HOOKS.codex(launched('codex', 'PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT')),

    'hooks/cursor-hooks.json': HOOKS.cursor(direct('cursor', 'BANDANA_DIR')),
    '.cursor/hooks.json': HOOKS.cursor(direct('cursor')),
    '.cursor/rules/bandana.mdc': ruled('description: ' + description + '\nglobs:\nalwaysApply: true'),

    '.devin-plugin/plugin.json': { ...about, rules: './AGENTS.md', ...parts, hooks: './.devin-plugin/hooks.json' },
    '.devin-plugin/hooks.json': HOOKS.devin(launched('devin', 'DEVIN_PLUGIN_ROOT', 'PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT')),

    'hooks/copilot-hooks.json': copilotHooks,
    '.github/hooks/hooks.json': copilotHooks,
    '.github/copilot-instructions.md': RULES,
    '.github/plugin/plugin.json': { ...about, ...parts, hooks: './hooks/copilot-hooks.json' },

    '.grok-plugin/plugin.json': { ...about, ...parts, commands: './commands/', hooks: './.grok-plugin/hooks.json' },
    '.grok-plugin/marketplace.json': market('./'),
    '.grok-plugin/hooks.json': HOOKS.grok(launched('grok', 'GROK_PLUGIN_ROOT', 'PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT')),

    '.kimi-plugin/plugin.json': { ...about, author: author.name, ...parts, commands: './.kimi-plugin/commands/', systemPromptPath: './AGENT.md', hooks: HOOKS.kimi(direct('kimi')) },
    ...Object.fromEntries(commandFiles()),

    '.kiro/steering/bandana.md': ruled('title: Bandana, Pragmatic Architect\ninclusion: always'),
    '.kiro/hooks/bandana.json': HOOKS.kiro(direct('kiro')),
    '.kiro/settings/hooks.json': HOOKS.kiroSettings(direct('kiro')),

    '.openclaw/openclaw.plugin.json': { id: name, name: 'Bandana', description, version, activation: { onStartup: true }, configSchema: { type: 'object', additionalProperties: false } },
    '.openclaw/package.json': { name: 'bandana-openclaw', version, private: true, type: 'module', author, homepage, repository, license, openclaw: { extensions: ['./index.js'] } },

    // OpenCode 2 finds plugins/ by itself. "plugin" is the field of OpenCode 1, which does not look inside folders there.
    '.opencode/opencode.json': { $schema: 'https://opencode.ai/config.json', plugin: ['./plugins/bandana/index.js'] },

    '.qoder-plugin/plugin.json': { ...about, ...parts, hooks: './hooks/qoder-hooks.json' },
    'hooks/qoder-hooks.json': HOOKS.qoder(direct('qoder', '${QODER_PLUGIN_ROOT}')),
    '.qoder/settings.json': HOOKS.qoder(direct('qoder')),
    '.qoder/rules/bandana.md': RULES,

    '.windsurf/hooks.json': HOOKS.windsurf(direct('windsurf')),
    '.windsurf/rules/bandana.md': WINDSURF_RULE,
  };
  return Object.fromEntries(Object.entries(out).map(([file, body]) => [file, typeof body === 'string' ? body : pretty(body)]));
}

// Written by hand, and needed by the generated files.
const BY_HAND = ['.openclaw/index.js', '.opencode/plugins/bandana/index.js', ADAPTER, 'hooks/bandana-harness-client.js', 'hooks/claude-codex-hooks.json'];

function check() {
  const problems = [];
  const stat = (file) => { try { return fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n'); } catch (e) { return null; } };
  for (const file of BY_HAND) if (stat(file) === null) problems.push(file + ': missing');
  for (const [file, want] of Object.entries(files())) {
    const have = stat(file);
    if (have === null) { problems.push(file + ': missing'); continue; }
    if (have !== want) problems.push(file + ': differs from its source');
    if (!file.endsWith('.json')) continue;
    let data;
    try { data = JSON.parse(have); } catch (e) { problems.push(file + ': not valid JSON'); continue; }
    if (!/(?:^|\/)plugin\.json$/.test(file)) continue;
    const by = typeof data.author === 'string' ? data.author : data.author && data.author.name;
    if (by !== author.name) problems.push(file + ': author is ' + by);
    if (data.version !== version) problems.push(file + ': version is ' + data.version);
    if (data.repository !== repository || data.homepage !== homepage) problems.push(file + ': another repository URL');
    for (const key of ['skills', 'agents', 'commands', 'hooks', 'rules', 'systemPromptPath']) {
      const to = data[key];
      if (typeof to !== 'string') continue;
      if (!to.startsWith('./') || to.includes('..')) problems.push(file + ': ' + key + ' leaves the plugin folder');
      else if (!fs.existsSync(path.join(ROOT, to))) problems.push(file + ': ' + key + ' points to nothing');
    }
  }
  return problems;
}

// ---- install into another folder ----

// home: whether the same path under the home folder is read for every project.
const INSTALL = {
  codex: { file: '.codex/hooks.json', hooks: HOOKS.codex, home: true },
  cursor: { file: '.cursor/hooks.json', hooks: HOOKS.cursor, home: true },
  devin: { file: '.devin/hooks.v1.json', hooks: HOOKS.devin, bare: true },
  copilot: { file: '.github/hooks/bandana.json', hooks: HOOKS.copilot },
  grok: { file: '.grok/hooks/bandana.json', hooks: HOOKS.grok, home: true, note: 'Then run /hooks-trust in Grok, which project hooks need.' },
  kiro: { file: '.kiro/hooks/bandana.json', hooks: HOOKS.kiro },
  opencode: { file: '.opencode/plugins/bandana.js', text: (base) => 'export { default } from ' + JSON.stringify(require('url').pathToFileURL(base + '/.opencode/plugins/bandana/index.js').href) + ';\n' },
  qoder: { file: '.qoder/settings.json', hooks: HOOKS.qoder, home: true },
  windsurf: { file: '.windsurf/hooks.json', hooks: HOOKS.windsurf, rule: ['.windsurf/rules/bandana.md', WINDSURF_RULE] },
  claude: { command: (base) => 'claude --plugin-dir "' + base + '"' },
  kimi: { command: (base) => 'kimi plugin install "' + base + '"' },
  openclaw: { command: (base) => 'openclaw plugins install --link "' + base + '/.openclaw"' },
};

const ours = (entry) => JSON.stringify(entry).includes('bandana-harness-adapter.js');

// Adds our hook entries to the person's own, replacing those of an earlier install. Throws rather than lose anything.
function merged(file, value, bare) {
  let have = {};
  if (fs.existsSync(file)) {
    try { have = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new Error('it is not plain JSON, so nothing was changed'); }
    if (!have || typeof have !== 'object' || Array.isArray(have)) throw new Error('it holds something else, so nothing was changed');
  }
  const [mine, wanted] = bare ? [have, value] : [have.hooks ?? {}, value.hooks];
  if (Array.isArray(wanted)) {
    if (!Array.isArray(have.hooks ?? [])) throw new Error('its hooks have another shape, so nothing was changed');
    return { ...value, ...have, hooks: [...(have.hooks || []).filter((e) => !ours(e)), ...wanted] };
  }
  if (typeof mine !== 'object' || Array.isArray(mine)) throw new Error('its hooks have another shape, so nothing was changed');
  const hooks = { ...mine };
  for (const event of new Set([...Object.keys(mine), ...Object.keys(wanted)])) {
    if (mine[event] !== undefined && !Array.isArray(mine[event])) {
      if (bare && !wanted[event]) continue;
      throw new Error('its hooks have another shape, so nothing was changed');
    }
    hooks[event] = [...(mine[event] || []).filter((e) => !ours(e)), ...(wanted[event] || [])];
    if (!hooks[event].length) delete hooks[event];
  }
  return bare ? hooks : { ...value, ...have, hooks };
}

function installOne(harness, target) {
  const base = ROOT.replace(/\\/g, '/');
  const one = INSTALL[harness];
  if (one.command) return harness + ': a plugin of its own. Run: ' + one.command(base);
  if (path.relative(os.homedir(), target) === '' && !one.home) return harness + ': skipped. Its hooks for the home folder live elsewhere, so give a project folder.';
  const file = path.join(target, one.file);
  try {
    const link = fs.lstatSync(file, { throwIfNoEntry: false });
    if (link && link.isSymbolicLink()) throw new Error('it is a link, so nothing was changed');
    if (one.text) {
      if (link && !fs.readFileSync(file, 'utf8').includes('/.opencode/plugins/bandana/index.js')) throw new Error('it is another plugin, so nothing was changed');
      writeFileAtomic(file, one.text(base));
    } else writeFileAtomic(file, pretty(merged(file, one.hooks(direct(harness, base)), one.bare)));
  } catch (e) { return harness + ': FAILED for ' + file + ': ' + e.message; }
  const notes = [one.note];
  if (one.rule) {
    const rule = path.join(target, one.rule[0]);
    if (!fs.existsSync(rule)) writeFileAtomic(rule, one.rule[1]);
    else if (fs.readFileSync(rule, 'utf8') !== one.rule[1]) notes.push('Kept your own ' + one.rule[0] + '.');
  }
  return harness + ': wrote ' + file + '.' + notes.filter(Boolean).map((n) => ' ' + n).join('');
}

function main(argv) {
  const option = (key) => { const at = argv.indexOf('--' + key); return at < 0 ? '' : argv[at + 1] || ''; };
  if (argv[0] === '--write' && argv.length === 1) {
    for (const [file, body] of Object.entries(files())) writeFileAtomic(path.join(ROOT, file), body);
    console.log('Wrote ' + Object.keys(files()).length + ' files.');
    return 0;
  }
  if (argv[0] === '--check' && argv.length === 1) {
    const problems = check();
    console.log(problems.length ? problems.join('\n') + '\nRun: node scripts/sync-harnesses.js --write' : Object.keys(files()).length + ' files match .claude-plugin/plugin.json ' + version + ', AGENT.md and commands/.');
    return problems.length ? 1 : 0;
  }
  const [harness, target] = [option('harness'), option('target')];
  if (argv[0] !== 'install' || !target || !(harness === 'all' || Object.hasOwn(INSTALL, harness))) {
    console.error('usage: sync-harnesses.js --check | --write | install --harness <' + Object.keys(INSTALL).join('|') + '|all> --target <folder>');
    return 2;
  }
  const folder = path.resolve(target);
  const refuse = !fs.existsSync(folder) || !fs.statSync(folder).isDirectory() ? 'No such folder: ' + folder
    : path.relative(ROOT, folder) === '' ? 'This repository already holds its own harness files.'
      : !isShellSafe(ROOT) ? 'The path of this repository cannot go on a command line safely: ' + ROOT : '';
  if (refuse) { console.error(refuse); return 2; }
  const lines = (harness === 'all' ? Object.keys(INSTALL) : [harness]).map((one) => installOne(one, folder));
  console.log(lines.join('\n'));
  return lines.some((l) => l.includes(': FAILED')) ? 1 : 0;
}

module.exports = { INSTALL, check, files, merged };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
