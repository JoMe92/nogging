## Evidence and scope

`scripts/nogg task-sizing` reports 400-1000 production lines per Bead; the Product Owner's standing order asks for 50-200. This fix is about 6 production lines in one file, so the task tag carries its reason. It is not a security fix (a torn file already makes a start refuse, which is the safe side), so it carries a tier tag only. No dispatch, loop, session-wake, Researcher, voice or routing work.

## Decision 1 (TASK-ASE-001): one rename for the stop evidence

In `happier_stop` replace `host.data_dir(path.parent)` and the `path.write_text(json.dumps({...}, indent=2) + "\n")` at `scripts/lib/orchestrator_cli.py:264-269` with `host.atomic_json_state(path, {...})`. `atomic_json_state` (`scripts/nogg:2038`, reached through `WorktreeHost.__getattr__`) creates the directory and writes a temporary file in it, flushes and fsyncs it, renames it over the evidence and fsyncs the directory (`discoveries_cli.atomic_acknowledgements_write`, `scripts/lib/discoveries_cli.py:36`); on an error the temporary file is removed and the old evidence is untouched. The document keeps its fields and its two-space indent and newline; the only visible differences are sorted keys and mode 0600 instead of the umask default, neither of which a reader depends on (`orchestrator_unreconciled_stop`, `orchestrator_happier_previous_pids` and the shell tests parse JSON). The `RuntimeError` after the write and the `unlink` of a verified stop stay.

Test, small, in `scripts/lib/orchestrator_cli_test.py`, next to `test_unreconciled_stop_follows_current_home` (`:316`): drive `happier_stop` with a stopped remote and a surviving process stub so the verdict is unverified, only the Happier call, the clock and process liveness replaced. With an earlier evidence file in place: (a) while the new evidence is being renamed the old content is still whole at the path, and afterwards the path holds the new document with the same fields as today; (b) with `os.replace` failing with `OSError`, the old evidence is byte-for-byte unchanged and no temporary file is left in the state directory. (a) is red against `write_text`, which never renames. The existing medium suite `scripts/orchestrator-happier.test.sh` (evidence at `:261`) and `scripts/orchestrator-recovery.test.sh` (`:387`) pass untouched.

## Verification

`./scripts/nogg test commit` before the commit; no live session, no network, no `unshare`.
