# Git and hosts

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The Git view shows status, diffs, commits, branches, stashes, conflicts, issues and pull requests on one page. Use it for everyday Git work and for handing a merge conflict to Claude.

## 2. How it works under the hood

- `hooks/bandana-git.js` runs Git with an argument list and no shell. `hooks/bandana-git-api.js` serves the `/api/git/` routes. Every request needs the page token, reads included.
- `hooks/bandana-git-hosts.js` handles sign-in, issues and pull requests.
- Host types: GitHub, GitHub Enterprise Server (GHES), GitLab, Gitea or Forgejo, and generic Git.
- Sign-in uses an existing `gh` or `glab` login, then your operating system's vault. Tokens are not written to Bandana's files.
- The host code also posts review comments, answers and resolves threads, reads check results and merges a pull request. [Task to PR](task-to-pr.md) uses these.
- A checkpoint is taken before a pull that brings changes, a discard or a conflict resolution.
- Each action adds a line to `<config>/git-audit.jsonl`.

## 3. How to use it

1. Open the **Dashboard**, then **Sessions**, and switch to the Git view.
2. Stage files, write a message and commit. Then push.
3. For a conflict, resolve it in the panel, or press `Resolve with Claude`, then `Stage Handoff for Strip`. The strip shows `Resolve N conflicts`.
4. Run your tests, then complete the merge.
5. For a whole task, open **PR Pipeline**, or press `Task to PR` on an issue. See [Task to PR](task-to-pr.md).
6. Add hosts under **Account & Hosts**. Add project folders with `"gitRoots"` in `config.json`.

## 4. Functional test results and measured effectiveness

Tested against a bare Git repository on the same machine.

| Check | Result |
|:-|:-|
| Stage all, commit and push | Pass, `.env` was skipped |
| Pull with a conflict | Pass, a checkpoint was taken |
| Commit while the conflict is open | Refused (409) |
| Verify with conflict markers left, then after the fix | Reported unresolved, then resolved |
| Complete the merge and push | Pass |
| Commit that contains a fake key | Stopped until confirmed (422) |
| Branch name that looks like a force flag | Refused (400) |
| Issues without a host set up | Clear refusal (409) |

**Text bug found:** the secret warning should read "check them, then confirm". The page shows "[REDACTED] them, then confirm", because the message passes through the redactor.

## 5. Limits, edge cases and when not to use it

- **Real hosts were not tested.** No GitHub, GitLab or Gitea account was contacted, and no real credential vault was opened. Issues and pull requests are covered only by the repository's own tests.
- There is no force push. Use the command line if you need one.
- Secret checks use known patterns and can miss an unusual key.
- Your own Git hooks run on commit and push.
- Use a dedicated Git client for history rewriting.
