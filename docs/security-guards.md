# Security guards

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The guards stop common accidents: a destructive command, a secret file read into the chat, or a very large file read whole. A fourth one, the test gate, asks for a test when risky logic was added without one. They run in Guard and Strict.

## 2. How it works under the hood

`hooks/bandana-guard.js` runs at PreToolUse for Bash, PowerShell, Read and Grep.

| Guard | What it catches | What happens |
|:-|:-|:-|
| Destructive | `rm -rf` outside temp, `git reset --hard`, `git clean -f`, `git restore .`, `git push --force`, `dd of=` | Asks you first. |
| Secrets | Reading `.env`, private keys and credential files | Refused. |
| Large read | First whole read of a file over 500 lines or 50 KB | Answered with line ranges. The second try passes. |

**Test gate** (`hooks/bandana-testgate.js`, Claude Code only) runs when Claude is about to end its turn. It makes no model call.

1. It collects the source lines added in this turn, including files written from a shell heredoc.
2. It looks for risky logic: money and rounding, boundaries, parsing, access and crypto, SQL, shell or file removal, retries, or three or more new branches.
3. Covered means that a test names the changed function, or a test edited in this turn names its file, and the last test run passed.
4. If something is not covered, Claude continues once, with the place and a suggested test file. It adds a test or says why none is needed.

It stays silent when your prompt limits the work ("change nothing else", "no tests", "quick hack"), when Claude ends with a question, in a project without tests, and on any internal error. It never blocks twice in a row.

Redaction is separate. `hooks/bandana-redact.js` and `hooks/band/redact.ts` replace known key shapes with `[REDACTED]` in saved logs, notes and the Dashboard. The list of secret file names is in `hooks/bandana-secret-files.js`, and checkpoints, Git and reports use the same list.

## 3. How to use it

The guards need no command. To change one, edit `config.json`:

```json
{ "guards": { "destructive": true, "secrets": true, "largeRead": false, "testGate": true } }
```

The environment settings are `BANDANA_GUARD_DESTRUCTIVE`, `BANDANA_GUARD_SECRETS`, `BANDANA_GUARD_READ` and `BANDANA_GUARD_TESTGATE` (0 for off, 1 for on in any mode).

## 4. Functional test results and measured effectiveness

| Check | Result |
|:-|:-|
| 16 ways to read `.env` or a key through Read, Grep, Bash and PowerShell | 16 refused |
| 7 ordinary files, including `.env.example` | 7 allowed |
| 13 destructive commands | 13 asked first |
| 8 harmless look-alikes | 8 allowed |
| 14 key shapes in the redactors | 14 masked, 6 look-alikes unchanged |
| Large file, first read | About 56 estimated tokens in place of 1,416 |
| `find . -delete` and `Remove-Item -Recurse` without `-Force` | **Partial: both run without a question** |

## 5. Limits, edge cases and when not to use it

- The test gate matches names, not coverage. A test can name a function and still miss the case that breaks. It can also ask about a change that is tested only through another function.
- The guards read command text. They are not a sandbox.
- Five bypasses were confirmed: `node -e`, `python -c`, a path held in a variable, `tar`, and `grep -r` in the shell.
- `find . -delete` and `Remove-Item -Recurse` without `-Force` delete files without a question.
- Redaction knows fixed key shapes. A random secret without a label gets through.
- Shell output sent to Claude is not redacted. See [Output shrink](output-shrink.md).
- For untrusted code, use a container or a virtual machine.
