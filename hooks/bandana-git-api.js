// bandana — the /api/git/* routes of the board server. The server has already checked the Host header; here every
// request, reads included, needs the page's token. A project is named by its hash: no path comes from the page
// or goes to it.

const fs = require('node:fs');
const path = require('node:path');

const git = require('./bandana-git');
const hosts = require('./bandana-git-hosts');
const pipeline = require('./bandana-pr-pipeline');
const checkpoints = require('./bandana-checkpoints');
const history = require('./bandana-sessions');
const { getConfigDir } = require('./bandana-config');
const { memoryState } = require('./bandana-mem');
const { redact } = require('./bandana-redact');

// Issue, pull request and commit texts are longer than the board's usual bodies.
const LIMIT = 128 * 1024;
const PROJECT = /^[0-9a-f]{16}$/;
const HOSTNAME = /^[a-z0-9][a-z0-9.-]{0,252}$/i;
const ISSUE = /^\d{1,9}$/;

const { fail } = git;
const { origin, providerFor } = hosts;

// ---- projects ----

const known = new Map(); // folder -> { root, hash } | null
function projectOfFolder(dir) {
  if (!known.has(dir)) {
    let found = null;
    try {
      const project = checkpoints.projectOf(dir);
      if (project.backend === 'git-tree') found = { root: project.root, hash: project.hash };
    } catch (e) { /* gone, or a folder that is never a project */ }
    known.set(dir, found);
  }
  return known.get(dir);
}

function configuredRoots() {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(getConfigDir(), 'config.json'), 'utf8')).gitRoots;
    return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && path.isAbsolute(v)) : [];
  } catch (e) { return []; }
}

const view = (p) => ({ id: p.hash, name: redact(path.basename(p.root)).slice(0, 80) });

// The repository with this hash among the folders Bandana already knows, or null.
function rootOfProject(hash) {
  const folders = [...configuredRoots(), ...history.roots().map((r) => r.root), ...[pipeline.onShow()?.root].filter(Boolean)];
  for (const dir of folders) {
    const found = projectOfFolder(dir);
    if (found?.hash === hash && fs.existsSync(found.root)) return found.root;
  }
  return null;
}

function projects(sessionId) {
  const own = sessionId && history.rootOf(sessionId);
  const session = own ? projectOfFolder(own) : null;
  const listed = new Map();
  for (const dir of configuredRoots()) {
    const found = projectOfFolder(dir);
    if (found) listed.set(found.hash, view(found));
  }
  if (session) listed.set(session.hash, view(session));
  return { current: session?.hash ?? null, pipeline: pipeline.onShow()?.hash ?? null, projects: [...listed.values()] };
}

// The session a checkpoint is filed under: the one asked for if it is this project's, else the project's latest.
function sessionFor(hash, asked) {
  if (asked && checkpoints.ID.test(String(asked))) {
    const root = history.rootOf(asked);
    if (root && projectOfFolder(root)?.hash === hash) return asked;
  }
  return history.roots().filter((r) => projectOfFolder(r.root)?.hash === hash).sort((a, b) => b.seen - a.seen)[0]?.session ?? null;
}

// ---- the repository's host ----

async function overview(root) {
  const info = await git.status(root);
  // Recorded as soon as it is seen, so the session list can say so.
  if (info.conflicted.length) await git.current(root);
  const { remote, parsed, profile } = await origin(root);
  git.remember(root).catch(() => {});
  return {
    ...info,
    host: parsed ? {
      host: parsed.host, repo: parsed.path, protocol: parsed.protocol, remote, known: Boolean(profile),
      type: profile?.type ?? null, defaultBranch: profile?.defaultBranch ?? 'main',
      link: profile && profile.type !== 'generic' ? 'https://' + parsed.host + '/' + parsed.path : '',
    } : null,
  };
}

// ---- the prompt for an issue ----

const { slug } = pipeline;

