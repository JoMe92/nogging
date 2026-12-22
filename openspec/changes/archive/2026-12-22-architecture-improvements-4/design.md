# Design

## Context

The third review (`architecture-improvements-3`, all four tasks closed and
merged by develop `119b4054`) left these proposals for more evidence:

- session-record retention
- fast-stage regressions
- the slow shell suites
- the per-call floor
- the `worktree` and `pr` family, once the test family had moved

Its Leads recorded one follow-up as a discovery: SPEC-gsm1m found that GitHub
push protection refuses literal fake tokens in test sources. This round
measured on the delivery host (raspberrypi, 4 cores, load 1 to 3) on
2026-12-15. Every experiment that changed code ran in a temporary clone under
`/tmp`, never in a live checkout. To count compiles, a temporary line in the
clone's launcher logged each compile with its duration.

## Evidence and priority

1. **15 Python test files never run in CI or the full stage.**
   - CI's `checks` job runs `scripts/test`
     (`.github/workflows/nogging-validate.yml:29`). Its full run collects only
     `scripts/**/*.test.sh` (`scripts/test:156`). A Python test file runs there
     only when a shell suite names it, by name or by a glob such as
     `lib/console_ticket*_test.py`.
   - 13 of the 102 `scripts/lib/*_test.py` files are named by no suite, with
     230 test functions:

     | File | Tests |
     | --- | --- |
     | `bead_context_test.py` | 38 |
     | `bead_writes_test.py` | 18 |
     | `ceremony_cli_test.py` | 9 |
     | `ceremony_lite_test.py` | 22 |
     | `console_receipts_test.py` | 4 |
     | `operator_terminal_cli_test.py` | 4 |
     | `operator_terminal_test.py` | 18 |
     | `pi_session_test.py` | 55 |
     | `session_composer_test.py` | 7 |
     | `session_view_test.py` | 21 |
     | `startup_progress_test.py` | 13 |
     | `token_usage_report_test.py` | 10 |
     | `writer_authority_test.py` | 11 |

     `token_usage_store_test.py` imports helpers from
     `token_usage_report_test.py`, but that does not run its tests.
   - Two more sit directly under `scripts/`:
     - `session_composer_delivery_test.py`, with 15 test functions
     - `session_claude_queued_test.py`, with seven plain `assert`
       statements and no test framework

     The architect's review of this design found them. That makes 15 files
     and 245 test functions plus one plain-assert script.
   - They run only when a Lead's `--only` names them, which means only when
     that Lead edits them. 14 pass. `operator_terminal_cli_test.py` fails one
     of 4 cases in a clean environment: it expects a NOTE for a leftover
     dashboard secret, and the code has printed a WARN since `5333e56f`. That
     commit was a reviewed security fix on SPEC-96jf. Run from a supervised
     session, two more cases fail, because they read the caller's
     `NOGG_SESSION_NAME`. `scripts/test` clears that variable, so CI would
     not see those two.
   - The Console API suite runs 24 Python test files itself
     (`scripts/console-api.test.sh:4-27`). Editing one shell case there runs
     all 24 again, 26.5 s of the suite's 55 s.
   - `scripts/test` ships to installed repositories. There it skips Nogging's
     shipped self-tests, and no `*_test.py` file ships at all. Today the only
     sign of the Nogging repository is the missing installed manifest. A
     repository that lost its manifest would then run its own `*_test.py`
     files with bare `python3`.
   - The test-integrity check counts a shell line that starts with `check`
     as an assertion (`scripts/lib/testing_diff.py:84`). Two suites run a
     Python file that way:
     - `scripts/check-test-integrity.test.sh:19`
     - `scripts/testing-cli-golden.test.sh:101`
