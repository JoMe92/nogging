# Tasks

Use the dependency table in design.md. Include installed files, operator guidance
and focused tests in the same slice. Test paths include new suites to create.

## 1. Consumer compatibility

- [x] TASK-CCW-001 [complex] [security] [~450 loc] Protect Bead notes before sync writes tracked evidence (GitHub #382).
  Follow design §1 and the matching consumer-evidence-safety requirement. Follow point 3 of the issue. Apply shared redaction and privacy rules at execution_log_entry before writing. Protect error paths and snapshots, document legacy history limits and keep evidence recoverable privately.
  Tests: small (multiline notes, mixed safe prose, placeholders and failed redaction). Medium (temporary sync, repeat, failure, original note unchanged and generated file privacy checks). Check: scripts/sync-note-privacy.test.sh, scripts/nogg.test.sh, scripts/public-tree.test.sh

- [ ] TASK-CCW-002 [complex] [security] [~520 loc] Check planning and sync authority for protected commits (GitHub #382).
  Follow design §2 and the matching consumer-evidence-safety requirement. Follow point 4 after LCF-001. Validate fresh lock, identity, sentinel and checkout, constrain sync to generated evidence, preserve the exact tick exception and document the separate meaning of closure and integration.
  Tests: small (role, stale/mismatched owner, missing proof, path and mode changes). Medium (installed hooks, direct and supervised planning, brokered close, valid sync, detached evidence, mixed edits and unchanged index on refusal). Check: scripts/hooks/pre-commit.test.sh, scripts/hooks/commit-msg.test.sh, scripts/task-done-broker.test.sh, scripts/pi-planning-boundary.test.sh, scripts/package-manifest.test.sh

- [ ] TASK-CCW-003 [standard] [~315 loc: one compatibility extension of the shared branch check] Allow a branch that names exactly one mapped task (GitHub #382).
  Follow design §3 and the matching consumer-evidence-safety requirement. Follow point 2 and the branch-discipline delta. Support an optional task slug for parallel work. Keep live and archived matches exact without requiring a Beads server in CI. Document valid examples and refusals.
  Tests: small (slug parsing, prefix collisions and duplicate task IDs). Medium (temporary repository, archive transition, installer, pre-push, CI check and mismatched allocation). Check: scripts/hooks/branch-name.test.sh, scripts/worktree-workflow.test.sh, scripts/package-manifest.test.sh