function issuePrompt(issue, repo) {
  const said = [issue.title, issue.body, ...(issue.comments || []).map((c) => c.author + ': ' + c.body)].join('\n\n').slice(0, 20000);
  const goal = memoryState().on
    ? `Plan first: record the goal with \`/bandana mem plan "Issue #${issue.number}" --steps "step one|step two"\`, then`
    : 'Plan the steps first, then';
  return {
    branch: 'issue-' + issue.number + (slug(issue.title) ? '-' + slug(issue.title) : ''),
    prompt: [
      `Work on issue #${issue.number} of ${repo}.`,
      `${goal} make the smallest change that solves it and run the covering tests.`,
      'Do not commit or push.',
      git.UNTRUSTED,
      git.fence('ISSUE', said),
    ].join('\n\n'),
  };
}

// ---- routes ----

// action name -> run(context). Each is one operation on the repository, one at a time per project.
const WRITES = {
  stage: ({ root, input }) => (input.all === true ? git.stageAll(root) : git.stage(root, input.paths)),
  unstage: ({ root, input }) => git.unstage(root, input.paths),
  discard: ({ root, input, checkpoint }) => git.discard(root, input.path, { confirm: input.confirm, checkpoint }),
  commit: ({ root, input }) => git.commit(root, input),
  push: async ({ root, input }) => git.push(root, input, { defaultBranch: (await origin(root)).profile?.defaultBranch }),
  fetch: ({ root, input }) => git.fetchRemote(root, input.remote),
  pull: ({ root, input, checkpoint }) => git.pull(root, { remote: input.remote, mode: input.mode, checkpoint }),
  'branch/switch': ({ root, input }) => git.switchBranch(root, input.name),
  'branch/create': ({ root, input }) => git.switchBranch(root, input.name, true),
  stash: ({ root }) => git.stash(root),
  'stash/pop': ({ root, checkpoint }) => git.popStash(root, { checkpoint }),
  'conflicts/abort': ({ root, input, checkpoint }) => git.abort(root, { confirm: input.confirm, checkpoint }),
};
const CONFLICT_WRITES = {
  accept: ({ root, id, input, checkpoint }) => git.accept(root, id, input.path, input.side, { checkpoint }),
  stage: ({ root, id, checkpoint }) => git.stageResolved(root, id, { checkpoint }),
  verify: ({ root, id }) => git.verify(root, id),
  complete: ({ root, id, input }) => git.complete(root, id, { override: input.override }),
  handoff: ({ root, id, input }) => git.handoff(root, id, { stage: input.stage === true }),
};

async function record(root, action, result, extra = {}) {
  try {
    const { parsed } = await origin(root);
    git.audit({ host: parsed?.host, repo: parsed?.path ?? path.basename(root), branch: result?.branch, action, sha: result?.sha || result?.pushed || result?.after, ...extra });
  } catch (e) { /* the action stands without its record */ }
}

const stateOf = (query) => ({ state: query.get('state') || 'open', label: (query.get('label') || '').slice(0, 100), assignee: (query.get('assignee') || '').slice(0, 100), q: (query.get('q') || '').slice(0, 200) });

// ---- hosts and sign-in: not tied to a repository ----

function hostRoutes(method, parts, input) {
  const [, id] = parts;
  if (method === 'GET' && id === undefined) return { hosts: hosts.list(), types: hosts.TYPES };
  if (id !== undefined && !HOSTNAME.test(id)) throw fail('not a host name');
  if (method === 'POST' && id === undefined) return { host: hosts.saveProfile(input) };
  if (method === 'PATCH' && id !== undefined) return { host: hosts.saveProfile(input, id) };
  if (method === 'DELETE' && id !== undefined) {
    if (!hosts.removeProfile(id)) throw fail('no such host', 404);
    return {};
  }
  throw fail('not allowed', 405);
}

