# Memory and ReCAP

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

**Memory** keeps short project notes between sessions: decisions, edited files, failed commands and open risks. **ReCAP** keeps a plan with steps, so a long task survives compaction.

Use memory for facts you would otherwise repeat. Use ReCAP for work with several steps that may outlast one context window.

The [Knowledge Graph](knowledge-graph.md) is a separate store beside the notes. It records how files, commands, errors and fixes relate, also without a plan.

## 2. How it works under the hood

- **Store:** a graph of notes and links in `<config>/mem/<project hash>.jsonl`. SQLite is optional (`"mem": {"backend": "sqlite"}`).
- **Capture:** `hooks/bandana-mem-capture.js` runs at the Stop hook. It records edited files, commands, the first error line, closing risk lines, the branch and `tradeoff:` comments. No model is called.
- **Recall:** at session start and on request, by keyword ranking plus one step along the links. The budget is about 400 tokens.
- **PreCompact:** `hooks/bandana-precompact.js` tells the compaction what to keep: the plan, the active step, the last checkpoint and the persona.
- **Plan loop:** Prune finished steps, Reuse what exists, Synthesize results upward.

## 3. How to use it

| Command | Effect |
|:-|:-|
| `/bandana mem remember <text>` | Save a note. |
| `/bandana mem recall <words>` | Search notes. |
| `/bandana mem list`, `show`, `pin`, `supersede`, `forget` | Read and curate. |
| `/bandana mem compact` | Remove expired closed notes. Same as `Condense` in the strip. |
| `/bandana mem plan <goal> --steps "a\|b"` | Start a plan. |
| `/bandana mem pop --obs "<result>"` | Finish the current step and move on. |
| `/bandana mem tree` | Show the plan. |
| `/bandana mem purge` | Dry run. Add `--confirm` to delete. |

The browser's **Memory** tab shows the same notes. Turn memory off with `/bandana mem off` or `BANDANA_MEMORY=off`.

## 4. Functional test results and measured effectiveness

All 4 checks passed (one for Condense, two for ReCAP, one for Memory).

- Finishing step 1 marked it done and made step 2 active.
- The PreCompact text was about 166 estimated tokens. It named the active step and the checkpoint ID.
- The resume block after compaction was about 144 estimated tokens.
- A goal of more than 3,600 characters was held to 720.
- One recall returned about 58 estimated tokens.
- A fake GitLab key inside a note was stored as `[REDACTED]`.
- Condense shrank a small store from 842 to 780 bytes and kept every open, pinned and recent note.

These tests show that the plan and notes are kept. They do not measure whether Claude solves tasks better with them.

## 5. Limits, edge cases and when not to use it

- Redaction covers known key shapes. A random string without a label is stored as typed, so keep secrets out of notes.
- Memory turns itself off when the `claude-mem` plugin is active. `BANDANA_MEMORY=on` overrides that.
- Condense affects saved notes. To shorten the chat, use Claude Code's `/compact`.
- A plan adds text to later prompts. Skip it for a task you can finish in one or two turns.
