---
name: bandana-help
description: >
  Quick reference card for Bandana levels, skills, personas, troopers, memory,
  shrink, groundhog, configuration, and update steps. One-shot display; changes
  no mode or files. Use for /bandana-help, "bandana help", or "how do I use
  bandana".
license: FSL-1.1-ALv2
disable-model-invocation: true
---

# Bandana Help

Display this reference card when invoked and stop. One-shot read-only card: do **not** change mode, write flag files, edit repo files, or persist anything.

## Levels

| Level | Trigger | What changes |
|-------|---------|--------------|
| **Lite** | `/bandana lite` | Build what was asked without pushing back; name any lower-cost tier (`T1–T5` or smaller core) in one line and let the user pick. |
| **Full** | `/bandana` *(or `/bandana full`)* | Pragmatic Architect mode: `Prune → Reuse → Synthesize` selection, smallest clear diff, focused check for new non-trivial logic, and required 1–2 line sign-off. Default. |
| **Ultra** | `/bandana ultra` | Audits the request before any code is written and pushes back on unjustified scope, then applies `full` to the approved scope. |

Level persists until changed or session end.

## Skills

| Skill | Trigger | What it does |
|-------|---------|--------------|
| **bandana** | `/bandana [lite\|full\|ultra\|off]` | Pragmatic Architect mode: right fix, smallest clear diff, `tradeoff:` markers, and skipped/risk sign-off. |
| **bandana-review** | `/bandana-review` | Quality review of a diff: bugs, security, load, missing tests, speed, and what to cut, with fixes per finding. |
| **bandana-audit** | `/bandana-audit [path] [full\|code\|project\|release]` | Read-only code and project audit (bugs, security, scale, tests, lean, hygiene, packaging, docs, CI, licensing), ranked in plain English. |
| **bandana-debt** | `/bandana-debt [marker\|path] [save]` | Harvests `tradeoff:` comments (plus legacy `shortcut:` / `bandana:`) into a risk-ranked ledger; writes `BANDANA-DEBT.md` only when asked or with `save`. |
| **bandana-task-to-pr** | `/bandana-task-to-pr [task\|#issue\|id]` | Plan, your "go", isolated worktree, tests, pull request, then rounds of fresh review. Stops when it is ready for you to merge. |
| **bandana-gain** | `/bandana-gain` | Measured (paired benchmark) and estimated (output filter) figures from this machine, kept apart. |
| **bandana-help** | `/bandana-help` | This reference card. |

**Host invocation:** Claude Code and OpenCode use the slash-command forms above (OpenCode ships them as slash commands). Codex CLI and the IDE extension use `$bandana:bandana`, `$bandana:bandana-review`, `$bandana:bandana-help` (or the `/skills` picker).

## Deactivate
Run `/bandana off`, or say `"stop bandana"` or `"normal mode"`. Resume anytime with `/bandana`.

## Band (Claude Code)

| Command | What it does |
|---------|--------------|
| `/bandana band` | Toggle the status band above the prompt (level stays). |
| `/bandana band on\|off` | Set band visibility directly. |
| `hideStatus` / `BANDANA_HIDE_STATUS` | Hides the statusline, and the band's badges and figures. The controls stay. |
| `/bandana band import` | Add past Claude Code sessions (cost, agent time, tokens) to the board. |

The band is two rows: level, persona and checkpoints, then the figures and the other controls. It calls the levels `Off` (off), `Light` (lite), `Guard` (full) and `Strict` (ultra). The commands keep the level names above. One panel opens at a time.