async function authRoutes(method, action, query, input) {
  const name = String(method === 'GET' ? query.get('host') ?? '' : input.host ?? '');
  const profile = hosts.hostFor(name);
  if (!profile) throw fail('add this host under Account & Hosts first', 404);
  if (action === 'status' && method === 'GET') {
    const root = PROJECT.test(query.get('project') || '') ? rootOfProject(query.get('project')) : null;
    const remote = root ? (await origin(root)).parsed : null;
    const here = remote?.host === profile.host ? remote : null;
    const status = await hosts.authStatus(profile, here);
    let account = null;
    let sso = null;
    if (!profile.disconnected && profile.type !== 'generic' && (status.cli?.signedIn || status.vault.stored)) {
      try {
        // Asked of the repository when there is one: an SSO organisation refuses there, not at /user.
        const api = await hosts.provider(profile, here?.path ?? '-/-');
        account = await api.account();
        if (here) await api.pulls({ state: 'open' });
      } catch (e) {
        sso = e.extra?.sso ?? null;
        status.error = e.status ? redact(e.message).slice(0, 200) : 'the host could not be asked';
      }
    }
    return { ...status, account, sso, login: hosts.loginState(profile.host) };
  }
  if (method !== 'POST') throw fail('not allowed', 405);
  if (action === 'connect') {
    if (profile.disconnected) hosts.saveProfile({ disconnected: false }, profile.host);
    const now = hosts.hostFor(profile.host);
    if (input.token !== undefined) {
      await hosts.saveToken(now, input.username, input.token);
      git.audit({ host: now.host, action: 'auth-connect', status: 'token saved to the OS vault' });
      return { saved: true };
    }
    if (input.browser !== true) return { connected: true };
    git.audit({ host: now.host, action: 'auth-connect', status: 'browser sign-in' });
    const started = hosts.startLogin(now);
    return { ...started, pending: started.started };
  }
  if (action === 'disconnect') {
    if (input.confirm !== true) throw fail('confirm must be true');
    const out = {};
    // Signing gh out or deleting the stored credential touches other programs, so each is asked for by name.
    if (input.signOutCli === true) Object.assign(out, await hosts.signOutCli(profile));
    if (input.forget === true) Object.assign(out, await hosts.forgetToken(profile));
    hosts.saveProfile({ disconnected: true }, profile.host);
    git.audit({ host: profile.host, action: 'auth-disconnect' });
    return { ...out, disconnected: true };
  }
  throw fail('not found', 404);
}

// ---- one repository ----

async function readRoutes(root, parts, query) {
  const [head, id] = parts;
  if (head === 'status' && id === undefined) return overview(root);
  if (head === 'diff' && id === undefined) return git.diff(root, query.get('path') || '', query.get('staged') === '1');
  if (head === 'branches' && id === undefined) return git.branches(root);
  if (head === 'log' && id === undefined) {
    const { profile, parsed } = await origin(root);
    const commits = await git.log(root);
    return { commits: commits.map((c) => ({ ...c, url: parsed && profile ? hosts.commitUrl(profile, parsed.path, c.sha) : '' })) };
  }
  if (head === 'commit' && id !== undefined) return git.show(root, id);
  if (head === 'push' && id === 'preview') {
    const { profile } = await origin(root);
    return git.pushPreview(root, { remote: query.get('remote') || undefined, branch: query.get('branch') || undefined }, { defaultBranch: profile?.defaultBranch });
  }
  if (head === 'conflicts' && id === undefined) {
    const now = git.publicSnapshot(await git.current(root));
    return { current: now || null, recent: git.snapshots(git.projectHash(root)).slice(0, 10).map((s) => ({ id: s.id, at: s.createdAt, operation: s.operation, status: s.status, files: s.files.length })) };
  }
  if (head === 'conflicts') {
    const found = git.snapshots(git.projectHash(root)).find((s) => s.id === id);
    if (!found) throw fail('no such conflict', 404);
    return { conflict: git.publicSnapshot(found) };
  }
  if (head === 'issues' && id === undefined) return { issues: await (await providerFor(root)).api.issues(stateOf(query)) };
  if (head === 'issues') {
    if (!ISSUE.test(id)) throw fail('not an issue number');
    return { issue: await (await providerFor(root)).api.issue(id) };
  }
  if (head === 'labels' && id === undefined) return { labels: await (await providerFor(root)).api.labels() };
  if (head === 'pulls' && id === undefined) return { pulls: await (await providerFor(root)).api.pulls(stateOf(query)) };
  if (head === 'checks' && id !== undefined) {
    if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(id)) throw fail('not a commit id');
    return { checks: await (await providerFor(root)).api.checks(id) };
  }
  throw fail('not found', 404);
}

