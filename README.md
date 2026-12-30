# Bandana

Pragmatic Architect mode for Claude: ship the right fix with the smallest clear diff.

## Skills

- `/bandana:bandana [lite|full|ultra|off]`: the working mode.
- `/bandana:bandana-review`: read-only review of a change.
- `/bandana:bandana-audit`: read-only audit of a codebase.
- `/bandana:bandana-debt`: ledger of `tradeoff:` comments.

## Agents

- `trooper-scout`: finds code.
- `trooper-builder`: makes one small change.
- `trooper-reviewer`: reports problems in a diff.

## License

FSL-1.1-ALv2. See [LICENSE](./LICENSE) and [NOTICE.md](./NOTICE.md).
