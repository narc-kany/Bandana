# Knowledge Graph

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The Knowledge Graph records how files, commands, errors, fixes and decisions in a project relate. It fills in while you work. You do not need a ReCAP plan, and no model is called to build it.

Claude gets a small ranked part of it after a compaction, at a new session and when a trooper starts. You can read all of it in the Dashboard.

Use it to answer questions such as "what depends on this file" and "how was this error fixed last time".

## 2. How it works under the hood

### Capture

`hooks/bandana-kg-capture.js` runs in the background after each tool call. It writes one redacted line to a pending file. The next reader, or the Stop hook, adds those lines to the graph.

| What happens | What is recorded |
|:-|:-|
| A file is edited or read | `edited` or `read`, once per session and file, with a count |
| A command runs | `ran`, and `read` for project files the command names. A leading `cd <folder>` and local paths are cut, and a command that only moves or lists is skipped |
| A command fails | `failed_with`, an open error, and `mentions` for project files in the stack trace |
| The same command passes later | The error becomes resolved, with `fixed_by` to the files edited in between |
| Another test passes after an edit to a file the error names | `fixed_by`, marked as a candidate. The error stays open |
| A checkpoint is saved | `checkpointed` and `covers` |
| A review finding is rejected in the PR Pipeline | `rejected_because`, with your reason |
| A ReCAP plan exists | Its steps |

Imports, definitions and tests come from the source files. JavaScript, TypeScript and Python imports are resolved. The index covers up to 3,000 files and is refreshed at most every 6 hours, or at once for an edited file.

Files outside the project are skipped. Secret files such as `.env` are never opened.

### Ranking

1. **BM25** scores nodes against the search words (`k1` 1.5, `b` 0.75). Names are split at capitals, dashes, underscores and slashes.
2. **Starting points** are the search hits, files changed in Git, files of the session and open errors.
3. **Personalized PageRank** spreads weight from the starting points along the links. It restarts with probability 0.25 and stops after 15 steps, or earlier when the scores settle. Links are also followed backwards at 0.65 of their weight.
4. **Time decay** halves the weight of a link every 14 days. For fixes and rejected decisions it is 45 days. Imports and definitions do not decay.
5. **Hubs**, such as a file with 25 importers, are damped so that they do not crowd out the rest.
6. **The packer** fills the token budget with whole lines: facts for the best nodes first, then a short list of ids that can be opened. This is the progressive disclosure step.

Ranking looks at the 5,000 most recent active nodes.

### When Claude sees it

| Moment | What is added | Budget (estimated tokens) |
|:-|:-|-:|
| Session start after a compaction | The active frontier of this session | 750 |
| New session, or after `/clear` | A short index, with 3 or more nodes | 350 |
| Resumed or forked session | Nothing | 0 |
| A trooper starts | A slice with links, recent fixes and rejected decisions | 500 |
| Your prompt clearly matches an earlier fix or rejection | One line, once per session | 220 |

These are points where the prompt changes anyway, so earlier cached prompt text stays valid. PreCompact adds no text. It saves the frontier as a node.

### Storage

The graph has its own file, `<config>/mem/<project hash>.kg.jsonl`. With `"mem": {"backend": "sqlite"}` it uses the tables `kg_nodes` and `kg_edges` in the memory database. If SQLite is missing, the JSONL file is used.

Keys, passwords and tokens of known shapes are replaced by `[REDACTED]` before anything is written.

## 3. How to use it

### Dashboard

Open the `Dashboard`, then **Knowledge Graph**, directly above Invoices. The **Graph** button on a session opens the tab for that session.

- **Projects come first.** The tab lists every project with a graph or a recorded session, with its sessions and nodes. Nothing is drawn until you pick one, from the cards or the **Project** list. The first time you open one, Bandana reads its files and copies its earlier notes, which can take a few seconds.
- **Session** lists the sessions of that project only. Sessions that ran no command and touched no file are not listed.
- **Clear / Switch Project** removes the picture and returns to the list.
- **Hop depth** shows the session alone, its direct dependencies, or a 2-hop blast radius. For the whole project, the last button shows every file, also those no session touched.
- **Type buttons** hide or show files, symbols, commands, errors, fixes, decisions and ReCAP steps. **Commands** starts with failed commands and test, build and lint runs. Press it once for all commands, again for none.
- **Search** marks matches and dims the rest.
- **Copy Context Slice** copies the ranked text. **Preview Slice** shows it first.
- **A node** shows its upstream in blue and its downstream in orange. The inspector lists its links and sessions.
- **The canvas** starts with the 80 best nodes. `Expand +40 nodes` adds more. Drag to move, use the wheel or `+`, `−` and `Fit` to zoom. Tab and Enter work too.
- **The table** lists every link, 20 per page. Select a row to find it on the canvas.

A saved `board.html` holds the latest session with recorded activity, up to 80 nodes, and works without a server.

Leaving the tab removes the picture from the page. Capture and the slices Claude gets run in the hooks, so they work the same with the Dashboard closed.

### Commands

Type these after `/bandana mem`, or run them with `node hooks/bandana-mem.js`.

| Command | Result |
|:-|:-|
| `kg slice --query "<text>"` | Ranked context for a question. Also takes `--file`, `--session`, `--hops 1\|2`, `--budget` (650 by default) and `--json` |
| `kg node <id>` | One node with its links |
| `kg stats` | Size, types, hubs and the cost of a slice |
| `kg rebuild-static` | Read imports, definitions and tests again |
| `kg prune-noise` | Merge or remove noisy commands recorded by earlier versions. `Condense` does this too |

`/bandana mem purge`, `export`, `forget` and `compact` cover the graph as well.

### Turning it off

`BANDANA_KG=0`, or `"mem": {"kg": false}` in `config.json`, turns off the graph only. Turning memory off turns off both. `BANDANA_KG_INDEX=0` keeps the capture and skips the index of source files.

## 4. Functional test results and measured effectiveness

Measured on 2026-12-27 on one Windows 10 computer with Node.js 26, on a generated graph of 5,000 nodes and 8,064 links.

| Step | Median | Slowest |
|:-|-:|-:|
| PageRank | 5.7 ms | 18.5 ms |
| BM25 | 20.4 ms | 45.5 ms |
| Load the graph and make a slice | 60.0 ms | not recorded |
| `kg slice` as a command, with 54 ms for starting Node.js | 236.5 ms | 264.2 ms |
| Capture work for one tool call, without starting Node.js | 6.8 ms | 9.9 ms |

Indexing this repository took 560 ms for 104 files.

The tests check capture without a plan, both storage types, ranking, budgets, redaction and the Dashboard. They do not measure whether Claude solves tasks better with the graph.

## 5. Limits, edge cases and when not to use it

- A command joined with `;`, `|` or `&&` is not taken as proof that a different test passed.
- Imports in languages other than JavaScript, TypeScript and Python are not resolved.
- Import paths that are built at run time are not seen.
- The link from an error to its fix rests on order in time: failure, edit, pass. Read it as a strong hint.
- Redaction covers known key shapes. A random string without a label is stored as typed.
- The graph is off while the `claude-mem` plugin is active, as memory is.
