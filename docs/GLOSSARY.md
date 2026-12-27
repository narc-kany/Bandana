# Glossary

[Documentation home](README.md)

Terms in alphabetical order. Names in code style are exact IDs, files or settings.

## A

- **Active Frontier Subgraph**: The best ranked nodes around the current work: changed files, files of the session and open errors, with their links. See [Knowledge Graph](knowledge-graph.md).
- **Agent time**: Time during which Claude worked in a session. Shown on the strip and the Dashboard.
- **Analytics**: Dashboard tab with cost and token charts. Each chart has an insight line.
- **Audit**: Tool that finds wasted context and unsafe files. The script `hooks/bandana-audit.js` scans first, then `trooper-scout` ranks a Top 5. See [Troopers and Tools](troopers-and-tools.md).
- **`auto-pre-rollback`**: Backup checkpoint taken just before a rollback, so the rollback itself can be undone.
- **`awaiting_human`**: Pipeline state in which it stopped and needs your decision.

## B

- **Band**: Internal name of the strip, and of its folder `hooks/band/`.
- **`BANDANA-DEBT.md`**: Optional file with the debt list. Written only when you ask for it.
- **`barbarian`**: Persona family for shorter replies. Levels: `barbarian`, `berserker`, `neanderthal`. See [Personas](personas.md).
- **`bernie`**: Strict level of the `senator` family. Asks questions and locks a specification before any edit.
- **`berserker`**: Level of the `barbarian` family that writes in fragments.
- **BM25**: Standard formula that scores text by how often the search words occur and how rare they are. See [Knowledge Graph](knowledge-graph.md).
- **Build**: Tool that puts a hand-off to `trooper-builder` in your prompt box. Nothing runs until you press Enter.

## C

- **Cache creation**: Prompt tokens written to the provider's cache. Priced above normal input.
- **Cache read**: Prompt tokens served from the provider's cache. Priced well below normal input.
- **`cadet`**: Entry level of the `ste100` family. Plain, active sentences.
- **`captain`**: Default level of the `ste100` family. Short sentences with one instruction each.
- **Checkpoint**: Saved copy of the project's files at one moment. See [Checkpoints](checkpoints-and-rollback.md).
- **`choice`**: Level of the `jev` family that picks one of several listed options.
- **`clean_pr`**: Pipeline state in which the last review left nothing open. You can merge.
- **Codebase map**: See **Repo map**.
- **Condense**: Tool that removes expired closed notes from memory. Same as `/bandana mem compact`.
- **`<config>`**: Bandana's data folder: `%APPDATA%\bandana` on Windows, `~/.config/bandana` elsewhere, or `$XDG_CONFIG_HOME/bandana` when set.
- **`config.json`**: Settings file in `<config>`.

## D

- **Dashboard**: Local web page on `127.0.0.1`. See [Dashboard](dashboard-and-analytics.md).
- **Debt**: Tool that lists `tradeoff:`, `shortcut:` and `bandana:` comments, riskiest first.
- **Delta**: Reuse state in which at most 60% of the covered files changed. Internal ID: `delta`.

## E

- **Estimated**: Figure worked out from other data, such as characters divided by 4 or a list price. Compare **Recorded**.

## F

- **Fixed prompt**: The part of the prompt sent with every request: system text, tool descriptions and plugin rules.
- **Fresh**: Reuse state in which files and rules are unchanged. Internal ID: `reuse`.
- **`full`**: Internal ID of Guard mode.

## G

- **GHES**: GitHub Enterprise Server. A host type in the Git view.
- **`git-audit.jsonl`**: Log of Git actions made from the Dashboard, in `<config>`.
- **Groundhog**: Check that spots repeated failures and other waste at the end of a turn. See [Repo map and Groundhog](repo-map-and-groundhog.md).
- **Guard**: Default guard mode. Internal ID: `full`.
- **Guard modes**: Off, Light, Guard and Strict. Internal IDs: `off`, `lite`, `full`, `ultra`. See [Guard modes](guard-modes.md).
- **Guardrails**: Project rules drafted by Groundhog from repeated waste. Saved in `<config>/guardrails/`.
- **Guards**: Checks on destructive commands, secret files and large reads. See [Security guards](security-guards.md).

## H

- **Handoff**: Prepared prompt that passes a merge conflict from the Dashboard to Claude.
- **Harness**: Program that runs a coding agent, such as Claude Code, Codex or Cursor. See [Other agent harnesses](harnesses.md).
- **Harness adapter**: `hooks/bandana-harness-adapter.js`, the one hook entry the other harnesses call.
- **`hideStatus`**: Setting that hides the status line and the strip's figures.
- **Hook**: Script that Claude Code runs at a fixed moment, such as SessionStart or PostToolUse.

## I

- **Injection**: Text a hook adds to Claude's context.
- **Insight**: One line under a Dashboard chart that states what the data shows for the current filter.
- **Invoice**: Document made from recorded sessions. States: `draft`, `issued`, `paid`, `void`. See [Invoices](invoices.md).

## J

- **`jev`**: Persona family for typed decisions. Levels: `noul`, `choice`, `tribunal`.
- **JSONL**: Text file with one JSON record per line. Used for memory, agent logs and the Git log.

## K

- **Knowledge Graph**: Files, commands, errors, fixes and decisions of a project and how they relate, recorded while you work. See [Knowledge Graph](knowledge-graph.md).

