# Design

## Context

Review against b68a4c8f. scripts/nogg writes an allocating record before Git
creates the implementation checkout. It prints recover output only after
recover_scan returns. The command-line session list reads the whole history.
scripts/lib/loop_cli.py validates hosts before adding a new entry. An isolated
temporary directory test of the existing command with multi_machine enabled
confirmed that a hostless add wrote and approved an entry and the following
remove failed validation. No real loop was created.

## Goals / Non-Goals

Make failure and long waits understandable while preserving work and existing
machine interfaces. No new loop, wake or dispatch behaviour. No new external
service, unattended cleanup, mutation from a diagnostic, or changes to bd itself.

## Decisions

### 1. Failed worktree allocation (#402)

Keep the reservation before git worktree add to exclude racing attempts.
Use the canonical record and existing ownership checks, a per-record critical
section and a unique attempt identity. Reject missing write access early with
a --path hint where detectable, including a sandbox with a pre-created empty
destination. Recheck after a failed command. Automatically undo only this
attempt's unchanged reservation if it created no directory, branch or Git
registration. Do not remove even an empty directory supplied by a user.
A failure after successful add requires recovery, never blind rollback.

For an interrupted pre-existing allocating record, teach worktree cleanup
to retire only the orphan reservation after verifying absence of a checkout,
refs, live owners, pending operations and other claimants. Require a validated
path and re-read the record under the lock. Refuse ambiguous ownership, stale
identity, symlinks, unknown Git answers or an occupied path. Retain active
sessions' records. An existing abandoned record without sufficient proof
stays for manual inspection. Have recover explain the supported action.
Test a losing allocator during a successful concurrent allocation.

### 2. Invalid loop host (#407)

Validate the serialised candidate, including validate_hosts, before prompt
creation or any mutation in loop_cli.command. Reuse the single-host defaults.
Never infer a host for an enabled multi-machine loop. On failure preserve
prior bytes and the approval record and avoid a misleading success message.
Respect the existing management guard, state locks and approval lifecycle.

Allow targeted remove for an otherwise valid definition whose selected
entry alone fails the host requirement. Validate the remainder before writing.
Never skip structural checks, accept unrelated invalid entries or weaken the
normal checks used by run, tick and approve. Remove only the selected entry's
owned prompt and approval. Test both first-use and populated repositories.
This restores the documented validation and removal behaviour. No scheduling,
retry policy, new loop mode or permission changes.

### 3. Startup progress (#400)

Use a shared, small reporting helper for recover, doctor and worktree implement.
Flush an initial human-readable status before the first potentially slow call.
Mark the active step for Beads, Git/worktrees, sessions and lock inspection
where applicable. For human use show slow phases with elapsed time on stderr.
Keep the first status immediate and later progress rate limited. Avoid a line
per record. Suppress progress in machine output and explicit quiet modes.
Never include full arguments, secrets, private prompt contents or raw tracker
output. Preserve stdout, failure codes and the one-blocking-call convention.
Use existing command timeout evidence. Do not impose a new timeout on a write.
Test using a subprocess barrier rather than timing-sensitive sleeps.

### 4. Beads contention (#403)

Reuse the same progress mechanism for Nogging-managed tracker writes. Report
the operation class, elapsed time and last observed safe state. Distinguish
a concurrent push from evidence of actual lock ownership. Never guess a PID or
the cause from elapsed time. Avoid another query against the busy database.
A raw bd command cannot be instrumented through this wrapper. Document a
generous single-call wait for direct claims, and how to inspect the Bead and
owner once after an uncertain result. Never reissue a claim, infer success
from silence, kill a push or change the required multi-machine sync sequence.
Keep orchestrator guidance about scheduling required pushes outside a burst
of claims where practical. Run tests against a local stub, with no remote sync.

### 5. Compact session reads (#412)

Add explicit --running, --brief, --bead and --role filters to session list.
Combine them by intersection. Use live reconciliation and show uncertain
liveness. Include name, Bead, role, agent, tier, state and age in the brief
view. Preserve warnings. Use --all for full history and keep current unflagged
noninteractive output compatible. For a human terminal show active sessions
and recent stops, cap old rows and state the omitted count. Never hide an
active row to meet the size target. Allow a complete, stable, sanitised
--json response. Check current consumers before changing a default.

For session log, add a bounded tail, an ISO time filter on timestamped data
and a summary from structured lifecycle events. Return the last explicit
signal with age and a PR reference when present. Treat unmatched log clocks,
missing evidence and truncation explicitly. Do not parse arbitrary log prose
as permission, proof of delivery or current status. Keep --follow and existing
noninteractive uses compatible. Document the short forms and run-quiet for the
orchestrator. Leave digest generation untouched. Include a realistic byte
budget fixture, older stopped sessions, unicode and malformed events.

### 6. Empty CI observations (#405)

Correct only the misleading human text in existing session check inspection
and help. A verified empty rollup says no checks reported yet. A nonempty
pending rollup has running or queued checks. Lookup failure and stale observations
retain their own explicit status. Keep the existing API, cache, acknowledgements,
queue decisions and readiness conditions. There is no reliable way to infer
that CI is disabled solely from an empty response. Leave automatic readiness
out of scope. Use a fixture where a check appears after the initial observation.

## Dependencies and allocation

| Task | Requires | Reason |
| --- | --- | --- |
| TASK-ORF-001 | None | Isolated allocation failure |
| TASK-ORF-002 | None | Independent loop validation repair |
| TASK-ORF-003 | None | Shared diagnostic helper |
| TASK-ORF-004 | TASK-ORF-003 | Reuse the waiting and redaction helper |
| TASK-ORF-005 | None | Existing session readers suffice |
| TASK-ORF-006 | None | Existing check summaries suffice |

Give the two state repairs priority. Verify prerequisite commits on the worker
base. Serialise overlapping edits to scripts/nogg. Coordinate with LCF-002 on
check summaries. Keep tests offline, with temporary roots and no real scheduler.

## Risks / Trade-offs

Cleanup mistakes can lose work. Preserve the reservation when evidence is
uncertain. Extra output can break consumers. Test redirected and piped output
against current behaviour. A compact view cannot establish that a session
has completed. Preserve source, timestamp and the full inspection path.

## Migration Plan

No existing record needs a bulk rewrite. Use existing explicit recovery
commands. Document optional flags and restore the old reader if rendering
regresses. Roll back each fix independently without reverting operator data.
