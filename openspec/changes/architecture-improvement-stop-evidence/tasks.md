# Tasks

## 1. The stop evidence is replaced whole

- [ ] TASK-ASE-001 [standard] [~6 loc: below the range, one robustness fix] An unverified orchestrator stop writes its evidence in one rename, so a crash leaves the earlier or the new file, never a torn one; see design Decision 1. Tests: small (old evidence whole until the rename, then today's fields; a failing rename leaves it untouched). Check: `scripts/lib/orchestrator_cli_test.py`, `scripts/orchestrator-happier.test.sh`.

## Dependencies

- TASK-ASE-001 is the only task; it shares no file with another open change task and has no dependency.