## L

- **Ledger**: CSV file with one row per session, one file per project, in `~/.config/bandana/band/`.
- **Light**: Guard mode that builds as asked and names a cheaper option. Internal ID: `lite`.
- **`lite`**: Internal ID of Light mode. Lite is also the name of a shrink profile.
- **Locked Specification**: Block written by `bernie` that fixes inputs, outputs, rules and checks before work starts.

## M

- **Magic bytes**: First bytes of a file, which show its real type. Used to check logos.
- **Memory**: Project notes kept between sessions. See [Memory and ReCAP](memory-and-recap.md).
- **Memory Graph**: The notes and the links between them: files, commands, errors, risks and plans.

## N

- **`neanderthal`**: Level of the `barbarian` family that answers in Classical Chinese.
- **`noul`**: Default level of the `jev` family. Answers with YES, NO or UNKNOWN rows.

## O

- **`off`**: Guard mode with no rules added. Agent runs are still logged.
- **Overview**: First Dashboard tab, with the main figures.

## P

- **Persona**: Layer that changes how replies read. See [Personas](personas.md).
- **Personalized PageRank (PPR)**: Ranking that spreads weight from chosen starting points along links, so nearby and well linked nodes score higher. See [Knowledge Graph](knowledge-graph.md).
- **Pipeline**: One task on its way to a pull request, with its plan, worktree, reviews and limits. See [Task to PR](task-to-pr.md).
- **PR Pipeline**: Dashboard view of the pipelines, under Sessions in the Git view.
- **PreCompact**: Hook that tells a compaction what to keep.
- **Progressive Disclosure**: Giving the most useful facts first and only ids for the rest, which can be opened when needed.
- **Prompt cache**: The provider's store for repeated prompt text. It lowers the price of text that stays the same.
- **Prompt Cache Ratio**: Cache tokens written divided by cache tokens read. Lower means more reuse. Shown under Details.
- **Prune -> Reuse -> Synthesize**: Order of work in Bandana's rules: cut what is not needed, use what exists, then write the rest.

## R

- **ReCAP**: Plan with steps that survives a compaction. Short for recursive context-aware planning.
- **Recorded**: Figure taken from Claude Code itself. Compare **Estimated**.
- **Redaction**: Replacing known key shapes with `[REDACTED]`.
- **Rejected Findings Ledger**: List of review findings that were rejected, with the reasons. The next reviewer gets it.
- **Repo map**: List of functions and classes in the project, with line ranges on request.
- **Reuse Cache**: Dashboard view with the newest report for each scope.
- **Review**: Tool that sends the current diff to `trooper-reviewer`.
- **Rollback**: Restores files from a checkpoint after you confirm.
- **Roster**: Dashboard view that lists the available agents.

## S

- **Scope**: What a run covered, such as `review:diff`, `debt:markers` or `audit:repo`.
- **Scope Fingerprint**: Hash of the covered files, the agent's rules and, for a review, the commit. Used to decide on reuse.
- **`senator`**: Persona family for questions before work. Levels: `senator`, `bernie`.
- **Shrink**: Filter that trims long shell output. See [Output shrink](output-shrink.md).
- **Shrink Cache**: Folder `<config>/shrink-cache` with the full, redacted outputs. Kept for 24 hours.
- **Shrink profile**: Set of limits: Lite, Standard or Ultra. A profile is separate from the guard mode names.
- **Sign-off**: Closing lines in a reply: what was skipped and what the risk is.
- **Stale**: Reuse state in which most files or the agent's rules changed. Internal ID: `rerun`.
- **`ste100`**: Persona family based on ASD-STE100 Simplified Technical English. Levels: `cadet`, `captain`, `sully`.
- **Strict**: Guard mode that questions scope first. Internal ID: `ultra`.
- **Strip**: The two rows above the prompt with Bandana's controls. Called the band in code.
- **`sully`**: Level of the `ste100` family for incidents: Status, Action, Verify.
- **Swimlane**: Timeline row for one agent in the Runs view.

## T

- **Task to PR**: Work from a task or issue to a reviewed pull request that you merge. See [Task to PR](task-to-pr.md).
- **Templates**: Saved dispatch prompts in the Agents tab.
- **Token**: Unit of text that a model reads or writes. About 4 characters in the estimates here.
- **`tradeoff:`**: Comment that marks a deliberate limit and when to lift it. `shortcut:` and `bandana:` are older forms.
- **`tribunal`**: Level of the `jev` family for verdicts: facts, scores, then APPROVE, REJECT, BLOCK or ESCALATE.
- **`trooper-builder`**: Trooper that makes one small edit in one or two files.
- **`trooper-reviewer`**: Trooper that reviews a diff and reports problems only.
- **Troopers**: The three subagents: builder, reviewer and scout. See [Troopers and Tools](troopers-and-tools.md).
- **`trooper-scout`**: Read-only trooper that finds code and ranks audit or debt findings.

## U

- **`ucgit`**: Example short name for a private company Git server of type GHES, used in this repository's Git tests. No product setting has this name. Add your own server under Account & Hosts. See [Git and hosts](git-and-hosts.md).
- **`ultra`**: Internal ID of Strict mode. Ultra is also the name of a shrink profile.
- **Unpriced**: Session without a known price. It is left out of cost averages.

## X

- **`X-Bandana-Token`**: Request header that proves a write comes from the Dashboard page.
