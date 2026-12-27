# Other agent harnesses

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

Bandana is built for Claude Code. The same rules, guards and notes also work in other programs that run coding agents. Use this page to install them and to see what each one supports.

The band, the Dashboard buttons and the troopers' live run log need Claude Code.

## 2. How it works under the hood

Every other harness calls one file, `hooks/bandana-harness-adapter.js`:

```
harness  ->  bandana-harness-adapter.js --harness <name> --event <event>  ->  hooks/bandana-*.js
```

The adapter reads the harness's JSON, asks the hook that Claude Code uses too, and answers in the harness's own format. It holds no rules.

| Event | Hooks behind it |
|:-|:-|
| `session-start` | Rules, plan, notes, codebase map, knowledge graph |
| `prompt` | `/bandana` commands and reminders |
| `pre-tool` | Guards for destructive commands, secret files and large reads |
| `post-tool` | Output shrink, repeated failure warning, knowledge graph |
| `pre-compact` | What the summary must keep |
| `subagent` | Rules for a subagent |
| `stop` | Notes of the turn |

Mode and persona are kept per harness, in `<config>/harness/<name>`. Switching Bandana off in one does not switch it off in another. The Codex plugin is an exception: it loads the same hook file as Claude Code and keeps its state in its own plugin folder. So `/bandana off` in Codex does not stop the guard that `--harness codex` adds. To stop it, remove its entry from `.codex/hooks.json`, or set `BANDANA_GUARD_DESTRUCTIVE=0`, `BANDANA_GUARD_SECRETS=0` and `BANDANA_GUARD_READ=0`.

The manifests and rule files are generated from `.claude-plugin/plugin.json`, `AGENT.md` and `commands/*.toml`:

```
node scripts/sync-harnesses.js --check
node scripts/sync-harnesses.js --write
```

## 3. How to use it

### Install

Run this in a checkout of Bandana. It writes the hook file for that harness into your project and keeps the hooks you already have:

```
node scripts/sync-harnesses.js install --harness <name> --target <project folder>
```

Use `all` for every harness. A file that is not plain JSON, or that has another shape, is left as it is and reported.

The hook files name the checkout by its full path. Keep the checkout where it is, and do not commit these files for other people. If you move the checkout, run the command again.

| Harness | Folder in this repository | Install |
|:-|:-|:-|
| Claude Code | `.claude-plugin/` | `claude --plugin-dir <checkout>` |
| Codex | `.codex-plugin/` | The plugin loads rules and notes. `--harness codex` adds the guard to `.codex/hooks.json` |
| Cursor | `.cursor/` | `--harness cursor` |
| Devin | `.devin-plugin/` | `--harness devin` writes `.devin/hooks.v1.json` |
| GitHub Copilot | `.github/` | `--harness copilot` writes `.github/hooks/bandana.json` |
| Grok Build | `.grok-plugin/` | `--harness grok`, then `/hooks-trust` in Grok |
| Kimi Code | `.kimi-plugin/` | `kimi plugin install <checkout>` |
| Kiro | `.kiro/` | `--harness kiro` |
| OpenClaw | `.openclaw/` | `openclaw plugins install --link <checkout>/.openclaw` |
| OpenCode | `.opencode/` | `--harness opencode` |
| Qoder plugin | `.qoder-plugin/` | Install the checkout as a Qoder plugin |
| Qoder project | `.qoder/` | `--harness qoder` |
| Windsurf | `.windsurf/` | `--harness windsurf` also adds a rule file |

Codex, Cursor, Grok and Qoder also accept your home folder as `--target`, for all projects.

To remove it, delete the entries that contain `bandana-harness-adapter.js` from the hook file. For OpenCode, delete `.opencode/plugins/bandana.js`.

### What each harness supports

| Harness | Rules | Guard answer | Shortens long output | Notes from the transcript |
|:-|:-|:-|:-|:-|
| Claude Code | Session start | Ask or refuse | Yes | Yes |
| Codex | Session start | Refuse | No | Yes |
| Cursor | Session start, or the rule file | Ask for shell commands, else refuse | No | No |
| Devin | Session start | Refuse | No | No |
| GitHub Copilot | Session start | Refuse | Yes, when the result comes as an object | No |
| Grok Build | Session start | Refuse | No | No |
| Kimi Code | `systemPromptPath` | Refuse | Yes | No |
| Kiro | Session start and steering file | Refuse, status 2 | No | No |
| OpenClaw | First prompt of a session | Refuse | No | No |
| OpenCode 1 | System prompt | Refuse | Yes | No |
| OpenCode 2 | `AGENTS.md` | Refuse | No | No |
| Qoder | Every prompt | Ask or refuse | Yes | Yes |
| Windsurf | Rule file | Refuse, status 2 | No | No |

"No" under output means that Bandana can check a command before it runs, but does not replace what the command printed. The knowledge graph still records the call.

In Cursor, `.cursor/rules/bandana.mdc` turns the session rules of the hooks off, so that they are not sent twice. While it exists, `/bandana lite` and the other levels have no effect there. The installer does not add that file.

## 4. Functional test results and measured effectiveness

`tests/harnesses.test.js` runs 19 tests. They send each harness's payload to the real adapter and check that:

- reading `.env`, searching it, and deleting a folder recursively are refused or asked about in the right format
- a harmless command passes with no output
- broken input ends with status 0 and no output
- the commands in the manifests run as written
- the OpenCode and OpenClaw entries load in Node.js
- the installer keeps existing hooks and can run twice

**These are simulated payloads.** None of the other harnesses was tried live. The formats come from each vendor's documentation, read on 2026-12-27. These points could not be confirmed there:

- **Windsurf:** the payload field names
- **Devin:** the variable that holds the plugin folder. Three likely names are tried
- **Grok Build:** whether it reads `.grok-plugin/`, and whether it passes on text from a session start. Its documentation names other manifest folders
- **Kiro:** the name of the prompt event for files in `.kiro/hooks/`, so that file leaves it out
- **OpenCode 2:** the prompt hooks, which are not used for that reason

## 5. Limits, edge cases and when not to use it

- After installing, ask the agent to read a `.env` file in a test project. If it can, the hooks are not active.
- Most harnesses go on when a hook cannot start. The guard is then silent. Kiro does the opposite: when Node.js or the checkout is missing, it refuses every tool call.
- Harnesses without "ask" refuse a destructive command outright. Run it yourself if you want it.
- The large-read check runs only in Claude Code, Qoder and OpenCode, whose read tools take line ranges.
- OpenCode and OpenClaw start `node` from your PATH for each call, and never one that lies in the project. The other harnesses start `node` through their own shell. On Windows that shell may prefer a `node.exe` in the project folder, so do not install the hooks into a repository you do not trust.
- The guards read command text. They are not a sandbox.
