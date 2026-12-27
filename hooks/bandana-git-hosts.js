// bandana — Git hosts for the workbench: remote URLs, host profiles, sign-in detection, the OS credential
// vault, a guarded HTTPS client, and one issue/pull-request shape over GitHub, GitLab and Gitea.
//
// A token is read into memory for one request and is never written to a file, a URL, an argument, a log or an
// answer. Credentials go only to github.com, gitlab.com or a host the person added.

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns');
const tls = require('node:tls');
const http = require('node:http');
const https = require('node:https');
const { execFile, spawn } = require('node:child_process');

const { getConfigDir, writeFileAtomic } = require('./bandana-config');
const { redact } = require('./bandana-redact');
const git = require('./bandana-git');
const { which } = require('./bandana-which');

const { fail } = git;
const TYPES = ['github', 'ghes', 'gitlab', 'gitea', 'generic'];
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i;
const BUILTIN = { 'github.com': { type: 'github', apiBase: 'https://api.github.com' }, 'gitlab.com': { type: 'gitlab', apiBase: 'https://gitlab.com/api/v4' } };
const VAULTS = /(^|[\\/])(git-credential-)?(manager|manager-core|wincred|osxkeychain|libsecret)(\.exe)?["']?($|\s)/i;
const REQUEST_MS = 15000;
const RESPONSE_LIMIT = 2 * 1024 * 1024;
const SCOPES = {
  github: 'a fine-grained token with Contents, Issues and Pull requests (read and write) on the repositories you use, or the classic "repo" scope',
  ghes: 'the "repo" scope, or a fine-grained token with Contents, Issues and Pull requests',
  gitlab: '"api" for issues and merge requests, "read_repository" and "write_repository" for Git',
  gitea: 'repository and issue, read and write',
  generic: 'whatever your server calls read and write access to repositories',
};

// ---- remote URLs ----

// { protocol, host, port, path, owner, repo } from an scp-like, ssh:// or http(s):// remote; else null.
function parseRemote(url) {
  const text = String(url ?? '').trim();
  if (!text || text.length > 2048 || /[\0\s]/.test(text)) return null;
  let protocol;
  let host;
  let port = null;
  let name;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text);
  if (scheme) {
    protocol = scheme[1].toLowerCase();
    if (!['ssh', 'https', 'http'].includes(protocol)) return null;
    let parsed;
    try { parsed = new URL(text); } catch (e) { return null; }
    host = parsed.hostname.toLowerCase();
    port = parsed.port ? Number(parsed.port) : null;
    // The URL class resolves "..", so the raw text is what is checked.
    name = text.slice(scheme[0].length).replace(/^[^/]*/, '').replace(/[?#].*$/, '');
  } else {
    // git@host:org/repo — a one-letter "host" is a Windows drive.
    const m = /^(?:[^@/\\:]+@)?([^/\\:]{2,}):(?!\/\/)([^\\]+)$/.exec(text);
    if (!m) return null;
    protocol = 'ssh';
    host = m[1].toLowerCase();
    name = m[2];
  }
  const parts = name.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
  if (!HOST.test(host) || parts.length < 2 || parts.some((p) => !p || p === '.' || p === '..' || /^-/.test(p) || !/^[\w.~-]+$/.test(p))) return null;
  return { protocol, host, port, path: parts.join('/'), owner: parts.slice(0, -1).join('/'), repo: parts.at(-1) };
}

// ---- addresses ----

// Why this address may not be called, or ''. Private ranges are allowed: corporate hosts live there.
function blockedAddress(address, { localDev = false } = {}) {
  let ip = String(address).toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip) || /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (mapped) ip = mapped.length === 2 ? mapped[1] : [mapped[1], mapped[2]].map((h) => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255].join('.')).join('.');
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 169 && b === 254) return 'a link-local or cloud metadata address';
    if (a === 0 || a >= 224) return 'not a host address';
    if (ip === '100.100.100.200' || ip === '192.0.0.192') return 'a cloud metadata address';
    if (a === 127 && !localDev) return 'a loopback address (mark the host as local development to allow it)';
    return '';
  }
  if (net.isIPv6(ip)) {
    if (ip === '::') return 'not a host address';
    if (ip === '::1') return localDev ? '' : 'a loopback address (mark the host as local development to allow it)';
    if (/^fe[89ab]/.test(ip) || ip.startsWith('ff') || ip === 'fd00:ec2::254') return 'a link-local or cloud metadata address';
    return '';
  }
  return 'not an IP address';
}

// A checked API base: https unless opted in, no user info, no query, not a blocked address.
function apiUrl(text, { allowHttp = false, localDev = false } = {}) {
  let url;
  try { url = new URL(String(text)); } catch (e) { throw fail('not a URL'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && allowHttp)) throw fail(url.protocol === 'http:' ? 'plain http needs an explicit opt-in: it sends the token unencrypted' : 'only https URLs are used');
  if (url.username || url.password || url.search || url.hash) throw fail('the URL may not carry a user name, a password, a query or a fragment');
  const name = url.hostname.replace(/^\[|\]$/g, '');
  if (/^metadata(\.google\.internal)?$/i.test(name)) throw fail('refused: a cloud metadata address');
  const literal = net.isIP(name) ? blockedAddress(name, { localDev }) : /^localhost$/i.test(name) && !localDev ? 'a loopback address' : '';
  if (literal) throw fail('refused: ' + literal);
  return url;
}

// ---- profiles ----

const profileFile = () => path.join(getConfigDir(), 'git-hosts.json');

