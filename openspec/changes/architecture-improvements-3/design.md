# Design

## Context

The second review (`architecture-improvements-2`, all six tasks closed) left
four proposals for more evidence:

- the usage store's size
- fast-stage regressions
- the Console's refresh load
- further CLI command families

Its Leads also recorded follow-ups as discoveries: SPEC-67ab1 on per-call cost,
SPEC-hexjv on the drain's per-batch cost, and SPEC-efv07 on operator
authority. This round measured those on the delivery host (raspberrypi, 4
cores, load about 1) on 2026-12-15, from develop `5077d76d`. Every store
experiment ran on copies under `/tmp`, never on the live store.

## Evidence and priority

1. **The usage store is six times larger than its data.**
   - `.nogging/state/token-usage/database` is 1.6 GB. One Dolt journal file
     holds 1,685 MB of it, for 985 commits and about 20,400 current facts.
   - `dolt gc` on a copy took 13 s and left 263 MB.
   - On the same copy, before and after the compaction, as a median of five
     calls:
     - `SELECT * FROM store_meta`: 0.356 s before, 0.066 s after.
     - `dolt add .`: 0.357 s before, 0.078 s after.
     - Insert, add and commit of one row: 1.105 s before, 0.293 s after.
   - A first call on the uncompacted copy took 5.9 s, which is the cold
     journal index.
   - A 90 s drain of the real spool on copies imported 274 facts in 24
     batches before compaction and 1,068 facts in 41 batches after it. That is
     3.0 facts per second against 11.9.
   - Importing grows the journal by about 90 KB per fact on both copies: 23 MB
     for 274 facts and 97 MB for 1,068 facts. A second `dolt gc` after that
     drain took 1.4 s and brought 372 MB back to 278 MB.
   - `nogg token-usage status` reports 1,657 pending batches, the oldest from
     2026-10-17. They hold about 51,600 facts. Importing them unchanged would
     add roughly 4.6 GB.
   - Nothing in Nogging runs a Dolt garbage collection
     (`scripts/lib/token_usage_store.py:234-260,365-367`).
2. **An explicit drain is capped like an automatic one.**
   - `nogg token-usage collect` uses `token_usage_drain_seconds`, 20 s by
     default (`scripts/nogg:7856-7860`).
   - SPEC-hexjv measured about 7 s per batch on the live store and estimated
     about 3 h of collect passes for the backlog. Its discovery asks for a
     larger budget for an explicit operator drain.
3. **The launcher's caches never shrink.**
   - `scripts/lib/nogg_launch.py:44-61` keys each compiled copy on the source,
     the interpreter and the real path of `scripts/nogg`. Every worktree and
     every edited source therefore gets its own entry. Nothing removes an
     entry, and only the temporary file of a failed write is ever unlinked
     (`:35`).
   - `~/.cache/nogging/bytecode` held 157 compiled entries of about 1.58 MB
     each, written between 09:00 and 13:30 on the day the launcher landed.
     Together with 6 help entries that is 237 MB.
   - `scripts/test` gives each test its own cache directory (`scripts/test:188`),
     so the growth comes from real worktrees and edits, not from the suite.
