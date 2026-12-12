# Tasks

Use the dependency table in design.md. Include installed files, operator guidance
and focused tests in the same slice. Test paths include new suites to create.

## 1. Capacity and evidence

- [x] TASK-HCP-001 [standard] [~225 loc: advisory filesystem diagnosis without a benchmark] Warn about likely slow test temporary storage (GitHub #397).
  Follow design §1 and the matching host-capacity requirement. Resolve TMPDIR and the actual mount. Explain backend and nightly inheritance, memory, cleanup and retention. Keep the shared test slot directory fixed.
  Tests: small (mount escapes, nested paths, detection and fallback). Medium (fixture proc files, environment and nonfatal doctor output). Check: scripts/doctor-test-storage.test.sh, scripts/lib/testing_stages_test.py

- [x] TASK-HCP-002 [standard] [~490 loc] Set host-local limits for heavy tests (GitHub #398).
  Follow design §2 and the matching host-capacity requirement. Add validated host-local max_parallel_heavy and slot_wait_seconds resolution shared by doctor, tests, nightly and run-quiet. Keep command, CI and security policy outside this layer. Document fallback and the environment of managed services.
  Tests: small (bounds, precedence and unknown keys). Medium (two local config roots, linked checkout, competing heavy slots and identical diagnostics). Check: scripts/lib/testing_stages_test.py, scripts/lib/testing_slots_test.py, scripts/nogg-test-nightly.test.sh, scripts/test-host-config.test.sh

- [ ] TASK-HCP-003 [complex] [~640 loc] Limit concurrent sessions separately from test capacity (GitHub #401).
  Follow design §3 and the matching host-capacity requirement. Extend the existing launch admission check with an optional cap and verified reservation lifecycle. Expose active counts in doctor and list output. Do not silently change agent, add queueing or imply cross-host account enforcement.
  Tests: small (cap schema, role scope, counting and unknown liveness). Medium (parallel starts, failed launch, crash recovery, exact resume, lowered cap, quota and slot independence). Check: scripts/usage-gate.test.sh, scripts/session.test.sh, scripts/session-capacity.test.sh

- [ ] TASK-HCP-004 [standard] [~310 loc: reuse existing timing records without changing test policy] Find a comparable full-suite timing baseline before handoff (GitHub #399).
  Follow design §4 and the matching host-capacity requirement. Extend the timing record and report compatibility path. Include a bounded freshness rule, non-identifying host discriminator and explicit unknown treatment for old records. Document the existing CI and exception policy.
  Tests: small (matching, legacy records, lineage, failure, stale and dirty facts). Medium (isolated timing history on two hosts, no execution side effects). Check: scripts/lib/testing_runs_test.py, scripts/lib/testing_report_test.py, scripts/nogg-test-report.test.sh

- [x] TASK-HCP-005 [standard] [~470 loc] Identify costly test areas for human review (GitHub #414).
  Follow design §5 and the matching host-capacity requirement. Extend reporting with a read-only candidate view and optional advisory ratio. Reuse Bead counts, recorded slow cases and existing budgets. Keep mutation analysis in the deferred follow-up. No automatic pruning or scheduling.
  Tests: small (zero denominator, moved suites, unsupported mapping, duplicates and ranking). Medium (real fixture history, bounded output, absent data, unmodified files and unchanged integrity verdicts). Check: scripts/lib/testing_report_test.py, scripts/lib/testing_runs_test.py, scripts/nogg-test-report.test.sh, scripts/check-test-integrity.test.sh
