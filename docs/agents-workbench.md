# Agents workbench

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The **Agents** tab shows every subagent run: what it was asked, what it returned, how long it took and how many tokens it used. Use it to find a report again, compare agents, or reuse an earlier result.

## 2. How it works under the hood

- `hooks/bandana-subagent.js` logs each start and stop in `<config>/agent-logs/`, in every guard mode including Off.
- `hooks/bandana-agent-logs.js` merges that log with Claude Code's own transcript of the run. Tokens, files and tool calls come from the transcript.
- The page is `hooks/band/agents.ts`. The server routes start with `/api/agents`.
- Runs are kept up to 500 per project (`agentLogKeep`).

| View | Shows |
|:-|:-|
| Roster | Each agent with its model, tools and run count |
| Runs | A swimlane timeline and the details of each run |
| Reuse Cache | The newest result per scope, marked Fresh, Delta or Stale |
| Templates | Saved dispatch prompts |

## 3. How to use it

- Open the **Dashboard**, then **Agents**.
- In **Reuse Cache**, open a result to see the changed files and the cached report. `Copy cached summary` copies it. `Mark reused` counts it.
- The page cannot start an agent in your chat. `Re-run` prepares a prompt for you to paste.
- Turn logging off with `BANDANA_AGENT_LOGS=0` or `"agentLogs": false`.

## 4. Functional test results and measured effectiveness

| Check | Result |
|:-|:-|
| Roster lists 3 agents, Runs lists 2 with timeline rows | Pass |
| Reuse drawer names the run, age, file count and the changed file | Pass |
| An edit turns Fresh into Delta | Pass |
| `Mark reused` adds to the counter | Pass (19,730 estimated tokens for the sample run) |
| Key text inside a report title | Shown as `[REDACTED]` |

In the live trooper tests, every subagent start and stop was logged with the right agent, model and report.

## 5. Limits, edge cases and when not to use it

- With no transcript, tokens read "not recorded" and the run has no reusable scope.
- "Avoided by reuse" is an estimate. It does not subtract the cost of showing the cached report.
- Cost per agent is a list-price estimate, and it stays empty for an unknown model.
- Reports are redacted for known key shapes only.
