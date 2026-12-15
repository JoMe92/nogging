# Design

## Context

The sixth review's two tasks are closed: TASK-AIS-001 merged as PR #853 and
TASK-AIS-002 is closed. The seventh review's three tasks are closed and
merged (PR #855, #856, #857). This round reviewed the discoveries those
Beads left for a planner:

- SPEC-15roo (TASK-AIS-001): the security review of PR #853 rejected a cache
  in the Git common directory for every caller. A sandboxed Codex Lead can
  write that directory and read every file, so it could forge an
  HMAC-authenticated entry. The merged launcher keeps PR #841's rule: only a
  restricted or sandboxed caller loads compiled code. The boundary entry
  points compile from source. The Lead asked a planner for "a location no
  restricted runtime can write or read-and-forge, or the small boundary
  modules proposal".
- SPEC-6k8b5 (TASK-AIV-003): re-measure `doctor` and `recover` on an idle
  host.
- SPEC-42qy0 (TASK-AIW-001), SPEC-21f22 (TASK-AIW-003), SPEC-u2xgj and
  SPEC-kicso: see *Seen, not acted on*.

The `architect` specialist compared three answers to SPEC-15roo: (A) small
boundary modules, (B) an operator cache in a directory no sandboxed runtime
can write, and (C) splitting `scripts/nogg` into modules loaded per command.
It recommended (A) for this round, and this design follows it.

Measurements were taken on the delivery host (raspberrypi, 4 cores, 16 GB,
Python 3.13.5) on 2026-12-15. They ran first on develop `79c4d747` and,
after PR #853 merged, on `befd52dd`, with the load average stated. Timings
are medians of five calls unless stated otherwise.

## Evidence and priority

1. **The Claude write guard compiles the whole CLI on every edit.**
   - `scripts/hooks/pre-tool-use-openspec-guard` loads `scripts/nogg` as a
     module through `load_module`. It then calls one function, which decides
     whether the target is under `openspec/` and whether this session's
     planning lock opens it (`scripts/nogg:1876`). Claude Code runs the hook
     before every `Edit` and `Write`.
   - The symbol-table closure of that function inside `scripts/nogg` has 13
     names and 190 lines: the repository state, the planning-session
     context, the lock's ownership and liveness checks and the process
     identity helpers. Compiling all of `scripts/nogg` (20,734 lines) took
     0.80 s at load 1.3 and 1.07 s at load 2.8.
   - Guard median, target outside `openspec/`: 0.245 s on `79c4d747`. That
     speed came from Python writing `scripts/__pycache__/noggcpython-313.pyc`
     into the working tree, which PR #853 forbids. On `befd52dd` it is
     1.20 s at load 2.4 and 1.67 s at load 3.1.
   - A prototype loaded the 190 lines from a temporary file and made the
     same decision: 0.19 s at load 3.0, peak 21 MB. The current guard peaks
     at 139 MB.
   - `scripts/hooks/agy-guard` loads `scripts/nogg` the same way for each
     Antigravity tool call. It needs the repository state and the same
     decision (`scripts/hooks/agy-guard:102-130`).
2. **The commit hooks compile the whole CLI for small decisions.**
   - `commit-msg` runs `nogg fast-lane-check <bead>` on every commit that
     names a Bead and stages something (`scripts/hooks/commit-msg:81-87`).
     Under the default `always-full` mode it prints nothing and exits 0.
     Median 1.27 s at load 2.4.
   - `pre-commit` runs `nogg writer-check` for a planning or sync commit and
     `nogg task-tick-check` for the task-done tick, when `openspec/` is
     staged (`scripts/hooks/pre-commit:16-35`). Every commit of the sync timer
     is a sync-writer commit. Medians: `writer-check planning` with no
     lock 1.37 s; `task-tick-check` with nothing staged 1.63 s, at load 2.5
     to 2.9.
   - Closures of their decisions: `writer-check` 466 lines, of which 314 are
     not shared with the guard; `task-tick-check` 383, of which 206 are its
     own; the fast-lane decision 161 lines, 24 of them for the mode alone.
   - `scripts/lib/nogg_launch.py:53` already treats `task-tick-check` as a
     boundary command that compiles from source, for every caller.
3. **The `cli-bootstrap` delta of `architecture-improvements-6` no longer
   matches the code.**
   - It requires that "every caller reuses compiled code from its
     repository's Git directory", that "the Claude write guard SHALL load
     through the cache of the Git directory", and that a test run's
     directory serves "every caller of that run".
   - The merged launcher uses a cache entry only when `trust_level` says
     `restricted` (`scripts/lib/nogg_launch.py:64-80`). That includes a test
     run's directory (`cache_dir`, `:193`). `docs/security-model.md` (*Where
     compiled code lives*) describes the merged rule.
   - `cli-bootstrap` has no spec in `openspec/specs/` yet. Archiving
     `architecture-improvements-6` adds the three requirements as written.
