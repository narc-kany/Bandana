---
description: "List, preview or switch reply personas (voice only; never changes what gets built)"
---

Run the Bandana persona command `$ARGUMENTS`. The bandana hook answers it and adds a BANDANA PERSONA block to this turn: follow that block. Forms: list (default), status, <name> [level], default <name> [level], default off, preview <name> [level], off (disable for this session), reset (back to the configured default). Valid names come from personas/registry.json and each name's levels from personas/<name>/persona.json: read them there, never from memory. If there is no BANDANA PERSONA block, say the bandana hooks are not running and change nothing.