| Control | What it does |
|---------|--------------|
| `Guard ▾` (the current level) | Picks the level. |
| `Persona ▾` (or the active persona) | Picks a persona and level, turns it off, or resets to your default. |
| `Checkpoint` | Saves a snapshot of the project's files (and a screenshot). |
| `Rollback` | Restores this session's last manual checkpoint after a `Confirm`. It takes a backup first, and removes files created since the checkpoint only when that backup holds them. |
| `Troopers` | Shows what the three troopers are doing in this session, with `Build`, `Review`, `Debt` and `Audit` buttons to start them. |
| `Dashboard` | Opens the local page: charts, sessions, checkpoints, diffs, `Copy summary` and `Saved HTML`. |
| `Tools ▾` → `Condense` | Compacts the memory graph, as `/bandana mem compact` does. Use `/compact` for the chat. |
| `Tools ▾` → `Review` / `Debt` / `Audit` | Starts `trooper-reviewer` (diff) or `trooper-scout` (markers, project audit). Only the short report comes back to the chat. The typed `/bandana-review`, `/bandana-debt` and `/bandana-audit` still run in the chat; without arguments they show the last report again while no relevant file changed (`fresh` runs them anew). |
| `Tools ▾` → `Build` | Puts a hand-off to `trooper-builder` in the prompt box. Nothing runs until you press Enter. |
| `Details ▾`, or the figures | Shows spend, tokens, agent time and session details, plus open callers and failed tests. |