4. **Console reads repeat their per-call work.**
   - Medians of three calls, in seconds:

     | Verb | Median (s) |
     | --- | --- |
     | `version` | 0.40 |
     | `capabilities` | 0.50 |
     | `sessions` | 0.62 |
     | `loops` | 0.62 |
     | `delivery` | 0.69 |
     | `health` | 0.85 |
     | `attention` | 0.85 |
     | `tickets` | 0.96 |
     | `roadmap` | 1.01 |
     | `usage` | 1.10 |
     | `release` | 1.10 |
     | `graph` | 1.27 |
     | `discoveries` | 1.40 |

   - At the Console's intervals (`console/server/tickets-source.js:9-22`,
     `console/server/sessions-source.js:8`), one watching browser costs about
     16.6 s of CLI time per minute.
   - Timed phases inside one call:
     - Reading all 927 session records takes about 0.10 s. It happens for
       every verb, `version` included (`scripts/nogg:10690`), and about 45
       other call sites read them again (`scripts/nogg:5083-5106`).
     - `redact` builds the list of secret environment values again on every
       call (`scripts/nogg:5048-5053`). That costs 0.11 s in `health` and
       `sessions` and 0.17 s in `graph`.
     - The text guard (`scripts/lib/console_api_tickets.py:116-126`) takes
       0.39 s of `graph`'s 0.93 s and 0.48 s of `discoveries`' 1.07 s.
     - The canonical repository state runs seven `git` processes and is
       resolved two or three times per call, at 0.04 to 0.08 s
       (`scripts/nogg:24-60`).
   - On the 429 discovery notes, the secret scrubber takes 1.32 s. Its
     name-and-value pattern takes 1.05 s of that
     (`scripts/lib/session_signals.py:52-66`). Only 117 of the notes contain
     one of the pattern's key words. Skipping the others alone brings the
     pattern to 0.45 s with the same output.
   - A prototype that computes the secret list once per environment cut 60 to
     90 ms per verb, with identical JSON for `health`, `graph` and
     `discoveries`.
5. **One changed Console test file runs the whole Console suite.**
   - The per-suite timings that TASK-AIR-004 added name
     `scripts/console.test.sh` as the largest local test cost. Since
     2026-12-12 it ran in 131 staged runs with a median of 19.5 s, 2,627 s in
     total. That is more than the next ten suites together: `cli.test.sh`
     took 728 s in 6 runs and `console-api.test.sh` 392 s in 6 runs.
   - `scripts/test --only` maps every path under `console/test/` to
     `scripts/console.test.sh` (`scripts/test:126-132`, and
     `scripts/lib/testing_stages.py:36-38`). That runner always runs all 86
     files (`scripts/console.test.sh:20-27`).
   - On the host the whole suite takes 20.3 s for 1,210 tests. A single file
     takes 0.16 s (`ticket-board`, `web`, `touch-targets`) to 0.61 s
     (`server`).
   - Shared code lives only in `console/test/helpers/`. Every other file there
     is a `*.test.js`.
6. **The test family is the next CLI module.**
   - `scripts/nogg` has 21,429 lines.
   - The `run-quiet` and `test` handlers span `scripts/nogg:19740-20588`. The
     parser is at `:20894-20925` and the dispatch at `:21273-21313`.
   - Doctor and `nogg api health` also use the family's settings and readers
     (testing settings, capacity, trend and nightly).
   - One suite replaces a `nogg` global: `scripts/nogg-test-nightly.test.sh:39`
     sets `m.test_nightly_host`.
   - `ceremony_cli` (SPEC-4iohe) proved the host-object pattern, the help-cache
     glob over `scripts/lib/*_cli.py` and the golden help snapshots.

## Goals and non-goals

Goals:

- Keep the usage store compact so that the backlog import and every usage read
  stay fast.
- Let the operator drain the backlog with one command.
- Bound every cache the CLI writes.
- Cut the repeated per-call work of `nogg` without changing any output.
- Move the next command family out of `scripts/nogg`.
- Run only the Console test files that changed in the local stages.

Non-goals:

- No new feature for dispatch, loops, session wake or Antigravity.
- No change to the usage schema, to fact identities or to what any Console page
  or `nogg api` verb returns.
- No change to the Console's refresh intervals.
- No change to which text counts as a secret.
- No operator-authority work. SPEC-u2xgj handles the fenced-record follow-up
  from SPEC-efv07.
- No wall-clock assertion in CI. Speed targets are host measurements recorded
  in the Bead note.

## Decisions

### 1. Compact the usage store and drain on request