2. **Test runs compile `scripts/nogg` again and again.**
   - Compiling `scripts/nogg` takes 0.93 s. Medians of five calls of
     `nogg api version`: 1.19 s with an empty cache, 0.29 s warm.
   - The launcher keys a compiled entry on the source, the interpreter and the
     file's real path (`scripts/lib/nogg_launch.py:87-89`). Every fixture
     that copies `scripts/nogg` into a temporary repository therefore compiles
     it again.
   - `scripts/test` gives each test file its own `XDG_CACHE_HOME`
     (`scripts/test:203-206`). Every suite therefore starts cold: 173 of the
     205 suites call `nogg`.
   - `PYTHONDONTWRITEBYTECODE=1` turns the launcher's cache off
     (`nogg_launch.py:29-30`). The Console API suite sets it for each of its
     Python test files, and their child `nogg` calls inherit it.
   - Measured runs of 15 of the largest suites through `scripts/test`:

     | Suites | Compiles | Compile time (s) | Suite time (s) |
     | --- | --- | --- | --- |
     | `console-api.test.sh` | 30, 12 of them uncached | 25.4 | 55.3 |
     | `cli.test.sh` | 22 | 18.8 | 104.1 |
     | `session.test.sh` | 1 | 0.9 | 51.3 |
     | 12 more, 2 jobs | 83 | 103.4 | 482.9 (summed) |

     The 12 more are `console-tickets`, `orchestrator`, `nogg-cli-bootstrap`,
     `nogg`, `hooks/pre-commit`, `agy-guard`, `pi-planning-boundary`,
     `session-herdr`, `session-model-forwarding`, `console-chat`,
     `session-routing` and `token-usage-store`.
   - A prototype in a temporary clone made three changes:
     - It keyed the entry on source and interpreter and set the running
       file's name on the loaded code. That costs 9 ms for 1,460 code
       objects.
     - It gave each `scripts/test` run one shared cache directory.
     - It ran the Console API suite's Python files with `python3 -B`.
   - Results with the prototype:
     - `console-api.test.sh`: 55.3 s to 35.0 s, 7 compiles.
     - `cli.test.sh`: 104.1 s to 89.4 s, 4 compiles.
     - The 12 suites: 482.9 s to 397.6 s summed, 23 compiles.
     - Every suite passed. `session.test.sh` was not run again, because it
       compiles once.
     - Overall: 136 compiles to 35, and 694 s to 573 s.
3. **Tests write into the operator's cache.**
   - Several test blocks drop `XDG_CACHE_HOME` but keep the real `HOME`:
     - the insights blocks of `scripts/console-api.test.sh:44,116`
     - one block of `scripts/session-guard.test.sh:269`
     - the `env -i` calls of `scripts/direct-planning-isolation.test.sh:131,149`
   - Their `nogg` calls then write compiled entries into
     `~/.cache/nogging/bytecode`.
   - At 16:10 that cache held its 24-entry bound. 14 of those entries were
     byte-identical: the same source compiled for different fixture paths,
     12 of them written within two minutes. Two came from this review's own
     prototype runs.
   - Each such entry pushes out the entry of a live checkout, and its next
     call compiles again for 0.93 s.
4. **Every call compiles its library modules and looks up absent catalogs.**
   - `scripts/nogg` sets `sys.dont_write_bytecode` before it imports from
     `scripts/lib/`, at 16 places. It does so to write no `__pycache__` into a
     checkout, so every call compiles each imported module from source.
   - Compile time of library modules in one call:

     | Call | Modules | Compile (s) |
     | --- | --- | --- |
     | `nogg api version` | 4 | 0.022 |
     | `nogg api sessions` | 7 | 0.035 |
     | `nogg api health` | 22 | 0.098 |
     | `nogg api tickets` | 13 | 0.079 |
     | `nogg api delivery` | 20 | 0.139 |
     | `nogg bead context <id>` | 20 | 0.127 |

   - Moving a command family into `scripts/lib/` makes every call slower: the
     `ceremony_cli` and `testing_cli` modules are imported by every call to
     build the parser, and cost 14 ms of compiling each time.
   - Building the parser calls the translation lookup 401 times. That takes
     50 ms, and every lookup searches the disk for a catalog that does not
     exist.
   - A prototype stored compiled library modules under the user cache. It
     also made the parser skip the lookup when no catalog exists. Medians of
     three warm calls with the live state, before and after:

     | Call | Before (s) | After (s) |
     | --- | --- | --- |
     | `version` | 0.254 | 0.224 |
     | `health` | 0.626 | 0.544 |
     | `tickets` | 0.928 | 0.792 |
     | `delivery` | 0.689 | 0.549 |
     | `capabilities` | 0.470 | 0.361 |

   - Weighted by the Console's refresh intervals, one watching browser costs
     14.4 s of CLI time per minute before and 12.9 s after.
   - The prototype used Python's global bytecode prefix. That also copied 84
     standard-library modules into the cache, so the real change must cache
     only `scripts/lib/`.
