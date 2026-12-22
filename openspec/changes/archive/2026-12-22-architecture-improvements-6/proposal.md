# Reuse compiled code for every caller without a new way in, and keep test runs off the operator's live sessions

## Why

The sixth architecture review looked at what the fourth and fifth rounds
left behind once their launcher work landed on 2026-12-15. All measurements
were taken on the delivery host (raspberrypi, 4 cores, load 2.3 to 4.0 while
a Lead benchmarked `doctor`) on 2026-12-15 from develop `02c429f5`. Each
finding is backed by a measurement or by cited code:

- **Every caller except a restricted session compiles the whole CLI on every
  call.** After the security review of PR #841 (TASK-AIF-002, discovery
  SPEC-d7ca4) only a caller marked restricted uses the launcher's compiled-code
  cache. The operator, the Console service, the orchestrator, trusted sessions
  and every test run compile the 1.14 MB `scripts/nogg` again: 1.13 s per
  call. `nogg api version` takes 1.46 s instead of 0.30 s, `nogg api tickets`
  2.67 s instead of 1.28 s. Test suites that call `nogg` take three to four
  times as long: `discoveries.test.sh` 13.4 to 16.4 s instead of 3.7 to
  4.9 s, `console-api.test.sh` 77 s instead of 19 s, `nogg.test.sh` 77 s
  instead of 30 s. The commit stage's median rose to 21.4 s.
- **Compiled files in the working tree are read by every trust level.** The
  Claude write guard, the session launcher, the OpenSpec sandbox broker and
  the Antigravity guard load `scripts/nogg` with Python's own loader. It
  writes `scripts/__pycache__/noggcpython-313.pyc` into the checkout and reads
  it back for every caller: the guard takes 1.15 s without it and 0.13 s with
  it. 22 more compiled files sit in the main checkout's `scripts/lib/__pycache__`.
  An approved requirement of `architecture-improvements-4` says no
  `__pycache__` may appear under `scripts/`. A session that writes such a
  file changes what the OpenSpec broker and the sandbox policy run.
- **A test run leaves processes behind and lists the operator's live
  sessions.** A passing `scripts/test --only scripts/session-herdr.test.sh`
  left four processes running whose temporary directory was already deleted.
  Two such trees from an earlier run were still alive 3 h 49 min later.
  `nogg.test.sh` lists the operator's `nogging` tmux server 76 times, the
  server on which the orchestrators of two repositories run.

## What Changes

- Compiled code of `scripts/nogg`, its `scripts/lib` modules and the
  rendered help is kept in one private directory inside the Git directory of
  the repository that holds the running copy, for every caller. Entries are
  keyed on content and the interpreter, bounded, and loaded only from a
  private directory. The user cache directory and the working tree are no
  longer read or written for compiled code.
- The Claude write guard loads the CLI through the same cache. The entry
  points that decide a boundary compile from source and read no compiled
  file: the OpenSpec sandbox broker, the commit hook's task-tick check, the
  session launcher's policy checks and the Antigravity guard.
- A test run's shared bytecode directory serves every caller of that run.
- `scripts/test` stops every process a test left behind, names the test and
  the commands, and gives the run its own tmux socket directory, so no test
  reaches the operator's tmux servers. The herdr suite's own leak is fixed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli-bootstrap`: compiled code is reused by every caller from the
  repository's Git directory, and boundary entry points compile from source.
- `test-isolation`: a test run leaves no process behind and uses its own tmux
  socket directory.

## Impact

This change touches the launcher (`scripts/lib/nogg_launch.py`), the
entry points that load `scripts/nogg` as a module
(`scripts/hooks/pre-tool-use-openspec-guard`, `scripts/session-launch`,
`scripts/openspec-sandbox`, `scripts/hooks/agy-guard`), the dispatch of
`task-tick-check`, the test runner `scripts/test` and the herdr test
fixture. Docs: `docs/security-model.md`, `docs/architecture.md`,
`docs/test-control.md` and `docs/testing-policy.md`.

It adds no feature to dispatch, loops, session wake or Antigravity; the
Antigravity guard only stops reading compiled files. It changes no command
output, no `nogg api` document, no Console route and no session, lock or
usage record. It replaces the trust-level split of TASK-AIF-002 with a
location rule, a stated trust argument and a security review; the design
names what stays a residual.
