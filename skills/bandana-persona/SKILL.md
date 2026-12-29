---
name: bandana-persona
description: "List, preview or switch Bandana reply personas. Run only when the user types /bandana-persona."
argument-hint: "[list|status|<name> [level]|default <name>|preview <name>|off|reset]"
disable-model-invocation: true
license: FSL-1.1-ALv2
---

# Bandana Persona

A menu entry for `/bandana-persona`. The logic is in `hooks/bandana-persona.js`; names are in `personas/registry.json` and levels in `personas/<name>/persona.json`.

The bandana prompt hook answers the command and adds a `BANDANA PERSONA` block to this turn: follow that block.

No such block: say the bandana hooks are not running and change nothing.