4. **`doctor` and `recover` on an idle host (SPEC-6k8b5).**
   - On `79c4d747` at load 0.7 to 0.9, three calls each: `doctor` 4.98 s
     (target 4.6 s), `recover` 2.22 s (target 1.9 s). Both pay the compile
     of Evidence 1.
   - In-process, on the main checkout's tracker (845 tasks, 1,068 Beads,
     44 live changes): archive readiness takes 0.197 s. It runs the change
     completion once per live change, and each run classifies the mapping of
     every Bead, which is 47,414 classifications in one `doctor` call
     (`scripts/nogg:2320-2337`, `:2390-2392`). The same list feeds the
     Console's release page (`scripts/nogg:9459-9463`).
   - The check whether a live change was ever committed takes 0.25 s. It
     walks `git log --name-only` newest first until every live change has
     appeared (`scripts/nogg:18310-18345`). The oldest live change was last
     touched on 2026-10-17, so the walk reads two months of
     `openspec/changes/` paths on every call. All 44 live change
     directories are in `HEAD`, and a directory in `HEAD` was committed.
   - In `doctor`, the subprocesses `pi auth` (3 calls) and `pi --version`
     add up to 1.9 s of process time. The calls run side by side, so their
     share of wall time is smaller and was not separated.
   - `doctor` prints `WARN CI: no job matching 'test' ran on develop or a
     pull request; CI may run no tests`. The workflow's `checks` job runs
     `scripts/test` (`.github/workflows/nogging-validate.yml:14-29`). The
     default `testing.ci.job_pattern` is `test`
     (`scripts/lib/testing_stages.py:31`), and this repository does not set
     it.

## Goals and non-goals

Goals:

- A Claude or Antigravity tool call waits for the guard's own decision, not
  for the whole CLI to compile.
- A commit waits for the commit checks' own decisions, not for the whole CLI.
- The approved requirements state the compiled-code rule that runs.
- `doctor`, `recover` and the Console's archive list read archive readiness
  and commit history once per call.

Non-goals:

- No new cache, cache location or trust rule, and no change to who may load
  a cache entry. The operator's, orchestrator's, Console's and trusted
  sessions' other `nogg` calls keep compiling `scripts/nogg`.
- No change to the OpenSpec fence, the sandbox broker, `scripts/session-launch`
  or the Codex writable roots.
- No new feature for dispatch, loops, session wake or Antigravity. The
  Antigravity guard's only change is the code it loads.
- No change to any decision, message, exit code, `nogg api` document or
  Console route.
- No retention for session records or logs.
- No wall-clock assertion in CI. Targets are host measurements in the Bead
  note.

## Decisions

### 1. The tool guards decide through one small module

- One new module under `scripts/lib/` holds:
  - the canonical repository state, with its per-call cache keyed on the
    worktree signature;
  - the planning-session context;
  - the planning lock's ownership and liveness checks;
  - the process-identity helpers they use;
  - the guard decision.
- It imports only the standard library. It reads no module-level path when
  it is imported, so it has no import-time `ROOT`. A function that needs the
  repository root takes it from its caller.
- `scripts/nogg` imports these functions from the module and keeps their
  names. A test that sets `ROOT` on the loaded `scripts/nogg` still governs
  them, because `scripts/nogg` passes its root on each call.
