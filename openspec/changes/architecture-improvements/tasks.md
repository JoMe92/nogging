# Tasks

## 1. Compose Nogging hooks with Beads hooks

- [ ] TASK-AIM-001 [standard] [~260 loc: security boundary fix] Git runs Beads and Nogging hooks from the active `.beads/hooks` directory, while installation preserves unrecognized hooks and leaves unsupported custom hook paths unchanged. Follow design Decisions 1–3. Cover safe first install, repeated install, existing hook order, each hook's refusal, ambiguous ownership, and operator recovery guidance. Update the installer, branch-discipline and write-boundary requirements plus architecture and installation docs.
  Tests: medium (temporary Git repositories: Beads-enabled install, actual commit and hook order, refusal propagation, repeated install without duplicate execution, custom path warning, ambiguous hook refusal and unchanged files). Check: scripts/install-hooks.test.sh, scripts/cli.test.sh, scripts/hooks/pre-commit.test.sh, scripts/hooks/pre-commit-writer.test.sh, scripts/hooks/commit-msg.test.sh, scripts/hooks/pre-rebase.test.sh
