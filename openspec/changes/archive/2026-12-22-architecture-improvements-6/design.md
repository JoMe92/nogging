# Design

## Context

The fourth review (`architecture-improvements-4`) is done: TASK-AIF-002 and
TASK-AIF-003 were merged on 2026-12-15. The fifth review
(`architecture-improvements-5`) has one open task, TASK-AIV-003, the reads of
`doctor` and `recover`, which a Lead is working on. Two closed Beads carry
discoveries for this round:

- SPEC-d7ca4 (TASK-AIF-002): the security review of PR #841 found that a
  restricted session can plant a compiled-code entry that a trusted caller
  then runs. The fix keeps the persistent cache for restricted callers only.
  The Lead measured that operator calls became about 1 s slower than before,
  that test runs lost the shared compile, and asked a planner whether the
  speed goal needs another approach. It also asked to correct the claim of
  `architecture-improvements-4` design Decision 2 that the cache "adds no
  trust boundary".
- SPEC-kk17a (TASK-AIV-002): `nogg validate <change>` misses its 1.5 s target
  because start-up alone takes 1.05 s.

This round therefore looked at start-up and at the entry points that load
the CLI, and, while measuring test suites, at what a test run leaves behind.
It measured on the delivery host (raspberrypi, 4 cores, load 2.3 to 4.0,
with a Lead benchmarking `doctor` at the same time) on 2026-12-15 from
develop `02c429f5`. Timings are medians of five calls unless stated.
Process counts come from `strace -f -e trace=execve`.

## Evidence and priority

1. **Every caller except a restricted session compiles the whole CLI on every
   call.**
   - `scripts/nogg` is 20,487 lines and 1,139,657 bytes. Compiling it takes
     1.131 s. Starting Python takes 0.030 s and its standard imports 0.129 s.
   - The launcher uses its cache only when `trust_level` says `restricted`,
     that is when `NOGG_SESSION_AUTHORITY=restricted` or `CODEX_SANDBOX` is
     set (`scripts/lib/nogg_launch.py:44`, `caching` at `:59`, `cache_dir`
     at `:119`).
   - `nogg api version`: 1.464 s for the operator (no authority variable),
     1.316 s for a trusted session, 0.304 s for a restricted one with a warm
     cache. `nogg --help` takes 1.316 s for the operator.
   - `nogg api health` takes 1.609 s for the operator. `nogg api tickets`
     takes 2.666 s for the operator and 1.281 s for a restricted caller.
   - The Console service runs as the operator. Its refreshers call
     `nogg api` about twenty times per watched minute
     (`console/server/tickets-source.js:9-21`, `sessions-source.js:8`). The
     minutely loop tick and the orchestrator's own `nogg` calls run as the
     operator too. Leads launched with `--full-access` are trusted.
   - `scripts/test` clears every `NOGG_*` variable, so every test runs at the
     operator level and compiles on every `nogg` call. The run's shared
     bytecode directory (`scripts/test:94`) is never used.
   - `scripts/test --only <suite>`, the same suite once without and once with
     the cache, the cache forced by setting `CODEX_SANDBOX`:

     | Suite | `nogg` calls | Without cache (s) | With cache (s) |
     | --- | --- | --- | --- |
     | `discoveries.test.sh` | 48 | 13.4 and 16.4 | 3.7 and 4.9 |
     | `console-api.test.sh` | 175 | 77.0 | 19.2 |
     | `nogg.test.sh` | not counted | 76.6 | 29.9 |

   - `nogg test report`: the median of the commit stage rose from 14.0 s on
     2026-12-12 to 21.4 s on 2026-12-15, and PR #841 was merged at 17:35 UTC
     that day.
