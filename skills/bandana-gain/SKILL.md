---
name: bandana-gain
description: >
  Show what Bandana has actually measured and estimated on this machine: paired
  benchmark results and the output filter's running totals. One-shot read-only
  card. Use for /bandana-gain, "what does bandana save", "bandana impact",
  "bandana benchmark", or "bandana stats".
license: FSL-1.1-ALv2
disable-model-invocation: true
---

# Bandana Gain

Run `node "<this skill's directory>/../../scripts/bench-tokens.js" --show` and show its output verbatim in a code block. It spends no tokens and changes nothing.

- **Measured** is a paired run of one small task, without and with Bandana. **Estimated** is the output filter's own count of characters / 4. Never add them together.
- State no figure that the output does not print: no percentages of your own, no "you saved", no numbers from memory. "not measured yet" is a complete answer.
- Run the benchmark (`--yes`) only when the user asks for it: it starts two Claude runs and spends tokens.
- For facts about this repository, point to `/bandana-debt` and `/bandana-audit`.
