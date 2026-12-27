# Reuse engine

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The reuse engine answers one question: is the last Review, Debt or Audit report still valid? If the files have not changed, you can show the old report again without starting a trooper.

It helps when you repeat a check in a project that has not changed since.

## 2. How it works under the hood

- When a subagent stops, `hooks/bandana-subagent.js` logs the run in `<config>/agent-logs/<project hash>/<session>.jsonl`.
- `hooks/bandana-reuse.js` stores a scope fingerprint: a hash of the files that run covered, the agent's rules, and the commit for a review.
- `hooks/bandana-agent-logs.js check` compares that fingerprint with the project as it is now.

| Badge | Decision | Meaning |
|:-|:-|:-|
| none | `none` | No earlier run covers this scope. |
| Fresh | `reuse` | Files and rules are unchanged. |
| Delta | `delta` | At most 60% of the files changed. The list of changed files is given. |
| Stale | `rerun` | More than 60% changed, or the agent's rules changed. |

**Audit Delta runs as a script.** The audit's scanner runs again and its result is compared with the earlier report. Points on unchanged files stay. On changed files, a scanner finding that is gone counts as fixed, and a point the scanner cannot judge is marked Stale. Scanner findings that the earlier report did not list as points are named at the end. If the earlier run has no scan to compare with, a trooper does the Delta. Review always uses a trooper.

Doubt always leads to a rerun. Secret files are never opened or listed.

The scopes used by the buttons are `review:diff`, `debt:markers` and `audit:repo`.

## 3. How to use it

- **Strip:** press `Review`, `Debt` or `Audit`. If an earlier result still holds, the strip offers to reuse it, run only the delta, or run again.
- **Dashboard:** `Agents`, then `Reuse Cache`, then open a result. The drawer has `Copy cached summary`, `Mark reused`, `Re-run delta` and `Re-run`.
- **Command line:** `node hooks/bandana-agent-logs.js check --scope audit:repo --agent trooper-scout --root <folder> --json`.

**Typed commands** (`/bandana-review`, `/bandana-audit`, `/bandana-debt`) keep their last report per project. If no relevant file changed, the same command offers that report again. Add `fresh` to run from the start: `/bandana-audit fresh`. A command with any other argument always runs from the start.

## 4. Functional test results and measured effectiveness

The same sequence passed in a Git repository and in a plain folder.

| Step | Decision |
|:-|:-|
| No earlier run | `none` |
| Nothing changed | `reuse` |
| 1 of 4 files changed | `delta`, naming the changed file |
| 3 of 4 files changed | `rerun` |
| Agent rules changed | `rerun` |

The check takes 0.3 to 0.55 seconds and uses no model.

In six pairs of live sessions, the audit was requested three times. Averages per request:

| Request | Without Bandana | With reuse | Difference |
|:-|:-|:-|:-|
| First audit | 102,249 tokens | 159,277 tokens | 56% more |
| Same audit, nothing changed | 90,309 tokens | 47,211 tokens | **48% fewer** (cost 56% lower) |
| Audit after a one-file edit | 97,539 tokens | 181,323 tokens | 86% more |

The decisions were right in all six Bandana sessions: `reuse` before the edit, `delta` after it.

**Delta did not save tokens here.** The delta trooper averaged 24,159 tokens against 21,424 for the first run, because it receives the old report and still checks it.

## 5. Limits, edge cases and when not to use it

- Reuse needs the agent's transcript. With `claude -p --no-session-persistence` no transcript is kept, so the check always returns `none`. For the live test, the transcript was rebuilt from the session's output in a temporary folder.
- The benchmark started troopers through a chat request, which adds main-chat requests that the strip button avoids.
- "Avoided by reuse" on the Dashboard is an estimate based on the earlier run. It leaves out the cost of showing the cached report.
- Prefer a full rerun before a release, or when something outside the project changed, such as a dependency's behaviour.
