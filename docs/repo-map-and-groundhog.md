# Repo map and Groundhog

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The **repo map** lists what already exists in the project, so Claude can reuse a function or read only the lines it needs. **Groundhog** notices repeated failures and other waste, and warns once.

## 2. How it works under the hood

**Repo map** (`hooks/bandana-map.js`)
- Finds top-level functions, classes and exports with one pattern per language, across up to 4,000 files.
- Adds a short list to the session start text. It includes the `package.json` scripts and the test files.
- Caches results, and reads only edited files again.

**Groundhog** (`hooks/bandana-groundhog.js`)
- Runs at the Stop hook, after each turn, with no model call.
- `hooks/bandana-loop.js` also runs after a failed Bash or PowerShell command. The second time the same command fails the same way, Claude is told so inside the turn.
- Looks for retry loops, rework, corrections, duplicate reads and long output that was not trimmed.
- Keeps events in `<config>/groundhog/` and saved rules in `<config>/guardrails/`.

## 3. How to use it

| Command | Effect |
|:-|:-|
| `node hooks/bandana-map.js --find <name>` | File and line range of one symbol. |
| `node hooks/bandana-map.js --file <path>` | Outline of one file. |
| `/bandana groundhog` | Estimated waste by type. |
| `/bandana groundhog guardrails` | Preview rules drafted from repeated waste. |
| `/bandana groundhog guardrails apply` | Save them for new sessions in this project. |
| `/bandana groundhog reset` | Clear history and saved rules. |

`BANDANA_GROUNDHOG` accepts `on`, `off` or `nudge` (warn without a log).

## 4. Functional test results and measured effectiveness

**Repo map:** 2 of 2 checks passed. Line ranges were right for JavaScript, TypeScript and Python, and an edit was picked up. Lookups on this repository, in estimated tokens:

| Lookup | Map answer | Whole file | Saved |
|:-|:-|:-|:-|
| `--find destructive` | 16 | 4,396 | 99.6% |
| `--find checkReusable` | 13 | 9,143 | 99.9% |
| `--find brief` | 9 | 7,517 | 99.9% |
| `--file hooks/bandana-reuse.js` | 323 | 3,787 | 91.5% |
| `--file hooks/bandana-agent-logs.js` | 737 | 9,143 | 91.9% |

The saving assumes the whole file would have been read. You still need to read the lines you plan to change.

**Groundhog:** 3 checks passed and 1 failed.
- Three identical failures gave one warning of about 52 estimated tokens. Two failures gave none.
- Report, preview, apply and reset all worked.
- **Failed in that test, fixed since:** loops of PowerShell commands were not detected. A unit test now covers them.

## 5. Limits, edge cases and when not to use it

- The map uses patterns, so nested or dynamically created functions can be missed.
- The warning inside a turn covers failed commands only. Warnings about other waste arrive with your next prompt.
- Waste figures are estimates (characters divided by 4).
- Read the drafted guardrails before you apply them, because every new session in the project loads them.