function readProfiles() {
  let text;
  try { text = fs.readFileSync(profileFile(), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  let value;
  // Never written over while unreadable.
  try { value = JSON.parse(text); } catch (e) { throw fail('git-hosts.json is not valid JSON: fix or remove it', 409); }
  return Array.isArray(value?.hosts) ? value.hosts.filter((h) => h && HOST.test(String(h.host)) && TYPES.includes(h.type)) : [];
}
const writeProfiles = (hosts) => writeFileAtomic(profileFile(), JSON.stringify({ hosts }, null, 2));

const defaultApi = (type, host) => ({ github: 'https://api.github.com', ghes: `https://${host}/api/v3`, gitlab: `https://${host}/api/v4`, gitea: `https://${host}/api/v1`, generic: '' })[type];

function list() {
  const added = readProfiles();
  const builtin = Object.entries(BUILTIN).filter(([host]) => !added.some((h) => h.host === host))
    .map(([host, p]) => ({ host, ...p, defaultBranch: 'main', remote: 'origin', builtin: true }));
  return [...added, ...builtin].map((h) => ({ ...h, id: h.host }));
}

// The profile of a remote's host, or null: an unknown host gets no credentials and no API calls.
const hostFor = (host) => list().find((h) => h.host === String(host ?? '').toLowerCase()) || null;

// Whether the API host is the Git host itself, so sending this host's credential there needs no extra word.
const sameHost = (host, api) => api === host || api === 'api.' + host;

function saveProfile(input, id) {
  const hosts = readProfiles();
  const old = id ? hosts.find((h) => h.host === id) ?? (BUILTIN[id] ? { host: id, ...BUILTIN[id] } : null) : null;
  if (id && !old) throw fail('no such host', 404);
  const merged = { ...old, ...input, host: old ? old.host : String(input.host ?? '').trim().toLowerCase() };
  if (!HOST.test(merged.host)) throw fail('a host name such as git.company.example is needed');
  if (!TYPES.includes(merged.type)) throw fail('type is one of ' + TYPES.join(', '));
  if (merged.host === 'metadata.google.internal' || (net.isIP(merged.host) && blockedAddress(merged.host, { localDev: merged.localDev === true }))) throw fail('refused: not a Git host address');
  const profile = {
    host: merged.host, type: merged.type, apiBase: '', defaultBranch: 'main', remote: 'origin', caBundle: '',
    allowHttp: merged.allowHttp === true, localDev: merged.localDev === true, disconnected: merged.disconnected === true,
  };
  const api = String(merged.apiBase || defaultApi(merged.type, merged.host)).trim().replace(/\/+$/, '');
  if (api && merged.type !== 'generic') {
    const url = apiUrl(api, profile);
    const builtin = BUILTIN[merged.host]?.apiBase === api;
    if (!builtin && !sameHost(merged.host, url.hostname) && merged.confirmApiHost !== true && old?.apiBase !== api) {
      throw fail('the API host differs from the Git host: confirm that the credential for ' + merged.host + ' may be sent to ' + url.hostname, 409, { needsConfirm: 'apiHost', apiHost: url.hostname });
    }
    profile.apiBase = api;
  }
  for (const [key, re] of [['defaultBranch', /^(?!-)[\w./-]{1,100}$/], ['remote', /^(?!-)[\w.-]{1,100}$/]]) {
    if (merged[key] !== undefined && merged[key] !== '') {
      if (!re.test(String(merged[key]))) throw fail('not a valid ' + (key === 'remote' ? 'remote name' : 'branch name'));
      profile[key] = String(merged[key]);
    }
  }
  if (merged.caBundle) profile.caBundle = redact(String(merged.caBundle)).slice(0, 400);
  if (!old && hosts.some((h) => h.host === profile.host)) throw fail('that host is already configured', 409);
  writeProfiles([...hosts.filter((h) => h.host !== profile.host), profile]);
  return { ...profile, id: profile.host };
}

function removeProfile(id) {
  const hosts = readProfiles();
  if (!hosts.some((h) => h.host === id)) return false;
  writeProfiles(hosts.filter((h) => h.host !== id));
  return true;
}

// ---- programs ----

// gh, glab, git and ssh, run by full path from a folder of our own, so no repository's files or config take part.
let exec = (name, args, { input, timeout = 15000, env } = {}) => new Promise((done) => {
  const program = which(name);
  if (!program) return done({ missing: true, code: -1, stdout: '', stderr: '' });
  const cwd = getConfigDir();
  fs.mkdirSync(cwd, { recursive: true });
  const clean = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^GIT_/i.test(key)) clean[key] = value;
  const child = execFile(program, args, { cwd, timeout, windowsHide: true, maxBuffer: 1024 * 1024, env: { ...clean, GIT_TERMINAL_PROMPT: '0', ...env } }, (error, stdout, stderr) => {
    done({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout), stderr: String(stderr) });
  });
  child.stdin.on('error', () => {});
  child.stdin.end(input);
});
// Tests stand in for programs that are not installed.
function setExec(fn) {
  const old = exec;
  exec = fn;
  return old;
}

// ---- credentials ----

const describe = (profile, extra = '') => 'protocol=' + (profile.allowHttp ? 'http' : 'https') + '\nhost=' + profile.host + '\n' + extra + '\n';
const quiet = { GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' };

async function fromVault(profile, username) {
  const ran = await exec('git', ['-c', 'credential.interactive=false', 'credential', 'fill'], { input: describe(profile, username ? 'username=' + username + '\n' : ''), env: quiet, timeout: 10000 });
  if (ran.code !== 0) return null;
  const fields = Object.fromEntries(ran.stdout.split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/\r$/, '')]));
  return fields.password ? { token: fields.password, account: fields.username || null } : null;
}

