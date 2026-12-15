# Let the boundary hooks decide without compiling the whole CLI, state the compiled-code rule that landed, and read archive readiness once

## Why

The eighth architecture review followed up the discoveries of the sixth and
seventh rounds (SPEC-15roo, SPEC-6k8b5, SPEC-42qy0, SPEC-21f22, SPEC-u2xgj,
SPEC-kicso) on the day PR #853 (TASK-AIS-001) and PR #855 (TASK-AIW-001)
merged. All measurements were taken on the delivery host (raspberrypi,
4 cores, 16 GB, Python 3.13.5) on 2026-12-15, on develop `79c4d747` and then
`befd52dd`, with the load average named for each. Each finding is backed by
a measurement or cited code:

- **Every Claude edit now waits more than a second for the write guard.**
  PR #853's security review kept PR #841's rule: only a restricted or
  sandboxed caller loads compiled code, and the boundary entry points compile
  from source. The Claude write guard runs on every `Edit` and `Write` and
  loads all of `scripts/nogg` (20,734 lines; one compile 0.80 to 1.07 s) to
  run a decision whose code is 190 lines. Median of five guard calls:
  0.245 s on `79c4d747`, only because Python wrote a compiled copy into the
  working tree's `scripts/__pycache__`, which PR #853 removed; 1.20 to
  1.67 s on `befd52dd` (load 2.4 to 3.1). A prototype that loads only those
  190 lines took 0.19 s with a peak of 21 MB instead of 139 MB. The
  Antigravity guard loads the CLI the same way on every tool call.
- **The commit hooks pay the same compile.** `commit-msg` runs
  `nogg fast-lane-check` on every commit that names a Bead (1.27 s, though
  it prints nothing under the default ceremony mode); `pre-commit` runs
  `nogg writer-check` for every planning and sync commit (1.37 s) and
  `nogg task-tick-check` for the task-done tick (1.63 s with nothing
  staged). Their decisions need 160 to 466 lines.
- **The approved compiled-code requirements describe a cache that did not
  land.** The `cli-bootstrap` delta of `architecture-improvements-6` says
  that every caller reuses compiled code, that the Claude write guard loads
  through the cache and that a test run's directory serves every caller of
  the run. The merged launcher uses compiled code for restricted and
  sandboxed callers only (`scripts/lib/nogg_launch.py:64-80`). Archiving
  that change as it is would put requirements into `openspec/specs/` that
  the code does not meet.
- **`doctor` and `recover` still miss their targets on an idle host.**
  SPEC-6k8b5 asked for a measurement on an idle host. At load 0.7 to 0.9:
  `doctor` 4.98 s (target 4.6 s), `recover` 2.22 s (target 1.9 s). About
  0.8 s of each is the compile above. Two reads add 0.45 s more: archive
  readiness classifies every Bead once per live change (44 changes times
  1,068 Beads, 0.20 s), and the check whether a change was ever committed
  walks history back to the oldest live change on every call (0.25 s),
  though all 44 change directories are in `HEAD`. `doctor` also warns that
  "CI may run no tests" in this repository: the default job pattern `test`
  does not match the `checks` job that runs `scripts/test`.

## What Changes

- The Claude write guard and the Antigravity guard decide through one small
  module beside `scripts/nogg`, compiled from source on each call, with no
  cache and without loading the CLI. `scripts/nogg` uses the same functions
  from that module, so each decision has one definition. Their answers do
  not change.
- `nogg writer-check`, `nogg task-tick-check` and `nogg fast-lane-check` run
  from small modules, compiled from source, without compiling the whole
  CLI, whether a Git hook or a person calls them. Their output and exit
  codes do not change.
- The `cli-bootstrap` requirements say what landed: compiled code is reused
  only at the lowest trust level, boundary entry points compile from
  source, and the guards and commit checks compile only their own module.
- `doctor`, `recover` and the Console's archive list classify each Bead once
  per call and walk history only for a change that is not in `HEAD`. This
  repository's configuration names its `checks` job as the job that tests.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli-bootstrap`: the compiled-code rule as merged by PR #853, and boundary
  decisions that load only their own small module. This delta modifies
  requirements that `architecture-improvements-6` adds, so that change is
  archived first.
- `run-recovery`: archive readiness and the commit check read once per call.

## Impact

New small modules under `scripts/lib/`, with their names added to the
package payload (`package.json`, `bin/lib/manifest.js`);
`scripts/hooks/pre-tool-use-openspec-guard`, `scripts/hooks/agy-guard`,
`scripts/lib/nogg_launch.py` and `scripts/nogg` (the moved decisions, archive
readiness and the history check); `.nogging/config.json` (one CI key). Docs:
`docs/security-model.md` (*Where compiled code lives*),
`docs/architecture.md` and `docs/test-control.md`.

No new cache, cache location or trust rule. A call by the operator, the
orchestrator, the Console or a trusted session still compiles `scripts/nogg`
(about 1 s); that trade-off stays with the Product Owner (design, *Seen, not
acted on*). The OpenSpec fence is unchanged. No `nogg api` document, Console
route, hook exit code or command output changes. The Antigravity guard only
loads less code: under the feature freeze that is a regression fix, not a
feature, and dispatch, loops and session wake are not touched.

The operator can act today on four findings without waiting for this
change: run `nogg dashboard service disable` (a retired dashboard process has
run for 37 hours), restart the orchestrator supervisor so it uses the usage
cursor of TASK-AIW-003 (it holds 350 MB), run `./scripts/install-hooks` in
the main checkout, and drain the 1,727 spooled usage batches.
