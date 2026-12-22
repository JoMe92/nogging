# Tasks

## 1. The operator-lock trust path and the session-name check have small tests

- [x] TASK-AIB-001 [standard] [security] [~0 loc: tests only, no production code] A private orchestrator lock with a live holder vouches for the host namespace; a group- or world-writable, symlinked, malformed or mismatched lock vouches for nothing; a caller whose session name differs from the proven record is refused; see design Decision 1. Tests: small (one case per lock shape; the name refusals). Check: `scripts/lib/caller_authority_test.py`.

## 2. A present module that fails to import is not reported as missing

- [x] TASK-AIB-002 [standard] [security] [~30 loc: below the range, security fix] `nogg recover`, `doctor`, `api`, `ticket` and the Console readers say "not installed" only when their own module file is missing; any other import error reaches the caller unchanged; see design Decision 2; the Lead may add `name='recover_cli'` to the one `recover_cli_test.py` fixture (line 168), assertions unchanged, with a `Test-Integrity:` trailer. Tests: small (per loader: own module missing, another missing, plain error). Check: `module_loader_test.py`, `recover_cli_test.py`, `console_sources_cli_test.py`, `console_send_cli_test.py`.

## 3. A conversation ID that is not a UUID never reaches a glob

- [x] TASK-AIB-003 [standard] [security] [~15 loc: below the range, one security fix] The conversation lookup treats an ID that is not a canonical UUID as corrupt before it builds a path or glob; a UUID is looked up as today; see design Decision 3. Tests: small (pattern, parent-directory, empty, upper-case and non-string IDs are corrupt; the real UUID is present). Check: `scripts/lib/orchestrator_cli_test.py`, `scripts/lib/orchestrator_recovery_test.py`.

## Dependencies

- TASK-AIB-001, TASK-AIB-002 and TASK-AIB-003 share no file (`scripts/lib/caller_authority_test.py`; `scripts/nogg` with `scripts/lib/module_loader_test.py` and three existing tests (`recover_cli_test.py`, `console_sources_cli_test.py`, `console_send_cli_test.py`); `scripts/lib/orchestrator_cli.py` with its test) and have no dependency.
