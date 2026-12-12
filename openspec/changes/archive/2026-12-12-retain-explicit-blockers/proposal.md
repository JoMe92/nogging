## Why

Operators rely on wake digests between turns. In SPEC-exct the first explicit Pi blocker
on SPEC-540h entered the queue at 12:05:05 UTC on 12 December 2026 while the orchestrator
was busy. A new turn started at 12:05:35. Dispatch cleared the item at 12:06:04 without
delivery or evidence of resolution. This can affect any supervised Lead.

## What Changes

- Correct premature clearance of explicit Lead blockers, including a follow-up turn
  between dispatch passes. Preserve the existing quiet periods and verified delivery.
- Preserve the explicit completion report shipped in PR #577. Keep plain text local.
- Explain the actual cause when a pending or delivered decision leaves the queue.
- Avoid false completion blockers for valid standalone and follow-up Beads, as
  observed in SPEC-540h and SPEC-sc3r.
- Preserve automatic recovery for inferred conditions. No extra model calls or polling.

## Capabilities

### Modified Capabilities

- `session-wake` defines resolution, audit evidence and existing completion reports.
- `beads-sync` distinguishes valid non-task closure from damaged mappings.

## Impact

Dispatch evidence, queue reconciliation, tests and operator documentation. No new
message channel, configuration, Pi inbox protocol or automatic relabeling. Includes task-done and its broker.
