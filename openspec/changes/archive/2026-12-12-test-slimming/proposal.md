## Why

A pull request waits about 25 minutes for CI. The `script-tests` job ran 206 test files strictly in
series for 1466 s (24.4 min) in the last complete log (run 425, 2026-11-21). The Product Owner
(2026-12-08) asked for the tests we do not need to be removed, not only sped up, with pull-request
CI under 8 minutes.

SPEC-uo7q (branch `chore/test-reduction`) already removes the fixture waits. It makes stub sessions
stop after 0.5 s, fakes the nudge clock, gives the pending-delivery case a 1 s timeout and shortens
the repeating suites on pull requests. It also loosens the prose tests. Its estimate is about 640 s,
leaving about 820 s in series. This change builds on that branch and does not repeat it.

A read of all 202 `scripts/*.test.sh` files and the Python tests they run, against the Product
Owner's keep list, found five kinds of test that protect nothing that another test does not
already protect:

- **Suites that rerun other suites.** `direct-planning-isolation` ran `agents-boundary` three times,
  `acceptance` once and `nogg.test.sh` twice. `direct-guard-isolation` reran seven suites.
  `fixture-backend-pin` reran 22 suites, two after uo7q. `installed-diagnostics` reran the shipped
  self-tests.
- **Packed reruns.** Eleven files build their own `npm pack` and rerun checks that the repository
  tests already make, against an installed copy. `cli.test.sh` already has one packed install path.
- **Suites that never run in CI.** Five files always skip on the GitHub runner (no user namespaces,
  no Dolt). Two Python test files are run by no wrapper at all.
- **Wording tests.** Files that grep documentation for headings and sentences, where the wording
  is not a contract.
- **Edge-case matrices.** The same rule tested with every effort level, every tier, every agent and
  every malformed value, often in two or three files at once. The model, effort and tier
  precedence alone is tested in nine files.

The CI workflow adds to this. `on: [push, pull_request]` runs each push to a pull-request branch
twice, nothing cancels a superseded run, and a 3x3 compatibility matrix plus seven more jobs makes
about 30 jobs per push. Each job is billed at least one minute. `cli.test.sh` runs 11 times per
event and `nogg.test.sh` 10 times. The dependency review fails or warns for reasons outside the
change (a repository setting, a new advisory).

## What Changes

- **Workflow first, as its own task, ready at once.** One run per pull request (`push` only for
  `main` and `develop`), superseded runs cancelled, no matrix on pull requests, one required
  `checks` job that runs everything in series, the small `invariants` job on pull requests, and the
  dependency audit and dependency review as advisory steps that never fail the run. The oldest
  supported Node and Python pair runs only on pushes to `main`. No sharding.
- **Cut the suite to the keep list.** Keep only the write boundary and the command floor, session
  launch and stop safety, authentication and privacy, install and update, and one end-to-end path
  per main flow. Everything else at the command level goes; cheap in-process unit tests of a kept
  rule may stay. Tasks 001 to 011 remove the reruns, packed reruns, never-run suites, wording tests
  and variant matrices, deeper than first planned. A new trim task then measures the suite on the
  runner and removes, slowest first, whatever is outside the keep list until the `scripts/test` step
  takes under 4 minutes of wall time in the one required job (revised 2026-12-11 from 4 minutes in
  series, which the keep list alone cannot meet).
- **Stop the suite growing back.** `docs/testing-policy.md` gains rules against reruns, packed
  reruns, wording tests and variant matrices. The code reviewer checks them. A small static
  suite-shape test fails when a test file runs another test file or a second file builds a package.
  `CONTRIBUTING.md` states the budget: pull-request CI under 5 minutes, the `scripts/test` step
  under 4 minutes of wall time, unsharded.
- **Spec changes:**
  - `test-isolation`: isolation is proven once, at the shared helper and by one poisoned run of the
    boundary sections, not by rerunning suites. The backend pin is proven by its static guard.
  - `test-policy`: the policy carries the anti-regrowth rules, and the repository keeps a suite
    shape and a time budget.
  - `acceptance`: the mechanical subset runs once per CI event, on every pull request and on
    pushes to `main` and `develop`, inside the one required job.
  - `release-distribution`: pull requests test the newest supported Node and Python; the oldest
    supported pair runs on pushes to `main`; dependency checks are advisory.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `test-isolation`
- `test-policy`
- `acceptance`
- `release-distribution`

## Impact

- Code: `scripts/*.test.sh`, `scripts/lib/*_test.py`, `scripts/test` (`--exhaustive` and
  `scripts/lib/test-exhaustive.sh` go if nothing uses them any more),
  `.nogging/config.json` (the `full` stage command), `.github/workflows/nogging-validate.yml`
  (workflow task only).
- Docs: `docs/testing-policy.md` (shipped to consumers), `CONTRIBUTING.md`, `docs/releasing.md`,
  `docs/compatibility.md`, `.claude/agents/code-reviewer.md`, `CHANGELOG.md`.
- No product behaviour changes. No feature is added to the frozen areas (dispatch, loops, session
  wake, Antigravity); only their tests shrink.
- The test-removal tasks depend on SPEC-uo7q being integrated into `develop`. The workflow task
  depends on nothing and starts at once.
- The required status check changes name (`checks`). Branch protection is a repository setting the
  Product Owner updates.
