## Why

Operators rely on wake digests between turns. In SPEC-exct the first explicit Pi blocker
on SPEC-540h entered the queue at 12:05:05 UTC on 12 December 2026 while the orchestrator
was busy. A new turn started at 12:05:35. Dispatch cleared the item at 12:06:04 without
delivery or evidence of resolution. This can affect any supervised Lead.

## What Changes

- Correct premature clearance of explicit Lead blockers, including a follow-up turn
  between dispatch passes. Preserve the existing quiet periods and verified delivery.
- Keep ordinary worker text local and clean completions without a PR silent.
- Preserve automatic recovery for inferred conditions. No extra model calls or polling.

## Capabilities

### Modified Capabilities

- `session-wake` defines positive evidence that resolves an explicit blocker.

## Impact

Dispatch evidence, queue reconciliation, tests and operator documentation. No new
message channel, configuration, Pi inbox protocol or changes to task mapping.