2. **Compiled files in the working tree are read by every trust level.**
   - Four entry points load `scripts/nogg` as a module with Python's
     `SourceFileLoader`:
     - the Claude write guard, which runs on every `Edit` and `Write`
       (`scripts/hooks/pre-tool-use-openspec-guard:13`);
     - the session launcher, at start-up and for the Codex sandbox policy,
       the floor and the Antigravity launch
       (`scripts/session-launch:60,371,420,479`);
     - the OpenSpec sandbox broker, which serves the fenced session from the
       host (`scripts/openspec-sandbox:165`);
     - the Antigravity guard (`scripts/hooks/agy-guard:104`).
   - That loader writes `scripts/__pycache__/noggcpython-313.pyc` into the
     working tree and reads it back on the next load if its recorded time and
     size match. The main checkout holds one, 1,490,073 bytes, written at
     18:12 UTC on 2026-12-15. This planning worktree got one too.
   - The guard, in a temporary copy: 1.151 s without that file, 0.131 s with
     it.
   - The main checkout also holds 22 compiled files in
     `scripts/lib/__pycache__`, the newest from 2026-12-15. Some
     `scripts/nogg` imports turn writing off (`sys.dont_write_bytecode`, 16
     places) and others do not. Turning writing off does not stop Python from
     reading an existing file.
   - `architecture-improvements-4` requires that no `__pycache__` directory
     appears under `scripts/` and that the launcher never writes the checkout
     (its `cli-bootstrap` requirement "The library-module cache is never
     stale and never writes the checkout").
   - Some paths already refuse code planted in the Git directory: the tick
     path runs Git with `core.fsmonitor=false` and `core.hooksPath=/dev/null`
     and no inherited `GIT_*` variables, "also host-side in the sandbox
     broker" (`scripts/nogg:751-756`). A compiled file that the broker or the
     sandbox policy loads would reopen what that hardening closed.
3. **Who can write where.**
   - A restricted Codex session can write the repository's Git common
     directory and its worktree's Git directory, its grants and its Bead's
     worktree (`codex_writable_roots`, `scripts/nogg:7230`). It cannot write
     `~/.cache` or the main checkout's working tree.
   - A restricted Claude session is held by permission rules and the OpenSpec
     mount fence; its shell can write the Git directory and the main
     checkout. A restricted Pi session has guard rules and no OS isolation, by
     decision (`docs/security-model.md`, the table of profiles).
   - Every session that commits writes the Git common directory.
   - Code in the Git directory already runs with the rights of whoever runs
     Git there: `core.fsmonitor` in `.git/config` runs on the next
     `git status`, and `nogg` runs `git status` itself (in `recover`, for
     example).
4. **A test run leaves processes behind and lists the operator's live
   sessions.**
   - `scripts/test --only scripts/session-herdr.test.sh` passed in 55 s and
     left four processes: the PTY recorder, the log writer, the start-up
     wrapper and the stub `claude`. They were reparented to the user manager,
     and their temporary directory was already deleted.
   - Two trees of the same kind, started at 14:36 and 14:43 UTC by a run of
     the same suite in a prototype copy, were still alive at 18:25 UTC.
   - The suite stops its stub herdr server with `server stop`
     (`scripts/session-herdr.test.sh:47,157`), and nothing stops the panes
     the stub started.
   - `scripts/test` gives each test its own `CODEX_HOME` and
     `XDG_CACHE_HOME` (`scripts/test:220-224`) but leaves `TMUX_TMPDIR`
     alone. A fixture's `doctor` and session commands therefore talk to the
     operator's tmux server `nogging`, which holds the orchestrators of this
     repository and of `supply-doc`:
     - `nogg.test.sh` ran `tmux -L nogging list-sessions` 76 times;
     - `validate-change.test.sh` ran it 9 times.
   - `openspec/specs/test-isolation` requires that regressions run "with no
     existing tmux/herdr server". On the delivery host one always exists.
5. **Seen, not acted on in this change.**
   - The orchestrator's supervisor process (`nogg orchestrator run`) held
     354 MB with a peak of 975 MB after 35 hours, although its loop only asks
     tmux every 5 s whether the session lives
     (`scripts/nogg:17779`, `orchestrator_run`). The cause is not known.
   - A retired dashboard service (`nogg dashboard service run`) has run for
     35 hours with 127 MB. `doctor` reports a retired dashboard exposure; the
     operator disables it.
   - The canonical OpenSpec sentinel was written again "by plan-end" at
     18:26:04 UTC, 2 min 13 s after this session's `plan-begin`, while this
     session's planning lock stayed in place. That closed the write boundary
     for this planner until it ran `plan-end` and `plan-begin` again. Test
     runs of this planner and of the Lead on TASK-AIV-003 ran at that time.
     The writer was not found.
   - Fixture `doctor` calls in tests still ask the operator's user manager
     (18 `systemctl --user` calls in `nogg.test.sh`) and run the host's
     `pi --version`, `codex sandbox` and `herdr integration status`. They are
     read-only but make a result depend on the host.
   - `console-api.test.sh` runs the real `bd` five times, through
     `nogg api routing` in a fixture without a stub.
   - Beads' telemetry costs 0.035 s of a 0.277 s `bd list` and 0.030 s of a
     0.137 s `bd show` (with and without `BD_DISABLE_METRICS=1`).
   - Line 2020 of `.nogging/state/testing/runs.jsonl` is 2,178 NUL bytes,
     likely a write cut off by the host's restart. `nogg test report`
     skips it.
   - Session state: 958 records, 808 of them stopped and never retired, and
     1.26 GB of session logs. The fourth round's retention thresholds (2,000
     records or 0.2 s per read) are not reached, and the disk has 253 GB
     free.

