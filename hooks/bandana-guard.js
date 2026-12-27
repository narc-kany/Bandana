#!/usr/bin/env node
// bandana — guard: a PreToolUse hook with three checks, on in Guard (full) and Strict (ultra).
//   destructive  asks before rm -rf outside temp, git reset --hard, git clean -f, git restore . and
//                git checkout -- ., git push --force (--force-with-lease passes: it checks first), dd of=
//   secrets      denies reading .env files, private keys and credential files, by Read, shell or Grep
//   read         refuses the first whole-file Read of a large file and answers with its outline
// Each has a config.json key ("guards": {"destructive": false, "secrets": false, "largeRead": false})
// and an environment override (BANDANA_GUARD_DESTRUCTIVE, _SECRETS, _READ: 0 off, 1 on at any level).
//
// A safety net, not a sandbox: it reads the command text only, and any error lets the call through.
// tradeoff: scripts, python -c or node -e, a name held in a variable, tar, mv, curl -T, dd if= and a folder-wide shell grep get past, sandbox the shell if that matters.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { spawnSync } = require('child_process');
const { getConfigDir, readConfigState } = require('./bandana-config');
const { SECRET_GLOBS, isSecretFile: isSecret } = require('./bandana-secret-files');
const { sessionName } = require('./bandana-mem-jsonl');
const { outline } = require('./bandana-map');
const { host, readMode } = require('./bandana-runtime');
const { which } = require('./bandana-which');
const { runHook, startedAsHook } = require('./bandana-stdin');

const BIG_BYTES = 50 * 1024;
const BIG_LINES = 500;
const NOT_TEXT = /\.(?:png|jpe?g|gif|webp|bmp|ico|svg|pdf|ipynb)$/i;

function enabled(name) {
  const env = process.env['BANDANA_GUARD_' + name.toUpperCase()];
  if (env === '0') return false;
  if (env === '1') return true;
  const set = (readConfigState().config.guards || {})[name === 'read' ? 'largeRead' : name];
  if (typeof set === 'boolean') return set;
  const mode = readMode();
  return mode === 'full' || mode === 'ultra';
}

// The command as segments of words, quotes removed. A backslash only escapes a space, a quote or a
// separator, so Windows paths survive. Heredoc bodies are data, not commands.
function segments(command) {
  const text = command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2\b/g, '$3');
  const out = [[]];
  const run = []; // commands inside "$(…)" and "`…`", which the shell runs before the rest
  let word = null;
  const push = () => { if (word !== null) out[out.length - 1].push(word); word = null; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let end = text.indexOf(c, i + 1);
      // \" inside "…" is a quote, unless it is the last one: "C:\dir\" ends there.
      while (c === '"' && end > 0 && text[end - 1] === '\\' && text.indexOf(c, end + 1) > 0) end = text.indexOf(c, end + 1);
      const stop = end < 0 ? text.length : end;
      if (c === '"') for (const m of text.slice(i + 1, stop).matchAll(/(?<!\\)(?:\$\(((?:[^()]|\([^()]*\))*)\)|`([^`]*)`)/g)) run.push(...segments(m[1] ?? m[2]));
      word = (word || '') + (c === '"' ? text.slice(i + 1, stop).replace(/\\"/g, '"') : text.slice(i + 1, stop));
      i = stop;
    } else if (c === '\\' && /[\s"';&|]/.test(text[i + 1] || '')) {
      if (text[i + 1] !== '\n' && text[i + 1] !== '\r') word = (word || '') + text[i + 1];
      i++;
    } else if (/[;&|\n()`]/.test(c) || (c === '{' && word === null && text[i + 1] !== '}')) { push(); out.push([]); }
    else if (/\s/.test(c)) push();
    else if (c === '<' || c === '>') { push(); out[out.length - 1].push(c); }
    else word = (word || '') + c;
  }
  push();
  return [...out, ...run].filter((s) => s.length);
}

// Programs that start another one, and their options that take a value.
const STARTERS = { sudo: /^-[ugpCrtTUhRD]$/, env: /^-[uC]$/, nice: /^-n$/, timeout: /^-[sk]$/ };

// [program, arguments] of one segment, past VAR=x, $x =, sudo and the like.
function program(words) {
  let i = 0;
  for (;;) {
    if (/^(?:\w+=.*|nohup|time|command|exec|then|do|else|!|\{)$/.test(words[i] || '')) i++;
    else if (/^\$[\w:]+$/.test(words[i] || '') && words[i + 1] === '=') i += 2;
    else if (Object.hasOwn(STARTERS, words[i] || '')) {
      const start = words[i++];
      while (/^-/.test(words[i] || '')) i += STARTERS[start].test(words[i]) ? 2 : 1;
      if (start === 'timeout') i++; // the time
    } else if (words[i] === 'xargs') { i++; while (/^-/.test(words[i] || '')) i++; }
    else break;
  }
  const name = (words[i] || '').replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.exe$/, '');
  return [name, words.slice(i + 1)];
}

