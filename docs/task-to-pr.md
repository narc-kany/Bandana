# Task to PR

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

`/bandana-task-to-pr` takes a task or a Git issue to a pull request that is ready for you to merge. You approve the plan before any code is written, and you do the merge. Use it for a change with a clear goal and a test command.

## 2. How it works under the hood

```
You        task or #issue      say go                                 merge
                |               ^  |                                    ^
                v               |  v                                    |
Claude     plain plan ----------+  worktree, code, tests, open PR       |
                                      |            ^                    |
                                      v            | fix or reject      |
Reviewer                           fresh review ---+--- no findings ----+
```

- `hooks/bandana-pr-pipeline.js` holds the steps and refuses one that comes too early. Each pipeline is a JSON file in `<config>/pr-pipelines/`.
- **Approval** belongs to one exact plan. A changed plan needs a new go.
- **Worktree:** code is written in a separate folder on its own branch. A checkpoint is saved first. Your open files stay as they are.
- **Gate:** before each review it runs the tests, scans the change for secrets and lists files outside the plan.
- **Review:** each round starts a new `trooper-reviewer`. It gets the task, the plan, the diff and the Rejected Findings Ledger. It does not get the chat.
- **Judge:** each finding is fixed, rejected with a reason, or left for you. Fixes are pushed, comments are answered, and threads are resolved where the host supports it.
- **Rejected Findings Ledger:** the list of rejected findings and the reasons. The next reviewer gets it, so a settled point is not raised again.

It stops and waits for you when:

| Reason | Default |
|:-|:-|
| The round limit is reached | 6 rounds, at most 10 |
| The cost of the subagents reaches the limit | $2 |
| A fix undoes an earlier fix | Always |
| A finding needs a person's decision | Always |
| Someone else has an open review comment on the pull request | Always |

## 3. How to use it

1. Type `/bandana-task-to-pr Add a rate limit to the login route`, or `/bandana-task-to-pr #42` for an issue.
2. Read the plan. Say **go**, or say what to change.
3. Watch it under **Dashboard**, **Sessions**, **Git & Issues**, **PR Pipeline**. While a pipeline is open, the `Troopers` panel in the strip shows its state and a `PR Pipeline` button.
4. If it stops, answer the question in the chat or in the Dashboard.
5. At **Ready for you to merge**, check the pull request and merge it, on your host or with `Merge PR` in the Dashboard.
6. Remove the worktree with `Cleanup Worktree`. It lists unsaved files and commits first.

**In the Dashboard:** `+ New Task-to-PR`, and `Task to PR` on an issue, prepare the command for you to paste in Claude Code. You can also approve a plan, reopen a rejected finding, stop a pipeline or merge. The saved HTML file shows the pipelines without buttons that act.

**Files Git ignores**, such as local settings, are missing from a new worktree. List the ones the tests need in a `.worktreeinclude` file in the project. Credential files are never copied.

| Host | Pull request | Comment on the line | Resolve the thread |
|:-|:-|:-|:-|
| GitHub, GitHub Enterprise | Yes | Yes | Yes |
| GitLab | Yes | Yes | Yes |
| Gitea, Forgejo | Yes | Yes | If the server offers it |
| Other, or no remote | Local review branch | In the Dashboard | In the Dashboard |

## 4. Functional test results and measured effectiveness

The tests use real Git repositories on one machine and a stand-in for each host's API.

| Check | Where |
|:-|:-|
| No worktree before approval, and a changed plan needs a new one | `tests/pr-pipeline.test.js` |
| Round, cost and repeated-change limits stop the loop | `tests/pr-pipeline.test.js` |
| Rejected findings reach the next reviewer | `tests/pr-pipeline.test.js` |
| Pull request, comments, replies and merge on each host type | `tests/pr-pipeline-hosts.test.js` |
| Token check on every pipeline route | `tests/analytics-server.test.js` |

No figures exist yet for the quality of the reviews, or for the cost of a typical pipeline.

## 5. Limits, edge cases and when not to use it

- **Real hosts were not tested.** No GitHub, GitLab or Gitea account was contacted.
- The cost limit counts subagents only. The main chat is left out.
- A go in the chat is recorded in your words by Claude. An approval in the Dashboard comes directly from you.
- The tests run your project's own code with your user rights. The worktree separates files; it does not limit what a test can do.
- A fresh review finds some bugs and misses others. Read the pull request before you merge.
- The review needs subagents, so hosts without them stop after the pull request is open.
- Skip it for a one-line fix, or for work whose goal is still open.
