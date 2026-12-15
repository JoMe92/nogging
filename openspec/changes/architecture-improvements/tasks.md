# Tasks

## 1. Compose Nogging hooks with Beads hooks

- [ ] TASK-AIM-001 [standard] [~260 loc: security boundary fix] Git runs Beads and Nogging hooks when `.beads/hooks` is active. Installation preserves unknown hooks and leaves custom hook paths unchanged. Follow design Decisions 1–3. Test install, idempotency, hook order and refusal propagation, ambiguous ownership, and operator recovery. Update installer, branch-discipline, write-boundary, architecture and installation guidance.
  Tests: medium (temporary Git repositories: Beads-enabled install, actual commit and hook order, refusal propagation, repeated install without duplicate execution, custom path warning, ambiguous hook refusal and unchanged files). Check: scripts/install-hooks.test.sh, scripts/cli.test.sh, scripts/hooks/pre-commit.test.sh, scripts/hooks/pre-commit-writer.test.sh, scripts/hooks/commit-msg.test.sh, scripts/hooks/pre-rebase.test.sh