// The command a shell is asked to run (bash -c "…", sh -lc, pwsh -Command, cmd /c), or ''.
function inner(name, args) {
  const flag = /^(?:ba|z|da|k)?sh$/.test(name) ? /^-[a-z]*c$/ : /^(?:powershell|pwsh)$/.test(name) ? /^-c(?:ommand|omman|omma|omm|om|o)?$/i : name === 'cmd' ? /^\/[ck]$/i : null;
  if (/^(?:eval|invoke-expression|iex)$/.test(name)) return args.join(' ');
  if (name === 'find') { const run = args.findIndex((a) => /^-(?:exec|ok)(?:dir)?$/.test(a)); return run < 0 ? '' : args.slice(run + 1).join(' '); }
  const at = flag ? args.findIndex((a) => flag.test(a)) : -1;
  return at < 0 ? '' : args.slice(at + 1).join(' ');
}

const slash = (p) => p.replace(/\\/g, '/').replace(/^\/([a-z])\//i, '$1:/').toLowerCase();

function inTemp(target) {
  if (/(^|[\\/])\.\.([\\/]|$)/.test(target)) return false;
  if (/^(?:\$TMPDIR|\$\{TMPDIR\}|\$TEMP|\$env:TEMP|%TEMP%)[\\/]./i.test(target)) return true;
  const roots = ['/tmp', '/var/tmp', os.tmpdir(), process.env.TMPDIR, process.env.TEMP].filter(Boolean).map(slash);
  const wanted = slash(target);
  return roots.map((root) => root.replace(/\/$/, '') + '/').some((root) => wanted.startsWith(root) && wanted.length > root.length);
}

// Why this command destroys something, or ''.
function destructive(command, deep = 0) {
  for (const words of segments(command)) {
    const [name, args] = program(words);
    const flags = args.filter((a) => /^-/.test(a));
    const nested = deep < 3 && inner(name, args);
    const within = nested && destructive(nested, deep + 1);
    if (within) return within;
    if (/^(?:rm|remove-item|ri|del|erase|rmdir|rd)$/.test(name)) {
      const short = flags.filter((f) => /^-[a-zA-Z]{1,5}$/.test(f)).join('');
      const unix = name === 'rm' && (/[rR]/.test(short) || flags.includes('--recursive')) && (/f/.test(short) || flags.includes('--force'));
      const power = flags.some((f) => /^-r(?:ec(?:u(?:r(?:se?)?)?)?)?$/i.test(f)) && flags.some((f) => /^-fo(?:r(?:ce?)?)?$/i.test(f));
      const cmd = args.some((a) => /^\/s$/i.test(a));
      const targets = args.filter((a) => !/^-|^\/[sqfa]$|^[<>]$/i.test(a));
      if ((unix || power || cmd) && !(targets.length && targets.every(inTemp))) {
        return 'deletes ' + (targets.join(', ') || 'files') + ' recursively';
      }
    }
    if (name === 'git') {
      let i = 0;
      while (/^-/.test(args[i] || '')) i += /^-[Cc]$/.test(args[i]) ? 2 : 1;
      const rest = args.slice(i + 1);
      if (args[i] === 'reset' && rest.includes('--hard')) return 'discards uncommitted changes (git reset --hard)';
      const letters = rest.filter((a) => /^-[a-zA-Z]+$/.test(a)).join('');
      if (args[i] === 'clean' && (/f/.test(letters) || rest.includes('--force')) && !/n/.test(letters) && !rest.includes('--dry-run')) {
        return 'deletes untracked files (git clean)';
      }
      const everything = rest.some((a) => /^(?:\.{1,2}\/?|\*|:\/|:\(top\)\.?)$/.test(a));
      const staged = rest.includes('--staged') || /S/.test(letters);
      if (args[i] === 'restore' && everything && (!staged || rest.includes('--worktree') || /W/.test(letters))) {
        return 'discards every uncommitted change here (git restore)';
      }
      if (args[i] === 'checkout' && (everything || rest.includes('--force') || /f/.test(letters))) {
        return 'discards uncommitted changes (git checkout)';
      }
      if (args[i] === 'push' && (rest.includes('--force') || /f/.test(letters) || rest.some((a) => /^\+./.test(a)))) {
        return 'overwrites the remote branch (git push --force)';
      }
    }
    const raw = name === 'dd' && args.find((a) => a.startsWith('of='));
    if (raw) return 'writes raw data over ' + raw.slice(3);
  }
  return '';
}

const READERS = /^(?:cat|bat|less|more|head|tail|type|nl|tac|sort|cut|od|xxd|base64|strings|source|\.|cp|copy|scp|grep|egrep|rg|findstr|sed|awk|get-content|gc|copy-item|select-string|sls|format-hex|import-csv|jq|diff)$/;
const PATTERN_FIRST = /^(?:grep|egrep|rg|findstr|select-string|sls|jq|sed|awk)$/;

// A name, or a wildcard that spells one: .env*, *.pem.
const names = (word) => isSecret(word) || (/[*?]/.test(word) && isSecret(word.replace(/[*?]+/g, '')));

// A link to a credential file under another name.
function linked(file, cwd) {
  try { return isSecret(fs.realpathSync(path.resolve(cwd || process.cwd(), file))); } catch (e) { return false; }
}

// The credential file this command reads, or ''.
function secretRead(command, cwd, deep = 0) {
  for (const words of segments(command)) {
    const redirected = words.find((w, i) => words[i - 1] === '<' && (names(w) || linked(w, cwd)));
    if (redirected) return redirected;
    const [name, args] = program(words);
    const nested = deep < 3 && inner(name, args);
    const within = nested && secretRead(nested, cwd, deep + 1);
    if (within) return within;
    if (name === 'find' && nested && READERS.test(program(segments(nested)[0] || [])[0])) {
      const found = args.find((a, i) => /^-i?(?:name|path)$/.test(args[i - 1] || '') && names(a));
      if (found) return found;
    }
    if (name === 'git' && /^(?:show|cat-file)$/.test(args.find((a) => !/^-/.test(a)) || '')) {
      const blob = args.find((a) => a.includes(':') && names(a.slice(a.indexOf(':') + 1)));
      if (blob) return blob;
    }
    if (!READERS.test(name)) continue;
    const out = args.indexOf('>');
    let files = out < 0 ? args : args.slice(0, out);
    if (PATTERN_FIRST.test(name)) {
      // The pattern is the first word, or what follows its flag.
      const flag = files.findIndex((a) => /^(?:-e|--regexp|-pattern)$/i.test(a));
      const given = files.some((a) => /^(?:-path$|-literalpath$|--regexp=)/i.test(a));
      const first = flag >= 0 ? flag + 1 : given ? -1 : files.findIndex((a) => !/^-/.test(a));
      files = files.filter((a, i) => i !== first);
    }
    const hit = files.filter((a) => !/^-/.test(a)).find((a) => names(a) || linked(a, cwd));
    if (hit) return hit;
  }
  return '';
}

// ---- Grep ----

// The patterns of a Grep glob: split on spaces and commas outside braces, braces opened up.
function globs(text) {
  const parts = String(text || '').match(/(?:\{[^{}]*\}|[^\s,{}])+/g) || [];
  const open = (p) => {
    const m = /^(.*?)\{([^{}]*)\}(.*)$/.exec(p);
    return m ? m[2].split(',').flatMap((one) => open(m[1] + one.trim() + m[3])) : [p];
  };
  return parts.flatMap(open);
}

// Whether a pattern takes a file: without a slash it is matched against the name, as ripgrep does.
function takes(pattern, file) {
  const glob = pattern.replace(/^\//, '');
  const re = glob.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[m]);
  try { return new RegExp('^' + re + '$').test(pattern.includes('/') ? file : file.split('/').pop()); } catch (e) { return true; }
}

// Credential files below a folder that Grep would open: all but the ignored ones, or, outside a repository,
// those in the folder itself. A glob that asks for files reaches ignored ones too, so then the folder counts as well.
function secretsUnder(dir, wanted) {
  const here = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.isDirectory() && isSecret(e.name)).map((e) => e.name);
  const git = which('git', dir);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const ran = git && spawnSync(git, ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...SECRET_GLOBS.map((g) => ':(glob,icase)**/' + g)],
    { cwd: dir, env, encoding: 'utf8', timeout: 3000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  if (!ran || ran.status !== 0) return here;
  const listed = ran.stdout.split('\0').filter((f) => f && isSecret(f) && fs.existsSync(path.join(dir, f)));
  return [...new Set([...(wanted ? here : []), ...listed])];
}

// Why this Grep is refused, or ''.
function secretGrep(input, cwd) {
  const target = path.resolve(cwd || process.cwd(), String(input.path || '.'));
  if (isSecret(target) || linked(target)) return secretReason(input.path);
  const patterns = globs(input.glob);
  const asked = patterns.find((p) => !p.startsWith('!') && names(p));
  if (asked) return secretReason(asked);
  if (!fs.statSync(target).isDirectory()) return '';
  const wanted = patterns.filter((p) => !p.startsWith('!'));
  const left = patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
  const type = String(input.type || '').toLowerCase();
  const files = secretsUnder(target, wanted.length > 0).filter((f) => (!wanted.length || wanted.some((p) => takes(p, f))) && !left.some((p) => takes(p, f)) &&
    (!type || type === 'all' || path.extname(f).slice(1).toLowerCase().replace('yml', 'yaml') === type));
  if (!files.length) return '';
  const skip = [...new Set(files.map((f) => '!**/' + f.split('/').pop()))].join(' ');
  return 'bandana guard: this search would open ' + files.slice(0, 3).join(', ') + (files.length > 3 ? ' and ' + (files.length - 3) + ' more' : '') +
    ', which hold credentials. Run it again with glob: "' + (input.glob ? input.glob + ' ' : '') + skip + '" (BANDANA_GUARD_SECRETS=0 turns this off).';
}

// The reason to refuse this first whole-file read of a large file, or ''. The second try passes.
function largeRead(input, payload) {
  if (input.offset !== undefined || input.limit !== undefined || input.pages !== undefined) return '';
  const file = String(input.file_path || '');
  if (!file || NOT_TEXT.test(file) || /shrink-cache\/|\/bandana-[^/]+\.review\.md$/.test(file.replace(/\\/g, '/'))) return '';
  const stat = fs.statSync(file);
  if (!stat.isFile()) return '';
  let size = Math.round(stat.size / 1024) + ' KB';
  if (stat.size <= BIG_BYTES) {
    const lines = fs.readFileSync(file, 'utf8').split('\n').length - 1;
    if (lines <= BIG_LINES) return '';
    size = lines + ' lines';
  }
  const state = path.join(getConfigDir(), 'guard', sessionName(payload.session_id) + '.json');
  let seen = [];
  try { seen = JSON.parse(fs.readFileSync(state, 'utf8')); } catch (e) { /* first */ }
  const key = createHash('sha256').update(path.resolve(file)).digest('hex').slice(0, 16);
  if (seen.includes(key)) return '';
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, JSON.stringify([...seen, key].slice(-500))); // unwritable: throws, so the read goes through
  const map = outline(file, payload.cwd || process.cwd(), 40);
  return 'bandana guard: ' + path.basename(file) + ' is large (' + size + '). Read only what you need with offset and limit' +
    (/^no definitions|^cannot read/.test(map) ? '.' : ', using these line ranges:\n' + map + '\n') +
    ' If you do need all of it, Read it again and it will pass.';
}