- Each name is defined once. `scripts/nogg` no longer holds its own
  definition, and `scripts/nogg.openspec_tool_decision` is the module's
  function object.
- How the hooks load it:
  - The Claude write guard loads the module by the path resolved beside the
    hook file, never from `sys.path` or the working directory.
  - It compiles the module from source and writes no compiled file.
  - It does not load `scripts/nogg` or the launcher.
  - The Antigravity guard does the same, and its decision code is unchanged.
- Fail closed as today: if the module is missing or raises, the Claude hook
  blocks with exit 2 and the Antigravity guard denies.
- The security argument for the reviewer:
  - The module sits beside `scripts/nogg` and has exactly its write reach.
  - Nothing is cached and no new location is read or written.
  - A planted compiled file is never run, because the module is always
    compiled from its own source.
  - So the change adds no trust boundary and removes none.
- Proof that the hooks do not depend on the CLI: in a fixture copy,
  `scripts/nogg` is replaced by a file that exits 99. The guard's full
  allow and deny matrix must still hold (role, sentinel, missing, stale and
  foreign lock, a moved worktree, a path outside `openspec/`).
- Target, host medians in the Bead note: the Claude guard at most 0.30 s at
  the recorded load, from 1.2 to 1.7 s.

### 2. The commit checks run from small modules

- The decisions of `writer-check`, `task-tick-check` and `fast-lane-check`
  move into small modules under `scripts/lib/`, with what they read:
  - the planning-writer and sync-writer checks and the sync commit evidence
    record;
  - the task-done tick record and the staged-row check;
  - the ceremony mode, the Bead read and the fast-lane measurement.
- They reuse the module of Decision 1 for the repository state and the
  planning lock. `scripts/nogg` imports them back under the same names, so
  `task-done`, `sync` and the tick writer use the same record formats as
  the checks.
- The launcher sends these three commands to their module before it
  compiles `scripts/nogg`:
  - It already sets `task-tick-check` apart (`nogg_launch.py:53`).
  - So every caller gains: the installed hooks, which call
    `"$nogg" <command>`, a person, and a consumer whose hooks predate this
    change.
  - Help for these commands may still go through the full CLI.
- The modules compile from source and read and write no cache entry, as
  every boundary entry point does today.
- Under `always-full`, `fast-lane-check` decides from the configuration
  alone, as today, and starts no `bd`.
- Same behaviour, proven first:
  - Before any move, a golden test is committed. It records stdout, stderr
    and the exit code of each command across its allow and refuse cases:
    - planning lock live, missing, stale and foreign;
    - sync evidence matching and mismatching;
    - a valid tick, a non-tick delta, a stale record and a specialist;
    - fast lane off, within limits and over limits, and with `bd`
      unreachable.
  - The golden test passes unedited after the move.
  - The poisoned-`scripts/nogg` fixture of Decision 1 also runs the three
    commands through the installed hooks.
- Targets, host medians in the Bead note:
  - `fast-lane-check` under `always-full` at most 0.30 s, from 1.27 s;
  - `writer-check` refusing without a lock at most 0.35 s, from 1.37 s;
  - `task-tick-check` with nothing staged at most 0.35 s, from 1.63 s.

### 3. The compiled-code requirements say what runs

- This change's `cli-bootstrap` delta renames and modifies the three
  requirements of `architecture-improvements-6` that the merged code does
  not meet:
  - compiled code is reused only by a caller at the lowest trust level;
  - a test run's directory serves only such callers;
  - the boundary entry points compile from source, while the guards and
    the three commit checks compile only their own modules.
- It is a correction of the record. No code changes for it beyond
  Decisions 1 and 2.
- Archive order: OpenSpec applies a `MODIFIED` or `RENAMED` requirement
  only to an existing spec, so `architecture-improvements-6` is archived
  before this change.

### 4. Archive readiness and the commit history are read once per call

- One call classifies every Bead's mapping once and groups the Beads by
  change. Each change's completion check then reads only that grouping.
  - Same results: the list of changes ready to archive, `doctor`'s NOTE
    lines, the completion reason of a scoped check and the Console's release
    page are unchanged.
  - The existing `doctor` golden snapshots pass unedited.
