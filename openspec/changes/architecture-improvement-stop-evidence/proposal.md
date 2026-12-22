# The orchestrator's stop evidence is written whole or not at all

## Why

The sixty-third architecture review (standing order of 2026-12-15) archived `architecture-improvement-guards` (3 of 3 tasks done, 3 Beads closed) and read the two candidates the last review left against develop `69739040` (2026-12-22). One gap is proven:

- **The stop evidence is written in place.** `happier_stop` (`scripts/lib/orchestrator_cli.py:265`) writes `.nogging/state/orchestrator-stop.json` with `path.write_text`, which truncates the file and then writes it. A crash, a full disk or a kill between the two leaves `{` or an empty file, and when an earlier unverified stop left evidence, that earlier evidence is destroyed first. The file is what a restart reads to refuse a new start (`:205-217`) and where it takes the PIDs of a remote session the last launch registered (`:186-196`); an unreadable file loses both the named remote session and those PIDs (`:190-191`, `:208-211`). Every other state file of the orchestrator (`orchestrator_selection.write_state`, `:276`) and `atomic_json_state` (`scripts/nogg:2038`) already replace the file in one rename.

## What changes

1. `happier_stop` writes the evidence through the existing `atomic_json_state`: a complete file or the old one.

Every message, refusal and field of the evidence stays as it is.

## Not planned

`orchestrator_claude_verified` (`scripts/lib/orchestrator_cli.py:720-726`) checks only for `/` before it builds the transcript path, and could reuse `_valid_id`. No gap: it calls `Path.is_file()` once on that path (no glob, nothing read), and `claude_identity_verified` (`orchestrator_recovery.py:161`) returns `False` for a non-UUID ID whatever `is_file()` said, so a bad ID gives the same `False` with or without the `/` check. `SPEC-eskj9` recorded it as "not exploitable"; it stays a style point. The 12 open discoveries (loop send composer, live acceptances, `SPEC-9pvs`) are not architecture gaps or sit under the feature freeze.