## Goals and non-goals

Goals:

- Every caller, at every trust level, reuses compiled code, and a test run
  compiles each source once again.
- No compiled file is written into or read from the working tree.
- A compiled entry is never easier to plant than code the caller already
  runs from the same repository. The entry points that decide a boundary run
  no compiled file at all.
- A test run leaves no process behind and cannot reach the operator's tmux
  servers.

Non-goals:

- No new feature for dispatch, loops, session wake or Antigravity. The
  Antigravity guard only stops reading compiled files.
- No change to any command's output, exit code or help text, to any
  `nogg api` document or to any Console route.
- No module extraction from `scripts/nogg` and no change to what start-up
  does after the code is loaded.
- No change to `doctor`'s host checks or to the reads TASK-AIV-003 changes.
- No isolation of the user manager, the Beads server or agent CLIs from test
  runs in this change.
- No wall-clock assertion in CI. Speed targets are host measurements in the
  Bead note.

## Decisions

### 1. Compiled code lives in the repository's Git directory, for every caller

- The launcher keeps compiled `scripts/nogg`, compiled `scripts/lib` modules
  and rendered help in one directory inside the Git common directory of the
  repository that holds the running copy, for example
  `<git-common-dir>/nogging/bytecode/`.
  - The repository is found from the running file's resolved path, never
    from the working directory. `GIT_DIR` and `GIT_COMMON_DIR` are ignored.
  - It is found by reading `.git`, a `gitdir:` file and a `commondir` file,
    without starting a process. A relative `gitdir:` is resolved against the
    folder that holds the `.git` file; `commondir` against the Git
    directory. Without `commondir` the Git directory is the common directory.
  - The common directory is used, not a worktree's own Git directory. Every
    restricted runtime that commits can write both, so a per-worktree
    directory would isolate nothing and cost every new worktree a cold
    compile.
- Every caller uses it: the operator, the Console service, the orchestrator,
  trusted, restricted and read-only sessions. The trust-level split of
  TASK-AIF-002 is removed, and `~/.cache/nogging/bytecode` is no longer read
  or written. The old directory may be deleted by hand.
- What stays as `architecture-improvements-4` decided:
  - entries are keyed on the source's SHA-256 and the interpreter (magic
    number, cache tag, optimisation level), not on the path;
  - a loaded entry is retargeted to the running path;
  - the bounds are 24 compiled entries, 512 library entries and 256 help
    entries, least recently used removed first;
  - an entry is loaded only from a directory the user owns that no group or
    other user can write, with its parents checked, and only as a regular,
    singly linked, user-owned file;
  - a write is atomic (a temporary file and a rename in the same directory);
  - any cache problem compiles from source and never fails the call;
  - `PYTHONDONTWRITEBYTECODE` turns the cache off.
- With no Git directory, an unreadable one, or one the caller cannot write,
  the call compiles from source or only reads. A failed write is remembered
  for the rest of the process, so it is not retried per module.
- Library modules always load through the launcher's finder. No caller reads
  or writes a `__pycache__` file under `scripts/`. Compiled files already in
  the working tree are left alone and are never read.
- A test run: `scripts/test` keeps one private bytecode directory for the run
  and removes it at the end. The launcher uses it for every caller of the
  run when it exists, is owned by the user and is private. Otherwise the
  launcher falls back to the Git directory rule.
- Trust argument, for the security review:
  - Who can plant an entry: whoever can write the Git common directory. That
    is every session that commits, at every trust level.
  - What that person can already do: code written to `.git/config` or a hook
    runs with the rights of whoever next runs Git there, and `nogg` itself
    runs `git status`. An entry in the same directory reaches no caller that
    the configuration does not reach already.
  - For a restricted Codex session the reach shrinks: it can write the Git
    directory but not `~/.cache`, where entries used to live.
  - Where that equivalence does not hold, Decision 2 applies: the paths that
    run Git with hooks and `core.fsmonitor` turned off are exactly the paths
    that compile from source.
  - Residual, stated in `docs/security-model.md`: a session that can write
    the Git directory can change what a later `nogg` call runs, as it can
    with Git's own configuration. A planted entry cannot be told from a real
    one by looking at it. OS isolation (Codex `restricted`, or a VM or
    container) is what limits that write.
  - The pull request gets a security review before merge.
