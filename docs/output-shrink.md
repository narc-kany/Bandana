# Output shrink

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

Shrink trims long shell output before Claude reads it. It suits passing test runs, lockfile diffs, JSON dumps, build logs and retry spam. It is on by default in Light, Guard and Strict.

## 2. How it works under the hood

`hooks/bandana-shrink.js` runs at PostToolUse for Bash and PowerShell. It uses fixed rules and no model.

1. If the output is under the profile's threshold, nothing happens.
2. Otherwise it is trimmed by kind. Test runs keep every failure and count the passes. JSON keeps its keys and its ends. Logs fold repeated lines and keep errors and warnings. Lockfile diffs become a short summary.
3. The full output, with known secret shapes masked, is saved in `<config>/shrink-cache` for 24 hours, up to 20 MB in total.
4. A last line names the saved file, so Claude can open it. For a log it also says how many lines were left out, what most of them look like, and whether any mention a warning or error.

**A log of mostly one kind of line** (200 order rows, for example) keeps 20 lines at each end in every profile, plus every warning, every error and the few lines unlike the rest.

| Profile | Mode | Threshold | First and last lines kept | Error blocks |
|:-|:-|:-|:-|:-|
| Lite | Light | 20,000 characters | 100 and 100 | 60 |
| Standard | Guard | 12,000 characters | 60 and 60 | 40 |
| Ultra | Strict | 6,000 characters | 25 and 25 | 30 |

A persona can replace the profile. `senator`, `bernie` and `cadet` turn automatic shrinking off.

## 3. How to use it

- `/bandana shrink` shows the current setting.
- `/bandana shrink on`, `off` or `auto` changes it for this session.
- `BANDANA_SHRINK` or `"shrink"` in `config.json` sets it for every session.

## 4. Functional test results and measured effectiveness

Each sample went through the real hook with the Standard profile. "After" includes the footer line. Tokens are estimates (characters divided by 4).

| Output | Before | After | Saved | Over 98%? |
|:-|:-|:-|:-|:-|
| Lockfile diff | 5,769 | 55 | 99.1% | Yes |
| Lockfile diff, very large | 40,110 | 56 | 99.9% | Filter alone, see below |
| 450 passing tests | 4,373 | 65 | 98.5% | Yes |
| Retry spam | 5,100 | 51 | 99.0% | Yes |
| Indented JSON | 6,065 | 244 | 96.0% | No |
| Minified JSON | 5,611 | 244 | 95.7% | No |
| 450 tests with 1 failure | 4,578 | 200 | 95.6% | Filter alone, see below |
| PowerShell log, 400 lines | 6,376 | 2,013 | 68.4% | No |
| Build log | 5,891 | 2,083 | 64.7% | No |
| Source code diff | 7,064 | 7,064 | 0% | No, kept whole by design |

The failing test, the error in the JSON, the build warning and the PowerShell error were all still in the trimmed text.

**Two rows do not happen in a live session.** Claude Code saves output above about 30,000 characters itself, before the hook sees it. A failing test run exits with an error, and shrink does not filter failed commands. Those rows show what the filter would do with the text.

## 5. Limits, edge cases and when not to use it

- A failed command is passed through whole.
- **The trimmed text Claude sees is not redacted.** Only the saved log is. In the test, 14 fake keys were masked on disk and still visible in the text sent to Claude.
- A high percentage on one output is a small share of a session. In the fresh-task benchmark, shrink fired once or twice per session, and total tokens did not fall.
- When a command mixes prose files with loops or `echo`, shrink can cut lines you wanted. Read the file directly, or open the saved log.
- Claude often searches the saved log again after a trim. That costs one more request, which is cheaper than keeping a long log in every later request.
- Turn it off while you study a log line by line.