// Issues and pull requests: written on the host, not in the repository.
async function hostWrites(root, method, parts, input) {
  const [head, id, sub] = parts;
  if (head === 'issues' && method === 'POST' && id === undefined) {
    const { api } = await providerFor(root);
    const issue = await api.create(input);
    await record(root, 'issue-create', null, { issue: issue.number });
    return { issue };
  }
  if (head === 'issues' && id !== undefined && ISSUE.test(id)) {
    if (method === 'PATCH' && sub === undefined) {
      if (input.state !== undefined && !['open', 'closed'].includes(input.state)) throw fail('state is open or closed');
      if (input.state !== undefined && input.confirm !== true) throw fail('confirm must be true to close or reopen an issue');
      const { api } = await providerFor(root);
      if (typeof input.comment === 'string' && input.comment.trim()) await api.comment(id, input.comment);
      const issue = await api.update(id, input);
      await record(root, input.state ? 'issue-' + input.state : 'issue-labels', null, { issue: id });
      return { issue };
    }
    if (method === 'POST' && sub === 'comments') {
      await (await providerFor(root)).api.comment(id, input.body);
      await record(root, 'issue-comment', null, { issue: id });
      return {};
    }
    if (method === 'POST' && sub === 'prompt') {
      const { api, parsed } = await providerFor(root);
      return issuePrompt(await api.issue(id), parsed.path);
    }
  }
  if (head === 'pulls' && method === 'POST' && id === undefined) {
    const { api, profile } = await providerFor(root);
    const from = await git.branchName(root, input.head || (await git.branches(root)).current || '');
    const into = await git.branchName(root, input.base || profile.defaultBranch);
    const pull = await api.createPull({
      title: input.title, draft: input.draft === true, head: from, base: into,
      body: [input.body, input.issue && ISSUE.test(String(input.issue)) ? 'Fixes #' + input.issue : ''].filter(Boolean).join('\n\n'),
    });
    await record(root, 'pull-create', { branch: from }, { issue: pull.number });
    return { pull };
  }
  throw fail('not found', 404);
}

// The result, or null when the route is not one that works on the repository.
async function repositoryWrites(root, hash, parts, input) {
  const [head, id, sub] = parts;
  const checkpoint = (kind, label) => git.takeCheckpoint(root, sessionFor(hash, input.session), kind, label);
  const name = id === undefined ? head : head + '/' + id;
  let run = null;
  let action = name;
  if (sub === undefined && Object.hasOwn(WRITES, name)) run = () => WRITES[name]({ root, input, checkpoint });
  else if (head === 'conflicts' && id !== undefined && Object.hasOwn(CONFLICT_WRITES, String(sub))) {
    run = () => CONFLICT_WRITES[sub]({ root, id, input, checkpoint });
    action = 'conflicts/' + sub;
  }
  if (!run) return null;
  return git.exclusive(hash, async () => {
    try {
      const result = await run();
      await record(root, action, result, { status: result?.conflict ? 'conflict' : 'ok' });
      return result;
    } catch (e) {
      await record(root, action, null, { status: 'refused ' + (e.status || 500) });
      throw e;
    }
  });
}

// ---- Task-to-PR pipelines ----

// Each takes only the fields named here. A plan and its test command come from the command line alone.
const PIPELINE = {
  approve: (root, id, i) => {
    if (i.confirm !== true) throw fail('confirm must be true');
    return pipeline.approve(root, id, { planHash: i.planHash, via: 'dashboard' });
  },
  'override-finding': (root, id, i) => pipeline.overrideFinding(root, id, { finding: i.finding, action: i.action, note: i.note }),
  'pre-gate': (root, id, i) => pipeline.preGate(root, id, { override: i.override }),
  resume: (root, id, i) => pipeline.resume(root, id, { maxRounds: i.maxRounds, maxBudgetUsd: i.maxBudgetUsd, maxTokens: i.maxTokens }),
  'sync-pr': (root, id) => pipeline.sync(root, id),
  merge: (root, id, i) => pipeline.merge(root, id, { confirm: i.confirm }),
  'cleanup-worktree': (root, id, i) => pipeline.cleanupWorktree(root, id, { confirm: i.confirm }),
  abort: (root, id, i) => pipeline.abort(root, id, { confirm: i.confirm }),
};

