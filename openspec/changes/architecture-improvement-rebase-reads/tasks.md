# Tasks

## 1. A rebase check that fails is reported and the journal is replaced whole

- [x] TASK-ARD-001 [standard] [~25 loc: below the range, one bug fix] A `nogg worktree rebase --continue` whose post-rebase check fails reports it and leaves the journal at `verification-failed` instead of crashing on an unset variable; every journal write replaces the file whole; Decision 1. Tests: medium (red first), small. Check: `scripts/worktree-rebase-conflict.test.sh`, `scripts/worktree-rebase.test.sh`, `scripts/lib/worktree_cli_test.py`.

## 2. The four ticket reads share one handler

- [x] TASK-ARD-002 [standard] [~70 loc: moved code, below the range] The ticket, diff, work-record and plan reads share one helper; every path, status, header, body and sentence stays; a table test pins the untested refusals first; Decision 2. Tests: small (green on the old code first). Check: `console/test/id-read-route.test.js`, `console/test/ticket-results.test.js`, `console/test/tickets.test.js`, `console/test/ticket-view.test.js`.

## 3. The Tailscale Serve gate's refusals have tests

- [x] TASK-ARD-003 [standard] [security] [~0 loc: tests only] The Tailscale Serve gate refuses four unrecognized status documents, an unreachable CLI, an operator without a terminal and a Console off loopback before any change; an unreadable Funnel state counts as public; Decision 3. Tests: small. Check: `console/test/tailscale-serve-refusals.test.js`, `console/test/tailscale-serve.test.js`, `console/test/service.test.js`.

## 4. Four routes fail closed under test

- [ ] TASK-ARD-004 [standard] [security] [~0 loc: tests only] The CSRF route without a secret, the unread route without a source or with one that throws, send and session-control without a state directory, and a throwing capability read each refuse or report not ready, with no side effect; Decision 4. Tests: small. Check: `console/test/route-unavailable.test.js`, `console/test/chat-send.test.js`, `console/test/session-control.test.js`.

## Dependencies

TASK-ARD-001 (`scripts/lib/worktree_cli.py` with its two tests), TASK-ARD-002 (`console/server/routes/{ticket,diff,work-record,plan}.js`, a new helper and a new test), TASK-ARD-003 (a new test file) and TASK-ARD-004 (a new test file) share no file and have no dependency.
