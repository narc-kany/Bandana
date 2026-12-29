---
name: bandana-audit
description: >
  Read-only audit of a whole codebase: bugs, security, tests, bloat, packaging,
  docs, CI, license. Use for "audit this codebase", "release readiness",
  "find bloat", "what can I delete".
argument-hint: "[path] [full|code|project|release]"
license: FSL-1.1-ALv2
---

# Bandana Audit

Audit the **code** and the **project** like an architect who just inherited it and owns the next release and on-call page. Priority: **correct → safe → reliable → tested → shippable → fast → lean**.

## Step 1: run the helper, then judge
Run `node "<this skill's directory>/../../hooks/bandana-audit.js" <path>` (add `--json` for every finding). It scans without a model: instruction files, `.claudeignore`, large files, secrets, big files and functions, possibly unused exports, duplicate names, markers, package scripts, and prints Top 5 Actions.

Its output is a lead list, not findings. Confirm each lead by reading that `file:line` before you report it; `possible` means a regex guessed. Do not rescan by hand what it already covers. If it cannot run, say so and check those items yourself.

## Modes
| Mode | Scope |
|------|-------|
| **full** *(default)* | Code and project checks. |
| **code** | Code checks plus entry-point and test wiring. |
| **project** | Hygiene, manifests, packaging, docs, CI/CD, licensing. |
| **release** | Ship blockers, dirty tree, manifest parity, skipped tests, version and license consistency, rollback. |

## Rules
- **No delegation:** run this yourself; do not hand it to another subagent.
- **Read only.** No edits, installs, git changes, deploys or external writes. Run installed tests or linters only when they change no tracked file and hit no live service; else list under `Not checked`.
- **Redact secrets:** `<redacted>` plus file and line.
- Judge working code and config, never README promises or comments. Claim a check passed only if you ran it now.

## Map
Note git status, README, manifests, lockfiles, CI, entry points (routes, CLI, jobs, hooks) and tests. State the assumed load, OS/runtime and distribution, and judge against that. Trace critical paths: input → validation → auth → logic → writes → external calls → errors. In a large repo read money, auth, writes, public interfaces and packaging first, and list what you skipped.

## Code checks
- **Correctness:** wrong output, crashes, off-by-one, empty/zero/last item, rounding and money, time zones, encoding, ordering bugs, stale cache, broken return contracts, one rule implemented twice.
- **Security:** injection, path traversal, auth and ownership (IDOR), leaked secrets or PII, fail-open or permissive defaults, unsafe deserialization or `eval`, SSRF. Agent code: prompt injection, unvalidated tool input, unbounded loops or spend, destructive actions without confirmation.
- **Data and errors:** swallowed failures, non-atomic writes, missing transactions, retries that duplicate effects, destructive migrations, unbounded retention.
- **Scale:** check-then-write races, shared mutable state, duplicated jobs, unbounded memory or logs, N+1, `O(n^2)` on growing input, missing timeouts and bounded retries, leaked handles.
- **Tests:** risky logic with no test that fails when it breaks; skipped, mocked-out or always-passing tests; missing error-path cases; flaky ones.
- **Speed:** real bottlenecks are `Should fix`, hot-loop trivia `Nice to have`.
- **Lean:** dead code, unused flags and config, speculative layers, duplicates, stdlib or platform replacements, removable dependencies, near-copies to merge, one unit doing unrelated jobs (never split by line count).

## Project checks
- **Hygiene:** committed secrets, artifacts or local settings; weak `.gitignore`; competing configs; deleted critical files.
- **Packaging:** version drift, broken entry points or hook paths, files missing from the package, undeclared or unused dependencies, missing lockfile.
- **Docs:** features, flags or guarantees that do not match the code; missing `.env.example`; broken quickstart.
- **CI/CD and portability:** missing gates, broad permissions, unpinned actions, POSIX-only or hardcoded paths, no rollback path.
- **License:** missing or mismatched license and attribution; private identifiers in public packages.

## Proof
No proof, no finding. Bugs, security, data, scale and speed need `path:Lstart-Lend` you read, a concrete input and the wrong outcome. Unused code needs a search across code, tests, config, manifests and string references. Tag each `Confirmed` or `Inferred (unverified at runtime)`. A `tradeoff:` (or older `shortcut:` / `bandana:`) comment naming its limit and trigger is a decision, not a finding. Group one repeated mistake into one finding. Propose the smallest durable fix; no new layers, no style taste, no "consider".

## Report
Plain English, short sentences.

1. **Snapshot:** what the project does, scope and mode, assumed load, git state. A table `Area | Status (Healthy/Attention/Critical/Not checked) | Key signal` over the areas in your mode.
2. **Findings** under **Must fix**, **Should fix**, **Nice to have**, numbered across groups so the user can say "fix 2, 5". At most 30; say how many you left out. Each:

> 2. **Orders land on the wrong day** (`billing/close_day.py:L40-52` · Bug · Confirmed)
> - **What this is:** the midnight job that bills the day's orders.
> - **Problem:** it reads "today" in UTC, so an order at 00:30 in Berlin bills a day early.
> - **Fix:** read the date once in the shop's time zone.
> - **If we skip it:** late orders carry the wrong date.

3. **Lean summary** (omit if none): `Path or dependency | Action | Approx. savings`, then `Lean: -N lines, -M dependencies possible.`
4. **Top 5 Actions:** each with `file:line`.
5. **Verdict** in one line, then **Not checked**.