- The store records its journal size after each compaction. When a write
  under the collector lock finds that the journal has grown by more than
  `token_usage_compact_mb` (default 128) since then, it runs `dolt gc` while
  still holding the lock.
- A pass whose remaining budget is shorter than the last compaction took (60 s
  when none is recorded) leaves it to the next pass. A compaction is never cut
  off by the budget once it has started.
- Readers hold the shared lease, so they never see a compaction. One that
  arrives during it gets the existing "busy" answer and degrades only its
  tokens section.
- `nogg token-usage compact` runs a compaction on request and prints the size
  before and after.
- `nogg token-usage status` shows the store's size on disk and its size after
  the last compaction.
- `nogg doctor` prints a NOTE that names `nogg token-usage compact` when the
  journal has grown by more than four times the threshold.
- `nogg token-usage collect --drain` imports batches until the spool is empty,
  a store outage stops it, or the operator interrupts it. It compacts at the
  threshold as it goes and prints progress at most once every 10 s. It keeps
  every existing rule: oldest first, a stalled batch passed over, an outage
  counting nothing. An interrupted drain loses nothing, because every batch is
  one transaction and one Dolt commit.
- `--drain` is refused inside a supervised session other than the
  orchestrator, as the remote sync is. A Lead never drains the live store.
- Compaction keeps the commit history, so `nogg token-usage sync` is
  unaffected.
- Acceptance on the host: one operator-run `nogg token-usage collect --drain`
  empties the spool. The Bead note records the duration, the size before and
  after, and five `nogg api usage` timings before and after. Before that, the
  Lead proves the drain and the compaction on a copy of the host store under a
  temporary directory.

### 2. Bounded launcher caches

- The launcher keeps at most 24 compiled entries and 256 rendered-help entries
  under its cache directory.
- A cache hit marks the entry as used. A write that leaves more entries than
  the bound removes the least recently used ones.
- Removing an entry that another process is reading, or one that another
  process removed first, is harmless and is ignored. A cache problem still
  falls back to a plain compile and never fails the call.
- The first call after this change prunes an existing oversized cache.

### 3. Do each call's shared work once

- Within one `nogg` process:
  - The session records of a directory are read once. A record that the
    process writes, creates or removes is visible to its later reads.
  - The list of secret environment values is built once for each state of the
    environment. A variable added or changed during the call is redacted
    afterwards.
  - The canonical repository state is resolved once for each starting
    directory.
- The text guard and the secret scrubber give byte-identical results for any
  input. The scrubber only skips a pattern on text that the pattern cannot
  match, for example text without any of its key words.
- `nogg api version` no longer reads the session records.
- Proof of identity:
  - The first commit adds golden JSON for `sessions`, `health`, `graph`,
    `discoveries` and `attention` on fixtures, with a fixed clock. The fixtures
    include every secret shape the scrubber knows, a private key block, a
    `name=value` secret and an address. The existing tickets golden test stays
    unedited.
  - A property test compares the new scrubber with the old one on generated
    and real-shaped text.
- Targets, as the median of five calls on the delivery host, before and after
  interleaved:

  | Verb | Before (s) | Target (s) |
  | --- | --- | --- |
  | `health` | 0.85 | at most 0.70 |
  | `sessions` | 0.62 | at most 0.50 |
  | `graph` | 1.27 | at most 0.90 |
  | `discoveries` | 1.40 | at most 1.00 |

- The Bead note records the Console's CLI time per watched minute before and
  after.

### 4. Run only the changed Console test files

- `scripts/test --only` passes each named `console/test/*.test.js` to
  `scripts/console.test.sh`, which runs `node --test` on exactly those files.
- A changed path under `console/test/helpers/`, any other non-test file under
  `console/test/`, or `scripts/console.test.sh` itself still runs the whole
  suite once. A run without `--only`, which is the full stage and CI, runs the
  whole suite as before.
