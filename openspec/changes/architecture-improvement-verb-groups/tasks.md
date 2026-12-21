# Tasks

## 1. Dead code is gone

- [x] TASK-AVG-001 [routine] [~120 loc: deleted dead code, below the range] Five unreferenced functions and the unused detail view of `dashboard_model.py` are removed; output unchanged; see design Decision 1. Tests: small (module keeps its remaining names); medium (insights suites untouched). Check: `dashboard_model_test.py`, `console_api_insights_test.py`, `console_queue_test.py`, `console-api.test.sh`.
- [x] TASK-AVG-002 [routine] [~150 loc: deleted dead code, below the range] The rest of the retired dashboard's Bead and change views in `dashboard_model.py` go with the tests only they have (`Test-Integrity:` trailer and discovery note); see design Decision 1. Tests: small (scrub, allow-lists, `utc_iso`, session and test records unchanged); medium (insights suites untouched). Check: `dashboard_model_test.py`, `console_api_insights_test.py`, `console-api.test.sh`.

## 2. One Bead id rule for the CLI

- [x] TASK-AVG-003 [standard] [security] [~40 loc: below the range, security refactor] The five Python spellings of the Bead id rule share one `scripts/lib/bead_id.py`; refusal texts and the `..` refusal stay; see design Decision 2. Tests: small (accepted and refused ids, trailing newline); medium (bead suites untouched); large (packed install). Check: `bead_id_test.py`, `bead_writes_test.py`, `bead-writes.test.sh`, `bead-handoff.test.sh`, `package-manifest.test.sh`.

## 3. The discoveries verbs have a module of their own

- [x] TASK-AVG-004 [standard] [security] [~175 loc: moved code, below the range] `nogg discoveries` and the acknowledgement ledger run from `scripts/lib/discoveries_cli.py` via the host object, delegates left; ledger rules and output unchanged; see design Decision 3. Tests: small (earliest timestamp wins, bad ledger refuses, unknown `--show` id exits 1); medium (discovery suites untouched); large (packed install). Check: `discoveries_cli_test.py`, `discoveries.test.sh`, `package-manifest.test.sh`.

## 4. The Planner set-up has a module of its own

- [x] TASK-AVG-005 [standard] [security] [~165 loc: moved code, below the range] The Planner host builders and login probes run from `scripts/lib/console_planner_cli.py`; the probes gain tests: a Codex login file counts only as a private regular file; see design Decision 4. Tests: small (red-first: modes 0600, 0644, symlink; logged in, out); medium (planner suites untouched); large (packed install). Check: `console_planner_cli_test.py`, `planner-claude.test.sh`, `package-manifest.test.sh`.
- [x] TASK-AVG-006 [standard] [security] [~140 loc: moved code, below the range] `nogg planner capabilities`, `turn`, `source` and `web-search` run from the same module, delegates left; output and refusals unchanged; docs updated; see design Decision 4. Tests: small (delegate equals module per verb); medium (planner suites untouched); docs. Check: `console_planner_cli_test.py`, `console-planner-owner.test.sh`, `planner-web-search.test.sh`, `docs-site.test.sh`.

## 5. The bead verbs have a module of their own

- [x] TASK-AVG-007 [standard] [security] [~175 loc: moved code, below the range] `nogg bead context` (with the start hook), `progress` and `discovery` run from `scripts/lib/bead_cli.py`, delegates left; the hook still prints one line and exits zero without the module; see design Decision 5. Tests: small (delegate equals module; missing module); medium (hook and write suites untouched); large (packed install). Check: `bead_cli_test.py`, `bead-context-hooks.test.sh`, `bead-writes.test.sh`.
- [x] TASK-AVG-008 [standard] [~200 loc: moved code] `nogg bead checks` runs from the same module, delegates left for the names the Console ticket page reaches; view, exit codes and `--json` unchanged; see design Decision 5. Tests: small (delegate equals module; Beads unreachable still exits 3); medium (checks suite and ticket page untouched). Check: `bead_cli_test.py`, `bead-checks.test.sh`, `console-tickets.test.sh`.
- [ ] TASK-AVG-009 [standard] [security] [~60 loc: moved code, below the range] `nogg bead handoff` and its late-commit check run from the same module; only the holding session or the operator still writes the note; `docs/architecture.md` lists `bead_cli.py`; see design Decision 5. Tests: small (delegate equals module; a non-holder is refused as today); medium (handoff suite untouched); docs. Check: `bead_cli_test.py`, `bead-handoff.test.sh`, `docs-site.test.sh`.

## Dependencies

- TASK-AVG-002 follows TASK-AVG-001 (both edit `scripts/lib/dashboard_model.py` and its test).
- TASK-AVG-003 follows TASK-AVG-001 (both edit `scripts/nogg`).
- TASK-AVG-004 follows TASK-AVG-003; TASK-AVG-005 follows TASK-AVG-004; TASK-AVG-006 follows TASK-AVG-005; TASK-AVG-007 follows TASK-AVG-006; TASK-AVG-008 follows TASK-AVG-007; TASK-AVG-009 follows TASK-AVG-008. Each edits the delegate block of `scripts/nogg`, the module list in `docs/architecture.md`, `package.json` and `bin/lib/manifest.js`; -007 to -009 share `scripts/lib/bead_cli.py`.
