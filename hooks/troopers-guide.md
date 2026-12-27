# Troopers: when to delegate

Three bandana subagents (Claude Code: `bandana:trooper-scout`, `bandana:trooper-builder`, `bandana:trooper-reviewer`). Each returns a fixed, short format, so the main conversation keeps its context over many delegations.

| Need | Send it to | You get back |
|---|---|---|
| Where is X, what uses Y | `trooper-scout` | `path:line` rows, or `No match.` |
| A small change in 1-2 known files | `trooper-builder` | a receipt of the edited regions and a verify command, or `too-big.` / `needs-confirm.` / `ambiguous.` |
| A review of a diff, branch or file | `trooper-reviewer` | one line per finding, worst first, or `No issues.` |

## Models

Scout runs on `haiku` (finding is cheap work), reviewer on `sonnet` (misses are expensive; each review costs more than on haiku), builder on the session's own model.

## Chaining

1. Scout first when the location is unknown; pass its rows to the builder.
2. Run the builder's verify command yourself: it cannot run commands.
3. Send the result to the reviewer before you report the work as done.

## Do it yourself instead when

- the task is a single grep or a single small edit you can do as fast,
- the change spans 3 or more files or needs a design decision,
- the user is waiting on a conversation, not a lookup.

A builder refusal is an answer, not a failure: settle the question, then send it again.