**Checkpoints.** Snapshots stay on this machine (in the repo's `.git`, or the Bandana config folder for folders without git). They are **not redacted**, because a rollback needs the exact files. `.env`, key and credential files are left out and never restored or removed. A rollback covers the whole repo; submodule contents are not included.

Screenshots capture the primary screen on each manual checkpoint and are **not redacted**. Turn them off, or change how many unpinned checkpoints are kept per project (30), in the config file:

```json
{ "checkpoints": { "captureScreenshot": false, "keep": 30 } }
```

`BANDANA_CHECKPOINT_SCREENSHOT=0|1` overrides `captureScreenshot`.

## Personas

Reply layers that change *how* replies read, never *what* gets built. Works at any level or with Bandana off.

| Persona | Technique | Levels |
|---------|-----------|--------|
| **barbarian** | Condense: answer first, no ceremony, every technical fact verbatim. | `barbarian` (default), `berserker` (fragments, each fact once), `neanderthal` (Classical Chinese) |
| **ste100** *(ASD-STE100)* | Simplified Technical English: one word one meaning, short active sentences. | `cadet` (foundations), `captain` (default, strict STE), `sully` (12-word sentences, Status / Action / Verify) |
| **jev** | Typed decisions with confidence and exact evidence. | `noul` (default: atomic YES / NO / UNKNOWN rows), `choice` (bounded options with `not_for`), `tribunal` (facts → rubric → APPROVE / REJECT / BLOCK / ESCALATE) |
| **senator** | Prompt refinement before building. | `senator` (default: up to 5 grouped questions with defaults; `"proceed"` accepts), `bernie` (cross-examination and Locked Specification sign-off; `"force"` skips) |

Names come from `personas/registry.json` and each name's levels from `personas/<name>/persona.json` (today 4 personas, 11 levels). `/bandana-persona` is the same as `/bandana persona`.

| Command | What it does |
|---------|--------------|
| `/bandana persona` or `... list` | List personas and levels, and the active one. |
| `/bandana persona status` | Active persona, its source (session, env, config) and prompt file. |
| `/bandana persona <name> [level]` | Switch on for this session. |
| `/bandana persona preview <name> [level]` | Show the prompt text without switching it on. |
| `/bandana persona default <name> [level]` | Default for new sessions. |
| `/bandana persona default off` | Clear that default. |
| `/bandana persona off` | Off for this session (or say `"stop <name>"`). Level stays. |
| `/bandana persona reset` | Drop the session choice; env or config applies again. |

**Precedence:** `BANDANA_PERSONA=barbarian` (or `barbarian:berserker`) > `"persona"` in config file > none. Persists in Claude Code, Codex, Copilot, Qoder, CodeBuddy, Cursor *(now Grok Build)* (hooks), OpenCode, pi, and Hermes. Rule-file-only hosts have no personas.

## Troopers (Claude Code)

Three subagents with compressed, fixed-format output:

| Subagent | Use for |
|----------|---------|
| **trooper-scout** | Locate files/callers (`where is X` / `what calls Y`). Read-only `path:line` rows. |
| **trooper-builder** | Surgical 1–2 file edit. Returns a diff receipt. |
| **trooper-reviewer** | Review a diff or file. One line per finding. |

Run `/bandana troopers` to see when to delegate. Only `trooper-builder` receives Bandana rules; scout and reviewer receive no injected rules or persona.

## Memory

Local per-project notes and the session's ReCAP plan. Default store: JSONL (`"mem": {"backend": "sqlite"}` opts into SQLite; `/bandana mem migrate-sqlite` copies older `.db` notes into JSONL). At the end of a turn it records edited files, commands, the first error line, closing risk lines, the branch and `tradeoff:` / `shortcut:` / `bandana:` comments. Redaction is best effort: known secret shapes are stored as `[REDACTED]`, but an unusual secret can get through.

`/bandana mem <verb>` or `/bandana-mem <verb>`. The text verbs also work as `/bandana <verb>`.

| Verbs | What they do |
|---------|--------------|
| `remember`, `recall`, `super recall` | Save a note; search (`super recall` adds timeline and 2-hop links). |
| `timeline`, `expand`, `supersede`, `forget` | Read around or in full; replace or delete a note. |
| `status`, `on`, `off` | State of the store; switch memory. |
| `list`, `show`, `neighbors` | Read notes and links. |
| `pin`, `unpin`, `link`, `unlink`, `compact` | Curate the graph. |
| `export`, `migrate-sqlite`, `purge` | Copy out, import, delete (`purge` is a dry run without `--confirm`). |
| `kg slice`, `kg node`, `kg stats`, `kg rebuild-static` | Knowledge graph: ranked context, one node, size, new source index. |
| `plan`, `push`, `pop`, `refine`, `tree`, `context` | ReCAP: plan a goal, step into and out of subtasks. |

**Prompt only:** `purge`, `forget`, `on`, `off`, `migrate-sqlite`, `export`. Only the user can run them.

**ReCAP CLI:** the model moves its plan mid-turn with `node "<path>/hooks/bandana-mem.js" --project "<dir>" --session <id> <verb>`; the session context shows the exact command while a plan is open. Quote values: `--steps "s1|s2"`.

Settings: `BANDANA_MEM_BUDGET` (context characters, 2400), `BANDANA_MEM_REMIND_EVERY` (prompts between plan reminders, 10), `BANDANA_MEM_MAX_DEPTH` (5).

On by default; yields automatically only to `claude-mem`. Override with `BANDANA_MEMORY=on|off` or `"memory": "on"|"off"` in config. Uninstall keeps notes unless `--purge`.

## Shrink (Claude Code)

Trims long Bash and PowerShell output before Claude reads it, by kind: test runs keep every failure and count the passes; diffs and git status are grouped; JSON keeps its keys and ends; logs fold repeats. When it trims, the redacted full output is saved for 24 h and the last line names the file. Never touches prompts or replies.

| Command | What it does |
|---------|--------------|
| `/bandana shrink on\|off\|auto` | Set for this session. |
| `/bandana shrink` | Report active setting and profile. |

`auto` (default) is on in Light, Guard and Strict, except for a persona level that sets `"auto": false` (`senator`, `ste100:cadet`); the caps tighten in that order. Output above about 30,000 characters is saved by Claude Code itself and failed commands are not filtered, so shrink acts below that, on commands that succeed. Lite, Standard and Ultra are **shrink profiles**, not the Guard Modes. **Precedence:** session > `BANDANA_SHRINK=on|off|auto` > `"shrink"` in config; a persona's `persona.json` may set `"shrink": {"auto", "threshold", "head", "tail", "errors"}`.

## Guards (Claude Code, Guard and Strict)

| Check | What happens | Off switch (config.json `"guards"`, or env) |
|-------|--------------|------------------|
| `rm -rf` outside temp, `git reset --hard`, `git clean -f`, `git restore .`, `git checkout -- .`, `git push --force` (`--force-with-lease` passes), `dd of=` | asks first | `destructive`, `BANDANA_GUARD_DESTRUCTIVE=0` |
| reading or searching `.env`, private keys, credential files (Read, Grep, shell, also inside `bash -c` and similar) | refused; a folder-wide Grep gets a glob that leaves them out | `secrets`, `BANDANA_GUARD_SECRETS=0` |
| first whole read of a file over 500 lines or 50 KB | answered with its line ranges; the second try passes | `largeRead`, `BANDANA_GUARD_READ=0` |
| a turn added risky logic (money, boundaries, parsing, access, SQL, retries, 3+ branches) that no passing test names | Claude continues once: adds a short test or says why none is needed. Silent when the prompt limits the work | `testGate`, `BANDANA_GUARD_TESTGATE=0` |

A safety net, not a sandbox: scripts, `python -c` or `node -e`, a path held in a variable, `tar`, `mv`, `curl -T`, `dd if=` and a folder-wide shell `grep -r` get past it. **Find code:** `node hooks/bandana-map.js --find <symbol>` or `--file <path>`.

**Prompt cache:** Details shows read share and write/read ratio. Switching model (you get a toast) or `/reload-plugins` (no event, so no warning) drops a warm cache.

## Groundhog

Detects wasted turns (rework, retry loops, corrections, duplicate reads, unshrunk output) at turn end, warns inside the turn when a shell command fails twice the same way, and distills repeat patterns into project rules.

| Command | What it does |
|---------|--------------|
| `/bandana groundhog` | Show estimated wasted tokens by type plus top files and commands. |
| `/bandana groundhog guardrails` | Preview rules drafted from recurring waste. |
| `/bandana groundhog guardrails apply` | Save rules so new sessions in this project load them. |
| `/bandana groundhog reset` | Clear this project's history and saved rules. |

`BANDANA_GROUNDHOG=on|off|nudge` or `"groundhog"` in config: `on` (default) logs and warns, `nudge` warns only, `off` disables. Works with memory on or off. Uninstall keeps logs unless `--purge`.

## Configure Default Mode

Default mode is `full` (auto-active every session). Override via **env var** (highest priority) or **config file**:

```bash
export BANDANA_DEFAULT_MODE=ultra
```

Config path: `~/.config/bandana/config.json` (Windows: `%APPDATA%\bandana\config.json`)
```json
{ "defaultMode": "lite" }
```

**Model prices:** the board prices imported sessions at list price. To add or change a model, in USD per million tokens (input, 5-minute cache write, 1-hour cache write, cache read, output):
```json
{ "prices": { "claude-opus-5-6": [4, 5, 8, 0.2, 20] } }
```

Use `"off"` to disable auto-activation on session start and enable manually with `/bandana`. **Precedence:** env var > config file > `full`.

## Update

**Local / Git install (current; not yet on a marketplace):**
Pull updates in your Bandana checkout, then restart Claude Code (or run `/reload-plugins`). Load locally with `claude --plugin-dir ./path/to/bandana`.

**Marketplace *(once published; not yet listed)*:**
1. Install with `/plugin install bandana --marketplace narc-kany/Bandana`.
2. Open `/plugin` → **Marketplaces** → select **bandana** → enable auto-update so Claude Code pulls new versions on startup.
3. Manual refresh: `/plugin marketplace update bandana` (refreshes the catalog), then `claude plugin update bandana@<marketplace>` (updates the installed copy), then `/reload-plugins` (or restart).

**If `/plugin` is missing or outdated, update Claude Code itself:**
- **Native installer (recommended):** `claude update` *(auto-updates in the background)*.
- **Homebrew / WinGet:** `brew upgrade claude-code` *(or `claude-code@latest`)* · `winget upgrade Anthropic.ClaudeCode`.
- **Legacy npm:** `npm install -g @anthropic-ai/claude-code@latest` *(deprecated upstream; prefer the native installer)*.

Other hosts use their own update flow.

## Uninstall

Close Claude Code and the dashboard, then from the Bandana folder:

```bash
node scripts/uninstall.js                    # dry run: lists what would go
node scripts/uninstall.js --confirm          # removes flags, caches and the status line entry
node scripts/uninstall.js --purge --confirm  # also notes, logs, ledgers, invoices, checkpoints and config
```

Then remove the plugin itself with `claude plugin uninstall bandana`, or stop passing `--plugin-dir`. Files Bandana did not make are left and listed. Tokens saved in the operating system vault are not touched: remove them first under **Account & Hosts**.

## More
Full docs and examples: https://github.com/narc-kany/Bandana