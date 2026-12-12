# Design

## Context

The test policy already has heavy slots, stage budgets, recorded timings and
absolute test-line guidance. Session launch already checks usage. The issues
describe different constraints that need separate evidence and remedies.

## Goals / Non-Goals

Give a host operator reversible controls with observable provenance. Keep the
CI selection, policy exceptions, test integrity and authority model unchanged.
No automatic rerouting, paid calls, new loop, unattended deletion or new agent
integration. No benchmark or provider access during ordinary startup.

## Decisions

### 1. Temporary storage (#397)

Resolve the actual test temp directory from TMPDIR or the platform default.
Detect WSL using local kernel indicators and resolve the longest matching
mount from local mount metadata, including mount escapes. Emit an advisory
only when evidence supports the risk. Missing data stays unknown. Do not
measure fsync on every doctor run or claim that all disk paths are slow.
Explain that tmux, herdr and service environments can differ from a login
shell. A tmpfs example must include space, memory pressure and cleanup
considerations. Mention short pytest retention where applicable. Do not
move data, alter a running service or change the host-wide testing_slots root.

### 2. Host-local heavy-test capacity (#398)

Use a single untracked operator configuration in the canonical checkout's
existing private local state area. Document the exact filename and the two
positive integer keys max_parallel_heavy and slot_wait_seconds using the
existing validator and its bounds. No general config overlay. Accept a
regular owner-controlled local file only, reject unsafe links or unknown
keys and fall back with a diagnostic. Preserve tracked values when absent.
Use a shared reader in doctor, test_stage, test_slot, run-quiet and nightly.
Include the source beside each effective capacity. Worktrees share their
canonical settings. Preserve the existing cross-repository host slot pool.
Do not accept commands, credentials, paths, policy or agent limits through
this override. Document removal and how to inspect a different machine.

### 3. Concurrent sessions (#401)

Use an optional project map of positive ceilings for eligible agent runtimes.
Define scope as one project on one delivery host. Display that scope when
showing usage. An agent cap does not enforce an account-wide quota across
hosts or providers. Leave absent caps disabled. Do not change runtime-specific
integration, existing usage gates, test slots or Console Lead caps.

At the common launch boundary, after routing but before spawning, reserve
capacity under a canonical lock and recheck live state. Count distinct managed
sessions and pending starts exactly once. A resumed existing instance consumes
no additional slot. A replacement creating a new live process does. Cover
concurrent launches through all common entry points. Treat unreadable liveness
conservatively when a cap applies. Release reservations on failure, reconcile
crashes only after verifying ownership and preserve ambiguous evidence.
A lowered cap blocks additional starts without killing work. Expose a concise
reason and current count in doctor and session list. No automatic fallback,
retry queue, escalation or use of the usage override to bypass the ceiling.

### 4. Comparable baselines (#399)

Extend testing_runs and testing_report with optional provenance for the
current host, clean tree, commit, stage, command and configuration signature.
Use an opaque local discriminator and a digest over non-secret comparable
settings. Never persist environment dumps, host addresses or command secrets.
Treat runs with an unknown environment or missing fields as historical only.
Show the most recent matching successful full timing, timestamp and age.
Start with a documented seven-day advisory window. Ignore failures, partial
runs, clock skew and mismatched or dirty worktrees for comparison. Add no
automatic full stage or implicit exception. A timing estimate cannot satisfy
a required check. Keep old records readable and expose the existing explicit
exception route when the operator actually needs a full run.

### 5. Test review candidates (#414)

Extend the existing report and absolute bead_test_lines checks. Add an
explicit bounded candidate view based on the recorded slowest cases, changed
test and production lines per Bead and supported source mappings. Group by
area, explain the ranking and include the sample window. Distinguish files
with measured time from inferred groupings. A high ratio is a question for
review. Avoid division by zero and guesses about deleted or renamed source.
Any configurable ratio is opt-in and advisory. No default threshold, hard gate,
automatic removal or generated test mutations. Preserve Test-Integrity trailers
and mandatory discovery notes. The separate deferred phase for mutation
evidence still needs a framework decision. A report does not approve deletion.

## Dependencies and allocation

| Task | Requires | Reason |
| --- | --- | --- |
| TASK-HCP-001 | None | Diagnose storage independently |
| TASK-HCP-002 | None | Use existing slot and stage settings |
| TASK-HCP-003 | None | Use existing launch admission |
| TASK-HCP-004 | None | Extend existing timing records |
| TASK-HCP-005 | None | Use existing slow-case and line evidence |

Serialise overlapping changes to settings, reports and scripts/nogg and test
the integrated reader after each. No artificial blocking edges between
independent diagnoses. Preserve shipped manifests and fixtures.

## Risks / Trade-offs

The same agent can use multiple providers and an account can span machines.
Document what a local counter can measure. A local override can surprise an
operator. Report its source and reject unsupported data. Timings depend on
unrecorded factors. Display uncertainty and never convert advice into policy.

## Migration Plan

All new controls are optional. Old records remain readable. Changing a cap
affects future admissions only. Revert by removing local overrides and
disabling optional limits, retaining historical evidence and tracked defaults.
