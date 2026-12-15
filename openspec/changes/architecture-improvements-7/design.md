# Design

## Context

The sixth review (`architecture-improvements-6`) is in progress:
TASK-AIS-001 (compiled code in the Git directory) is being worked and
TASK-AIS-002 (test-run processes and tmux sockets) waits for it. This round
leaves the launcher and `scripts/test` alone. It took up the sixth round's
open proposals and three discoveries awaiting review:

- SPEC-9xa24 (TASK-AIM-001): a tracked `.beads/hooks` loses its composed
  Nogging block on checkout, reset, a new worktree or `bd hooks install`;
  the reviewer asked for a decision or a `doctor` check.
- SPEC-6k8b5 (TASK-AIV-003): `doctor` and `recover` met their process
  targets but not their absolute times on a loaded host; re-measure on an
  idle host. Not acted on here (see *Seen, not acted on*).
- SPEC-efv07 (TASK-AIR-003): the host PID namespace reference cannot
  authenticate a planted record. Not acted on here.

Measurements were taken on the delivery host (raspberrypi, 4 cores, 16 GB)
on 2026-12-15 from develop `d94440ba`, with load 2.1 to 4.7 from other
sessions. Peak memory comes from `getrusage`; the inotify trace from
`inotifywait -m` on the main checkout's `.nogging/locks`.

## Evidence and priority