5. **The `worktree` and `pr` family is the next CLI module.**
   - `scripts/nogg` has 21,020 lines.
   - The family's handlers and helpers span `scripts/nogg:321-1286`, plus
     `classify_worktree_integrity` (`:4317-4382`) and `_pr_state_for_branch`
     (`:16318-16351`), about 1,050 lines.
   - Its parser is at `:20583-20611` and its dispatch at `:20936-20946`.
   - `doctor`, `recover` and `worktree repair` share the record reader, the
     integrity diagnostics and the classifier.
   - `session launch --role planning` calls the planning-worktree allocation
     (`:12648`). The sandbox broker drives the rebase engine.
   - `testing_cli` (SPEC-48trc) proved the host-object pattern again. It also
     proved the golden help and refusal snapshots, through a cold and a warm
     help cache.

## Goals and non-goals

Goals:

- Every Python unit test file runs in CI and the full stage, once.
- One compile serves every copy of the same `scripts/nogg` source, and every
  library module is compiled once per source.
- No test writes into the operator's cache.
- Move the next command family out of `scripts/nogg` without changing what it
  prints or does.

Non-goals:

- No new feature for dispatch, loops, session wake or Antigravity.
- No change to the test stages, their budgets or their run records, apart from
  the suite names that Decision 1 adds.
- No change to what any command or `nogg api` verb prints.
- No change to how the canonical repository state is resolved (see the
  proposals).
- No wall-clock assertion in CI. Speed targets are host measurements recorded
  in the Bead note.
- No change to the console-dashboard spec. Its NOTE-or-WARN question belongs
  to that change (see the proposals).

## Decisions

### 1. Every Python unit test file runs once in the full run

- In the Nogging repository the full run of `scripts/test` runs every
  `*_test.py` file under `scripts/` as its own test, beside every
  `*.test.sh`. The runner recognises that repository by a positive marker:
  its `package.json` names the package `nogg`, the rule `nogg api version`
  already uses. A missing installed manifest alone is not enough.
- The one plain-assert script either becomes a regular test file or runs
  unchanged, because the runner judges a Python test file by its exit code
  alone.
- The shell suites stop running Python test files that the runner now runs.
  The review found no Python test file that needs its wrapper's setup. A
  suite that still needs one keeps it, and says why in a comment.
- Removing those lines counts as removed assertions where a suite ran the
  file through `check`. Each commit that removes one carries a
  `Test-Integrity:` trailer naming the file that now runs directly. So does
  each commit that deletes a wrapper suite left empty.
- In a repository Nogging was installed into, the full run collects exactly
  what it collects today. That repository's own `*_test.py` files stay out,
  as now.
- The runner starts every Python test file with `python3 -B`. No
  `__pycache__` is written into the checkout, and its child `nogg` calls keep
  the launcher's cache. `--only` runs a named Python test file the same way.
- Timings and failed-suite records name each Python file as its own suite.
  `nogg test report` therefore ranks them separately.
- The drifted case in `operator_terminal_cli_test.py` follows the reviewed
  code, a WARN. The two cases that read the caller's session clear those
  variables themselves, so they pass from a supervised shell too.
