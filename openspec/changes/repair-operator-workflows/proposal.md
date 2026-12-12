# Repair recovery and make stalled work understandable

## Why

A failed checkout can prevent all retries. A rejected loop can leave a broken
configuration. Quiet startup, database waits and long session output make it
difficult to tell whether a Lead is blocked. These reports remain relevant at
the December issue review.

## What Changes

- Recover failed allocations (#402) and reject invalid multi-machine loop writes before mutation (#407).
- Show startup progress (#400) and explain slow Beads operations without guessing lock ownership (#403).
- Offer compact session reads (#412) and correct misleading empty-check text in existing inspection output (#405).
- Record the complete issue review in issue-review.md. Only tasks.md is executable.

## Capabilities

### New Capabilities

- `operator-recovery` defines recovery, diagnostic accuracy and bounded terminal output for these workflows.

### Modified Capabilities

None. The existing loop host requirement and the current CI readiness conditions remain in force.

## Impact

Worktree, loop validation, command progress, session list/log, CLI check summaries,
operator guidance and regression fixtures. No new dispatch or loop behaviour,
automatic readiness, wake, retries, remote write or background service.
