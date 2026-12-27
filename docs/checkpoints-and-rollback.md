# Checkpoints and rollback

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

A checkpoint is a copy of your project's files at one moment. Rollback puts those files back. Take one before a risky refactor, a bulk edit or a merge.

## 2. How it works under the hood

- `hooks/bandana-checkpoints.js` writes to `<config>/checkpoints/<project hash>/<session>/<checkpoint id>/`.
- In a Git repository, file contents are stored as Git objects under `refs/bandana/checkpoints/`. Your HEAD, index and branches are not written.
- In a plain folder, files are copied. A folder with more than 20,000 files is refused.
- A rollback first takes a backup named `auto-pre-rollback`. A file created after the checkpoint is removed only when that backup holds it.
- `.env`, key and credential files are left out. They are never saved, restored or removed.
- 30 unpinned checkpoints are kept per project.

## 3. How to use it

- **Strip:** `Checkpoint` saves. `Rollback`, then `Confirm`, restores the last manual checkpoint of this session.
- **Dashboard:** the **Sessions** tab lists checkpoints, shows diffs and can roll back.
- **Command line:** `node hooks/bandana-checkpoints.js create --session <id> --root <folder>`. The other verbs are `list`, `rollback`, `delete` and `patch`.
- **Screenshots:** a manual checkpoint also captures the primary screen. Turn that off with `"checkpoints": {"captureScreenshot": false}`.

## 4. Functional test results and measured effectiveness

2 of 2 checks passed, one in a Git repository and one in a plain folder.

- Rolled-back files matched the saved files exactly.
- A file added after the checkpoint was removed, and the `auto-pre-rollback` backup existed.
- `.env` was untouched, and Git HEAD did not move.
- Two fake secrets were masked in the diff view and in the exported patch.

This feature protects work. No token saving is claimed.

## 5. Limits, edge cases and when not to use it

- **Snapshots and screenshots are not redacted**, because a rollback needs the exact files. Treat the checkpoint folder as sensitive.
- Submodule contents are not included.
- A rollback covers files. Commits, the Git index, databases and installed packages stay as they are.
- Each checkpoint hashes every file, so a very large repository takes longer.
- Use Git commits for history you want to keep or share.