// In order: gh (GitHub), glab (GitLab), then Git's own credential helper.
async function token(profile) {
  if (!profile || profile.disconnected) return null;
  if (profile.type === 'github' || profile.type === 'ghes') {
    const ran = await exec('gh', ['auth', 'token', '--hostname', profile.host]);
    if (ran.code === 0 && ran.stdout.trim()) return { token: ran.stdout.trim(), source: 'gh' };
  }
  if (profile.type === 'gitlab') {
    const ran = await exec('glab', ['config', 'get', 'token', '--host', profile.host]);
    if (ran.code === 0 && ran.stdout.trim()) return { token: ran.stdout.trim(), source: 'glab' };
  }
  const stored = await fromVault(profile);
  return stored ? { ...stored, source: 'vault' } : null;
}

// The credential helpers Git might use for this host. Git also matches wildcard, user, path and host-only
// scopes, so only a scope naming another host is ignored, and only an exact one may clear the list.
async function helpers(profile) {
  const ran = await exec('git', ['config', '--get-regexp', '^credential\\..*helper$']);
  const wanted = (profile.allowHttp ? 'http' : 'https') + '://' + profile.host;
  const hostname = (text) => { try { return new URL(text.includes('://') ? text : 'https://' + text).hostname; } catch (e) { return ''; } };
  let active = [];
  for (const line of ran.stdout.split('\n').filter(Boolean)) {
    const at = line.indexOf(' ');
    const key = at < 0 ? line.trim() : line.slice(0, at);
    const value = at < 0 ? '' : line.slice(at + 1).trim();
    const scope = key.slice('credential.'.length, -'.helper'.length).replace(/\/+$/, '');
    const exact = key === 'credential.helper' || scope === wanted;
    const named = exact || scope.includes('*') ? '' : hostname(scope);
    if (named && named !== hostname(wanted)) continue;
    if (value) active.push(value);
    else if (exact) active = [];
  }
  return active;
}

// A token is saved only when every helper that would receive it is an OS vault: `store` writes plain text.
async function vault(profile) {
  const active = await helpers(profile);
  const usable = active.length > 0 && active.every((h) => !h.startsWith('!') && VAULTS.test(h));
  return { helpers: active.map((h) => redact(h)), usable };
}

async function saveToken(profile, username, secret) {
  if (typeof secret !== 'string' || secret.length < 8 || secret.length > 512 || /[\s\0]/.test(secret)) throw fail('that does not look like a token');
  const user = typeof username === 'string' && /^[^\s\0]{1,100}$/.test(username) ? username : 'oauth2';
  const state = await vault(profile);
  if (!state.usable) {
    throw fail('not saved: ' + (state.helpers.length ? 'your Git credential helper does not use an OS vault' : 'no Git credential helper is configured') + '. Bandana never writes a token to a file.', 409, {
      command: 'git config --global credential.helper ' + (process.platform === 'win32' ? 'manager' : process.platform === 'darwin' ? 'osxkeychain' : 'libsecret'),
    });
  }
  const ran = await exec('git', ['credential', 'approve'], { input: describe(profile, 'username=' + user + '\npassword=' + secret + '\n'), env: quiet });
  // `approve` succeeds even when the helper stored nothing, so read it back.
  const kept = ran.code === 0 ? await fromVault(profile, user) : null;
  if (kept?.token !== secret) throw fail('the credential helper did not keep the token', 409);
  return { saved: true };
}

async function forgetToken(profile) {
  const stored = await fromVault(profile);
  if (!stored) return { forgotten: false };
  await exec('git', ['credential', 'reject'], { input: describe(profile, 'username=' + (stored.account || '') + '\npassword=' + stored.token + '\n'), env: quiet });
  return { forgotten: true };
}

// `ssh -T` with no prompts. Unknown host keys fail here rather than being accepted.
async function sshCheck(host, port) {
  if (!HOST.test(host)) return { checked: false };
  const ran = await exec('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', ...(port ? ['-p', String(port)] : []), 'git@' + host], { timeout: 8000 });
  if (ran.missing) return { checked: false };
  const said = ran.stdout + ran.stderr;
  return { checked: true, ok: ran.code === 0 || /successfully authenticated|welcome to gitlab|hi there/i.test(said), note: redact(said.trim().split('\n').pop() || '').slice(0, 160) };
}

// What could sign in to this host. No secret is in the answer.
async function authStatus(profile, remote) {
  const out = { host: profile.host, type: profile.type, disconnected: profile.disconnected === true, scopes: SCOPES[profile.type] };
  const cli = profile.type === 'gitlab' ? 'glab' : profile.type === 'github' || profile.type === 'ghes' ? 'gh' : null;
  if (cli) {
    const ran = await exec(cli, ['auth', 'status', '--hostname', profile.host]);
    out.cli = { name: cli, installed: !ran.missing, signedIn: !ran.missing && ran.code === 0 };
  }
  out.vault = await vault(profile);
  const stored = profile.disconnected ? null : await fromVault(profile);
  out.vault.stored = Boolean(stored);
  if (stored?.account) out.vault.account = redact(stored.account);
  if (remote?.protocol === 'ssh') out.ssh = await sshCheck(profile.host, remote.port);
  return out;
}

// ---- browser sign-in ----

// One sign-in per host, followed by polling: it waits on the person, often for minutes.
const logins = new Map();