async function pipelineRoutes(method, parts, query, input) {
  const [, id, action] = parts;
  if (!['GET', 'POST'].includes(method)) throw fail('not allowed', 405);
  if (id === undefined) {
    const hash = String((method === 'GET' ? query.get('project') : input.project) ?? '');
    if (!PROJECT.test(hash)) throw fail('name the project');
    const root = rootOfProject(hash);
    if (!root) throw fail('not a project Bandana knows: add its folder to "gitRoots" in config.json', 404);
    if (method === 'GET') return pipeline.list(root, query.get('page'));
    const { task, issue, title, base, maxRounds, maxBudgetUsd, maxTokens, severityFloor } = input;
    const made = await pipeline.create(root, { task, issue, title, base, maxRounds, maxBudgetUsd, maxTokens, severityFloor });
    return { pipeline: await pipeline.detail(root, made.id) };
  }
  // The pipeline's own record says where its repository is; the page names no folder.
  const hash = pipeline.ID.test(id) ? pipeline.hashOf(id) : null;
  if (!hash) throw fail('no such pipeline', 404);
  const p = pipeline.load(hash, id);
  if (!fs.existsSync(p.root) || git.projectHash(p.root) !== hash) throw fail('the repository of this pipeline is gone', 404);
  try {
    if (method === 'GET' && action === undefined) return { pipeline: await pipeline.detail(p.root, id) };
    if (method !== 'POST' || !Object.hasOwn(PIPELINE, String(action))) throw fail('not found', 404);
    await PIPELINE[action](p.root, id, input);
    return { pipeline: await pipeline.detail(p.root, id) };
  } catch (e) {
    e.message = pipeline.scrub(p, e.message);
    throw e;
  }
}

// ---- the entry ----

async function handle(req, res, route, query, { port, trusted, body, sendJson }) {
  const reply = (status, value) => sendJson(res, status, value);
  if (!trusted(req, port)) return reply(403, { ok: false, error: 'forbidden' });
  try {
    const parts = route.split('/').slice(3);
    const [head, second] = parts;
    const method = req.method;
    if (!head || parts.length > 3 || !['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) throw fail('not found', 404);
    let input = {};
    if (method === 'POST' || method === 'PATCH') {
      input = await body(req, LIMIT);
      if (!input || Array.isArray(input)) throw fail('a JSON body of at most 128 KB is needed');
    }
    if (head === 'hosts') return reply(200, { ok: true, ...hostRoutes(method, parts, input) });
    if (head === 'auth') {
      const result = await authRoutes(method, second, query, input);
      return reply(result.pending ? 202 : 200, { ok: true, ...result });
    }
    // Long steps hold their own claim, so they do not keep the project's other buttons waiting.
    if (head === 'pipelines') return reply(200, { ok: true, ...await pipelineRoutes(method, parts, query, input) });
    if (head === 'projects' && method === 'GET') {
      const session = query.get('session') || '';
      return reply(200, { ok: true, ...projects(checkpoints.ID.test(session) ? session : null) });
    }
    const hash = String(method === 'GET' ? query.get('project') ?? '' : input.project ?? '');
    if (!PROJECT.test(hash)) throw fail('name the project');
    const root = rootOfProject(hash);
    if (!root) throw fail('not a project Bandana knows: add its folder to "gitRoots" in config.json', 404);
    if (method === 'GET') return reply(200, { ok: true, ...await readRoutes(root, parts, query) });
    const done = method === 'POST' ? await repositoryWrites(root, hash, parts, input) : null;
    // "ok" comes last: verify answers with its own.
    if (done) return reply(200, { ...done, ...('ok' in done ? { passed: done.ok } : {}), ok: true });
    return reply(200, { ok: true, ...await hostWrites(root, method, parts, input) });
  } catch (e) {
    // Only messages meant for the person carry a status; anything else may name a path.
    const message = e.status ? redact(String(e.message)) : 'that did not work';
    return reply(e.status || 500, { ok: false, error: message, ...(e.status ? e.extra : {}) });
  }
}

module.exports = { LIMIT, handle, issuePrompt, rootOfProject };
