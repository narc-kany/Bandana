# Bandana documentation

Bandana is a Claude Code plugin. It adds working rules, safety checks, output trimming, project memory, three small subagents and a local Dashboard. Everything runs on your machine with Node.js and no npm dependencies.

**What to expect:** Bandana protects files and secrets, keeps notes and plans, and shows what your sessions use. It trims some outputs by more than 98%, and in the paired tests it did not lower the tokens of a whole session. The figures are in [Benchmarks](benchmarks-and-effectiveness.md).

## Quick start (5 minutes)

1. **Load the plugin** from a checkout: `claude --plugin-dir ./path/to/bandana`. The Guard mode is on by default.
2. **Look at the strip** above the prompt. It shows the mode, persona, checkpoints, `Troopers`, `Dashboard` and `Tools`.
3. **Save a checkpoint** with `Checkpoint` before a risky change. `Rollback` restores it.
4. **Check a change** with `Tools`, then `Review`. Repeat the check later, and the strip offers the earlier report if nothing changed.
5. **Open the `Dashboard`** to see cost and tokens. `/bandana band import` adds past sessions.
6. **Turn it off** with `/bandana off`. `/bandana-help` lists every command.

## Architecture

```
SessionStart          rules, persona, repo map, recalled notes
      |
UserPromptSubmit      /bandana commands, notes, Groundhog warning
      |
PreToolUse            guards: ask, refuse, or answer with an outline
      |
PostToolUse           shrink: trim long shell output
      |
SubagentStart, Stop   run log and scope fingerprint for reuse
      |
PreCompact            what the summary must keep
      |
Stop                  memory capture, Groundhog
      |
Local data folder  -> strip in Claude Code, Dashboard on 127.0.0.1
```

| Part | Where |
|:-|:-|
| Hooks and logic | `hooks/*.js` |
| Strip and Dashboard pages | `hooks/band/` |
| Troopers, personas, skills | `agents/`, `personas/`, `skills/` |
| Mode and persona flags | `~/.claude/` |
| Notes, logs, checkpoints, invoices | `<config>`: `%APPDATA%\bandana` on Windows, `~/.config/bandana` elsewhere, or `$XDG_CONFIG_HOME/bandana` |
| Task ledger | `~/.config/bandana/band/` |

## Feature effectiveness summary

Tested on 2026-12-26: 61 functional checks, with 57 passed, 3 partial and 1 failed.

| Feature | Test result | Measured effect | Guide |
|:-|:-|:-|:-|
| Guard modes | 7 of 7 passed | On Opus 5.6: 27% fewer source lines; cost and time were ties ([16 pairs](benchmarks-and-effectiveness.md#opus-56-8-tasks-with-and-without-bandana)) | [Guard modes](guard-modes.md) |
| Troopers and Tools | All passed | Planted bug found, clean change passed | [Troopers and Tools](troopers-and-tools.md) |
| Personas | Switching 7 of 7. Behaviour: 5 levels yes, 3 partial, 3 no | Adds 563 to 1,108 tokens per request | [Personas](personas.md) |
| Output shrink | Works, failures kept | 0% to 99.1% on one live output | [Output shrink](output-shrink.md) |
| Reuse engine | All passed | 48% fewer tokens for an unchanged repeat, 86% more for Delta | [Reuse engine](reuse-engine.md) |
| Memory and ReCAP | 4 of 4 passed | Plan resumes in about 144 estimated tokens | [Memory and ReCAP](memory-and-recap.md) |
| Knowledge Graph | All passed (2026-12-27) | `kg slice` in about 237 ms on 5,000 nodes | [Knowledge Graph](knowledge-graph.md) |
| Checkpoints | 2 of 2 passed | Exact restore | [Checkpoints](checkpoints-and-rollback.md) |
| Security guards | 1 partial | 16 of 16 secret reads refused | [Security guards](security-guards.md) |
| Repo map and Groundhog | 1 failed (PowerShell loops) | Lookups in 9 to 16 estimated tokens | [Repo map and Groundhog](repo-map-and-groundhog.md) |
| Dashboard | All passed | No outside requests | [Dashboard](dashboard-and-analytics.md) |
| Agents | All passed | Reports kept and searchable | [Agents](agents-workbench.md) |
| Invoices | 2 partial | Preview and exports correct | [Invoices](invoices.md) |
| Git and hosts | Passed locally | Real hosts not tested | [Git and hosts](git-and-hosts.md) |
| Other agent harnesses | 19 tests passed with simulated payloads | Not tried in the live programs | [Other agent harnesses](harnesses.md) |
| Task to PR | Repository tests only | Not measured. Real hosts not tested | [Task to PR](task-to-pr.md) |

## More

- [Benchmarks and effectiveness](benchmarks-and-effectiveness.md): all measurements, method and playbook
- [Glossary](GLOSSARY.md): every term, label and file
- The functional test of 2026-12-26 is summed up in the table above. Its raw logs are not in the repository.