- `docs/testing-policy.md` gains one rule: a secret-shaped fixture is
  assembled at run time and never written literally into a test source,
  because GitHub push protection refuses literal fake tokens (SPEC-gsm1m).
  `CONTRIBUTING.md` and `docs/test-control.md` say what the full run
  collects.

### 2. One compiled copy for each source, also for library modules

- A compiled `scripts/nogg` entry is keyed on the source and the interpreter
  only. The interpreter part is the bytecode magic number, the cache tag and
  the optimisation level.
- A loaded entry carries the running file's path, so tracebacks and
  `__file__` name the copy that runs.
  - The entry records the path it was compiled for.
  - Only a different path pays the retarget, which costs 9 ms.
  - `scripts/nogg` never reads `co_filename`, `inspect` or frame file
    names, and its help does not depend on its path.
- Modules under `scripts/lib/` that a call imports load from compiled entries
  in the launcher's cache directory:
  - Entries are keyed on the module's source and the interpreter, by
    content and not by modification time.
  - They are bounded at 512 entries, the least recently used removed first.
  - They are never written into the checkout.
  - A changed module is never served from a stale entry.
  - Library modules carry the running path as `scripts/nogg` does.
  - A finder scoped to the `lib` path string of the running copy does this.
    Fixtures symlink `lib`, so the string is used, not the resolved path.
  - Standard-library modules keep Python's own handling.
  - The bytecode switches in `scripts/nogg` stay as they are. They still
    keep Python's own `__pycache__` out of the checkout.
- `PYTHONDONTWRITEBYTECODE` turns both caches off, as today. A cache problem
  still falls back to a plain compile and never fails a call.
- When no translation catalog exists for the active language settings, the
  argument parser does not look one up. Help, usage and error text stay
  byte-identical. Where a catalog exists, they stay translated as today.
- `scripts/test` gives all tests of one run one shared bytecode directory
  under its own temporary root and removes it at the end.
  - Only the launcher's bytecode directory is shared. Every other cache under
    a test's `XDG_CACHE_HOME` stays per test. That covers the usage
    reservation ledger, the Pi usage snapshot, the insights cache and the
    docs-site caches, which parallel tests would otherwise race on.
  - `nogg-cli-bootstrap.test.sh` writes into and counts the cache it
    inherits, so it sets its own directory.
  - Other tests that test the cache keep setting their own directory too.
  - No test drops the cache location so that it falls through to the
    operator's cache.
- Trust:
  - The cache directory stays private to the user (`0700`). A shared entry
    runs only for a byte-identical source and the same interpreter.
  - Before loading an entry, the launcher checks that the directory belongs
    to the user and that no group or other user can write it. Otherwise it
    compiles without the cache, because `XDG_CACHE_HOME` can point anywhere.
  - This adds no trust boundary. Today any process of the same user can
    already write that directory and every checkout.
  - Sandboxed Codex sessions cannot write `~/.cache`
    (`scripts/nogg:7787-7796`), so they never fill the cache. Measure the
    targets outside the sandbox.
  - Request a security review of the loader change anyway, because it
    decides which code a call runs.
- Proof:
  - The golden help snapshots of `ceremony_cli` and `testing_cli` pass
    unedited, through a cold and a warm cache.
  - The golden JSON of `architecture-improvements-3` passes unedited.
  - A run of the suites in Evidence 2 leaves `~/.cache/nogging` untouched.
- Targets on the delivery host, recorded in the Bead note, as medians of five
  interleaved calls before and after:
  - `nogg api health`: at most 0.57 s, from about 0.63 s.
  - `nogg api tickets`: at most 0.84 s, from about 0.93 s.
  - `nogg api version`: at most 0.24 s, from about 0.26 s.
  - The Console's CLI time per watched minute falls by at least 10%.
  - The suites of Evidence 2 compile `scripts/nogg` at most 40 times in
    total, from 136. Their summed time falls by at least 15%, measured
    on the same base before and after.

### 3. Extract the worktree and pr family

