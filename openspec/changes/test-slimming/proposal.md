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
twice. That is about 30 jobs per push, more than the 20 jobs the plan runs at once, so jobs queue.
`cli.test.sh` runs 11 times per event and `nogg.test.sh` 10 times.

## What Changes

- **Remove about 40 of the 202 test files** (27 deleted, 13 folded into the file that keeps the
  behaviour), two dead Python test files, and the redundant cases in about 70 more files. That is
  roughly 13,000 to 15,000 of about 58,000 test lines.
- **Keep what the Product Owner named:** the OpenSpec write boundary, the command floor,
  credentials and privacy, dashboard authentication, session control, install and update of a
  consumer repository (one packed path), and one end-to-end path per core feature. Each kept
  boundary rule keeps one strong check per runtime.
- **Save about 440 s of serial `script-tests` time** after uo7q (estimate). That leaves about 6 to 6.5
  minutes in series, so pull-request CI stays under 8 minutes even before the workflow changes.
- **Stop the suite growing back.** `docs/testing-policy.md` gains rules against reruns, packed
  reruns, wording tests and variant matrices. The code reviewer checks them. A small static
  suite-shape test fails when a test file runs another test file or a second file builds a package.
  `CONTRIBUTING.md` states the time budget.
- **Workflow, as a separate task** (it cannot be pushed until a token with the `workflow` scope
  is available):
  - run `push` only for `main` and `develop`;
  - shrink the compatibility matrix to three cells that still cover every supported Node and
    Python version;
  - drop the duplicate `installer` job;
  - split `script-tests` into three shards behind one required aggregate job;
  - enforce the test-integrity check the test-policy spec already requires.

  Expected result: about 3 minutes.
- **Spec changes:**
  - `test-isolation`: isolation is proven once, at the shared helper and by one poisoned run of the
    boundary sections, not by rerunning suites. The backend pin is proven by its static guard.
  - `test-policy`: the policy carries the anti-regrowth rules, and the repository keeps a suite
    shape and a time budget.
  - `acceptance`: the mechanical subset runs on every pull request and on pushes to `main` and
    `develop`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `test-isolation`
- `test-policy`
- `acceptance`

## Impact

- Code: `scripts/*.test.sh`, `scripts/lib/*_test.py`, `scripts/test` (`--shard`, in the workflow
  task; `--exhaustive` and `scripts/lib/test-exhaustive.sh` go if nothing uses them any more),
  `.nogging/config.json` (the `full` stage command), `.github/workflows/nogging-validate.yml`
  (workflow task only).
- Docs: `docs/testing-policy.md` (shipped to consumers), `CONTRIBUTING.md`, `docs/releasing.md`,
  `docs/compatibility.md`, `.claude/agents/code-reviewer.md`, `CHANGELOG.md`.
- No product behaviour changes. No feature is added to the frozen areas (dispatch, loops, session
  wake, Antigravity); only their tests shrink.
- Depends on SPEC-uo7q being integrated into `develop`. Every execution task starts after that.
