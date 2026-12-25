# Measure whether a Nogging change helps or only costs tokens

## Why

On 2026-12-25 the Product Owner asked for a reliable way to tell whether a change to Nogging, for
example to a skill, gives better results or only costs more tokens (brief on SPEC-o8nk8). Today
nothing answers that. `bench/` compares Nogging with a plain agent (arms A, B and C of the impact
benchmark), but it has no before/after comparison of one Nogging change, only three example tasks,
and no real result yet. `scripts/instruction-budget.test.sh` counts words; it cannot say whether
the words help.

Published work shows why a casual check misleads. In SWE-Skills-Bench 92 of 98 skills had no
detectable effect, and two did harm. Context files such as `AGENTS.md` raised cost by over 20
percent without a significant gain. Small evaluations need paired analysis, repeated runs and a
stated smallest detectable effect, or "no significant difference" is misread as "equal".

## What Changes

- **A before/after command in `bench/`:** `nogg-bench effect plan|run|report|simulate --change
  <record>`. Both arms use the same agent, model, effort, timebox, tasks and image. The only
  difference is the Nogging instruction set (agents block, skills, role files, commands, launch
  prompts), taken from two git refs, or from one ref with and without named skills, or one ref plus
  a committed patch. No Nogging session, tmux, routing or T3 is started, and the path counts tokens
  with a reader that `bench` owns, never with Nogging's `scripts/lib/token_usage_*`.
- **A change record committed before the first run:** hypothesis, resolved refs, tasks,
  repetitions, margins, the metric that should move, budget ceiling and seed. Runs are interleaved
  between the arms, their number is fixed in advance, and nobody stops early because a result
  looks good.
- **A committed task suite of 30 tasks:** four tasks for each of six areas that Nogging's skills
  promise (debugging, UI, design review, Lead workflow, planning, recovery) and six neutral tasks
  where no skill should matter, so overhead shows. Each task is an offline fixture repository with
  a base state that fails, a reference solution that passes and hidden checks of the outcome. Tasks
  come from real past failures where possible, and a check refuses a task that repeats instruction
  text.
- **Metrics and exactly one verdict:** hidden checks passed (primary), tokens split into fresh
  input, cache read, cache write and output, cost, cost per solved task, turns, tool calls, wall
  time, pass^k and whether the skill was loaded. The verdict is one of: better; worse; same result
  for less; only more expensive; no difference shown within the margin; inconclusive (with the
  smallest effect this run could have seen); not exercised. Exact and resampling tests, with no new
  heavy dependency.
- **Proof that the instrument works:** offline simulations with known effects check the false-alarm
  and detection rates; one real A/A run (the same ref twice) must not report an effect, and real
  runs with a deliberately bloated and a deliberately damaged instruction set must be detected.
- **Cost control:** an estimate before any run, a required hard ceiling, resume without paying
  twice, a stub-agent path for tests, no real agent run in CI.
- **A procedure and a repository check:** one maintainer page with four tiers (0 static budget,
  1 quick check, 2 full effect run before merging a real instruction change, 3 the impact
  benchmark). A pull request that changes an instruction file carries a `Change-Effect:` trailer
  naming its result, or `Change-Effect: not measured: <reason>`. The check runs inside
  `scripts/check-test-integrity`, which CI already runs, because the agents' credential has no
  `workflow` scope. `AGENTS.md` and the skills do not grow.

## Capabilities

### New Capabilities

- `change-effect-measurement`: before/after effect runs of a Nogging instruction change, their
  records, suite, metrics, verdict, reliability checks, cost control, procedure and pull-request
  check.

### Modified Capabilities

None. The `impact-benchmark` change and its preregistration stay as they are (design Decision 2).

## Impact

- New: `bench/src/nogg_bench/effect_*.py`, `bench/effect/` (tasks, fixtures, change records,
  results, calibration), `bench/tests/test_effect_*.py`, `scripts/check-change-effect` with its
  test, `docs/measuring-changes.md`.
- Changed: `bench/src/nogg_bench/cli.py` (one command group), `bench/src/nogg_bench/validate.py`
  (new record kinds by location), `scripts/check-test-integrity` (calls the new check when it is
  present), `bench/README.md` (a pointer), `docs/README.md` (one link).
- Not changed: `bench/PREREGISTRATION.md`, the impact arm files, the impact result line, `run.py`,
  `driver.py`, `docker.py`, `AGENTS.md`, `templates/agents-block.md`, any skill.
- Not shipped: `bench/` and `scripts/check-change-effect` stay out of the npm package.
- The feature freeze does not apply: this is measurement work (brief).
- Real runs need a credential that only the owner can create (`claude setup-token`); every Bead
  except the calibration runs finishes without it.
