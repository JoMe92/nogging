# Design

## Context

The first review (`architecture-improvements`, all three tasks closed) left three
proposals for more evidence: test-stage speed, CLI maintainability and the
ticket read-model decomposition. This round measured those three, the Console's
periodic API reads and the CLI's caller checks on the delivery host
(raspberrypi, 4 cores) on 2026-12-15, from develop `f72a03aa`.

## Evidence and priority

1. **Usage facts stopped importing.**
   - The local usage store (`.nogging/state/token-usage/database`) holds 19,721
     current usage facts. The newest has `source_timestamp`
     2026-10-17T21:29:34Z, and lifecycle and segment facts stop within the same
     hour.
   - The collector spool holds 1,630 batches. The oldest is from
     2026-10-17 23:40 local time and the newest is from today. They contain
     51,573 usage facts (Claude 31,606, Codex 16,790, Pi 2,410, Antigravity
     767), 1,550 lifecycle facts, 698 attribution facts and 698 segments.
   - `nogg token-usage status` reports a last success today and `pending 1630`,
     with no error.
   - The drain imports batches oldest first. It stops at the first outage-class
     failure and never counts that failure against the batch
     (`scripts/lib/token_usage_collect.py:337-401`; the outage rule since
     SPEC-ie0a at `:320-331`). One batch that always meets such a failure can
     therefore hold every later batch back forever.
   - The deadline is checked only between batches, and one store call may take
     up to 120 s (`scripts/lib/token_usage_store.py:135`).
   - The store's Dolt directory is 1.6 GB for about 21,000 rows across 985
     commits, and every Dolt CLI call costs at least 0.37 s.
   - Root cause is not yet proven. Candidates are a timeout-class failure on the
     oldest batch, and a drain budget that a slow store spends before the first
     batch.
2. **The Usage read scans the whole store on every refresh.**
   - `nogg api usage` runs every 60 s while the Console is watched
     (`console/server/tickets-source.js:17`). Five measured calls took a median
     of 3.18 s, inside a 6 s Dolt bound (`scripts/nogg:9714`).
   - Profiling shows 3.4 s in loading facts. That is five Dolt calls at about
     0.5 s each plus decoding 20,361 rows (`scripts/lib/token_usage_report.py:145-160`),
     even though the page shows only the UTC day and the last 7 days.
   - Importing the backlog makes the store about 3.6 times larger, which puts
     the full scan past the bound.
3. **Operator authority falls back to an unproven caller.**
   - `calling_session_record` returns no session when ancestry proves none and
     `NOGG_SESSION_NAME` is unset (`scripts/nogg:8041-8052`).
   - Inside the OpenSpec fence, the PID namespace hides the session process, so
     ancestry never proves it (`scripts/nogg:8028-8032`; the Bead-write path
     already handles the fence, `:3531-3555`).
   - Three callers read "no session" as the operator: remote usage sync
     (`:8053-8058`), `nogg pause` and `nogg resume` (`:17333-17341`), and loop
     management (`:21262-21266`).
   - A fenced process that drops the variable is therefore treated as the
     operator. This was found by code reading on SPEC-0adz (2026-10-30) and was
     not exercised. It contradicts the scheduled-loops requirement "Loop
     management is refused inside other supervised sessions".
4. **Failed test runs name nothing.**
   - Of 2,572 records in `.nogging/state/testing/runs.jsonl`, the 430 failed
     staged runs since 2026-12-08 all have empty failed names. Only 83 carry
     any per-suite timing.
   - `scripts/test` keeps its failure marks in a temporary directory
     (`scripts/test:186-195,246-249`). This repository's `changed` and `commit`
     stages pass neither `{junit}` nor `{timings}` (`.nogging/config.json`).
   - Over the week, the `changed` median rose from 0.9 s (2026-12-08) to 20.6 s
     (2026-12-15). Its failure share reached 49 % on 2026-12-13 and 38 % on
     2026-12-14. Neither the cause nor any flaky suite can be named from the
     records.
