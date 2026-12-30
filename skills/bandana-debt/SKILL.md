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
- **Work alone:** do this yourself in the current conversation.
- **Read-only by default:** Edit no code and leave git state untouched. Write `BANDANA-DEBT.md` only when the user explicitly asks to persist the ledger (or passes `save`).
- **Redact secrets:** If a marker comment accidentally includes a key, token, or credential, print `<redacted>` plus the file and line.
- **No invented metadata:** Pull ceilings, triggers, owners, and dates only from the scanned files. Mark anything that depends on runtime traffic as `(unverified at runtime)`.

## 1. Scan
Scope to the path the user names (default: the whole repository). Use the read-only search tool to find comment lines that contain `tradeoff:`, `shortcut:` or `bandana:`. Leave out ignored folders (dependencies, build output, caches) and any existing `BANDANA-DEBT.md`.

- **Custom marker:** if the user names their own marker, such as TODO or HACK, search for that word instead.
- **Multi-line context:** read 1 to 3 lines around each hit, so you do not miss an upgrade trigger on the next line.

### Filter out false positives
Skip hits that are not deliberate code deferrals, and count how many you skipped:
- Notes about keyboard or interface shortcuts.
- Documentation or skill text that only explains the comment convention.
- Text inside strings or web addresses that matches by accident.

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

`<N>. <file>:<line> [<flags>]: <what was simplified>. ceiling: <limit | missing>. upgrade: <trigger | missing>.`

Example:

**`billing/close_day.py`**
1. `billing/close_day.py:42` [`no-trigger`, `legacy`]: uses UTC date instead of tenant timezone. ceiling: single-region UTC. upgrade: missing.

**`search/index.py`**
2. `search/index.py:118` [`crossed`]: linear in-memory scan of products. ceiling: `<500` items. upgrade: move to SQLite FTS above 500 items. *(Catalog fixture/seed already loads 1,200 items.)*
3. `search/index.py:204` [`ok`]: caches taxonomy map per process. ceiling: static categories. upgrade: reload on SIGHUP or move to Redis when admin editing ships.

End with:
- **Totals:** `<N> markers (<T> tradeoff, <S> shortcut, <B> bandana) · <C> crossed · <M> no-trigger · <V> vague-trigger · <L> no-limit.` *(omit `0` marker-type counts; if custom marker used, report `<N> <MARKER> markers`.)*
- **Verdict:** One line: `Clean ledger`, `Tracked: no urgent action`, or `Pay down first: <item numbers>`.
- **Filtered / not checked:** False positives skipped (`<K>`), plus anything not scanned (binary or generated files, or folders you could not read).

If nothing remains after filtering:
`No tradeoff debt found. Clean ledger.` followed by one line stating the scanned path/marker and any filtered hits.

## 4. Persist (only when asked)
When the user explicitly asks to save or passes `save`, write the report to `BANDANA-DEBT.md` (or their requested path) by **overwriting** the previous ledger cleanly rather than appending duplicates. Include the scan date and scanned scope at the top. Make no other edits.