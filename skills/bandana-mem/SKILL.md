---
name: bandana-mem
description: "Bandana local project memory and ReCAP plan (status, recall, list, plan, push, pop, tree, export, purge). Run only when the user types /bandana-mem."
argument-hint: "[status|recall <query>|list|plan <goal> --steps \"a|b\"|pop|tree|…]"
disable-model-invocation: true
license: FSL-1.1-ALv2
---

# Bandana Memory

A menu entry for `/bandana-mem`. The logic is in `hooks/bandana-mem.js`; the verbs are listed in `commands/bandana-mem.toml`.

The bandana prompt hook answers the command and adds a `BANDANA MEMORY` or `RECAP` block to this turn: report that block and nothing else.

No such block: say the bandana hooks are not running and change nothing. Never run `purge`, `forget`, `on`, `off`, `migrate-sqlite` or `export` yourself.
