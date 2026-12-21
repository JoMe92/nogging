# Tasks

## 1. One body rule and one path-id rule in the Console

- [ ] TASK-AIQ-001 [standard] [security] [~85 loc: below the range, security refactor] The six Console routes that read an optional JSON body share one rule in `console/server/body-doc.js`, and the three that read a Bead id from the path share one reader in `console/server/path-id.js`; each shape answers as today; see design Decision 1. Tests: small (a row per shape); medium (route suites). Check: `console/test/body-doc.test.js`, `console/test/tickets.test.js`, `console/test/pi-search.test.js`.

## 2. The caller-authority decisions have small tests

- [ ] TASK-AIQ-002 [standard] [security] [~0 loc: tests only, no production code] Which session record may vouch for a caller, which record file is trusted, when a nested-namespace orchestrator record is refused and when an unproven caller is the operator each get a small test without `unshare`; see design Decision 2. Tests: small (the design's cases). Check: `scripts/lib/caller_authority_test.py`, `scripts/lib/token_usage_cli_test.py`, `scripts/lib/bead_cli_test.py`.

## 3. The recover verb has a module of its own

- [x] TASK-AIQ-003 [standard] [security] [~125 loc: moved code] `nogg recover`, its Lead scope line and the helpers only it uses run from `scripts/lib/recover_cli.py` via the host object; report, exit code and read-only guarantee unchanged; packed install ships it; see design Decision 3. Tests: small (delegate equals module; missing module named); medium (recover scenarios untouched). Check: `scripts/lib/recover_cli_test.py`, `scripts/startup-progress.test.sh`, `scripts/package-manifest.test.sh`.
- [ ] TASK-AIQ-004 [standard] [security] [~250 loc: moved code, one function moved whole] The interrupted-run scan runs from the same module, the delegate left for `doctor`; every section, line and attention reason unchanged; docs list the module; see design Decision 3. Tests: small (one report per section); medium (`doctor` and recover suites); docs. Check: `scripts/lib/recover_cli_test.py`, `scripts/lib/doctor_cli_test.py`, `scripts/doctor-golden.test.sh`, `scripts/docs-site.test.sh`.

## 4. The Console ticket readers and two verbs have modules of their own

- [ ] TASK-AIQ-005 [standard] [security] [~125 loc: moved code] The pull-request cache and `gh` call, the ticket result and check readers and the automation readers run from `scripts/lib/console_sources_cli.py` via the host object; no read creates a key or starts Dolt; see design Decision 4. Tests: small (delegate equals module; failing `gh` refuses); medium (Console API suites). Check: `scripts/lib/console_sources_cli_test.py`, `scripts/lib/api_cli_test.py`, `scripts/console-api.test.sh`.
- [ ] TASK-AIQ-006 [standard] [security] [~130 loc: moved code] The session classifier, the ticket, release and roadmap readers and the plan-commit reader run from the same module, delegates left; Beads are still read only with `--readonly --sandbox`; see design Decision 4. Tests: small (delegate equals module; silent `bd` is `beads_unavailable`); medium (Console suites). Check: `scripts/lib/console_sources_cli_test.py`, `scripts/lib/ticket_cli_test.py`, `scripts/console-tickets.test.sh`.
- [ ] TASK-AIQ-007 [standard] [security] [~120 loc: moved code] `nogg evidence add`, `nogg roadmap conflict` and the shared roadmap write helpers run from `scripts/lib/evidence_roadmap_cli.py`; the caller gate runs first, a Lead gets `not_allowed`; docs list the modules; see design Decision 4. Tests: small (delegate equals module; Lead refused); medium (roadmap suite); docs. Check: `scripts/lib/evidence_roadmap_cli_test.py`, `scripts/console-roadmap.test.sh`, `scripts/docs-site.test.sh`.

## Dependencies

- TASK-AIQ-001 and TASK-AIQ-002 share no file with the others or each other and have no dependency.
- TASK-AIQ-003 has no dependency. TASK-AIQ-004 follows TASK-AIQ-003 (both edit `scripts/lib/recover_cli.py` and its test, and the delegate block of `scripts/nogg`).
- TASK-AIQ-005 follows TASK-AIQ-004; TASK-AIQ-006 follows TASK-AIQ-005 (both edit `scripts/lib/console_sources_cli.py` and its test); TASK-AIQ-007 follows TASK-AIQ-006. Every move edits `scripts/nogg`, and -003, -005 and -007 also `package.json`, `bin/lib/manifest.js`, `scripts/package-manifest.test.sh` and the module list in `docs/architecture.md`.
