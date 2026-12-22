# Make the Console's live stream and the main checkout's doctor cheap again, close the guard's planted-module bypass, and give owner-facing text one hidden-character rule

## Why

The ninth architecture review followed up the discoveries of the eighth
round (SPEC-zbgof, SPEC-89l0v, SPEC-97rej) and the security reviews of the
console-agentic-ux pull requests (SPEC-6cr8m, SPEC-99iww), and measured the
delivery host where the operator, the orchestrator and the Console actually
run: the main checkout. All measurements were taken on raspberrypi (4 cores,
16 GB, Python 3.13.5) on 2026-12-16, on develop `c1cdd0f3`, with the load
average named for each. Each finding is backed by a measurement or cited
code:

- **The Console's live stream burns a third of a core.** The Console service
  keeps one `nogg api watch` running. Measured over 30 s it used 11.8 s of
  CPU (39 % of one core) at load 1.7. A profile shows why: for each of the
  138 sessions it lists, the stream asks for the liveness of every session
  again, which reads all 998 session records and queries tmux and herdr
  (`scripts/nogg:9802-9808`, `:13358`, `:3914`). One rebuild costs about
  15 s; the first snapshot took 31 s; a full rebuild runs every 60 s. The
  one-shot `nogg api sessions` already reads liveness once (SPEC-oir9).
- **`doctor` takes 19 s and `recover` 7.4 s in the main checkout.** The
  eighth round's targets (4.6 s and 1.9 s) were checked in a planning
  worktree, where the same commands take 4.3 s and 2.1 s. In the main
  checkout, `doctor` classifies all 241 implementation worktrees twice
  (once itself, once through `recover`), with three or more Git processes
  each: 1,564 Git processes and 10.5 s. The installer-leftover scan walks
  the whole checkout including `.nogging/state` (26,851 of 29,766 files),
  4.2 s. The session store is decoded 14 times in one `doctor` call (2.4 s)
  and 6 times in one `recover` call (1.0 s).
- **A planted `json.py` opens `openspec/` past the Claude write guard.** The
  security review of PR #861 (SPEC-zbgof) noted that the guard hook runs
  `python3 -B -c` without `-I`, with its imports outside the `try`.
  Reproduced on `c1cdd0f3`: with a `json.py` in the working directory the
  hook exits 0 and allows an `openspec/` write; with a failing `json` on
  `PYTHONPATH` it exits 1, which Claude Code also treats as allow. The
  Antigravity hook runs `python3 ../scripts/hooks/agy-guard` without `-I`
  too. Supervised sessions keep their OS fence; an operator's own Claude
  Code session in a consumer repository has only this hook.
- **Owner-facing text has twenty definitions of "hidden character".** The
  shared cleaner of every `nogg api` verb removes control and bidi
  characters but not U+00AD, U+180E, U+2060-2064, U+206A-206F, U+FEFF or
  U+FFF9-FFFB (`scripts/lib/console_api.py:15`), which the decision and
  intervention paths already remove (`scripts/lib/console_decision.py:47`).
  Eleven Python modules and five Console scripts each carry their own set.
  The security review of PR #878 found the same gap in the diff verb, and
  that its sensitive-path list lacks `credentials.json`, `*.p12` and
  `.npmrc`.

## What Changes

- The Console's live stream reads session liveness once per rebuild, not
  once per listed session. Its events and their content do not change.
- `doctor` and `recover` read the implementation worktrees' integrity once
  per call, resolve the upstream tree once per repository and use one Git
  status per worktree; the installer-leftover scan skips `.nogging/state`;
  the session store is decoded once per call. Their output does not change.
- The Claude write guard and the Antigravity guard run in an isolated
  interpreter that ignores the working directory, `PYTHONPATH` and the user
  site, and the Claude guard blocks when any part of it fails, its imports
  included.
- Every Python module and Console script that cleans text shown to the
  Product Owner, or sent from the Console to an agent, uses one shared set
  of hidden characters; each keeps its own rule for line feeds and lengths.
  The diff verb also hides credential files that it missed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-observability`: the live stream's liveness read and one
  hidden-character set for owner-facing text.
- `console-owner-journey`: the diff verb hides more credential files. This
  capability is added by `console-agentic-ux`; this delta only adds a
  requirement, so either change can be archived first.
- `run-recovery`: `doctor` and `recover` read worktrees, installer leftovers
  and the session store once per call.
- `write-boundary`: the tool guards run isolated and fail closed.

## Impact

`scripts/nogg` (the watch wiring, the worktree integrity read, the installer
scan and the session store read in `doctor` and `recover`);
`scripts/lib/console_api_watch.py` if the rebuild needs a hook;
`scripts/hooks/pre-tool-use-openspec-guard`, `.agents/hooks.json` and
`templates/antigravity/hooks.json`; a new shared text-safety module under
`scripts/lib/` and one under `console/web/`, used by the cleaning modules
listed in the design, with the package payload (`package.json`,
`bin/lib/manifest.js`, `console/web/index.html` where scripts are listed);
`scripts/lib/console_api_diff.py`. Docs: `docs/console-api.md`,
`docs/security-model.md`, `docs/architecture.md`.

No `nogg api` document shape, Console route, exit code or doctor line
changes. Text that contains one of the newly covered hidden characters is
cleaned where it was not before; that is the point of the fix. No new
cache, retention rule or trust rule. Under the feature freeze nothing here
is a dispatch, loop, session-wake or Antigravity feature: the Antigravity
change is a security fix to how its guard is started.

The operator can act today on three findings without waiting for this
change: stop three leaked test process trees that have run for 6 to 10
hours (design, *Operator items*), retire integrated implementation
worktrees (372 linked worktrees, about 29 MB each), and run
`nogg dashboard service disable`, which `doctor` still asks for.