function loginCommand(profile) {
  if (profile.type !== 'github' && profile.type !== 'ghes') return null;
  if (which('gh')) return { name: 'gh', args: ['auth', 'login', '--hostname', profile.host, '--web', '--git-protocol', 'https'] };
  return { name: 'git', args: ['credential-manager', 'github', 'login', '--browser', ...(profile.host === 'github.com' ? [] : ['--url', 'https://' + profile.host])] };
}

function startLogin(profile, spawnFn = spawn) {
  const command = loginCommand(profile);
  if (!command) {
    const manual = profile.type === 'gitlab' ? 'glab auth login --hostname ' + profile.host : 'git credential approve';
    return { started: false, manual, message: 'No browser sign-in from here for this host. Run the command in a terminal, or save a token below.' };
  }
  if (logins.get(profile.host)?.running) return { started: true };
  const program = which(command.name);
  if (!program) return { started: false, manual: [command.name, ...command.args].join(' '), message: command.name + ' is not on PATH.' };
  const job = { running: true, ok: false, code: null, message: 'Waiting for the browser sign-in…' };
  logins.set(profile.host, job);
  fs.mkdirSync(getConfigDir(), { recursive: true });
  const child = spawnFn(program, command.args, { cwd: getConfigDir(), windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  const timer = setTimeout(() => child.kill(), 5 * 60 * 1000);
  timer.unref?.();
  let said = '';
  const hear = (d) => {
    said = (said + d).slice(-4000);
    // The one-time code of a device sign-in, to be typed on the host's page.
    job.code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(said)?.[1] ?? job.code;
  };
  child.stdout?.on('data', hear);
  child.stderr?.on('data', hear);
  const finish = (ok) => {
    clearTimeout(timer);
    Object.assign(job, { running: false, ok, code: null, message: ok ? 'Signed in.' : 'Sign-in did not finish: ' + redact(said.trim().split('\n').pop() || 'no answer').slice(0, 200) });
  };
  child.on('error', () => finish(false));
  child.on('close', (code) => finish(code === 0));
  return { started: true };
}

const loginState = (host) => logins.get(host) || { running: false };

// gh signs out for every program that uses it, so it is asked for on its own.
async function signOutCli(profile) {
  const ran = await exec('gh', ['auth', 'logout', '--hostname', profile.host]);
  return { signedOut: ran.code === 0 };
}

// ---- HTTPS ----

const TLS_CODES = /CERT|SIGNATURE|SELF_SIGNED|ALTNAME|UNABLE_TO_GET_ISSUER/;
const tlsHelp = (host) => 'The certificate of ' + host + ' is not trusted. Verification stays on. Add your company CA to the system trust store, set "git config --global http.https://' + host + '/.sslCAInfo <ca.pem>", or start Bandana with NODE_EXTRA_CA_CERTS=<ca.pem>.';

// Node's own roots, the system's, and the CA file Git is told to use for this host.
async function authorities(profile) {
  const found = [...tls.rootCertificates];
  try { if (tls.getCACertificates) found.push(...tls.getCACertificates('system'), ...tls.getCACertificates('extra')); } catch (e) { /* this Node has no system store */ }
  const ran = await exec('git', ['config', '--get-urlmatch', 'http.sslCAInfo', 'https://' + profile.host + '/']);
  const file = ran.code === 0 ? ran.stdout.trim() : '';
  if (file) { try { found.push(fs.readFileSync(file, 'utf8')); } catch (e) { /* Git will say so itself */ } }
  return found;
}

// Resolved once, every address checked, and that address connected to: a name cannot change under us.
function pinned(profile, resolve = dns.lookup) {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (error, addresses) => {
      if (error) return callback(error);
      const bad = addresses.map((a) => blockedAddress(a.address, profile)).find(Boolean);
      if (bad) return callback(Object.assign(new Error('refused: ' + hostname + ' resolves to ' + bad), { code: 'BANDANA_BLOCKED' }));
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

// { status, headers, data }. No redirect is followed, so a token never leaves for another host.
async function request(profile, { method = 'GET', route, query, headers = {}, body }) {
  const url = apiUrl(profile.apiBase, profile);
  url.pathname = url.pathname.replace(/\/+$/, '') + route;
  for (const [key, value] of Object.entries(query || {})) if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  const secure = url.protocol === 'https:';
  const ca = secure ? await authorities(profile) : undefined;
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((done, reject) => {
    const req = (secure ? https : http).request(url, {
      method, timeout: REQUEST_MS, lookup: pinned(profile), agent: false,
      ...(secure ? { ca, rejectUnauthorized: true } : {}),
      headers: { 'user-agent': 'bandana', accept: 'application/json', ...headers, ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}) },
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (d) => {
        size += d.length;
        if (size > RESPONSE_LIMIT) req.destroy(fail('the host sent more than 2 MB', 502));
        else chunks.push(d);
      });
      res.on('end', () => {
        let data = null;
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { /* not JSON */ }
        done({ status: res.statusCode, headers: res.headers, data });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(fail('the host did not answer in time', 502)));
    req.on('error', (e) => {
      if (e.status) return reject(e);
      if (e.code === 'BANDANA_BLOCKED') return reject(fail(e.message, 400));
      if (TLS_CODES.test(String(e.code))) return reject(fail(tlsHelp(url.hostname), 502, { rejected: 'tls' }));
      return reject(fail('could not reach ' + url.hostname + ' (' + (e.code || 'network error') + ')', 502));
    });
    req.end(payload);
  });
}

// ---- providers ----

// Only an https link to the host itself is ever offered to the page.
function hostLink(profile, url) {
  try {
    const parsed = new URL(String(url));
    const own = parsed.hostname === profile.host || (profile.apiBase && parsed.hostname === new URL(profile.apiBase).hostname.replace(/^api\./, ''));
    return (parsed.protocol === 'https:' || (profile.allowHttp && parsed.protocol === 'http:')) && own && !parsed.username ? parsed.href : '';
  } catch (e) { return ''; }
}

const clean = (value, cap) => redact(String(value ?? '')).slice(0, cap);
const names = (items, key) => (Array.isArray(items) ? items : []).map((x) => clean(typeof x === 'string' ? x : x?.[key], 100)).filter(Boolean).slice(0, 30);
const number = (value) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw fail('not an issue number');
  return n;
};
const words = (value, cap, what) => {
  if (typeof value !== 'string' || !value.trim()) throw fail(what + ' is needed');
  return redact(value).slice(0, cap);
};
const labelList = (value) => (Array.isArray(value) ? value : String(value ?? '').split(',')).map((v) => String(v).trim()).filter(Boolean).slice(0, 20).map((v) => v.slice(0, 100));
const stateOf = (value) => (['open', 'closed', 'all'].includes(value) ? value : 'open');

// One call with the person's token; a refusal becomes a message that names what to do.
function caller(profile, secret) {
  return async (method, route, { query, body } = {}) => {
    const scheme = profile.type === 'gitea' ? 'token ' : 'Bearer ';
    const res = await request(profile, { method, route, query, body, headers: secret ? { authorization: scheme + secret } : {} });
    const sso = /url=(\S+)/.exec(String(res.headers['x-github-sso'] || ''))?.[1];
    if (res.status === 403 && sso) throw fail('this organisation needs your token authorised for SAML single sign-on', 403, { sso: { url: hostLink(profile, sso) } });
    if (res.status >= 200 && res.status < 300) return res.data;
    if (res.status === 401) throw fail(secret ? 'the host refused the credential: sign in again under Account & Hosts' : 'sign in under Account & Hosts', 401);
    if (res.status === 403) throw fail('not allowed for this account or token: ' + clean(res.data?.message, 200), 403);
    if (res.status === 404) throw fail('not found on the host, or this token cannot see it', 404);
    if (res.status >= 300 && res.status < 400) throw fail('the host answered with a redirect, which is not followed: check the API URL', 502);
    const why = typeof res.data?.message === 'string' ? res.data.message : JSON.stringify(res.data?.message ?? res.data?.error ?? '');
    throw fail('the host said ' + res.status + ' ' + clean(why, 300), 502, { hostStatus: res.status });
  };
}

// GraphQL beside the REST base: api.github.com/graphql, or /api/graphql on a GitHub Enterprise Server. A refusal
// may come as HTTP 200 with an error in the body. Values travel as variables, never inside the query text.
function graphql(profile, secret) {
  const call = caller({ ...profile, apiBase: profile.apiBase.replace(/\/v3$/, '') }, secret);
  return async (query, variables) => {
    const answer = await call('POST', '/graphql', { body: { query, variables } });
    const [error] = rows(answer?.errors);
    if (error) throw fail('the host said ' + clean(error.message, 200), error.type === 'FORBIDDEN' ? 403 : 502);
    return answer?.data;
  };
}

// One word for a list of checks.
function ciState(checks) {
  if (!checks.length) return 'none';
  if (checks.some((c) => /fail|error|cancel|timed_out|action_required|warning/i.test(c.state))) return 'failing';
  return checks.every((c) => /^(success|passed|neutral|skipped)$/i.test(c.state)) ? 'passing' : 'pending';
}

// Whether the host turned a call down for the kind of request it was, so another way may still work.
const unplaced = (e) => [400, 404, 405, 422].includes(e.extra?.hostStatus) || e.status === 404;
const NO_RESOLVE = 'Replied on GitHub; token lacks contents:write to auto-resolve thread';

const rows = (value) => (Array.isArray(value) ? value : []);
const repoPath = (repo) => '/repos/' + repo.split('/').map(encodeURIComponent).join('/');
const githubIssue = (profile) => (i) => ({
  number: i.number, title: clean(i.title, 300), state: i.state === 'closed' ? 'closed' : 'open', labels: names(i.labels, 'name'),
  assignees: names(i.assignees, 'login'), author: clean(i.user?.login, 100), updated: i.updated_at || null, url: hostLink(profile, i.html_url),
});

function github(profile, repo, call, secret) {
  const base = repoPath(repo);
  const issue = githubIssue(profile);
  const pull = (p) => ({ ...issue(p), head: clean(p.head?.ref, 200), base: clean(p.base?.ref, 200), sha: p.head?.sha || null, draft: p.draft === true, merged: Boolean(p.merged_at) });
  return {
    account: async () => clean((await call('GET', '/user')).login, 100),
    issues: async ({ state, label, assignee }) => rows(await call('GET', base + '/issues', { query: { state: stateOf(state), labels: label, assignee, per_page: 50 } }))
      .filter((i) => !i.pull_request).map(issue),
    issue: async (n) => {
      const found = await call('GET', `${base}/issues/${number(n)}`);
      const comments = await call('GET', `${base}/issues/${number(n)}/comments`, { query: { per_page: 50 } });
      return { ...issue(found), body: clean(found.body, 20000), comments: rows(comments).map((c) => ({ author: clean(c.user?.login, 100), body: clean(c.body, 8000), updated: c.updated_at || null })) };
    },
    create: async (i) => issue(await call('POST', base + '/issues', { body: { title: words(i.title, 300, 'a title'), body: clean(i.body, 30000), labels: labelList(i.labels), assignees: labelList(i.assignees) } })),
    update: async (n, i) => issue(await call('PATCH', `${base}/issues/${number(n)}`, { body: { ...(i.state ? { state: i.state === 'closed' ? 'closed' : 'open' } : {}), ...(i.labels !== undefined ? { labels: labelList(i.labels) } : {}) } })),
    comment: async (n, text) => { await call('POST', `${base}/issues/${number(n)}/comments`, { body: { body: words(text, 20000, 'a comment') } }); },
    labels: async () => names(await call('GET', base + '/labels', { query: { per_page: 100 } }), 'name'),
    pulls: async ({ state }) => rows(await call('GET', base + '/pulls', { query: { state: stateOf(state), per_page: 30 } })).map(pull),
    createPull: async (p) => pull(await call('POST', base + '/pulls', { body: { title: words(p.title, 300, 'a title'), body: clean(p.body, 30000), head: p.head, base: p.base, draft: p.draft === true } })),
    checks: async (sha) => rows((await call('GET', `${base}/commits/${sha}/check-runs`))?.check_runs).map((c) => ({ name: clean(c.name, 100), state: clean(c.conclusion || c.status, 30) })),
    statuses: async (sha) => rows((await call('GET', `${base}/commits/${sha}/status`))?.statuses).map((c) => ({ name: clean(c.context, 100), state: clean(c.state, 30) })),
    pullInfo: async (n) => pull(await call('GET', `${base}/pulls/${number(n)}`)),
    // One review per finding, so each has its own thread. A line outside the diff becomes a comment on the PR itself.
    reviewComment: async (n, { path: file, line, sha, body }) => {
      const text = words(body, 20000, 'a comment');
      try {
        const review = await call('POST', `${base}/pulls/${number(n)}/reviews`, { body: { commit_id: sha, event: 'COMMENT', comments: [{ path: file, line, side: 'RIGHT', body: text }] } });
        const [comment] = rows(await call('GET', `${base}/pulls/${number(n)}/reviews/${number(review.id)}/comments`));
        return { inline: true, commentId: comment ? String(comment.id) : null, threadId: null };
      } catch (e) {
        if (!unplaced(e)) throw e;
        const comment = await call('POST', `${base}/issues/${number(n)}/comments`, { body: { body: place(file, line) + text } });
        return { inline: false, commentId: String(comment?.id ?? ''), threadId: null };
      }
    },
    replyComment: async (n, thread, body) => {
      const text = words(body, 20000, 'a reply');
      if (thread.inline && thread.commentId) await call('POST', `${base}/pulls/${number(n)}/comments/${number(thread.commentId)}/replies`, { body: { body: text } });
      else await call('POST', `${base}/issues/${number(n)}/comments`, { body: { body: text } });
    },
    threads: async (n) => {
      const [owner, name] = [repo.split('/').slice(0, -1).join('/'), repo.split('/').at(-1)];
      const ask = graphql(profile, secret);
      const out = [];
      for (let after = null, page = 0; page < 5; page++) {
        const data = await ask('query($owner:String!,$name:String!,$n:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id isResolved path line comments(first:1){nodes{databaseId body author{login}}}}}}}}', { owner, name, n: number(n), after });
        const found = data?.repository?.pullRequest?.reviewThreads;
        for (const t of rows(found?.nodes)) {
          const [first] = rows(t.comments?.nodes);
          out.push({ id: t.id, commentId: first?.databaseId ? String(first.databaseId) : null, resolved: t.isResolved === true, path: clean(t.path, 300), line: t.line || null, author: clean(first?.author?.login, 100), body: clean(first?.body, 1000) });
        }
        if (!found?.pageInfo?.hasNextPage) break;
        after = found.pageInfo.endCursor;
      }
      return out;
    },
    resolveThread: async (n, thread) => {
      if (!thread.threadId) return { resolved: false, note: 'No review thread to resolve: the comment is on the pull request itself.' };
      try {
        await graphql(profile, secret)('mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id isResolved}}}', { id: thread.threadId });
        return { resolved: true };
      } catch (e) {
        // An organisation's single sign-on refusal is about the whole token, so it is not swallowed here.
        if (e.status !== 403 || e.extra?.sso) throw e;
        return { resolved: false, note: NO_RESOLVE };
      }
    },
    // The host refuses when the branch is no longer at this commit.
    mergePull: async (n, sha) => ({ merged: (await call('PUT', `${base}/pulls/${number(n)}/merge`, { body: { sha } }))?.merged === true }),
  };
}

const place = (file, line) => '`' + clean(file, 300) + (line ? ':' + line : '') + '`\n\n';

function gitlab(profile, repo, call) {
  const base = '/projects/' + encodeURIComponent(repo);
  const issue = (i) => ({
    number: i.iid, title: clean(i.title, 300), state: i.state === 'closed' || i.state === 'merged' ? 'closed' : 'open', labels: names(i.labels, 'name'),
    assignees: names(i.assignees, 'username'), author: clean(i.author?.username, 100), updated: i.updated_at || null, url: hostLink(profile, i.web_url),
  });
  const pull = (p) => ({ ...issue(p), head: clean(p.source_branch, 200), base: clean(p.target_branch, 200), sha: p.sha || null, draft: p.draft === true, merged: p.state === 'merged' });
  const states = { open: 'opened', closed: 'closed', all: undefined };
  return {
    account: async () => clean((await call('GET', '/user')).username, 100),
    issues: async ({ state, label, assignee, q }) => rows(await call('GET', base + '/issues', { query: { state: states[stateOf(state)], labels: label, assignee_username: assignee, search: q, per_page: 50 } })).map(issue),
    issue: async (n) => {
      const found = await call('GET', `${base}/issues/${number(n)}`);
      const notes = await call('GET', `${base}/issues/${number(n)}/notes`, { query: { per_page: 50, sort: 'asc' } });
      return { ...issue(found), body: clean(found.description, 20000), comments: rows(notes).filter((c) => !c.system).map((c) => ({ author: clean(c.author?.username, 100), body: clean(c.body, 8000), updated: c.updated_at || null })) };
    },
    create: async (i) => {
      const ids = [];
      for (const name of labelList(i.assignees)) {
        const [user] = rows(await call('GET', '/users', { query: { username: name } }));
        if (!user) throw fail('no GitLab user called ' + clean(name, 60));
        ids.push(user.id);
      }
      return issue(await call('POST', base + '/issues', { body: { title: words(i.title, 300, 'a title'), description: clean(i.body, 30000), labels: labelList(i.labels).join(','), ...(ids.length ? { assignee_ids: ids } : {}) } }));
    },
    update: async (n, i) => issue(await call('PUT', `${base}/issues/${number(n)}`, { body: { ...(i.state ? { state_event: i.state === 'closed' ? 'close' : 'reopen' } : {}), ...(i.labels !== undefined ? { labels: labelList(i.labels).join(',') } : {}) } })),
    comment: async (n, text) => { await call('POST', `${base}/issues/${number(n)}/notes`, { body: { body: words(text, 20000, 'a comment') } }); },
    labels: async () => names(await call('GET', base + '/labels', { query: { per_page: 100 } }), 'name'),
    pulls: async ({ state }) => rows(await call('GET', base + '/merge_requests', { query: { state: states[stateOf(state)], per_page: 30 } })).map(pull),
    createPull: async (p) => pull(await call('POST', base + '/merge_requests', { body: { title: (p.draft === true ? 'Draft: ' : '') + words(p.title, 300, 'a title'), description: clean(p.body, 30000), source_branch: p.head, target_branch: p.base } })),
    checks: async (sha) => rows(await call('GET', `${base}/repository/commits/${sha}/statuses`)).map((c) => ({ name: clean(c.name, 100), state: clean(c.status, 30) })),
    pullInfo: async (n) => pull(await call('GET', `${base}/merge_requests/${number(n)}`)),
    reviewComment: async (n, { path: file, oldPath, line, body }) => {
      const route = `${base}/merge_requests/${number(n)}/discussions`;
      const text = words(body, 20000, 'a comment');
      const refs = (await call('GET', `${base}/merge_requests/${number(n)}`))?.diff_refs;
      const done = (d, inline) => ({ inline, commentId: String(d?.notes?.[0]?.id ?? ''), threadId: d?.id ? String(d.id) : null });
      try {
        if (!refs) throw fail('no diff yet', 404);
        return done(await call('POST', route, { body: { body: text, position: { position_type: 'text', base_sha: refs.base_sha, start_sha: refs.start_sha, head_sha: refs.head_sha, new_path: file, old_path: oldPath || file, new_line: line } } }), true);
      } catch (e) {
        if (!unplaced(e)) throw e;
        return done(await call('POST', route, { body: { body: place(file, line) + text } }), false);
      }
    },
    replyComment: async (n, thread, body) => {
      if (thread.threadId) await call('POST', `${base}/merge_requests/${number(n)}/discussions/${encodeURIComponent(thread.threadId)}/notes`, { body: { body: words(body, 20000, 'a reply') } });
      else await call('POST', `${base}/merge_requests/${number(n)}/notes`, { body: { body: words(body, 20000, 'a reply') } });
    },
    threads: async (n) => {
      const out = [];
      for (let page = 1; page <= 5; page++) {
        const found = rows(await call('GET', `${base}/merge_requests/${number(n)}/discussions`, { query: { per_page: 100, page } }));
        for (const d of found) {
          const [first] = rows(d.notes);
          if (first?.resolvable) out.push({ id: String(d.id), commentId: String(first.id), resolved: rows(d.notes).filter((x) => x.resolvable).every((x) => x.resolved === true), path: clean(first.position?.new_path, 300), line: first.position?.new_line || null, author: clean(first.author?.username, 100), body: clean(first.body, 1000) });
        }
        if (found.length < 100) break;
      }
      return out;
    },
    resolveThread: async (n, thread) => {
      if (!thread.threadId) return { resolved: false, note: 'No discussion to resolve.' };
      try {
        await call('PUT', `${base}/merge_requests/${number(n)}/discussions/${encodeURIComponent(thread.threadId)}`, { body: { resolved: true } });
        return { resolved: true };
      } catch (e) {
        if (e.status !== 403) throw e;
        return { resolved: false, note: 'Replied on GitLab; this account may not resolve the thread' };
      }
    },
    mergePull: async (n, sha) => ({ merged: (await call('PUT', `${base}/merge_requests/${number(n)}/merge`, { body: { sha } }))?.state === 'merged' }),
  };
}

// Gitea follows GitHub's shape, except that labels are ids.
function gitea(profile, repo, call) {
  const base = repoPath(repo);
  const shared = github(profile, repo, call);
  const issue = githubIssue(profile);
  const ids = async (wanted) => {
    const all = rows(await call('GET', base + '/labels', { query: { limit: 100 } }));
    return labelList(wanted).map((name) => {
      const found = all.find((l) => l.name === name);
      if (!found) throw fail('no label called ' + clean(name, 60) + ' in this repository');
      return found.id;
    });
  };
  return {
    ...shared,
    issues: async ({ state, label, assignee, q }) => rows(await call('GET', base + '/issues', { query: { state: stateOf(state), labels: label, assigned_by: assignee, q, type: 'issues', limit: 50 } })).map(issue),
    create: async (i) => issue(await call('POST', base + '/issues', { body: { title: words(i.title, 300, 'a title'), body: clean(i.body, 30000), labels: labelList(i.labels).length ? await ids(i.labels) : [], assignees: labelList(i.assignees) } })),
    update: async (n, i) => {
      if (i.labels !== undefined) await call('PUT', `${base}/issues/${number(n)}/labels`, { body: { labels: await ids(i.labels) } });
      return issue(i.state ? await call('PATCH', `${base}/issues/${number(n)}`, { body: { state: i.state === 'closed' ? 'closed' : 'open' } }) : await call('GET', `${base}/issues/${number(n)}`));
    },
    createPull: (p) => shared.createPull({ ...p, title: (p.draft === true ? 'WIP: ' : '') + p.title }),
    checks: async (sha) => rows(await call('GET', `${base}/commits/${sha}/statuses`)).map((c) => ({ name: clean(c.context, 100), state: clean(c.status, 30) })),
    statuses: async () => [],
    reviewComment: async (n, { path: file, line, sha, body }) => {
      const text = words(body, 20000, 'a comment');
      try {
        const review = await call('POST', `${base}/pulls/${number(n)}/reviews`, { body: { commit_id: sha, event: 'COMMENT', body: '', comments: [{ path: file, new_position: line, old_position: 0, body: text }] } });
        const [comment] = rows(await call('GET', `${base}/pulls/${number(n)}/reviews/${number(review.id)}/comments`));
        if (!comment) throw fail('no comment was kept', 404);
        return { inline: true, commentId: String(comment.id), threadId: String(comment.id) };
      } catch (e) {
        if (!unplaced(e)) throw e;
        const comment = await call('POST', `${base}/issues/${number(n)}/comments`, { body: { body: place(file, line) + text } });
        return { inline: false, commentId: String(comment?.id ?? ''), threadId: null };
      }
    },
    // Replies and thread resolution are recent: an older server gets a plain comment, and Bandana keeps the state.
    replyComment: async (n, thread, body) => {
      const text = words(body, 20000, 'a reply');
      try {
        if (!thread.inline) throw fail('not an inline comment', 404);
        await call('POST', `${base}/pulls/${number(n)}/comments/${number(thread.commentId)}/replies`, { body: { body: text } });
      } catch (e) {
        if (!unplaced(e)) throw e;
        await call('POST', `${base}/issues/${number(n)}/comments`, { body: { body: place(thread.path, thread.line) + text } });
      }
    },
    threads: async () => null,
    resolveThread: async (n, thread) => {
      const local = { resolved: false, note: 'This server has no way to resolve a thread, so it is tracked here only' };
      if (!thread.threadId) return local;
      try {
        await call('POST', `${base}/pulls/comments/${number(thread.threadId)}/resolve`);
        return { resolved: true };
      } catch (e) {
        if (!unplaced(e) && e.status !== 403) throw e;
        return local;
      }
    },
    mergePull: async (n, sha) => {
      await call('POST', `${base}/pulls/${number(n)}/merge`, { body: { Do: 'merge', head_commit_id: sha } });
      return { merged: (await call('GET', `${base}/pulls/${number(n)}`))?.merged === true };
    },
  };
}

const ADAPTERS = { github, ghes: github, gitlab, gitea };

// The issue and pull-request calls for one repository, or null for a generic or unknown host.
async function provider(profile, repo) {
  const make = profile && ADAPTERS[profile.type];
  if (!make || !profile.apiBase) return null;
  const auth = await token(profile);
  return { ...make(profile, repo, caller(profile, auth?.token), auth?.token), source: auth?.source ?? null };
}

// ---- the repository's host ----

// Which remote speaks for the project, its host profile and its path there.
async function origin(root) {
  const all = await git.remotes(root);
  const first = all.find((r) => r.name === 'origin') || all[0];
  const parsed = first ? parseRemote(first.fetch) : null;
  const profile = parsed ? hostFor(parsed.host) : null;
  const preferred = profile?.remote && all.find((r) => r.name === profile.remote);
  const remote = preferred || first || null;
  const at = preferred ? parseRemote(preferred.fetch) || parsed : parsed;
  return { remote: remote?.name ?? null, parsed: at, profile: at ? hostFor(at.host) : null };
}

async function providerFor(root) {
  const { remote, parsed, profile } = await origin(root);
  if (!parsed) throw fail('this repository has no remote on a Git host', 409);
  if (!profile) throw fail('add ' + parsed.host + ' under Account & Hosts first', 409, { needsHost: parsed.host });
  const api = await provider(profile, parsed.path);
  if (!api) throw fail('connect an API provider profile for ' + parsed.host + ' to see issues and pull requests', 409, { needsProvider: parsed.host });
  return { api, profile, parsed, remote };
}

// Where the host shows a commit.
const commitUrl = (profile, repo, sha) => (profile && profile.type !== 'generic' ? 'https://' + profile.host + '/' + repo + (profile.type === 'gitlab' ? '/-' : '') + '/commit/' + sha : '');

module.exports = {
  TYPES, apiUrl, authStatus, blockedAddress, ciState, commitUrl, forgetToken, helpers, hostFor, hostLink, list, loginState, origin, parseRemote,
  pinned, provider, providerFor, removeProfile, request, saveProfile, saveToken, setExec, signOutCli, startLogin, token, vault,
};