- The run record keeps naming `scripts/console.test.sh` as the suite, so
  `nogg test report` keeps comparing it across runs. The runner's skip lines
  for a missing or too old Node.js stay unchanged.
- A source change under `console/web` or `console/server` selects the same
  tests as today. This decision changes only what a changed test file runs.
- Target: a `nogg test changed` that names one Console test file falls from a
  median of about 20 s to under 2 s on the delivery host. The Bead note
  records five runs before and after.

### 5. Extract the test and run-quiet family

- A new `scripts/lib/testing_cli.py` registers the `run-quiet` and `test`
  subparsers at their current place in the top-level listing and dispatches
  both. It follows the `ceremony_cli` host-object pattern and reads its
  configuration on every call.
- The readers that doctor, `nogg api health` and the stage runner share stay
  reachable from `scripts/nogg`.
- Before the move, the nightly suite stops replacing a `nogg` global and
  injects the host facts instead.
- Proof:
  - The first commit adds golden snapshots of `--help` for `run-quiet` and
    for every `test` command, through the launcher with a cold and a warm
    cache and from an empty directory. Each snapshot records standard output,
    standard error and the exit code.
  - It also adds error-path snapshots for each `te.error` and `rq.error`
    refusal and for the deny-rule refusal of a wrapped command.
  - The move passes all of them unedited. A `nogg test changed` run record
    from a temporary repository has the same fields before and after.
  - The package manifest ships the module, and a missing module in a bare copy
    degrades the same way `ceremony_cli` does.

## Proposals that need more evidence before becoming tasks

- **Session-record retention.**
  - `.nogging/state/sessions` holds 927 records: 776 stopped, 122 retired, 25
    failed and 4 running. It also holds 1.2 GB of logs.
  - 503 of the records are from the first half of December.
  - Decision 3 removes repeated reads, but one read still grows linearly.
  - Before choosing a retention or archive rule, find which readers need
    terminal records older than 30 days: usage segments and follows, Console
    history and insights, and recovery.
- **Fast-stage regressions.**
  - The `changed` stage ran 749 times since 2026-12-12, and 218 of those runs
    failed. None of them names a failed suite yet, because TASK-AIR-004 landed
    on 2026-12-15.
  - After seven days of named records, rank the suites with
    `nogg test report` before choosing a test change.
- **Slow shell suites.** `scripts/cli.test.sh` (median 117 s) and
  `scripts/console-api.test.sh` (median 62 s) are the next largest. They ran
  only 6 times each in local stages, so profile them on a quiet host before
  splitting or trimming them.
- **Console UX outside the chat.** This round found no measured defect in the
  non-chat pages. Run the touch-target and keyboard audits that
  TASK-AIM-003 built for the Board over the Cockpit, Usage, Delivery and
  Roadmap pages before planning a fix.
- **Per-call floor.**
  - Even `nogg api version` takes 0.40 s:
    - 0.14 s module start-up, most of it imports
    - about 0.07 s building 133 subparsers
    - 0.10 s session records
    - 0.04 s canonical state
  - After Decisions 3 and 5, measure whether building only the chosen
    family's parser is worth the help-identity risk.
- **`worktree` and `pr` family (about 1,050 lines).** Extract it only after
  Decision 5 has landed.
- **Run-record durability.** Line 2,020 of `.nogging/state/testing/runs.jsonl`
  is a run of NUL bytes, a torn append after an unclean stop. Readers skip it
  and nothing failed, so this is recorded and needs no task.

## Rollout and recovery

- Decision 1 deletes no fact and no batch. A compaction keeps every commit. If
  a compaction fails, the store stays as it was and the error is reported. An
  interrupted drain is resumed by running it again.
- Decision 2 only deletes cache files. A deleted entry is compiled again on the
  next call.
- Decision 4 narrows only what a changed Console test file runs. CI and the
  full stage still run the whole suite.
- Decisions 3 and 5 preserve output and are proven by golden and snapshot
  comparisons committed before the change.
