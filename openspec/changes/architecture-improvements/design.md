# Design

## Evidence and priority

1. **Local safety — close the documented hook gap.** `docs/architecture.md:537-542`
   says Git may ignore Nogging's local hooks when Beads configures
   `core.hooksPath`. The closed discovery on SPEC-7ec reproduced one
   non-conforming, Bead-less commit succeeding under `.beads/hooks`.
2. **Speed — shorten CLI cold start.** `scripts/nogg:77-87` reads repository
   configuration and performs canonical Git work before the CLI parses help.
   Twelve local `./scripts/nogg --help` invocations measured a 474.1 ms median.
   The same command should reach at most 250 ms median on the same host after
   the change.
3. **Phone usability — include the Board in touch checks.**
   `console/test/touch-targets.test.js:1-3` describes coverage for five Console
   surfaces; its seven tests contain no Board assertions. The Board has its own
   phone column strip and one-column layout in `console/web/views/board.js:148-173`
   and `console/web/views/board.css:14-18`.
   Its new-ticket form focuses the title when opened
   (`console/web/views/board.js:212-219`) but does not restore focus to the
   toggle when canceled.

## Goals and non-goals

Close the reproduced Beads hook gap, make help-only calls faster without
changing their output, and cover the Board's phone interaction contract.

Do not modify Console chat, add dispatch/loop/session-wake features, add TTS,
change Beads, rewrite arbitrary custom hook paths, or weaken CI checks. The
hook improvement does not claim to stop a deliberate Git hook bypass.

## Decisions

### 1. Compose only the known Beads hook path

When `core.hooksPath` resolves to this checkout's `.beads/hooks`, install an
owned dispatcher for Nogging's `pre-commit`, `commit-msg`, `pre-push` and
`pre-rebase` checks. Preserve and invoke existing Beads behavior exactly once
before the corresponding Nogging check. A nonzero result from either hook
stops the Git operation. Reinstallation updates only Nogging-owned files and
never nests dispatchers or overwrites an unrecognized hook.

For a different configured hook path, do not write there or change
`core.hooksPath`; retain an actionable warning. If a Beads hook cannot be
identified or preserved safely, refuse before changing files or configuration.

### 2. Defer repository setup for help-only CLI calls

Parse top-level and command-group help before loading repository configuration
or resolving Git worktree state. Commands that need project state keep the
current validation and refusal behavior. Keep the help text and exit status
stable. Measure the 12-run median of `./scripts/nogg --help` on the same host
and require at most 250 ms; CI tests assert behavior and do not enforce a
wall-clock threshold.

### 3. Cover the Board's phone interactions

At 360 CSS px, keep the Board's filters, reset, column picker, card controls
and new-ticket form reachable. Every interactive target is at least 44 CSS px
high, including compact density. Selecting a column shows that column, filters
still narrow the displayed cards, and keyboard focus enters the new-ticket
form and returns to its toggle when it closes. Fix any selector or flow that
fails these checks.

## Proposals that need more evidence before becoming tasks

- **Test-stage speed.** `./scripts/nogg test report` currently lists
  `scripts/cli.test.sh` at 220.1 seconds, `scripts/session.test.sh` at 190.3
  seconds and `scripts/packed-usage-gate.test.sh` at 112.1 seconds. Stage
  medians also vary from under a second to over 20 seconds across dates. The
  report does not separate suite cost from host contention, so profile the
  slow cases on a quiet host before choosing a test optimization.
- **CLI maintainability.** `scripts/nogg` is 21,454 lines; its command setup
  and dispatch span 824 lines (`scripts/nogg:20568-21390`), and the session
  launch path spans 649 lines. A command-family extraction is measurable, but
  this review has not established the smallest boundary that avoids changing
  shared parser behavior. Map those boundaries and their existing coverage
  before planning the refactor.
- **Ticket read-model decomposition.** `scripts/lib/console_api_tickets.py`
  is 1,339 lines and its direct test module is 1,170 lines. The functions
  currently share graph, stage and ticket projections. Identify a cohesive
  consumer boundary before making a split task.

## Rollout and recovery

`scripts/install-hooks` remains the repair command. It never removes an
unrecognized hook or silently changes `core.hooksPath`. CLI behavior tests
compare help and refusal output; the startup measurement is recorded separately
to avoid a flaky timing assertion. Board phone checks use the existing shared
44 px design token and a 360 CSS px fixture.