const secretReason = (file) => 'bandana guard: ' + file + ' holds credentials, so it is not read. Ask the user for the value you need (BANDANA_GUARD_SECRETS=0 turns this off).';

// For hosts where a hook cannot ask the person.
const REFUSED = (why) => 'bandana guard: this ' + why + ', so it was stopped. If the user wants it, they can run it themselves (BANDANA_GUARD_DESTRUCTIVE=0 turns this off).';

// [decision, reason] for one PreToolUse payload, or null to let it run.
function judge(payload) {
  const tool = payload && payload.tool_name;
  const input = (payload && payload.tool_input) || {};
  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = String(input.command || '');
    const secret = enabled('secrets') && secretRead(command, payload.cwd);
    if (secret) return ['deny', secretReason(secret)];
    const why = enabled('destructive') && destructive(command);
    if (why) return host.canAsk ? ['ask', 'bandana guard: this ' + why + '.'] : ['deny', REFUSED(why)];
  }
  if (tool === 'Grep' && enabled('secrets')) {
    const why = secretGrep(input, payload.cwd);
    if (why) return ['deny', why];
  }
  if (tool === 'Read') {
    if (enabled('secrets') && input.file_path && (isSecret(input.file_path) || linked(input.file_path, payload.cwd))) return ['deny', secretReason(input.file_path)];
    const big = enabled('read') && largeRead(input, payload);
    if (big) return ['deny', big];
  }
  return null;
}

function handle(payload) {
  const verdict = judge(payload);
  return verdict ? JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: verdict[0], permissionDecisionReason: verdict[1] },
  }) : '';
}

module.exports = { destructive, enabled, handle, judge, secretRead };

if (startedAsHook(module)) {
  runHook((payload) => {
    const out = handle(payload);
    if (out) fs.writeSync(1, out);
  });
}