5. **Roadmap read cost and ticket read-model growth.**
   - `nogg api roadmap` has a median of 1.55 s and `nogg api tickets` 0.99 s,
     over five calls each.
   - Tracing one roadmap call shows 38 `git log -1 -- openspec/changes/<c>`
     processes, one per open change (`scripts/nogg:8560-8562`). Run on their
     own they take 617 ms. One `git log --name-only` pass over
     `openspec/changes` takes 128 ms.
   - `scripts/lib/console_api_tickets.py` has 1,339 lines. Its ticket-detail
     cluster (`:399-476` review rounds and `:1052-1336`) is about 300 lines.
     It has exactly one consumer, `nogg api ticket` (`scripts/nogg:9765-9770`),
     and none of its functions is used outside the file.
6. **CLI command families.**
   - `main()` spans `scripts/nogg:20584-21462`, and `scripts/nogg` has 21,470
     lines.
   - The ceremony family (`task-sizing`, `ceremony`, `fast-lane-check`,
     `triage`, `quick`, `lite`) has its parser at `:20887-20929`, its dispatch at
     `:21302-21318` and its handlers at `:3223-3322` and `:3916-4120`. That is
     about 360 to 440 lines, using about 10 `nogg` globals.
   - Five command-level and two unit suites cover it, and no test replaces its
     functions.
   - The help cache key covers only `scripts/nogg`'s source
     (`scripts/lib/nogg_launch.py:46-48,66-71`), so help text moved into a
     module would go stale.

## Goals and non-goals

Goals:

- Make the usage evidence complete and readable again.
- Close the operator-authority fallback.
- Make failed and slow test stages attributable.
- Take the first measured steps on the two largest files, without changing
  their output.

Non-goals:

- No new feature for dispatch, loops, session wake or Antigravity. The authority
  fix only narrows who counts as the operator.
- No Console chat work (`console-chat-copyable-commands`, `console-chat-ux`), no
  TTS and no Researcher role.
- No change to the Beads schema, to the usage store schema or identities, or to
  what the Usage page shows.
- No wall-clock assertion in CI. Speed targets are host measurements recorded in
  the Bead note.

## Decisions

### 1. Read only the window a usage report needs

`nogg api usage` and `nogg token-usage report --from/--to` load the facts of
their window, plus the segment, lifecycle and attribution facts those usage
facts join to. They do not scan every table in full. Latest-revision selection
stays as it is: every revision of a fact in the window is read, so the result is
identical to a full scan. A read that misses its bound still degrades only the
tokens section. Target: the median of five `nogg api usage` calls on the
delivery host falls from 3.18 s to at most 1.6 s with today's store. After the
backlog imports, it stays within the 8 s verb bound.

### 2. A stuck batch never blocks the queue, and a stall is visible

The drain keeps oldest-first order and keeps the SPEC-ie0a rule that an outage
does not count against a batch. It must make progress, though:

- A batch that fails the same way across passes, while later batches would
  import, no longer holds them back. It is retried later or, for data errors,
  quarantined as today. It is never dropped.
- A pass's budget bounds the whole pass, including the first batch.

`nogg token-usage status` shows the age of the oldest pending batch.
`nogg doctor` turns its existing NOTE into a WARN when that age exceeds 24
hours. The Lead first reproduces the stall on a copy of the delivery host's
store and spool in a temporary directory, never on the live store. The Lead
records the root cause as a discovery and only then fixes it. Acceptance on the
host: one operator-run `nogg token-usage collect` series drains the 1,630
batches, and `nogg token-usage report` then shows usage after 2026-10-17.
Decision 1 lands first, so the larger store cannot break the Usage page.

### 3. No operator authority without a host-side proof

