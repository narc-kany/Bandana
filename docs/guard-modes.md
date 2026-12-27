# Guard modes

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

A guard mode sets how strictly Claude follows Bandana's rules and whether the safety checks run.

| Strip label | Internal ID | Use it when |
|:-|:-|:-|
| Off | `off` | You want plain Claude Code. |
| Light | `lite` | You want the code built as asked, with a cheaper option named in one line. The safety checks stay off. |
| Guard | `full` | Daily work. This is the default. |
| Strict | `ultra` | The request may be larger than it needs to be, and you want scope questioned before code is written. |

## 2. How it works under the hood

- `hooks/bandana-activate.js` runs at SessionStart (startup, resume, clear and compact). It prints the rules for the active mode, then the codebase map and recalled notes, inside a budget of 2,500 estimated tokens (`BANDANA_START_BUDGET` or `"startBudget"`).
- `hooks/bandana-mode-tracker.js` runs at UserPromptSubmit and handles `/bandana ...`.
- The active mode is stored in `~/.claude/.bandana-active`, with one file per project in `~/.claude/bandana-modes/`, named by a hash of the project path.
- The rules come first and hold no date, session ID or temp path. That keeps the start of the prompt identical between sessions, so the provider's prompt cache can reuse it.
- `hooks/bandana-guard.js` checks the mode on each tool call and acts in Guard and Strict.

Default mode, highest priority first: `BANDANA_DEFAULT_MODE`, then `"defaultMode"` in `config.json`, then `full`.

## 3. How to use it

- **Strip:** open the menu named after the current mode and pick another.
- **Commands:** `/bandana lite`, `/bandana full`, `/bandana ultra`, `/bandana off`. The phrases `stop bandana` and `normal mode` also turn it off when they are the whole message.
- **Quiet display:** `"hideStatus": true` or `BANDANA_HIDE_STATUS=1` hides the status line and the strip's figures. The controls and the rules stay.

## 4. Functional test results and measured effectiveness

7 of 7 checks passed.

| Mode | Text added at session start | Estimated tokens |
|:-|:-|:-|
| Off | 0 bytes | 0 |
| Light | about 2,985 characters | 747 |
| Guard | about 2,918 characters | 730 |
| Strict | about 2,984 characters | 746 |

These sizes are the rules alone, measured on 2026-12-27. The codebase map adds up to about 225 tokens, and saved notes add more, up to the budget.

- Two sessions started 1.1 seconds apart got byte-identical text. Changing a source file altered the text only from the codebase map onward.
- `hideStatus` left the injected text unchanged.
- "add a normal mode toggle" inside a request did not switch the mode.
- The guards refused a `.env` read in Guard and Strict, and allowed it in Off and Light.
- In a live one-request test on Haiku, the whole plugin in Guard mode added 2,151 tokens to a prompt of 23,378. That was an earlier build with shorter rules and longer descriptions. It is more than the rules alone because it also includes the plugin's skill, agent and command descriptions.

## 5. Limits, edge cases and when not to use it

- Light, Guard and Strict cost about the same at session start. Changing mode does not save tokens on the prompt.
- The modes are instructions to a model. The deterministic parts are the guards and the output filter.
- Choose Off for a quick question where a sign-off line and about 2,000 extra tokens per request bring you nothing.
