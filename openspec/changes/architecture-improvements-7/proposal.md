# Keep test fixtures off the live planning boundary, show when Git runs no Nogging hook, and read only new transcript lines

## Why

The seventh architecture review followed up the open proposals of the sixth
round and three carried discoveries. All measurements were taken on the
delivery host (raspberrypi, 4 cores, 16 GB, load 2.1 to 4.7 with other
sessions running) on 2026-12-15 from develop `d94440ba`. Each finding is
backed by a reproduction, a measurement or cited code:

- **A passing test closes a live planner's write boundary.** The sixth round
  saw the canonical sentinel `openspec.readonly` written "by plan-end" while
  a planning lock stayed in place, and could not find the writer. This round
  reproduced it: with this planner's lock held, `scripts/test --only
  scripts/planning-close-order.test.sh` passed and wrote the main checkout's
  sentinel nine times within one second, closing this planner's boundary.
  The test loads `scripts/nogg` in-process and points the repository root at
  a fixture, but the sentinel's path was fixed at import time from the real
  main checkout (`scripts/nogg:120,1599-1604`), while the lock it guards is
  looked up from the root at call time (`scripts/nogg:1917-1922`). Any Lead
  that runs this suite while a planner works ends that planner's write
  access. A second planning suite, `session-pid-identity.test.sh`, failed
  two of three runs: it gives a launched planner one second to print
  `plan-begin`'s line, while a cold `nogg` start alone takes 1.1 s.
- **Git runs no Nogging hook in either repository on the delivery host, and
  nothing says so.** This repository's Git directory holds only Git's
  `.sample` files: no `pre-commit`, `commit-msg`, `pre-push` or `pre-rebase`
  from `scripts/hooks/`, and `core.hooksPath` is unset. The consumer
  repository `supply-doc` sets `core.hooksPath = .githooks`, whose hooks
  name no Nogging check. The planning-writer and task-tick checks therefore
  run nowhere on this host, and `doctor` prints no line about hooks.
  Discovery SPEC-9xa24 adds the third case: a tracked `.beads/hooks` loses
  its composed Nogging block on checkout or `bd hooks install`.
- **Usage collection parses every transcript from its first byte each
  time.** The orchestrator's Claude transcript is 206 MB. One collection of
  it reads and parses 105,506 lines into memory: 4.1 s and a peak of
  1,007 MB, for 9,790 usage facts. The orchestrator supervisor started at
  04:47 on 2026-12-14, collected that transcript then (its ledger file is
  stamped 04:47), and has held 350 MB with a 975 MB peak since; the sixth
  round could not explain that memory. The approved `token-accounting`
  requirement asks for source cursors that advance only after durable
  ingestion; the collector has none (`scripts/lib/token_usage_collect.py:100`
  reads the whole file). A cursor-based reader exists in
  `scripts/lib/token_usage_adapters.py:656-810` but only tests use it.

## What Changes

- The planning lock, the OpenSpec sentinel and the ticket locks are found
  from the current repository root each time they are used, so a fixture
  that points the root elsewhere also points them elsewhere. A planning stop
  or `plan-end` in a fixture never touches the source repository's main
  checkout. The planning suites wait for what they expect instead of a
  fixed second.
- `nogg doctor` reports whether Git runs Nogging's hooks: missing, out of
  date, a `.beads/hooks` file without the Nogging block, or a custom
  `core.hooksPath` that runs none of them, each with its next step. It is a
  warning, never a failure.
- Usage collection remembers, per Claude or Codex transcript, how far it has
  read, reads only the lines appended since, one at a time, and starts over
  when the file was replaced or shortened. The stored usage is the same as a
  full read. The unused cursor reader in the adapters module is removed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `tool-agnostic-write-boundary`: the sentinel and the planning lock are
  found in one place, at the moment of use.
- `test-isolation`: a fixture's planning commands never reach the source
  repository's main checkout, and planning suites wait on events.
- `installer`: `doctor` reports whether Git runs Nogging's hooks.
- `token-accounting`: collection reads only what a transcript appended.

## Impact

This change touches the planning-lock and sentinel paths and the doctor
diagnostics in `scripts/nogg`; `scripts/planning-close-order.test.sh` and
`scripts/session-pid-identity.test.sh`; the collector and adapters in
`scripts/lib/token_usage_collect.py` and
`scripts/lib/token_usage_adapters.py`. Docs: `docs/architecture.md`,
`docs/installation.md`, `docs/token-usage.md` and `docs/testing-policy.md`.

It adds no feature to dispatch, loops, session wake or Antigravity. It
changes no `nogg api` document and no Console route. `doctor` gains one
warning line where hooks are not active; its exit code is unchanged. Usage
reports keep their numbers. It does not change `scripts/test` or the
launcher, which `architecture-improvements-6` is changing.

The operator can act on the second finding today, without waiting for this
change: run `./scripts/install-hooks` in this repository's main checkout,
and decide for `supply-doc` whether `.githooks` should call Nogging's hooks.