When ancestry proves no session, the caller counts as the operator only if it
runs in the host's PID namespace. Host-side launch already records that
namespace in session records and in the orchestrator lock. A caller in any
other namespace, such as the OpenSpec fence, is refused as an unproven session.
This holds whether or not `NOGG_SESSION_NAME` is set, and the refusal names the
remedy. The rule applies to loop management, `nogg pause` and `nogg resume`,
and remote usage sync. An operator shell, the systemd loop tick and the
orchestrator are unaffected. The Bead-write path keeps its own fenced-session
rule. When no host namespace has been recorded yet, the check fails closed for
callers whose namespace differs from that of the process tree's PID 1.

### 4. `scripts/test` reports what failed

`scripts/test` writes a machine-readable result per suite with its name, its
seconds and whether it passed. This repository's `changed`, `commit` and `bead`
stages, and the shipped default stages, pass that result to `nogg test`. Each
run record then holds the failed suite names and the slowest suites.
`nogg test report` gains a "most often failing" list for its window, with the
suite, its failure count and the last failure time. A malformed result file
still leaves the exit code unchanged.

### 5. Ticket detail in its own module, Roadmap history in one pass

The ticket-detail cluster moves to its own module:

- the review rounds
- the plan and progress
- the release scope preview
- the plan and brief comparisons
- the ticket assembly

The shared core keeps `change_entry`, the live entry and `UnknownTicket`, and
is not re-exported. The first commit adds a golden test of `tickets`, `roadmap`
and `ticket` output for every fixture Bead with a fixed clock. The move must
pass it unedited.

The Roadmap read takes every open change's last planning time from one
history pass over `openspec/changes`, with the same answer per change. It
reuses the per-call "on develop" and "plan commit" answers it has already
computed. Target: the median of five `nogg api roadmap` calls falls from 1.55 s
to at most 1.15 s on the delivery host.

### 6. Extract the ceremony family, help cache included

A new module registers the ceremony subparsers at their current place in
`main()`, so the top-level listing order is unchanged. It also dispatches the
family. It receives `nogg`'s helpers through a small host object, following the
`loop_cli` pattern, and it reads configuration on every call rather than
copying it at import. The help cache key also covers every module that defines
help text.

Proof: before and after, the `--help` output, standard error and exit code of
every subcommand path are identical, through the launcher with a cold and with
a warm cache. Error-path snapshots for `triage`, `quick`, `fast-lane-check`
and `lite` match as well. The lite template path resolves from the new
location, and the package manifest ships the module.

## Proposals that need more evidence before becoming tasks

- **Usage store size.** The Dolt directory holds 1.6 GB for about 21,000 rows.
  Every Dolt CLI call costs at least 0.37 s. Measure what a `dolt gc` on a copy
  recovers, and whether batching commits helps, once Decision 2 has drained the
  backlog.
- **Fast-stage regressions.** With Decision 4's records, rank the suites behind
  the `changed` median rise and the high failure share of 2026-12-13 and
  2026-12-14 before choosing a test optimization.
- **Console refresh load.** While one browser watches, the periodic API reads
  cost about 15 s of CLI time per minute. Usage (3.2 s every 60 s) and health
  (0.84 s every 15 s) are the largest. Re-measure after Decisions 1 and 5
  before changing intervals or sharing reads.
- **Further CLI families.** Extract `test` (about 650 lines) and
  `worktree`/`pr` (about 1,050 lines) only once Decision 6 has shown the
  pattern works. Tests that replace `nogg` globals (`m.ROOT`, `m.STATE`,
  `m.test_nightly_host`) must be moved to injected dependencies first.

## Rollout and recovery

- Decisions 1, 5 and 6 are output-preserving and are proven by golden or
  snapshot comparisons.
- Decision 2 never deletes a spooled batch. Recovery is a re-run of
  `nogg token-usage collect`.
- Decision 3 narrows authority. An operator wrongly refused runs the command
  from a login shell on the host, outside any supervised session.
- Decision 4 adds fields to the existing run record. Older records stay
  readable.
