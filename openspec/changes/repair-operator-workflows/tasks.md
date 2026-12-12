# Tasks

Use the dependency table in design.md. Include installed files, operator guidance
and focused tests in the same slice. Test paths include new suites to create.

## 1. Repair operator workflows

- [ ] TASK-ORF-001 [standard] [~350 loc: isolated correction to an existing allocation state machine] Retire an abandoned implementation reservation without touching work (GitHub #402).
  Follow design §1 and the matching operator-recovery requirement. Preserve the pre-add reservation. Check ownership on failure and on explicit cleanup of a pre-existing orphan. Give a writable path hint, cover parallel allocation and document recovery.
  Tests: small (identity, canonical path and transient state). Medium (failed Git add, retry at another path, interrupted reservation, live owner, partial branch and competing process). Check: scripts/worktree-workflow.test.sh, scripts/worktree-cleanup-in-use.test.sh, scripts/worktree-integrity.test.sh

- [ ] TASK-ORF-002 [standard] [~220 loc: bounded validation and recovery bug in existing loop commands] Reject a hostless multi-machine loop before any write (GitHub #407).
  Follow design §2 and the matching operator-recovery requirement. Correct add and targeted remove in loop_cli. Reuse the host validator and existing management guard. Preserve first-use behaviour for a single host. Document repair without manual editing.
  Tests: small (candidate and remainder validation). Medium (temporary roots, first and subsequent add, missing host, recovery, unrelated corruption, permission denial and retry). Check: scripts/loop-cli.test.sh, scripts/loop-config.test.sh

- [ ] TASK-ORF-003 [standard] [~270 loc: diagnostic output only on existing startup commands] Expose the active phase of slow startup checks (GitHub #400).
  Follow design §3 and the matching operator-recovery requirement. Cover recover, doctor and worktree implement. Label phases and known timeouts, keep normal use quiet, and align launch guidance with the blocking-call rule.
  Tests: small (quiet paths, phase names and timeout wording). Medium (delayed subprocess, early flush before release of a barrier, JSON streams and failure codes). Check: scripts/startup-progress.test.sh, scripts/doctor-state-hygiene.test.sh, scripts/worktree-workflow.test.sh

- [ ] TASK-ORF-004 [standard] [~310 loc: bounded waiting guidance for existing Beads operations] Explain delayed Bead writes during multi-machine sync (GitHub #403).
  Follow design §4 and the matching operator-recovery requirement. Reuse the phase reporter for Nogging-managed Bead writes. Cover direct bd commands through honest Lead and orchestrator guidance. Keep the existing required pull and push points, redact metadata and never retry a claim automatically.
  Tests: small (fresh and stale evidence, redaction and unknown cause). Medium (stub bd contention, successful late response, interrupted claim, multi-machine off and no duplicate mutation). Check: scripts/bead-writes.test.sh, scripts/startup-progress.test.sh, scripts/runtime-guidance-docs.test.sh

- [ ] TASK-ORF-005 [standard] [~550 loc] Make routine session inspection compact and filterable (GitHub #412).
  Follow design §5 and the matching operator-recovery requirement. Add compatible list filters and log summary, tail and since modes. Use the brief forms in operator guidance and document run-quiet. Keep full machine output and existing scripts working. No wake changes.
  Tests: small (filters, age, sanitisation and invalid inputs). Medium (300 records, bounded output, unreadable logs, legacy clients and JSON parity). Check: scripts/session.test.sh, scripts/session-brief.test.sh, scripts/runtime-guidance-docs.test.sh

- [ ] TASK-ORF-006 [standard] [~105 loc: misleading empty-check diagnostic only] Explain a zero-check observation without asserting success (GitHub #405).
  Follow design §6 and the matching operator-recovery requirement. Correct existing sweep and session diagnostic wording. Document the distinction between absent, late and inaccessible checks. The request for earlier automated readiness remains on hold.
  Tests: small (empty, failed lookup, pending, skipped and real success). Medium (cached sweep followed by late checks and unchanged dispatch decisions). Check: scripts/session-sweep-checks.test.sh, scripts/lib/session_dispatch_test.py
