# Tasks

## 1. Compose Nogging checks with Beads hooks

- [ ] TASK-AIM-001 [standard] [security] [~260 loc: security boundary fix] Git runs Beads and Nogging hooks when `.beads/hooks` is active. Installation preserves unknown hooks and leaves custom hook paths unchanged.
  Evidence: `docs/architecture.md:537-542`; the SPEC-7ec discovery reproduced one Bead-less, non-conforming commit succeeding with `.beads/hooks` active.
  Tests: medium (temporary Git repositories: actual commit and push hook order, refusal propagation, idempotent install, unsupported custom path and ambiguous-hook refusal without mutation). Check: scripts/install-hooks.test.sh, scripts/cli.test.sh, scripts/hooks/pre-commit.test.sh, scripts/hooks/pre-commit-writer.test.sh, scripts/hooks/commit-msg.test.sh, scripts/pre-rebase-guard.test.sh

## 2. Speed up help-only CLI startup

- [ ] TASK-AIM-002 [standard] [~180 loc: measured startup latency] Help-only calls print the same usage without loading repository state; the 12-run median of `./scripts/nogg --help` falls from 474.1 ms to at most 250 ms on the same host.
  Evidence: `scripts/nogg:77-87`; twelve local help invocations measured 474.1 ms median before this change.
  Tests: medium (CLI help from an empty temporary project root, stable top-level and command-group help text and exit codes, and unchanged behavior for commands that require project state; no wall-clock threshold in CI). Check: scripts/nogg-cli-bootstrap.test.sh, scripts/nogg.test.sh

## 3. Cover the Board's phone interactions

- [ ] TASK-AIM-003 [standard] [~140 loc: mobile UX fix and coverage gap] At 360 CSS px, Board filters, reset, column selection, card actions and the new-ticket form stay operable; every interactive target is at least 44 CSS px high, including compact density, and closing the form returns keyboard focus to its toggle.
  Evidence: `console/test/touch-targets.test.js:1-3,55-104` has seven tests and none for Board; `console/web/views/board.js:212-219` moves focus on open but not on close.
  Tests: small (phone-width target audit in regular and compact density; filter and column-picker behavior; new-ticket open/cancel focus scenario). Check: console/test/touch-targets.test.js, console/test/ticket-board.test.js, console/test/web.test.js
