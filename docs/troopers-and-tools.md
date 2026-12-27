# Troopers and Tools

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

Troopers are three small subagents. Each does one job in its own context and returns a short report, so file contents and search output stay out of your chat.

| Button | Trooper | Use it to |
|:-|:-|:-|
| Review | `trooper-reviewer` | Check the current diff for bugs before you commit. |
| Debt | `trooper-scout` | List and rank `tradeoff:`, `shortcut:` and `bandana:` comments. |
| Audit | `trooper-scout` | Find what wastes context or is unsafe across the project. |
| Build | `trooper-builder` | Hand off one small edit in one or two files. |
| Condense | none | Remove old closed notes from project memory. |

## 2. How it works under the hood

| Trooper | Model | Tools | Turn limit |
|:-|:-|:-|:-|
| `trooper-scout` | Haiku | Read, Grep, Glob | 20 |
| `trooper-reviewer` | Sonnet | Read, Grep, Glob, Bash | 40 |
| `trooper-builder` | your session's model | Read, Edit, Grep, Glob | 20 |

- The definitions are in `agents/trooper-*.md`. The strip is `hooks/band/register.tsx`, and the prompts are built in `hooks/band/metrics.ts`.
- **Debt** runs `git grep` for the markers first and hands the matches to the scout.
- **Audit** runs `hooks/bandana-audit.js` first. This is a plain script with no model call. The scout confirms its findings and ranks a Top 5.
- **Review** sends the review rules and the project folder. The reviewer reads the diff itself.
- **Build** puts a draft in your prompt box. Nothing runs until you press Enter.
- `hooks/bandana-subagent.js` logs each start and stop. The builder receives Bandana's rules without the persona. The scout and reviewer receive neither.
- When a report is ready, the strip submits it to the chat as one message marked as data.

## 3. How to use it

- **Strip:** `Tools`, then `Review`, `Debt`, `Audit`, `Build` or `Condense`. The `Troopers` panel shows live progress and has the same four trooper buttons.
- **Commands:** `/bandana-review`, `/bandana-audit`, `/bandana-debt`. These run in the main chat with your session's model. They do not start a trooper and do not look for an earlier result.
- **Condense by command:** `/bandana mem compact`.
- **Audit script alone:** `node hooks/bandana-audit.js <folder>`.

## 4. Functional test results and measured effectiveness

The trooper runs were live, in temporary repositories, with the same prompts the strip builds. The main session used Haiku.

| Test | Result | Evidence |
|:-|:-|:-|
| Review, page offset bug planted | Pass | A findings table named `src/page.js:2` as a regression and gave the exact fix. It also reported the missing test. |
| Review, clean refactor | Pass | "No issues." |
| Debt, 4 real markers and 2 decoys | Pass | All 4 listed with `file:line` and tagged (ok, no trigger, vague trigger). Neither decoy was listed. |
| Audit, planted problems | Pass | The fake key, the dead `.claudeignore`, the large log and the oversized `CLAUDE.md` were named in a ranked list. |
| Build, one-line fix | Pass | One line changed in one file, followed by a receipt. |
| Build button | Pass | The repository's own strip test (`tests/band.test.tsx`) confirms the draft goes in the prompt box. |
| Nested subagents | None | No trooper started another agent in any run. |
| Audit script | Pass | 245 ms, about 342 estimated tokens of output, no files changed. |
| Condense | Pass | Removed 2 expired closed notes. Open, pinned, recent and `tradeoff` notes stayed. |

**Cost per trooper run:** the Sonnet reviews used 35,773 and 51,046 tokens in total ($0.042 and $0.057). The Haiku audits averaged 21,424 tokens inside the trooper.

## 5. Limits, edge cases and when not to use it

- A trooper starts with its own prompt, which costs tokens before it reads anything. In the paired benchmark, a first audit through a trooper used more tokens than asking the main chat. See [Benchmarks](benchmarks-and-effectiveness.md).
- The builder cannot run commands, so run the check it names yourself.
- Each live trooper test ran once or twice. That shows the path works and gives no measure of how often a bug would be missed.
- Skip a trooper for a one-file question. Reading the file costs less.
- Skip Build for unclear work. The builder is written to refuse with `too-big.`, `needs-confirm.` or `ambiguous.`.