- The check whether a live change was ever committed reads one listing of
  `openspec/changes/` in `HEAD`. A change whose directory is there was
  committed. Only the others get the history walk of today, which stops as
  soon as all of them are found. The dirty-`tasks.md` check is unchanged.
- This repository's `.nogging/config.json` sets `testing.ci.job_pattern` to a
  pattern that matches the `checks` job. The shipped default stays `test`.
- Targets:
  - In-process on a copy of the host tracker: archive readiness at most
    0.05 s for 44 changes and 1,068 Beads, from 0.197 s; the commit check at
    most 0.05 s, from 0.25 s.
  - `doctor` on an idle host at most 4.6 s.
  - `recover` keeps paying the start-up compile. Its 1.9 s target is
    reported as missed for that reason, not chased here.

## Seen, not acted on

- **Operator start-up.**
  - Every call that is not restricted compiles `scripts/nogg`: `nogg api
    version` takes 0.985 s for the operator and 0.257 s for a restricted
    caller with a warm cache (load 1.3).
  - Option (B), a cache in a user directory outside every Codex writable
    root, adds no reach an attacker lacks. A fenced Claude or Pi session can
    already write `$HOME`, the main checkout's `scripts/` and `.beads/hooks`.
    A sandboxed Codex session can write the shared Git `config` and `hooks`
    (`docs/security-model.md`, *Sandbox writable roots*).
  - It would still reopen a decision three security reviews have made, in
    the same file. That trade-off is the Product Owner's.
  - Option (C) is limited: code reached by two or more command groups is
    about 8,900 lines, so the gain stays near 2x for a long refactor.
- **The session store has no retention.**
  - The main checkout's `.nogging/state/sessions` holds 978 records (554
    written in December) and 1.27 GB of logs.
  - `nogg api sessions` spends 0.39 s decoding records, and the store grows
    by about 37 records a day.
  - Logs are audit evidence and usage collection reads records, so
    retention needs a Product Owner decision first.
- **The fence leaves more writable than SPEC-u2xgj states.**
  - Fenced sessions can also write `$HOME` and `.beads/hooks`.
  - Making only `scripts/`, `.git/hooks` and `.git/config` read-only would
    break worktree allocation, which writes branch configuration, and would
    leave `$HOME` open.
  - An allow-list fence needs its own design and review.
- **`scripts/session-launch` loads `scripts/nogg` four times**, about 1 s
  each since PR #853. It runs once per launch.
- **Import-time orchestrator paths (SPEC-42qy0).** `ORCHESTRATOR_HOME` and
  `ORCHESTRATOR_LOCKS` are still set when `scripts/nogg` is loaded. No leak
  was observed. The four suites that need it repoint them by hand.
- **SPEC-21f22.** The benchmark helper keeps `read_source_lines`. Nothing to
  change.
- **SPEC-kicso.** `Check:` lines of older changes name deleted wrapper
  suites. Those tasks are closed and their lines are history.
- **Operator items, no code change:**
  - a retired `nogg dashboard service run` process has run for 37 hours
    (121 MB; `doctor` warns);
  - the orchestrator supervisor holds 350 MB and needs a restart to use the
    usage cursor of TASK-AIW-003;
  - 1,727 spooled usage batches have waited 59 days;
  - the main checkout runs no Nogging Git hook (`doctor` warns);
  - a `scripts/__pycache__/noggcpython-313.pyc` from before PR #853 is left
    in the main checkout. The launcher ignores it, and it can be deleted.

## Rollout and recovery

- Decisions 1 and 2 move code and change how four entry points load it.
  Reverting a task restores the full-CLI load. The answers are the same
  either way.
- Decision 3 changes requirement text only.
- Decision 4 changes two reads and one configuration key. Reverting them
  restores the per-change classification and the full walk.
- Order:
  - TASK-AIE-002 builds on the module of TASK-AIE-001.
  - TASK-AIE-003 is independent.
  - All three edit `scripts/nogg` in different places.
  - TASK-AIE-001 and TASK-AIE-002 both add names to `package.json` and
    `bin/lib/manifest.js`.