1. **A passing test closes a live planner's write boundary.**
   - With this planner's `plan-begin` lock held, `scripts/test --only
     scripts/planning-close-order.test.sh` passed. `inotifywait` saw the main
     checkout's `.nogging/locks/openspec.readonly` created and modified nine
     times at 20:26:40, and again at 20:28:04 on a second run. Its content
     was `{"by": "plan-end"}`. This planner's next `Write` under `openspec/`
     was refused until it ran `plan-end` and `plan-begin` again. It is the
     sixth round's unexplained sentinel (its Evidence 5).
   - The suite loads `scripts/nogg` from the source checkout in-process and
     sets `nogg.ROOT` to a fixture. `PLANNING_LOCKS` and `SENTINEL` are set
     at import, from the main checkout of the file's own repository
     (`scripts/nogg:120`, `:1599`). `release_planning_lock` finds the lock
     from `ROOT` at call time (`scripts/nogg:1917-1922`) and then writes the
     sentinel through the import-time path (`:1947`, `:1960`). So the
     fixture's lock is released and the real repository's sentinel written.
   - The same import-time directory serves `lock("planning")` (`:3828`),
     `doctor`'s sentinel bootstrap (`:19247`), the lock listing (`:18367`)
     and the Console ticket locks (eleven call sites, `:8528-10387`).
   - In production `ROOT` never changes after import, so the two paths
     agree. The leak needs an in-process caller that repoints `ROOT`: 76
     test files load `scripts/nogg` that way, and only 4 also repoint the
     lock directory.
   - `scripts/session-pid-identity.test.sh` failed two of three runs at load
     4.7. It waits 100 × 10 ms for a launched planner's `plan-begin` line;
     a cold `nogg` start takes 1.1 s before TASK-AIS-001 lands.
2. **Git runs no Nogging hook on the delivery host, and `doctor` is silent.**
   - This repository's main checkout: `core.hooksPath` unset,
     `.git/hooks` holds only Git's fourteen `.sample` files, dated
     2026-09-10. No `pre-commit`, `commit-msg`, `pre-push` or `pre-rebase`.
     Every linked worktree shares that directory.
   - `supply-doc`: `core.hooksPath = .githooks`; its `commit-msg`,
     `pre-commit` and `pre-push` name no Nogging check. The installer warned
     once at `init` (`openspec/specs/installer`, "Installer reports an
     unusable hook path"); nothing has said so since.
   - `doctor` prints 123 lines in this repository and none about Git hooks.
     The only hook line is the Codex stop hook.
   - Consequence: the planning-writer check, the sync-writer check and the
     task-tick check of `pre-commit` run nowhere on this host
     (`docs/architecture.md`, layer 2: "local only, not run in CI"). The CI
     `invariants` job still checks branch names and commit subjects.
   - `scripts/install-hooks` copies the hooks into the default directory, so
     an installed copy stays as it was when copied.
   - SPEC-9xa24: `.beads/hooks` is tracked in a Beads repository; the
     composed block makes the tree dirty, and a checkout restores the hooks
     without it.
3. **Usage collection parses every transcript in full on every pass.**
   - `source_facts` reads a Claude or Codex transcript with `complete_lines`,
     which reads the whole file and keeps every parsed line
     (`scripts/lib/token_usage_collect.py:100-130`).
   - The orchestrator's transcript is 205,888,778 bytes. One read: 105,506
     lines, 9,790 facts, 3.89 s to read and parse, 0.23 s in the adapter,
     peak 1,007 MB.
   - The orchestrator supervisor (`nogg orchestrator run`, started
     2026-12-14 04:47) holds 350 MB with a 975 MB peak after 36 h. Its
     usage ledger file was last written at 04:47:18 on 2026-12-14, the
     start. The loop after start only asks tmux every 5 s
     (`scripts/nogg:17965-17968`). The `supply-doc` supervisor, whose
     transcript is 66 MB, holds 154 MB.
   - The largest Codex rollout is 22 MB: 0.20 s, 105 MB. Pi session files
     are at most 1.5 MB.
   - Collection runs on reap, stop, cleanup, the bounded refresh and
     `nogg token-usage collect`, which reads every record's source.
     `doctor` currently recommends that command (1,713 spooled batches
     waiting since 2026-10-17).
   - `token-accounting` already requires "Checkpoints SHALL advance only
     after durable ingestion, with idempotent replay and partial-line/rotation
     handling". `scripts/lib/token_usage_adapters.py:656-810` holds a
     cursor-based `Ingester`, `CheckpointManager` and `SpoolManager` that
     only `token_usage_adapters_test.py` uses.
4. **Seen, not acted on in this change.**
   - `ORCHESTRATOR_HOME`, `ORCHESTRATOR_LOCKS` and the test-run state
     directory are also fixed at import (`scripts/nogg:115-120,19712`), 108
     uses for the first. No leak was observed through them.
   - `scripts/test` cannot tell which test wrote the source repository's
     main checkout. A snapshot of that directory before and after each test
     would blame tests for a live planner's own writes; an audit hook in
     each in-process load is race-free but per suite. Decision 1 removes
     the observed cause.
   - The orchestrator supervisor's `print` lines never reach the journal:
     standard output is block-buffered under systemd and the process does
     not exit. The journal shows only systemd's start line.
   - `doctor` shows 1,713 spooled usage batches waiting 58 days; an operator
     drain, not a code change.
   - SPEC-efv07: an authenticated host-namespace reference needs a place a
     restricted session cannot write. Claude and Pi restricted sessions have
     no OS isolation by decision, so no file they can reach authenticates
     anything. Recorded as a residual, not planned.
   - SPEC-6k8b5: `doctor` took 16.5 s and `recover` 7.5 s in this round's
     single host calls, with the load above. Re-measure on an idle host
     after TASK-AIS-001.

## Goals and non-goals

Goals:

- No test that passes can close or open a live planner's write boundary.
- An operator sees from `doctor` when Git runs none or only some of
  Nogging's hooks, and what to run.
- Collecting usage of a long-lived conversation costs time and memory in
  proportion to what it appended since the last pass.

Non-goals:

- No new feature for dispatch, loops, session wake or Antigravity.
- No change to `scripts/test`, the launcher or the compiled-code cache,
  which `architecture-improvements-6` is changing.
- No automatic hook installation by `doctor`, `update` or a session launch.
  `doctor` stays read-only.
- No change to the stored usage facts, the usage reports, the spool, the
  ledger format or the Dolt store. Pi and Antigravity sources keep being
  read as today.
- No change to any `nogg api` document shape or Console route.
- No wall-clock or memory assertion in CI. Targets are host measurements in
  the Bead note.

## Decisions

### 1. The planning lock, the sentinel and the ticket locks are found at the moment of use

- One function returns the canonical locks directory of the current `ROOT`,
  the same lookup `release_planning_lock` uses today
  (`canonical_repository_state(ROOT)["locks_dir"]`).
- Writing and removing the sentinel, `doctor`'s sentinel bootstrap,
  `lock("planning")`, the lock listing and the Console ticket locks use it.
  The import-time `PLANNING_LOCKS` and `SENTINEL` go; a test that set them
  no longer needs to.
- Production behaviour is unchanged: `ROOT` is fixed for a process, so the
  directory is the same main checkout as before.
- The orchestrator's lock and home stay as they are (Evidence 4).
- Proof that a fixture cannot reach the source repository: an in-process
  test loads `scripts/nogg` from the source, points `ROOT` at a fixture main
  checkout with a linked worktree, and runs a planner's stop, `plan-end`,
  `plan-begin`, `doctor`'s bootstrap and one ticket lock under a Python
  audit hook. It records every path opened for writing, created, renamed or
  removed and asserts none lies under the source repository's main
  checkout's `.nogging/`. It needs no snapshot, so a live planner on the
  host cannot make it fail. It is red on today's code.
- `scripts/session-pid-identity.test.sh` waits for the planner's line with a
  deadline long enough for a cold start under load (30 s) and returns as soon
  as the line appears. `docs/testing-policy.md` gains one sentence: a test
  waits for an event with a generous deadline, never a fixed short sleep.

### 2. `doctor` reports whether Git runs Nogging's hooks

- `doctor` asks Git where it reads hooks for the checkout it runs in
  (`git rev-parse --git-path hooks`, which honours `core.hooksPath`) and
  checks the four names `scripts/install-hooks` installs: `pre-commit`,
  `commit-msg`, `pre-push`, `pre-rebase`.
- Three layouts, as `scripts/install-hooks` distinguishes them:
  - **The default directory.** A missing hook is a WARN naming every
    missing one and `./scripts/install-hooks`. A hook whose bytes differ
    from this checkout's `scripts/hooks/<name>` is a NOTE ("installed copy
    differs; rerun `./scripts/install-hooks`"). It is a NOTE because a
    linked worktree on a branch that changes a hook differs on purpose.
  - **This checkout's `.beads/hooks`.** A hook file without exactly one
    Nogging marker block is a WARN naming the file and
    `./scripts/install-hooks`. When `.beads/hooks` is tracked and a composed
    file differs from its committed version, a NOTE says that a checkout or
    a new worktree restores the committed hook without the block, and that
    committing the composed hooks keeps it (SPEC-9xa24). Whether to commit
    is the repository owner's choice; `docs/installation.md` explains both.
  - **Any other `core.hooksPath`.** Unless every hook there carries the
    Nogging marker block, one WARN names the path and the hooks Git does not
    run, and points to the recovery in `docs/installation.md`.
- All four present and current produce no line.
- It is a WARN, never a FAIL, and `doctor`'s exit code does not change: a
  CI checkout or a fresh clone has no hooks installed and must stay green.
- `doctor` writes nothing under any hooks directory. It reads at most four
  small files per layout and runs at most two `git` processes.
- `scripts/install-hooks` keeps its strategy. Delegating stubs in the
  default directory would stop copies from going out of date, but change
  which file a session can edit to change its own hook; that needs a
  security review first and is not part of this change.

### 3. Usage collection reads a transcript from where it stopped

- For each Claude or Codex transcript the collector keeps a cursor in its
  own state directory (`.nogging/state/token-usage/collector/`, owner-only,
  written atomically like the ledger): the file's device and inode, the
  byte offset after the last complete line it consumed, and a digest of the
  file's first bytes.
- A pass opens the file, compares device, inode and the first-bytes digest,
  and checks that the size is not below the offset. If any differs it reads
  from the start; otherwise from the offset. It reads one line at a time
  and keeps no line after parsing it. A final line without a newline stops
  the read; the next pass reads it.
- Whatever the adapter carries from line to line (Codex's current provider,
  model, effort and session ID; anything Claude's adapter needs) is saved
  with the cursor and restored, so a fact after the cursor gets the same
  values as in a full read. Claude's adapter keeps the last snapshot of
  every message to number streaming revisions; for the orchestrator that is
  9,790 entries, about 1 MB. The Lead may keep only recent messages if the
  oracle below still holds on a copy of the real transcript; otherwise the
  whole map is carried.
- Order, as today plus one step: facts are spooled durably, the ledger is
  written, then the cursor. A crash before the cursor is saved re-reads from
  the old cursor, and the ledger makes the replay add nothing. This is the
  checkpoint rule `token-accounting` already states.
- The oracle: after any sequence of passes with appends between them, the
  facts in the spool and the ledger equal those of one full read of the
  final file. A Lead who finds a case where they cannot be equal (a fact
  whose segment changes after it was read) records a discovery and keeps
  the full-read result.
- A missing, unreadable or foreign cursor reads from the start. Deleting
  the cursor directory costs one full read.
- Pi and Antigravity sources are read as today.
- The unused `Ingester`, `CheckpointManager`, `SpoolManager` and
  `read_source_lines` in `scripts/lib/token_usage_adapters.py` are removed
  with their tests; their removal carries a `Test-Integrity:` trailer and a
  discovery note naming that the code they tested is gone.
- Targets, host measurements on a copy of the orchestrator's transcript in
  the Bead note: the first pass peaks at most 300 MB (from 1,007 MB); a pass
  with nothing appended takes at most 0.3 s and peaks at most 150 MB; a pass
  after 1 MB appended takes at most 0.5 s.

## Rollout and recovery

- Decision 1 changes where a path is computed, not which path production
  uses. Reverting it restores the import-time constants.
- Decision 2 adds read-only `doctor` lines. Reverting removes them.
- Decision 3: the first pass after the upgrade has no cursor and reads each
  transcript once from the start, streamed. Reverting returns to full reads;
  the cursor files are then ignored and can be deleted.
- The three tasks are independent. Tasks 1 and 2 both edit `doctor` in
  `scripts/nogg`, in different places: task 1 its sentinel bootstrap, task 2
  its diagnostics list.
