# Bandana

Pragmatic Architect mode for Claude Code: design the right fix, then ship it with the smallest clear diff. It also keeps long tool output, repeat searching and whole-file reads out of the context window.

## Use

From a checkout:

```
claude --plugin-dir ./path/to/bandana
```

From the marketplace, once this repository is published:

```
/plugin install bandana --marketplace narc-kany/Bandana
```

For Codex, Cursor, Devin, GitHub Copilot, Grok, Kimi, Kiro, OpenClaw, OpenCode, Qoder and Windsurf, see [Other agent harnesses](docs/harnesses.md).

| Command | What it does |
|---|---|
| `/bandana lite\|full\|ultra\|off` | Light, Guard, Strict or off. Guard is the default. |
| `/bandana-review`, `/bandana-audit`, `/bandana-debt` | Review a diff, audit the project, list deferred shortcuts. |
| `/bandana-task-to-pr` | Take a task or issue to a reviewed pull request. You approve the plan and do the merge. |
| `/bandana-gain` | Figures measured and estimated on your machine. |
| `/bandana-help` | Every command and setting. |

## What runs on its own

- **Output filter:** long shell output is trimmed by kind. The redacted full output is saved for 24 hours and named in the result.
- **Codebase map:** a short list of what exists at session start; `node hooks/bandana-map.js --find <name>` gives line ranges.
- **Guards** (Guard and Strict): ask before destructive commands (including `git push --force` and `git restore .`), refuse credential reads and searches, and answer the first whole read of a large file with line ranges.
- **Knowledge graph:** how files, commands, errors and fixes relate, recorded while you work. See [Knowledge Graph](docs/knowledge-graph.md).
- **Memory, checkpoints, status band and local dashboard.**

## Dashboard: Agents and Invoices

**Agents** records every subagent run, even with Bandana off: task, result, files, tool calls, duration and tokens, with secrets redacted. It also backfills runs from transcripts, suggests reuse when an agent already covered the same files, and keeps dispatch templates. Claude Code sends no tokens or cost in its subagent hooks, so these come from the agent's transcript and read "not recorded" when absent.

- Turn recording off with `BANDANA_AGENT_LOGS=0` or `"agentLogs": false` in Bandana's `config.json`.
- `agentLogKeep` (default 500 runs per project) and `agentReuseHours` (default 24) are set in the same file.

**Invoices** turns recorded sessions into an invoice for a project: your details, the customer's, currency with an exchange rate you type, markup, discount and tax. Print it, save it as PDF, or download HTML, CSV or JSON.

- Amounts are Claude Code's list-price estimates recorded on your machine, not a vendor bill. Sessions without a price are excluded, billed as zero, or priced at your rate.
- Cost is not split per agent or by cache use, because the ledger does not record it.
- Issuer, customers and invoices are stored in `invoices/` under Bandana's config folder, never in your repository. Creating and saving needs the live dashboard, not the saved HTML file.

## Dashboard: Git and issues

Open **Sessions** and switch to the Git view: status, diff, stage, commit, push, pull, branches, stash, conflicts, issues and pull requests for GitHub, GitHub Enterprise, GitLab and Gitea/Forgejo. Other Git hosts get the Git features without issues or pull requests. It needs the live dashboard; the saved HTML file shows cached commits and conflicts only.

- **Projects:** those Bandana already knows. Add others as folder paths in `"gitRoots"` in `config.json`.
- **Sign-in:** an existing `gh` or `glab` login, then Git Credential Manager or your operating system's vault, then SSH for Git itself. Bandana writes no token to its files, and saves one only into an operating system vault.
- **Hosts:** Bandana's own API calls and token handling are limited to github.com, gitlab.com or a host you add under Account & Hosts; fetch and push use your Git remotes and their credentials. TLS is always verified; for a company CA, set `http.sslCAInfo`.
- **Commit and push checks:** `.env` files and private keys are refused. Other text that looks like a secret needs a second confirmation. These are pattern checks, not a guarantee.
- **Git behaviour:** there is no force push, and your own Git hooks run on commit and push.
- **Undo:** a checkpoint is taken before a pull that brings changes, a discard or a conflict resolution. It saves files only, not commits, the index or secret files. To undo a merge, use **Abort**.
- **Conflicts:** resolve them in the panel, or hand them to Claude. The status band's **Resolve N conflicts** button starts a builder for one or two files; for more it puts the prompt in your prompt box, unsent. Run your tests before completing the merge. The button appears after **Resolve with Claude**, then **Stage Handoff for Strip**, and stays until the conflict is resolved, at most 24 hours.
- **Audit:** `git-audit.jsonl` in the config folder records time, host, repository, branch, action, commit or issue number and result.

## Setup and privacy

Needs Node.js. No npm dependencies and no CDN. Data stays on your machine. Outgoing requests are the optional task webhook, sent to the URL you set in the plugin's options, and what you ask of the Git view: fetch, pull, push, sign-in and calls to your Git host.

Not a sandbox: the guards read command text, and redaction removes known secret shapes only.

To uninstall, run `node scripts/uninstall.js` (a dry run), then add `--confirm`. Notes, logs, ledgers and invoices stay unless you also pass `--purge`.

## Documentation

- [Documentation home](docs/README.md): quick start, architecture and a guide for each feature
- [Glossary](docs/GLOSSARY.md): every term, label and file

## License

FSL-1.1-ALv2. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
