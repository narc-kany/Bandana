<div align="center">

<img src="assets/bandana-256.png" width="136" alt="Bandana Logo">

# Bandana

**Pragmatic Architect mode, deterministic context hygiene, passive local Knowledge Graph,<br>and zero-dependency observability workbench for AI coding agents.**

[![License: FSL-1.1-ALv2](https://img.shields.io/badge/license-FSL--1.1--ALv2-5c6b3a?style=flat-square)](./LICENSE)
[![Runtime: Node.js, 0 npm deps, 0 MCP](https://img.shields.io/badge/Node.js-0_npm_deps_·_0_MCP-5c6b3a?style=flat-square)](#privacy-network-and-uninstall)
[![12 agent harnesses](https://img.shields.io/badge/harnesses-12-5c6b3a?style=flat-square)](#12-harnesses)
[![40%+ smaller: 7 of 8 sampled outputs](https://img.shields.io/badge/40%25%2B_smaller-7_of_8_sampled_outputs-a3541a?style=flat-square)](#savings-and-benchmarks)
[![Dashboard: loopback only](https://img.shields.io/badge/dashboard-127.0.0.1_only-5c6b3a?style=flat-square)](#privacy-network-and-uninstall)

[Quick Start](#quick-start) · [Savings & Benchmarks](#savings-and-benchmarks) · [Architecture](#architecture) · [How Features Work](#how-each-feature-works) · [Dashboard](#6-local-dashboard) · [12 Harnesses](#12-harnesses) · [Docs](#documentation)

</div>

Bandana asks your coding agent to design the right fix, then ship it with the smallest clear diff. Around that rule, local hooks trim long output, guard secrets and destructive commands, remember how files, errors and fixes relate, and show what each session used.

```
/plugin install bandana --marketplace narc-kany/Bandana
```

<div align="center"><img src="assets/readme-divider.svg" width="880" alt=""></div>

## Savings and benchmarks

Bandana cuts **40% or more** in two places: long command output, and an audit repeated when nothing changed. Whole sessions save less, and the results depend on the model.

<div align="center">
<img src="assets/readme-metrics.svg" width="880" alt="99.1% smaller lockfile diff output, estimated. 48% fewer tokens for a repeat audit with nothing changed, measured. 27% fewer source lines and 11% fewer output tokens on Opus 5.6, measured over 16 pairs.">
</div>

### Before and with Bandana

| Work | Without | With Bandana | Change | Basis |
|:--|--:|--:|--:|:--|
| Output of 450 passing tests | 4,373 tokens | 65 tokens | **-98.5%** | Estimated |
| Build log | 5,891 tokens | 2,083 tokens | **-64.7%** | Estimated |
| First whole read of a large file | 1,416 tokens | 56 tokens | **-96%** | Estimated |
| Find one function by name | 4,396 tokens | 16 tokens | **-99.6%** | Estimated upper limit |
| Repeat an audit, nothing changed | 90,309 tokens | 47,211 tokens | **-48%** | Measured, 6 pairs |
| Resume a plan after compaction | You explain it again | About 144 tokens | – | Size only |
| Context for a new subagent | Its prompt only | Up to 500 tokens of related files and fixes | – | Budget only |
| Same command failing the same way | Nothing points it out | A warning on the second failure | – | Saving not measured |
| MCP tool schemas added | Depends on the server | 0, there is no MCP server | – | By design |

Estimated figures are characters divided by 4. The function lookup assumes the agent would have read the whole file.

### Whole sessions

| Paired test | Result with Bandana |
|:--|:--|
| **Opus 5.6**, 8 coding tasks, 16 pairs | 27% fewer source lines in both rounds. 11% fewer output tokens on average (20% in one round, 3% in the other) and 11% fewer total tokens. Cost and time were ties (-4%). Both sides passed all 218 hidden checks. |
| **Haiku 5.5**, fresh task, 8 pairs, earlier build | 11.6% more total tokens at the same cost. |
| **Haiku 5.5**, repeated audits, 6 pairs, earlier build | 37.3% more total tokens and 47.8% higher cost. |

<details>
<summary><b>Where the savings stop</b></summary>

<br>

- Bandana adds text of its own: about 2,151 tokens per request in the Haiku test. For a quick question, use `/bandana off`.
- An audit after a one-file edit (Delta) used 86% more tokens than asking again.
- Source diffs are kept whole on purpose, so they save 0%.
- Failed commands are not trimmed. Claude Code itself saves output above about 30,000 characters, before Bandana sees it.
- Session start text is byte-identical between sessions until a file changes, so the provider's prompt cache can reuse it. The effect of this was not measured on its own.

</details>

[Full Benchmarks & Methodology](docs/benchmarks-and-effectiveness.md) · Run `/bandana-gain` for the figures from your own machine.

<div align="center"><img src="assets/readme-divider.svg" width="880" alt=""></div>

## Architecture

Each lifecycle event starts a small Node.js script. No hook calls a model, and there is no MCP server.

```mermaid
flowchart LR
  start["SessionStart"] --> h1["activate + map<br/>rules, code map, graph slice"]
  prompt["UserPromptSubmit"] --> h2["mode-tracker<br/>commands, one fix hint"]
  pre["PreToolUse"] --> h3["guard<br/>ask, refuse, or give line ranges"]
  post["PostToolUse<br/>PostToolUseFailure"] --> h4["shrink, loop, kg-capture<br/>trim, warn, record"]
  sub["SubagentStart<br/>SubagentStop"] --> h5["subagent + agent-logs<br/>context slice, run log"]
  stop["PreCompact<br/>Stop, SessionEnd"] --> h6["precompact, testgate, capture<br/>keep plan, ask for tests, save notes"]

  h1 <--> store
  h2 <--> store
  h4 --> store
  h5 <--> store
  h6 --> store

  store[("Local data<br/>graph and notes: JSONL or SQLite<br/>checkpoints, ledger, agent logs, invoices")]
  store --> server["analytics-server<br/>127.0.0.1, X-Bandana-Token for writes"]
  store --> band["Status band<br/>in Claude Code"]
  server --> board["Browser workbench"]
```

<details>
<summary><b>Every hook and its script</b></summary>

<br>

| Event | Script in `hooks/` | What it does |
|:--|:--|:--|
| `SessionStart` | `bandana-activate.js`, `bandana-map.js` | Adds the rules, persona, code map and notes. The graph adds its part on `startup`, `clear` and `compact`, and nothing on a resume or fork, so the cached prompt stays valid. |
| `UserPromptSubmit` | `bandana-mode-tracker.js` | Handles `/bandana` commands and reminders. |
| `PreToolUse` | `bandana-guard.js` | Checks shell commands, reads and searches. |
| `PostToolUse` | `bandana-shrink.js` | Trims long shell output and saves the redacted full text. |
| `PostToolUse`, `PostToolUseFailure`, `SessionEnd` | `bandana-kg-capture.js` | Records graph nodes and links in the background. |
| `PostToolUseFailure` | `bandana-loop.js` | Warns when a command fails the same way again. |
| `SubagentStart`, `SubagentStop` | `bandana-subagent.js`, `bandana-agent-logs.js` | Gives context to the subagent and logs the run. `bandana-reuse.js` later checks if that run is still valid. |
| `PreCompact` | `bandana-precompact.js` | Names what the summary must keep. |
| `Stop` | `bandana-testgate.js` | Asks once for a test when risky logic has none. |
| `Stop` | `bandana-mem-capture.js`, `bandana-groundhog.js` | Saves notes and looks for wasted work. |

The wiring is in [`hooks/claude-band.json`](hooks/claude-band.json) and [`hooks/claude-codex-hooks.json`](hooks/claude-codex-hooks.json).

</details>

## How each feature works

<table>
<tr>
<td width="50%" valign="top">

#### [Output shrink](#1-output-shrink)

Trims long test, build, JSON and log output by kind. Errors stay. The full text is kept for 24 hours.

</td>
<td width="50%" valign="top">

#### [Knowledge Graph](#2-knowledge-graph)

Records how files, commands, errors and fixes relate while you work, then gives the agent a small ranked slice.

</td>
</tr>
<tr>
<td width="50%" valign="top">

#### [Code map and loop breaker](#3-code-map-and-groundhog)

Answers "where is this function" with a line range, and points out a command that keeps failing.

</td>
<td width="50%" valign="top">

#### [Security guards](#4-security-guards-and-redaction)

Asks before destructive commands, refuses to read secret files, and masks known key shapes in what it saves.

</td>
</tr>
<tr>
<td width="50%" valign="top">

#### [Task to PR, Troopers, personas](#5-task-to-pr-troopers-and-personas)

Takes an issue to a reviewed pull request. You approve the plan and you do the merge.

</td>
<td width="50%" valign="top">

#### [Local Dashboard](#6-local-dashboard)

Shows cost, tokens, sessions, agents, Git, checkpoints and invoices on one local page.

</td>
</tr>
</table>

### 1. Output shrink

```mermaid
flowchart LR
  out["Long shell output"] --> kind{"Which kind?"}
  kind --> tests["Tests: keep failures, count passes"]
  kind --> logs["Logs: fold repeats, keep errors"]
  kind --> json["JSON: keep keys and both ends"]
  kind --> lock["Lockfile diff: short summary"]
  tests & logs & json & lock --> ctx["Agent reads the short text"]
  out --> file[("Redacted full log, 24 hours")]
  ctx -. "names the file" .-> file
```

`bandana-shrink.js` uses fixed rules. In Guard mode it starts at 12,000 characters, keeps the first and last 60 lines, and keeps up to 40 error blocks. Light trims later and Strict trims earlier. The saved log is redacted; the trimmed text the agent reads is not.

[Output shrink guide](docs/output-shrink.md)

### 2. Knowledge Graph

```mermaid
flowchart LR
  work["Edits, reads,<br/>commands, failures"] --> cap["kg-capture<br/>redact, no model"]
  cap --> graphdb[("Typed graph<br/>JSONL or SQLite")]
  graphdb --> bm["BM25<br/>text match"] --> ppr["Personalized PageRank<br/>with time decay"] --> pack["Pack into<br/>a token budget"]
  pack --> a["New session: 350"]
  pack --> b["After compaction: 750"]
  pack --> c["Subagent start: 500"]
```

- **Nodes:** `file`, `symbol`, `command`, `error`, `fix`, `decision`, `checkpoint`, `session` and `recap_step`. It needs no ReCAP plan.
- **Fixes:** when a failed command passes later, the error is linked to the files edited in between.
- **Ranking:** a link loses half its weight every 14 days. For fixes and rejected decisions it is 45 days. Imports do not decay.
- **Progressive disclosure:** facts for the best nodes come first, then a list of ids the agent can open.
- **Speed:** loading a graph of 5,000 nodes and making a slice took a median of 60 ms.

The tests check capture, ranking and redaction. Whether the agent solves tasks better with the graph was not measured.

[Knowledge Graph guide](docs/knowledge-graph.md) · [Memory and ReCAP plans](docs/memory-and-recap.md)

### 3. Code map and Groundhog

`bandana-map.js` lists functions, classes, exports, scripts and test files at session start. Later lookups return only a location:

```
node hooks/bandana-map.js --find <name>    # file and line range
node hooks/bandana-map.js --file <path>    # outline of one file
```

`bandana-loop.js` tells the agent inside the turn when the same command fails the same way a second time. `bandana-groundhog.js` looks after each turn for retry loops, rework and duplicate reads. `/bandana groundhog guardrails` drafts rules from them, and you choose whether to save the rules.

[Repo map and Groundhog guide](docs/repo-map-and-groundhog.md)

### 4. Security guards and redaction

| Mode | Command | Guards | Use it for |
|:--|:--|:--|:--|
| **Light** | <kbd>/bandana lite</kbd> | Off | The code as asked, with a cheaper option named |
| **Guard** (default) | <kbd>/bandana full</kbd> | On | Daily work |
| **Strict** | <kbd>/bandana ultra</kbd> | On | Questioning the scope before code is written |
| **Off** | <kbd>/bandana off</kbd> | Off | Plain agent behaviour |

- **Destructive commands** such as `rm -rf`, `git reset --hard`, `git push --force` and `git restore .` need your answer first.
- **Secret files** such as `.env` and private keys are refused. The list is in `bandana-secret-files.js`.
- **Large files** get line ranges on the first whole read. The second try passes.
- **Test gate:** risky logic without a passing test sends the agent back once.
- **Redaction:** `bandana-redact.js` masks known key shapes in logs, notes, the graph and the Dashboard.

> [!IMPORTANT]
> This is a guardrail, not an operating system sandbox. The guards read command text, and scripts such as `node -e` or `python -c` get past them. Use a container or virtual machine for untrusted code.

[Security guards guide](docs/security-guards.md) · [Guard modes guide](docs/guard-modes.md)

### 5. Task to PR, Troopers and personas

```mermaid
flowchart LR
  task["Task or issue"] --> plan["Plan"] --> go{"You say go"}
  go --> build["Worktree:<br/>code, tests, PR"] --> gate["Tests and<br/>secret scan"] --> review["Fresh<br/>trooper-reviewer"]
  review -- "findings" --> judge["Fix, or reject<br/>with a reason"]
  judge --> gate
  judge -. "Rejected Findings Ledger" .-> review
  review -- "no findings" --> merge{"You merge"}
```

- **Limits:** the loop stops for you after 6 review rounds or $2 of subagent cost, or when a finding needs a person. These are the defaults.
- **Rejected Findings Ledger:** each new reviewer gets the settled points and the reasons, so it does not raise them again.

| Trooper | Job | Can edit |
|:--|:--|:--|
| `trooper-scout` | Finds code and ranks audit results | No |
| `trooper-builder` | Makes one small change in one or two files | Yes |
| `trooper-reviewer` | Reviews a diff and reports problems | No |

**Personas** change how replies read, not what gets built: `barbarian` (short), `ste100` (plain, active sentences), `jev` (verdicts and choices) and `senator` (questions first). A persona adds 563 to 1,108 tokens per request. In the tests some levels did not hold their style, `senator` among them, so read the [results by level](docs/personas.md) before you pick one.

[Task to PR guide](docs/task-to-pr.md) · [Troopers and Tools guide](docs/troopers-and-tools.md) · [Reuse engine guide](docs/reuse-engine.md)

### 6. Local Dashboard

`bandana-analytics-server.js` serves the page on `127.0.0.1` with a random port and stops after 20 idle minutes. The page loads nothing from the internet. Open it with `Dashboard` in the status band, or with `node hooks/bandana-analytics-server.js`.

| Tab | What you find there |
|:--|:--|
| **Overview** | Spend, token efficiency, prompt cache, sessions, guard and graph cards |
| **Performance**, **Analytics** | Speed, activity, cost and token charts, each chart with an insight |
| **Projects**, **Memory** | All sessions by project, and saved notes and plans |
| **Sessions** | Task log, [checkpoints and rollback](docs/checkpoints-and-rollback.md), [Git and issues](docs/git-and-hosts.md), PR Pipeline |
| **Agents** | [Subagent runs](docs/agents-workbench.md), reuse cache and prompt templates |
| **Knowledge Graph** | Pick a project, then explore its files, errors and fixes |
| **Invoices** | [Invoices](docs/invoices.md) from recorded sessions |

The sidebar is a rail of icons that opens when you point at it. **Live mode** can save, commit and roll back. **Saved HTML** opens from `file://` without a server and is read-only.

[Dashboard guide](docs/dashboard-and-analytics.md)

<div align="center"><img src="assets/readme-divider.svg" width="880" alt=""></div>

## Quick Start

You need Node.js. The Dashboard needs version 22.18 or newer.

**1. Install in Claude Code**

```
/plugin install bandana --marketplace narc-kany/Bandana
```

Or load a local checkout:

```
claude --plugin-dir ./path/to/bandana
```

**2. Work as usual.** Guard mode is on from the first prompt. Type `/bandana-help` to see every command and setting.

### Commands

| Command | What it does |
|:--|:--|
| <kbd>/bandana</kbd> `lite` `full` `ultra` `off` | Sets the mode: Light, Guard, Strict or off |
| <kbd>/bandana-review</kbd> | Reviews a diff, branch or pull request |
| <kbd>/bandana-audit</kbd> | Audits the whole project |
| <kbd>/bandana-debt</kbd> | Lists deferred shortcuts |
| <kbd>/bandana-task-to-pr</kbd> | Takes a task or issue to a reviewed pull request |
| <kbd>/bandana-gain</kbd> | Shows figures measured and estimated on your machine |
| <kbd>/bandana-mem</kbd> | Reads and edits notes, plans and the graph |
| <kbd>/bandana-persona</kbd> | Lists, previews and switches personas |
| <kbd>/bandana-help</kbd> | Lists every command and setting |

### 12 harnesses

<table>
<tr>
<td align="center" width="25%"><b>Claude Code</b><br>all features</td>
<td align="center" width="25%"><b>Codex</b></td>
<td align="center" width="25%"><b>Cursor</b></td>
<td align="center" width="25%"><b>Devin</b></td>
</tr>
<tr>
<td align="center"><b>GitHub Copilot</b></td>
<td align="center"><b>Grok</b></td>
<td align="center"><b>Kimi</b></td>
<td align="center"><b>Kiro</b></td>
</tr>
<tr>
<td align="center"><b>OpenClaw</b></td>
<td align="center"><b>OpenCode</b></td>
<td align="center"><b>Qoder</b></td>
<td align="center"><b>Windsurf</b></td>
</tr>
</table>

Rules and guards reach every harness. Output shrink works in some of them, and the status band needs Claude Code. The other 11 were tested with simulated payloads, not in the live programs. [Install steps and support by harness](docs/harnesses.md)

## Operational details

<details>
<summary><b>Dashboard: agents and invoices</b></summary>

<br>

**Agents** records every subagent run, even with Bandana off: task, result, files, tool calls, duration and tokens, with secrets redacted. It also backfills runs from transcripts, suggests reuse when an agent already covered the same files, and keeps dispatch templates. Claude Code sends no tokens or cost in its subagent hooks, so these come from the agent's transcript and read "not recorded" when absent.

- Turn recording off with `BANDANA_AGENT_LOGS=0` or `"agentLogs": false` in Bandana's `config.json`.
- `agentLogKeep` (default 500 runs per project) and `agentReuseHours` (default 24) are set in the same file.

**Invoices** turns recorded sessions into an invoice for a project: your details, the customer's, currency with an exchange rate you type, markup, discount and tax. Print it, save it as PDF, or download HTML, CSV or JSON.

- Amounts are Claude Code's list-price estimates recorded on your machine, not a vendor bill. Sessions without a price are excluded, billed as zero, or priced at your rate.
- Cost is not split per agent or by cache use, because the ledger does not record it.
- Issuer, customers and invoices are stored in `invoices/` under Bandana's config folder, never in your repository. Creating and saving needs the live Dashboard, not the saved HTML file.

</details>

<details>
<summary><b>Dashboard: Git, issues and conflicts</b></summary>

<br>

Open **Sessions** and switch to the Git view: status, diff, stage, commit, push, pull, branches, stash, conflicts, issues and pull requests for GitHub, GitHub Enterprise, GitLab and Gitea/Forgejo. Other Git hosts get the Git features without issues or pull requests. It needs the live Dashboard; the saved HTML file shows cached commits and conflicts only.

- **Projects:** those Bandana already knows. Add others as folder paths in `"gitRoots"` in `config.json`.
- **Sign-in:** an existing `gh` or `glab` login, then Git Credential Manager or your operating system's vault, then SSH for Git itself. Bandana writes no token to its files, and saves one only into an operating system vault.
- **Hosts:** Bandana's own API calls and token handling are limited to github.com, gitlab.com or a host you add under Account & Hosts. Fetch and push use your Git remotes and their credentials. TLS is always verified; for a company CA, set `http.sslCAInfo`.
- **Commit and push checks:** `.env` files and private keys are refused. Other text that looks like a secret needs a second confirmation. These are pattern checks, not a guarantee.
- **Git behaviour:** there is no force push, and your own Git hooks run on commit and push.
- **Undo:** a checkpoint is taken before a pull that brings changes, a discard or a conflict resolution. It saves files only, not commits, the index or secret files. To undo a merge, use **Abort**.
- **Conflicts:** resolve them in the panel, or hand them to Claude. Press **Resolve with Claude**, then **Stage Handoff for Strip**. The status band then shows **Resolve N conflicts** until the conflict is resolved, for at most 24 hours. The button starts a builder for one or two files. For more, it puts the prompt in your prompt box, unsent. Run your tests before completing the merge.
- **Audit:** `git-audit.jsonl` in the config folder records time, host, repository, branch, action, commit or issue number and result.

</details>

### Privacy, network and uninstall

Data stays on your machine. There are no npm dependencies, no CDN and no telemetry.

<details>
<summary><b>Outgoing requests and clean uninstall</b></summary>

<br>

Bandana itself sends only two kinds of request:

- **The optional task webhook**, to the URL you set in the plugin's options. It is empty by default.
- **What you ask of the Git view and Task to PR:** fetch, pull, push, sign-in and calls to your Git host.

Your coding agent still talks to its own model provider.

To uninstall, start with a dry run:

```
node scripts/uninstall.js              # shows what would be removed
node scripts/uninstall.js --confirm    # removes it
```

Notes, logs, ledgers and invoices stay unless you also pass `--purge`.

</details>

<div align="center"><img src="assets/readme-divider.svg" width="880" alt=""></div>

## Documentation

- [Documentation home](docs/README.md): quick start, architecture and a guide for each feature
- [Glossary](docs/GLOSSARY.md): every term, label and file
- [Benchmarks and effectiveness](docs/benchmarks-and-effectiveness.md): all measurements and the method
- [Knowledge Graph](docs/knowledge-graph.md): capture, ranking and commands
- [Other agent harnesses](docs/harnesses.md): install and support by harness

## License

**FSL-1.1-ALv2** (Functional Source License 1.1, Apache 2.0 future license). Copyright 2026 **Sivanesh S** ([narc-kany](https://github.com/narc-kany)).

You may use, change and share Bandana for any purpose other than a competing commercial product or service. Each version also becomes available under Apache 2.0 two years after its release. Copies and forks keep the license and notice files and credit the author. This is a summary; the terms are in [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