- A new `scripts/lib/worktree_cli.py` registers the `worktree` and `pr`
  subparsers at their current place in the top-level listing and dispatches
  both. It follows the `testing_cli` host-object pattern and reads its
  configuration on every call.
- These stay reachable from `scripts/nogg`, in place or as thin delegates:
  - the record reader, the integrity diagnostics and the classifier that
    `doctor`, `recover` and `worktree repair` share
  - the planning-worktree allocation that `session launch` calls
  - the rebase engine that the sandbox broker drives
- Proof:
  - The first commit adds golden snapshots of `--help` for `worktree`, each
    `worktree` subcommand, `pr`, `pr open` and `pr ci`. They run through the
    launcher with a cold and a warm cache and from an empty directory. Each
    records standard output, standard error and the exit code.
  - It also adds error-path snapshots in temporary repositories for every
    refusal of the family. Among them:
    - `implement` for an unclaimed Bead, a bad branch name or a used path
    - `cleanup` of a dirty or unintegrated worktree and of an unknown record
    - `rebase` without a record or with a live session
    - `repair` without `--apply`
    - `pr open` without `--plan`
  - The move passes all of them unedited, together with the existing
    worktree suites.
  - The package manifest ships the module. A bare copy without it degrades as
    a copy without the ceremony module does.
- This depends on Decision 2, so that the new module is compiled once per
  source and does not add its compile time to every call.

## Proposals that need more evidence before becoming tasks

- **Session-record retention.**
  - `.nogging/state/sessions` holds 936 records: 787 stopped, 122 retired,
    25 failed and 2 running. 512 of them started in December. The directory
    holds about 6,000 files and 1.3 GB of logs.
  - One read of all records costs about 0.1 s per call: 38 ms decoding, 19 ms
    opening and the rest in path handling.
  - `session_records` has 64 call sites in `scripts/nogg`, and two library
    modules read the directory too.
  - Revisit when the read passes 0.2 s or 2,000 records. First list which of
    those readers need terminal records older than 30 days.
- **Canonical-state probes.**
  - Resolving the canonical repository state runs seven `git` processes,
    37 ms of each call (`scripts/nogg:43-97`). Three would do.
  - The saving is about 3% of the Console's CLI time, in a resolver that
    every lock and state path depends on.
  - Fold it into a later change that touches that resolver anyway.
- **Fast-stage regressions.**
  - Week over week, the `changed` stage's median rose from 0.8 s to 16.8 s
    and the `commit` stage's from 5.6 s to 15.3 s.
  - Most of that was the Console runner that TASK-AIT-004 fixed on
    2026-12-15. Suite names in the records exist only from that day.
  - Rank again with `nogg test report` after seven days, and after
    Decisions 1 and 2.
- **`nogg test report` takes 4.0 s.** 3.5 s of it is one `git log --numstat`
  over the whole history, for the per-Bead test lines
  (`scripts/lib/token_usage_report.py:392-438`). It is an operator command
  and no Console read. Bound that `git log` to the report window if a Console
  read ever needs it.
- **The slow shell suites after this change.**
  - In the prototype, `cli.test.sh` still takes 89 s, most of it packing and
    installing the package.
  - `session.test.sh` takes 51 s with a single compile.
  - Profile them by case after Decisions 1 and 2, before splitting either.
- **Outside this change: a console-dashboard spec gap.**
  - That change's spec says `doctor` prints a NOTE while only the dashboard
    secret or consent remains.
  - The code has printed a WARN since the reviewed security fix `5333e56f`
    (SPEC-96jf).
  - Decision 1 aligns the never-run test with the code. Whether the spec or
    the code moves is for the console-dashboard planning.

## Rollout and recovery

- Decision 1 adds tests to CI and changes no product code. A newly run file
  that fails on CI is fixed in the same Bead. A file is never left out to
  make the run pass.
- Decision 2 only changes which cache entry a call loads. Deleting
  `~/.cache/nogging` recovers from any cache problem, and the next call
  compiles again.
- Decision 3 preserves output. Golden and refusal snapshots committed before
  the move prove it.