- This corrects `architecture-improvements-4` design Decision 2, which says
  the cache "adds no trust boundary".

### 2. Entry points that decide a boundary compile from source

- These read no compiled file, neither from the Git directory nor from a
  `__pycache__`, and compile `scripts/nogg` from source:
  - the OpenSpec sandbox broker (`scripts/openspec-sandbox`);
  - the commit hook's `nogg task-tick-check`;
  - every load in the session launcher (`scripts/session-launch`): it decides
    the Codex sandbox policy, the floor and the Antigravity launch;
  - the Antigravity guard (`scripts/hooks/agy-guard`).
- They write no compiled file either.
- The Claude write guard uses the cache of Decision 1. It is an early signal;
  the OpenSpec mount fence is the wall for supervised sessions
  (`docs/security-model.md`, Claude `restricted`). Compiling from source
  there would cost about 1 s on every `Edit` and `Write`.
- Cost, recorded in the Bead note: each boundary load compiles once, about
  1.1 s per load. The launcher loads up to four times per launch. Moving
  their logic into small modules would make them fast; that is a proposal
  below.

### 3. A test run leaves nothing running and has its own tmux servers

- `scripts/test` stops every process that a test started and that is still
  running when the test ends, including processes that detached into their
  own session or were reparented. The mechanism is the Lead's choice; a
  marker in the environment, a child subreaper or a process group all
  qualify. A process started with an emptied environment may escape a marker
  and is named as a limit in `docs/test-control.md`.
- Before it stops them, it prints one line per test that left processes,
  naming the test, the count and each command name. The stop sends `TERM`,
  waits briefly and then sends `KILL`.
- A leak does not change the test's result or the run's exit code in this
  change. A later round can make it fail once runs show no leaks.
- `scripts/test` gives each run its own tmux socket directory
  (`TMUX_TMPDIR` under the run's temporary root, a short path for socket
  length limits) and clears `TMUX`. No test can then list, create or kill a
  session on the operator's tmux servers. A test that sets its own socket
  directory keeps it.
- `scripts/session-herdr.test.sh` stops the panes its stub server started, so
  the suite leaves nothing behind on its own.
- Proof: a small fixture test starts a background process that detaches and
  checks that the run stops it and names it; a test inside a run checks that
  `tmux -L nogging` finds no server even while the host has one.

## Proposals that need more evidence or a decision before becoming tasks

- **Small modules for the boundary entry points.** The sandbox broker, the
  tick check, the launcher's policy checks and the guards load all of
  `scripts/nogg` for a few functions. Measure each after Decision 2 and move
  the slowest into `scripts/lib` modules (the architect's recommendation).
- **The orchestrator supervisor's memory.** 354 MB held, 975 MB peak. Profile
  `orchestrator run` with `tracemalloc` in a scratch repository before
  deciding anything.
- **The sentinel written while a planning lock was held.** Find the writer:
  every `write_sentinel` call with `by="plan-end"` and every test that runs
  `plan-end`, with the canonical locks directory watched during a run of the
  suites named in Evidence 5.
- **Host probes in tests.** Give a test run stub `systemctl`, `loginctl`,
  `pi`, `codex` and `herdr` on its `PATH` once a list of suites that need the
  real tools exists.
- **Beads' telemetry.** About 0.03 s per `bd` call and events to a
  third-party endpoint. Still a Product Owner decision.
- **Session-record retention.** 958 records; the fourth round's thresholds
  still hold.
- **Test-suite speed.** Rank the suites again with `nogg test report` seven
  days after Decision 1 lands. The numbers before it are dominated by the
  compile cost.

## Rollout and recovery

- Decision 1 changes where compiled code lives. Reverting its commits
  restores the restricted-only cache; nothing else depends on the location.
  A missing or deleted cache directory only costs one compile.
- Decision 2 only removes reads and writes of compiled files from four entry
  points.
- Decision 3 changes only the test runner and one fixture.
- TASK-AIV-003 compares `doctor` and `recover` before and after on one base,
  so Decision 1 landing between its measurements changes both sides alike.
  The two tasks edit different parts of `scripts/nogg`.
