<div align="center">

<img src="assets/bandana-256.png" width="136" alt="Bandana Logo">

# Bandana

**Pragmatic Architect mode, deterministic context hygiene, passive local Knowledge Graph,<br>and zero-dependency observability workbench for AI coding agents.**

[![License: FSL-1.1-ALv2](https://img.shields.io/badge/license-FSL--1.1--ALv2-5c6b3a?style=flat-square)](./LICENSE)
[![Runtime: Node.js, 0 npm deps, 0 MCP](https://img.shields.io/badge/Node.js-0_npm_deps_·_0_MCP-5c6b3a?style=flat-square)](#privacy-network-and-uninstall)
[![12 agent harnesses](https://img.shields.io/badge/harnesses-12-5c6b3a?style=flat-square)](#12-harnesses)
[![40%+ smaller: 7 of 8 sampled outputs](https://img.shields.io/badge/40%25%2B_smaller-7_of_8_sampled_outputs-a3541a?style=flat-square)](#benchmarks)
[![Dashboard: loopback only](https://img.shields.io/badge/dashboard-127.0.0.1_only-5c6b3a?style=flat-square)](#privacy-network-and-uninstall)

[Quick Start](#quick-start) · [Benchmarks](#benchmarks) · [Modes](#modes) · [Personas](#personas) · [Local Portal](#local-portal) · [Graph, Memory & ReCAP](#graph-memory-and-recap) · [Architecture](#architecture) · [12 Harnesses](#12-harnesses) · [Docs](#documentation)

</div>

Bandana asks your coding agent to design the right fix, then ship it with the smallest clear diff. Around that rule, local hooks trim long output, guard secrets and destructive commands, remember how files, errors and fixes relate, and show what each session used.

```
/plugin install bandana --marketplace narc-kany/Bandana
```

<div align="center"><img src="assets/readme-divider.svg" width="880" alt=""></div>

## Benchmarks

Bandana cuts **40% or more** in two places: long shell, test and build output, and an audit repeated when nothing changed. On full coding tasks it wrote **27% fewer source lines, with 218 of 218 hidden checks passing**, the same checks the runs without it passed.

<div align="center">
<img src="assets/readme-metrics.svg" width="880" alt="98.5% smaller output for 450 passing tests, estimated. 48% fewer tokens for a repeat audit with nothing changed, measured on an earlier build. 27% fewer source lines with 218 of 218 hidden checks passed, and 11% fewer output tokens, on Opus 5.6, measured over 16 pairs.">
</div>

### Before and with Bandana

| Work | Without | With Bandana | Change | Basis |
|:--|--:|--:|--:|:--|
| Output of 450 passing tests | 4,373 tokens | 65 tokens | **-98.5%** | Estimated |
| Build log | 5,891 tokens | 2,083 tokens | **-64.7%** | Estimated |
| First whole read of a large file | 1,416 tokens | 56 tokens | **-96%** | Estimated |
| Find one function by name | 4,396 tokens | 16 tokens | **-99.6%** | Estimated upper limit |
| Repeat an audit, nothing changed | 90,309 tokens | 47,211 tokens | **-48%** | Measured, 6 pairs, Haiku 5.5, earlier build |
| Resume a plan after compaction | You explain it again | About 144 tokens | – | Size only |
| Context for a new trooper (subagent) | Its prompt only | Up to 500 tokens of related files and fixes | – | Budget only |
| Same command failing the same way | Nothing points it out | A warning on the second failure | – | Saving not measured |
| MCP tool schemas added | Depends on the server | 0, there is no MCP server | – | By design |

Estimated figures are characters divided by 4. The function lookup assumes the agent would have read the whole file. These are savings on single actions, not on a whole session.

### Whole sessions on Opus 5.6

Eight coding tasks, two paired runs each (16 pairs), Guard mode against no plugin:

| Per run, on average | Change with Bandana | Round 1 | Round 2 |
|:--|--:|--:|--:|
| Source lines added, without tests | **-27%** | -27% | -27% |
| Output tokens | **-11%** | -20% | -3% |
| Total tokens, cache included | **-11%** | -14% | -7% |
| Cost | -4%, a tie | -8% | -1% |
| Wall time | -4%, a tie | +14% | -17% |
| Hidden checks passed | 218 of 218 on both sides | | |

Only the source-line result repeated in both rounds. Results depend on the model and build: earlier-build sessions on Haiku 5.5 used more tokens with Bandana, and those figures are in the drawer below.

### What Bandana intentionally leaves untouched

- **Source diffs stay intact (0% trimmed).** Every hunk of real code is kept, so the agent never edits blind. Only lockfile, generated and whitespace-only hunks become one line, and a diff is cut only above 40,000 characters.
- **Failed command output stays intact.** Bandana does not trim compiler errors and stack traces. Claude Code itself saves output above about 30,000 characters to a file, before Bandana sees it.
- **Startup text is friendly to the prompt cache.** The rules come first and hold no date or session ID. Two session starts gave byte-identical text until a project file changed. The code map, graph and notes come after the rules, so a change there leaves the start of the prompt reusable. The effect on cost was not measured on its own.
- **The right mode for the job.** Guard and Strict are built for multi-step coding. For a quick question, `/bandana lite` turns the guards off, and `/bandana off` also removes the rules text.

<details>
<summary><b>Earlier-build benchmarks and known edge cases</b></summary>

<br>

Measured on Haiku 5.5 with an earlier build:

| Paired test | Total tokens | Cost |
|:--|--:|--:|
| Fresh task, 8 pairs | +11.6% | Equal (-0.1%) |
| Repeated audits, 6 pairs | +37.3% | +47.8% |
| Audit after a one-file edit (Delta), against asking again, 6 pairs | +86% | Not reported separately |

- That build added about 2,151 tokens to each request: its rules plus the skill, agent and command descriptions.
- The -48% repeat audit in the table above comes from the same repeated-audit sessions. That one step got cheaper while the whole session cost more.
- After an edit, ask the main chat again instead of using Delta.

</details>

[Full Benchmarks & Methodology](docs/benchmarks-and-effectiveness.md) · Run `/bandana-gain` for the figures from your own machine.

<div align="center"><img src="assets/readme-divider.svg" width="880" alt=""></div>

## Modes

<kbd>/bandana lite</kbd> <kbd>/bandana full</kbd> <kbd>/bandana ultra</kbd> <kbd>/bandana off</kbd>

A mode sets how strictly the agent follows the rules and which local checks run.

| | Off | Lite | Guard (`full`, default) | Strict (`ultra`) |
|:--|:--|:--|:--|:--|
| **Use it for** | Quick questions, plain agent | The code as asked | Daily work | Requests that may be too large |
| **Guidance** | None | Builds what you asked and names a cheaper option in one line | Applies the full solution ladder, smallest complete fix first | Questions parts the need does not justify, then works as Guard |
| **Output shrink starts at** | Off | 20,000 characters | 12,000 characters | 6,000 characters |
| **Shrink keeps** | Everything | First and last 100 lines, 60 error blocks | First and last 60 lines, 40 error blocks | First and last 25 lines, 30 error blocks |
| **Destructive commands** | Not checked | Not checked | Asks you first | Asks you first |
| **`.env` and credential files** | Not checked | Not checked | Refused | Refused |
| **First whole read of a large file** | Passes | Passes | Refused once, with line ranges | Refused once, with line ranges |
| **Test gate at `Stop`** | Off | Off | Sends risky, untested logic back once | Sends risky, untested logic back once |
| **Background recording** | On | On | On | On |

- **Off still records.** Memory, the Knowledge Graph and subagent logs have their own switches, and saved plans, notes and graph facts can still reach the agent. Turn them off with `/bandana mem off` (memory and graph) and `BANDANA_AGENT_LOGS=0`. The warning about a repeated failure also runs in every mode; `/bandana groundhog off` stops it.
- **Overrides.** Each guard has its own setting in `config.json` and its own environment variable. An active persona can replace the shrink values above, also in Off.
- **Large file** means more than 50 KB or 500 lines. A second whole read passes.
- **Hosts that cannot ask,** such as Codex, refuse a destructive command instead.

**Switching.** `bandana-mode-tracker.js` reads the command at `UserPromptSubmit` and saves one word in a file for that project. The guard, shrink and test-gate hooks read the file each time they run, so a switch works mid-session without a restart. The mode survives a compaction. A new session starts in your default, which `/bandana default <mode>` changes. Two sessions open in the same project share the mode.

[Guard modes guide](docs/guard-modes.md) · [Security guards guide](docs/security-guards.md)

## Personas

<kbd>/bandana-persona</kbd> lists, previews and switches personas. For example, `/bandana persona jev choice` switches one on and `/bandana persona off` turns it off.

A persona changes how replies read and, through its shrink profile, how much command output the agent sees. It ranks below Bandana's rules, so it does not loosen a guard, the test gate or the code that gets built. There are 4 families and 11 levels.

```mermaid
flowchart LR
  reg["registry.json<br/>4 families"] --> man["persona.json<br/>levels, shrink profile"]
  man --> md["Level prompt<br/>one .md file"]
  man --> js["bandana-persona.js<br/>check and resolve"]
  md --> js
  js --> voice["Reply rules, added at<br/>session start, compaction,<br/>switch, some subagents"]
  js --> prof["bandana-shrink.js<br/>persona values replace<br/>the mode's values"]
```

The level's shrink values win over the family's, and the family's win over the mode's. The choice lasts for the session and survives a compaction. `/bandana persona default <family> <level>` keeps it for new sessions.

| Family | Level | What it enforces | Shrink starts at | Pick it when | In the tests |
|:--|:--|:--|--:|:--|:--|
| **barbarian** | `barbarian` (default) | Answer first, then reason and next step, in short sentences. Code, numbers and negations stay exact. | 6,000 | You want shorter answers | Held, 6 of 6 |
| | `berserker` | Fragments and lists, each fact said once. | 3,000 | You want terse bullets and use Sonnet | Did not hold on Haiku, 1 of 2 on Sonnet |
| | `neanderthal` | Prose in Classical Chinese, technical text unchanged. | 3,000 | You read Classical Chinese and want to experiment | Did not hold |
| **jev** | `noul` (default) | A table of single YES, NO or UNKNOWN checks with confidence and evidence. | 6,000 | You need a yes-or-no check | Held for questions |
| | `choice` | 2 to 5 exclusive options with limits, one choice, evidence and next action. | 8,000 | You must pick between options | Held, 6 of 6 |
| | `tribunal` | Facts, then a scored rubric, then a verdict. Confidence below 0.80 becomes `ESCALATE`. | 10,000 | Release gates, reviews, root causes | Held for questions |
| **senator** | `senator` (default) | Up to 5 grouped questions with defaults when a request is unclear, then a short restatement and the work. | Not trimmed | You want unclear requests questioned, but do not rely on it | Asked no questions |
| | `bernie` | Challenges each assumption, then waits for your yes on a Locked Specification before any change. | Not trimmed | Risky work that needs a written specification | Partly held |
| **ste100** | `cadet` | Active voice, one point per sentence, at most 20 to 25 words. | Not trimmed | Mixed audiences | Held, 6 of 6 |
| | `captain` (default) | Simplified Technical English: one word per meaning, one instruction per sentence. | 8,000 | Procedures and instructions | Partly held |
| | `sully` | Sentences of 12 words or fewer, warnings first, then Status, Action, Verify. | 3,000 | Incident steps and runbooks | Partly held |

Shrink values are characters of command output. Held means the style appeared in the live runs, mostly on Haiku with three runs per prompt. A persona adds 563 to 1,108 tokens per request, and no level saved tokens dependably.

[Personas Guide](docs/personas.md)

## Local Portal

The portal is a local web page that shows what your sessions used and lets you act on Git, pull requests, checkpoints and invoices. Open it with `Dashboard` in the status band, or with `node hooks/bandana-analytics-server.js`.

```mermaid
flowchart LR
  files[("Local files<br/>ledger, transcripts,<br/>notes, graph, agent logs,<br/>checkpoints, invoices,<br/>Git repos")]
  files <--> srv["analytics-server<br/>127.0.0.1, random port"]
  srv <-- "X-Bandana-Token" --> live["Live portal<br/>read and act"]
  srv -- "Saved HTML" --> snap["Offline snapshot<br/>read-only file"]
  files <--> band["Status band<br/>register.tsx"]
  band -- "Dashboard button" --> srv
```

`bandana-analytics-server.js` uses only Node.js, listens on `127.0.0.1` and stops after 20 idle minutes. It checks the Host header on every request. Each server run makes a new `X-Bandana-Token`, which is needed for every change and for every read of Git data, task logs and the graph. `board.ts` builds the page from the view modules beside it in `hooks/band/`, such as `charts.ts`, `kg.ts`, `git.ts` and `invoices.ts`. The band draws itself in Claude Code and reads the local files without the server.

| | Live portal | Offline snapshot |
|:--|:--|:--|
| **Opens from** | `http://127.0.0.1` with a random port | One HTML file, no server and no CDN |
| **Git & Issues** | Stage, commit, push, pull, resolve conflicts, work on issues | Cached commits and conflicts |
| **PR Pipeline** | Approve, reopen findings, stop, merge | Read-only view |
| **Checkpoints** | Create, compare, roll back | Cached list |
| **Knowledge Graph** | Any project, search and 2-hop view | Latest recorded session, up to 80 nodes |
| **Invoices** | Create, issue, export | Not available |

### Portal views

| View | What you see and do |
|:--|:--|
| **Overview** | KPI cards for spend, token efficiency, prompt cache, sessions, guard and graph. Press a card to open its view. |
| **Performance**, **Analytics & charts** | Speed, activity, cost and token charts, each Analytics chart with an insight. Filter by project and period. |
| **Projects**, **Memory & ReCAP** | All sessions by project, and saved notes with the open plan. |
| **Sessions** | Search sessions and read the task log. The next three rows are part of this view. |
| Sessions: **Checkpoints & rollback** | [Save, compare and restore files](docs/checkpoints-and-rollback.md). A rollback takes a backup first. |
| Sessions: **Git & Issues** | [Status, diff, commit, push, branches, stash, conflicts, issues and pull requests](docs/git-and-hosts.md). |
| Sessions: **PR Pipeline** | [Follow a task to its pull request](docs/task-to-pr.md), approve the plan and merge. |
| **Agents** | [Subagent runs](docs/agents-workbench.md) on a timeline, a reuse cache marked Fresh, Delta or Stale, and prompt templates. |
| **Knowledge Graph** | Pick a project first, then explore its files, errors and fixes, and copy a context slice. |
| **Invoices** | [Turn recorded sessions into an invoice](docs/invoices.md). Print it, or export HTML, CSV or JSON. |

The sidebar is a compact rail of icons that opens when you point at it, and a pin keeps it open. The switch beside the pin changes between light and dark. Your browser remembers both. Building the page needs Node.js 22.18 or newer.

[Dashboard & Analytics Guide](docs/dashboard-and-analytics.md)

## Graph, Memory and ReCAP

These three keep what a session learned, so it survives a compaction and reaches the next session. No model is called to record or rank anything, there is no embedding API, and there is no MCP server. The text they add to a prompt has a fixed budget.

```mermaid
flowchart TB
  subgraph s1["1. Capture"]
    direction LR
    tool["PostToolUse, PostToolUseFailure,<br/>SessionEnd"] --> kgc["kg-capture"]
    stop["Stop"] --> memc["mem-capture"]
    pre["PreCompact"] --> prec["precompact"]
  end
  subgraph s2["2. Store, after bandana-redact.js"]
    direction LR
    g[("Knowledge Graph")]
    n[("Project notes")]
    p[("ReCAP plan tree")]
  end
  subgraph s3["3. Rank"]
    direction LR
    bm["BM25"] --> ppr["Personalized PageRank<br/>with time decay"] --> pack["Pack into budget"]
    rec["BM25 + 1 hop"]
  end
  subgraph s4["4. Add to the prompt"]
    direction LR
    ss["SessionStart"]
    sa["SubagentStart"]
    up["UserPromptSubmit"]
  end
  kgc --> g
  prec --> g
  memc --> g
  memc --> n
  g --> bm
  n --> rec
  pack --> ss
  pack --> sa
  bm -- "one fix hint" --> up
  rec --> ss
  p --> ss
  p --> up
```

| | Knowledge Graph | Project memory | ReCAP |
|:--|:--|:--|:--|
| **Script** | `bandana-kg.js` | `bandana-mem.js` | `bandana-recap.js` |
| **Problem it solves** | "What depends on this file, and how was this error fixed?" | "What did we decide, and what is still open?" | "Which step of the long task are we on?" |
| **Captures** | Files, symbols, commands, errors, fixes, decisions, checkpoints, sessions and plan steps, with typed links | Decisions and facts you save, edited files, failed commands, open risks and `tradeoff:` comments | A goal, its steps, the result of each step and the active one |
| **Written** | After each tool call, in the background | At `Stop`, or with `/bandana mem remember` | With `/bandana mem plan`, `push` and `pop` |
| **Stored in** `<config>/mem/` | `<project>.kg.jsonl` | `<project>.jsonl` | A JSONL plan tree for each session |
| **Reaches the agent** | New session: 350 tokens. After compaction: 750. Trooper start: 500. | At session start, about 400 tokens, and on `/bandana recall` | At session start, after compaction (about 144 tokens in the test) and as steps change |

- **Storage.** JSONL is the default. `"mem": {"backend": "sqlite"}` moves the graph and notes to Node's built-in SQLite, and Bandana falls back to JSONL when SQLite is missing. `bandana-mem-verbs.js` holds the commands that edit notes and plans, and `bandana-mem-super.js` the deeper recall in three stages.
- **Ranking.** BM25 finds the starting points, together with files changed in Git, files of the session and open errors. Personalized PageRank then spreads weight along the links. A link loses half its weight every 14 days, or 45 days for fixes and rejected decisions. Imports do not decay.
- **Progressive disclosure.** Facts for the best nodes come first, then a short list of ids the agent can open.
- **Fixes.** When a failed command passes later, the error is linked to the files edited in between. If a prompt clearly matches an earlier fix, the agent gets one line about it, once per session.
- **Cache-safe timing.** The graph adds its slice on startup, clear, compaction and trooper start, where the prompt changes anyway. It adds nothing on a resume. `bandana-precompact.js` tells the summary which plan step, checkpoint and persona to keep.
- **Redaction.** Known key shapes are masked before a write. A random string without a label is stored as typed.
- **Speed.** Loading a graph of 5,000 nodes and making a slice took a median of 60 ms.

The tests check capture, ranking, budgets and redaction. Whether the agent solves tasks better with these was not measured.

[Knowledge Graph](docs/knowledge-graph.md) · [Memory & ReCAP](docs/memory-and-recap.md)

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

## More features

### Output shrink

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

`bandana-shrink.js` uses fixed rules. The limits for each mode are under [Modes](#modes). The saved log is redacted; the trimmed text the agent reads is not.

[Output shrink guide](docs/output-shrink.md)

### Code map and Groundhog

`bandana-map.js` lists functions, classes, exports, scripts and test files at session start. Later lookups return only a location:

```
node hooks/bandana-map.js --find <name>    # file and line range
node hooks/bandana-map.js --file <path>    # outline of one file
```

`bandana-loop.js` tells the agent inside the turn when the same command fails the same way a second time. `bandana-groundhog.js` looks after each turn for retry loops, rework and duplicate reads. `/bandana groundhog guardrails` drafts rules from them, and you choose whether to save the rules.

[Repo map and Groundhog guide](docs/repo-map-and-groundhog.md)

### Security guards and redaction

The first four run in Guard and Strict. See [Modes](#modes).

- **Destructive commands** such as `rm -rf`, `git reset --hard`, `git push --force` and `git restore .` need your answer first.
- **Secret files** such as `.env` and private keys are refused. The list is in `bandana-secret-files.js`.
- **Large files** get line ranges on the first whole read. The second try passes.
- **Test gate:** risky logic without a passing test sends the agent back once.
- **Redaction:** `bandana-redact.js` masks known key shapes in logs, notes, the graph and the Dashboard.

> [!IMPORTANT]
> This is a guardrail, not an operating system sandbox. The guards read command text, and scripts such as `node -e` or `python -c` get past them. Use a container or virtual machine for untrusted code.

[Security guards guide](docs/security-guards.md) · [Guard modes guide](docs/guard-modes.md)

### Task to PR and Troopers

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

[Task to PR guide](docs/task-to-pr.md) · [Troopers and Tools guide](docs/troopers-and-tools.md) · [Reuse engine guide](docs/reuse-engine.md)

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
| <kbd>/bandana</kbd> `lite` `full` `ultra` `off` | Sets the [mode](#modes): Lite, Guard, Strict or Off |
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
