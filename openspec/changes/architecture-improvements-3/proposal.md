# Keep the usage store, the CLI's per-call cost and the Console test stage small, and move the test commands out

## Why

The third architecture review followed up on the four proposals that the second
round (`architecture-improvements-2`, all six tasks closed) left for more
evidence. It also checked what the second round's fixes revealed. All
measurements were taken on the delivery host (raspberrypi, 4 cores) on
2026-12-15 from develop `5077d76d`. Each finding below is backed by a
measurement or by cited code:

- **The usage store is six times larger than its data.** The Dolt directory
  holds 1.6 GB. A `dolt gc` on a copy shrinks it to 263 MB in 13 s. Every Dolt
  call then starts in 0.07 s instead of 0.36 s. On a copy, the pending backlog
  imports 3.9 times more facts per second after the compaction. Importing
  grows the store by about 90 KB per fact, and 1,657 batches with about 51,600
  facts are still pending. Nothing ever compacts the store.
- **Draining the backlog takes hundreds of commands.** An explicit
  `nogg token-usage collect` gets the same 20 s budget as an automatic pass.
- **The CLI's compiled-code cache grows without a bound.** The launcher that
  the first round added wrote 157 compiled copies of `scripts/nogg` of about
  1.5 MB each in four hours, 237 MB in total. It never removes one.
- **Console reads repeat work on every call.** Every `nogg api` verb reads all
  927 session records, even `nogg api version`. It builds the list of
  environment secrets again for each of up to 2,000 redacted strings. The
  secret scrubber spends most of the `graph` and `discoveries` reads.
  Watching the Console costs about 16.6 s of CLI time per minute.
- **One changed Console test file runs all 86.** `scripts/test --only` maps
  every path under `console/test/` to the whole Console suite. The new
  per-suite timings show it as the largest local test cost: 131 staged runs
  since 2026-12-12, with a median of 19.5 s. A single file runs in 0.16 to
  0.61 s.
- **The `test` and `run-quiet` commands still live in `scripts/nogg`.** The
  ceremony family has now moved out with exact help, which was the
  precondition for this family. `scripts/nogg` has 21,429 lines.

## What Changes

- The usage store is compacted when it has grown by a set amount, and
  `nogg token-usage compact` compacts it on request. `nogg token-usage status`
  shows the store's size. `nogg token-usage collect --drain` imports until the
  spool is empty and compacts as it goes.
- The launcher's compiled-code and help caches keep a bounded number of
  entries and remove the least recently used ones.
- One `nogg` call reads the session records, the environment's secret values
  and the canonical repository state once. The text guard gives the same
  output at a lower cost, and every Console read gives byte-identical output.
- `scripts/test --only` runs only the named Console test files. A helper
  change, the runner itself, the full stage and CI still run the whole suite.
- The `test` and `run-quiet` commands are defined and dispatched by their own
  module. Their help, errors, exit codes and run records stay identical.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `token-accounting`: the usage store stays compact, and an operator can drain
  the backlog with one command.
- `cli-bootstrap`: the launcher's caches stay bounded.
- `console-observability`: a read computes its shared inputs once, and its
  output stays the same.
- `test-control`: a changed Console test file runs alone.
- `cli-modules`: the test commands move out of the main CLI with their usage,
  refusals and records unchanged.

## Impact

This change touches the token-usage store, collector, status and doctor lines.
It also touches `scripts/test` and `scripts/console.test.sh`, the CLI launcher, the session-record and redaction helpers in
`scripts/nogg`, the Console text guard and the secret scrubber, and the `test`
and `run-quiet` command family with the package manifest.

It adds no feature to dispatch, loops, session wake or Antigravity. It changes
no Console page and no `nogg api` output. It changes no usage schema or
identity. It leaves the operator-authority follow-ups alone, because SPEC-u2xgj
already works on them. Session-record retention and test-stage regressions stay
proposals that need more evidence (see the design).
