# Run every unit test, compile `nogg` once per source and move the worktree commands out

## Why

The fourth architecture review followed up on the proposals that the third
round (`architecture-improvements-3`, all four tasks closed) left for more
evidence: the slow shell suites, the per-call floor and the next CLI module. All
measurements were taken on the delivery host (raspberrypi, 4 cores, load 1 to 3)
on 2026-12-15 from develop `119b4054`. Each finding is backed by a measurement or
by cited code:

- **15 Python test files never run in CI.** CI and the full stage run
  `scripts/test`, which finds only `*.test.sh` files. A Python test file runs
  there only when a shell suite names it. 15 of the 105 Python test files
  under `scripts/` are named by none, so their 245 test functions run only
  when a Lead edits them. One of them has drifted from the code: it expects a NOTE
  where the code has printed a WARN since 2026-12-14, and nobody saw it fail.
- **Test runs spend a fifth of their time compiling `scripts/nogg`.** A cold
  `nogg` call costs 1.19 s and a warm one 0.29 s. The launcher keys its
  compiled copy on the file's real path, every test file gets its own cache
  directory, many fixtures copy `scripts/nogg`, and the Console API suite runs
  its 24 Python test files with the cache turned off. In 15 of the largest suites, 136 compiles took 148 s of
  694 s. A prototype cut that to 35 compiles and 573 s.
- **Tests write into the operator's cache.** Several test blocks drop
  `XDG_CACHE_HOME` but keep the real home directory. 14 of the 24 compiled entries in the host's cache were
  byte-identical copies from fixtures, so live checkouts lost their entries.
- **Every call compiles the library modules it imports again.** `nogg`
  writes no bytecode for `scripts/lib/`, so a call spends 22 to 139 ms
  compiling them, and building the argument parser spends 50 ms looking up
  translation catalogs that do not exist. A prototype cut the Console's CLI
  time per watched minute from 14.4 s to 12.9 s with the same output.
- **The worktree and pull request commands are the next module.**
  `scripts/nogg` has 21,020 lines. The third round moved the test commands out
  and proved the pattern again.

## What Changes

- In the Nogging repository, which the runner recognises by a positive
  marker, the full run of `scripts/test` runs every Python test file under
  `scripts/` once, whether or not a shell suite names it. Shell
  suites stop running Python test files themselves. A repository that Nogging
  was installed into runs the same tests as before. The drifted test is
  corrected, and two of its cases stop reading the caller's session.
- The launcher keeps one compiled copy for each source. Library modules load
  from the same bounded, user-private cache outside the checkout. The argument parser skips
  catalog lookups when there is no catalog. A test run shares one bytecode
  directory of its own and never writes the operator's cache.
- The `worktree` and `pr` commands are defined and dispatched by their own
  module, with help, refusals, exit codes and effects unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `test-control`: every Python unit test file runs in the full stage and CI.
- `cli-bootstrap`: one compiled copy for each source, cached library modules,
  and tests that keep out of the operator's cache.
- `cli-modules`: the worktree and pull request commands leave the main CLI
  with their usage, refusals and effects unchanged.

## Impact

This change touches `scripts/test`, the shell suites that run Python test
files, the drifted operator-terminal test, and the CLI launcher with its cache.
It also touches the bytecode switches in `scripts/nogg` around library imports,
and the `worktree` and `pr` command family with the package manifest. Docs:
`CONTRIBUTING.md`, `docs/test-control.md` and `docs/testing-policy.md`.

It adds no feature to dispatch, loops, session wake or Antigravity. It changes
no `nogg api` output, no Console page, no session or usage record and no test
stage contract. Session-record retention, the canonical-state probes and
fast-stage regressions stay proposals that need more evidence (see the design).
