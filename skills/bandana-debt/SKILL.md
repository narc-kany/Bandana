---
name: bandana-debt
description: >
  Scan the repo for deliberate `tradeoff:` comments (plus legacy `shortcut:`
  and `bandana:` markers) and output a ranked, plain-English debt ledger.
  One-shot read-only report unless asked to save to `BANDANA-DEBT.md`. Use for
  "bandana debt", "list tradeoffs", "what did bandana defer", "list the
  shortcuts", or /bandana-debt.
argument-hint: "[marker|path] [save]"
license: FSL-1.1-ALv2
disable-model-invocation: true
---

# Bandana Debt

Every deliberate compromise is marked in code with `tradeoff: <limit>, <when to upgrade>` (older code may use `shortcut:` or `bandana:`). Collect those markers into one ledger so temporary decisions do not quietly become permanent flaws.

## Read-only and evidence rules
- **No delegation:** run this yourself; do not hand it to another subagent.
- **Read-only by default:** Edit no code and leave git state untouched. Write `BANDANA-DEBT.md` only when the user explicitly asks to persist the ledger (or passes `save`).
- **Redact secrets:** If a marker comment accidentally includes a key, token, or credential, print `<redacted>` plus the file and line.
- **No invented metadata:** Pull ceilings, triggers, owners, and dates only from the scanned files or git output. Mark anything that depends on runtime traffic as `(unverified at runtime)`.

## 1. Scan

### Search command
Scope to the path the user names (default: whole repo). Skip `.git`, ignored paths (dependencies, build output, caches), and any existing `BANDANA-DEBT.md`.

**Inside a git repo** (covers tracked + non-ignored untracked files):
```sh
git grep --untracked -nE '(^|[[:space:]])(#|//|/\*|\*[[:space:]]|<!--|;|%|--[[:space:]])[[:space:]]*(tradeoff|shortcut|bandana):' -- ':!BANDANA-DEBT.md'
```

**Outside a git repo** (or when `git grep` is unavailable):
```sh
rg -n '(^|\s)(#|//|/\*|\*\s|<!--|;|%|--\s)\s*(tradeoff|shortcut|bandana):' -g '!BANDANA-DEBT.md'
```
*(Fallback without `rg`: `git grep --no-index --exclude-standard -nE ... -- ':!.git' ':!BANDANA-DEBT.md'`.)*

- **Custom marker:** If the user passes their own marker (for example `/bandana-debt TODO` or `/bandana-debt HACK`), swap `(tradeoff|shortcut|bandana)` for that exact word (case-insensitive with `-i` if requested).
- **Multi-line context:** Read 1–3 adjacent lines around each hit when a comment wraps across lines, so you do not miss an upgrade trigger on the next line.
- **Optional owner/date:** When helpful (or requested), run `git blame -L<line>,<line> --date=short <file>` per hit. Display `uncommitted` for new or unsaved lines rather than raw `00000000` output.

### Filter out false positives
Skip hits that are not deliberate code deferrals, and tally how many were skipped:
- Notes about UI or keyboard shortcuts (`// keyboard shortcut: Cmd+K`).
- Markdown bullets, skill docs, or prose explaining the comment convention itself (for example `agent.md`, `SKILL.md`, or README lines quoting `tradeoff: <limit>, <when to upgrade>`).
- String literals or URLs accidentally matching after escaping or copy-paste.

## 2. Classify each marker

Extract what the comment says without guessing:
- **Simplified:** what compromise was taken (short phrase).
- **Ceiling:** the stated limit or assumption (for example `100 items`, `single process`, `UTC only`).
- **Upgrade trigger:** the concrete condition that forces revisiting it (for example `>10k rows`, `multi-worker deploy`, `before EU launch`).

Tag every row with each status flag that applies (use `ok` when both ceiling and concrete trigger are present and uncrossed):

| Flag | Meaning |
|------|---------|
| `crossed` | Visible code, config, manifest, or stated load already exceeds the named ceiling *(add `unverified at runtime` if not confirmed statically)*. |
| `no-trigger` | Names no upgrade path or revisit condition. Most likely to be forgotten. |
| `vague-trigger` | Uses non-actionable phrasing (`later`, `eventually`, `when needed`, `if slow`, `someday`, `v2`). |
| `no-limit` | Names a future upgrade but leaves out the ceiling or assumption. |
| `legacy` | Uses older `shortcut:` or `bandana:` instead of `tradeoff:` *(informational note only, not a defect)*. |
| `ok` | States both a concrete ceiling and an actionable upgrade trigger. |

## 3. Output format

Write in **plain English**. Number rows continuously (`1..N`) across the whole ledger so the user can reply `"resolve 2 and 5"` or `"add triggers to 3"`.

Group rows by file, sorting **files with the highest-risk flags first** (`crossed` → `no-trigger` → `vague-trigger` → `no-limit` → `ok`). Place a short compact line for each marker:

`<N>. <file>:<line> [<flags>]: <what was simplified>. ceiling: <limit | missing>. upgrade: <trigger | missing>.` *(append `· <owner>, <YYYY-MM-DD>` when blame ran)*

Example:

**`billing/close_day.py`**
1. `billing/close_day.py:42` [`no-trigger`, `legacy`]: uses UTC date instead of tenant timezone. ceiling: single-region UTC. upgrade: missing. · `alice, 2026-09-14`

**`search/index.py`**
2. `search/index.py:118` [`crossed`]: linear in-memory scan of products. ceiling: `<500` items. upgrade: move to SQLite FTS above 500 items. *(Catalog fixture/seed already loads 1,200 items.)*
3. `search/index.py:204` [`ok`]: caches taxonomy map per process. ceiling: static categories. upgrade: reload on SIGHUP or move to Redis when admin editing ships.

End with:
- **Totals:** `<N> markers (<T> tradeoff, <S> shortcut, <B> bandana) · <C> crossed · <M> no-trigger · <V> vague-trigger · <L> no-limit.` *(omit `0` marker-type counts; if custom marker used, report `<N> <MARKER> markers`.)*
- **Verdict:** One line: `Clean ledger`, `Tracked: no urgent action`, or `Pay down first: <item numbers>`.
- **Filtered / not checked:** False positives skipped (`<K>`), plus anything not scanned (unrun blame, binary/generated files, or missing repo tools).

If nothing remains after filtering:
`No tradeoff debt found. Clean ledger.` followed by one line stating the scanned path/marker and any filtered hits.

## 4. Persist (only when asked)
When the user explicitly asks to save or passes `save`, write the report to `BANDANA-DEBT.md` (or their requested path) by **overwriting** the previous ledger cleanly rather than appending duplicates. Include the scan date and scanned scope at the top. Make no other edits.