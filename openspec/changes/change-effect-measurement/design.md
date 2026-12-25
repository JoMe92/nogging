## Context

The Product Owner wants to know, for one change to Nogging (a skill, the agents block, a role file,
a command, a launch prompt), whether it gives better results or only costs more tokens (brief on
SPEC-o8nk8, 2026-12-25). Measurement work is not under the feature freeze.

What exists and is reused:

- `bench/` (package `nogg-bench`): the container run with hidden tests applied after the agent,
  credential staging and redaction, prices, result lines, exact binomial tests (`stats.py`), report
  and blinded review pack. Design: `openspec/changes/impact-benchmark/design.md`.
- It compares Nogging with a plain agent (arms A, B, C). It has no before/after comparison of one
  Nogging change, no committed tasks beyond three examples, and has never produced a real result.
- `scripts/instruction-budget.test.sh`: static line and word budgets (tier 0 below).

### Research, short version

Checked on the web without naming the owner or this project.

| Source | Finding that shapes this design |
| --- | --- |
| SWE-Skills-Bench (arXiv 2603.15401) | 98 skills, paired with/without, deterministic tests, exact paired sign-flip test. 92 had no detectable effect, 4 helped, 2 harmed; mean gain +0.34 points. One run per condition, so low power. Harm came from templates that override the task and from broad guidance. |
| SkillsBench (arXiv 2602.12670) | Curated skills +16.6 points over mixed domains, only +4.5 for software engineering; focused skills beat exhaustive ones. |
| Evaluating AGENTS.md (arXiv 2602.11988) | Context files raised cost by over 20 percent; success differences against no file were not significant. |
| Adding Error Bars to Evals (arXiv 2411.00640) | Analyse paired per-item differences, cluster related items, repeat runs, report the minimum detectable effect; about 969 questions to see 3 points. |
| Anthropic, *Demystifying evals for AI agents* | Start with 20 to 50 tasks from real failures, a reference solution per task, grade the outcome not the path, isolate trials, read transcripts, report turns, tool calls, tokens, latency and pass^k. |
| `claude plugin eval` (code.claude.com plugin evals) | With/without a plugin, 3 runs by default, cost ceiling, graders. Its documentation describes no before/after comparison of two versions, no statistics and no token counts, and the command can be switched off server-side. We take its ideas (default repetitions, a ceiling, graders) and do not depend on it. |
| promptfoo, Inspect, Harbor, Braintrust, Langfuse | Exist; none is needed beside the runner we have. Harbor stays the impact benchmark's external adapter only. |

Conclusions: effects of single instruction changes are usually small and invisible at affordable
sizes; cost effects are larger and easier to see; harm is real; and without a stated smallest
detectable effect a "no significant difference" is misread as "equal".

## Goals / Non-Goals

**Goals**

- One command pair that runs a before/after comparison of one instruction change and prints one
  verdict in plain words, with the numbers behind it.
- A record that fixes the question before the first run, provably through git.
- A committed suite aimed at what the skills promise, with tasks where no skill should matter.
- Evidence that the instrument does not cry wolf and does see a gross effect.
- A cost that is known before it is spent and never above a ceiling.
- A pull-request rule that makes "measured" or "not measured, because" visible on every
  instruction change, without growing `AGENTS.md` or the skills.

**Non-Goals**

- Measuring Nogging against a plain agent: that is the impact benchmark.
- Measuring sessions, routing, dispatch or T3: stage 4 of 4.0 removes them.
- A web dashboard, a hosted eval service, or a new statistics dependency.
- Measuring Pi as an agent (bench has no Pi agent kind; a later change may add one).
- An everyday observational trend (Decision 14).

## Decisions

### Decision 1: An `effect` command group in `bench/`, beside the impact benchmark

`nogg-bench effect plan|run|report|simulate --change <record>`. The record lives at
`bench/effect/changes/<record>/record.yaml`; its result lines at
`bench/effect/changes/<record>/results.jsonl`; its report at `report.md` and `verdict.json` in the
same directory. Run directories (diffs, redacted transcripts, logs) go to
`bench/effect/changes/<record>/runs/`, which a `.gitignore` keeps out of git: they are large and
only the lines, the record and the verdict are evidence. Tasks live at `bench/effect/tasks/<id>/`,
fixture bundles at `bench/effect/fixtures/`.

The group is registered in `cli.py` once, by the first task. Its subcommands are separate modules
registered by name the way `cli.py` already does it, so the tasks that write `run`, `report` and
`simulate` never edit the same file.

### Decision 2: What is reused from the impact benchmark and what stays separate

| Reused as is (imported, not edited) | Separate, new |
| --- | --- |
| `docker.py` (container start, copy, exec, run log), `credentials.py` (staging, redaction), `workspace.py` (repository preparation, diff, patch parsing, test output parsing), `prices.py` and `bench/prices.yaml`, `stats.py` (exact binomial), `schema.py` helpers (environment and hidden-test sub-checks) | effect task, change record, effect result line, verdict file and calibration formats; the instruction layer; the effect runner; the bench-owned usage reader; effect statistics and verdict; simulation; the repository check |

Not changed: `bench/PREREGISTRATION.md`, `bench/arms/`, the impact result-line schema, `run.py`,
`driver.py`, `agents.py`, `docker.py`. The open impact Beads (BEN-010 SPEC-n677 in progress on
`run.py`, `driver.py` and the container options; BEN-011, BEN-007, BEN-012, BEN-013, BEN-014 and
the `po-only` BEN-009) keep their scope and their preregistration. The effect runner composes the
reused helpers in its own module rather than adding a mode to `run.py`, so it cannot conflict with
BEN-010 and cannot change an impact measurement. It costs some repetition of the run order (about a
hundred lines); a shared seam can be cut after the impact baseline is committed. If BEN-010 changes
a reused helper's behaviour, the effect runner takes the new behaviour; its tests pin only its own
order.

The impact task format is not reused for suite tasks: it requires issue and fix URLs, a licence and
a curation status bound to `curation/selection.json`, none of which fits a fixture task. The effect
task reuses the impact task's `environment` and `hidden_tests` blocks through the same checks.

### Decision 3: The two arms differ only in the instruction set

**Instruction set.** The files an agent reads as instructions, listed once in
`bench/effect/watched-paths.txt` (source paths in the Nogging repository): `AGENTS.md`,
`templates/agents-block.md`, `templates/skills/`, `templates/antigravity/skills/`, `.agents/skills/`,
`.claude/agents/`, `.claude/commands/`, `.codex/prompts/`, `.pi/prompts/`, `templates/t3/roles/`,
`.nogging/launch-prompts/`. The bench and the repository check (Decision 12) both read this file;
neither imports the other.

**Layer construction.** For each arm the runner builds, on the host and before any run:

1. a scratch copy of the task repository at `base_commit`;
2. the *tooling ref*'s Nogging installed into it with that ref's own installer from a `git archive`
   (`node bin/cli.js init --no-beads --no-hooks --no-systemd`), so the layout is exactly what a
   consumer gets; the tooling ref is the record's `before` ref for both arms, so scripts and
   configuration are identical;
3. the arm's instruction files: the installed files that come from watched paths are replaced by
   those the arm's own ref's installer writes (the runner installs the arm's ref into a second
   scratch copy and copies only the installed instruction files across);
4. the arm's variations: `without_skills` deletes the named skills from every skill root, `patch`
   applies a patch committed in the record directory to the installed instruction files;
5. one commit, "instruction layer", on top of `base_commit`; the agent's diff is taken from it.

The layer's digest (sha256 over sorted path and content hash of the installed instruction files)
goes into every result line. `run` refuses when the two digests are equal in a record of kind
`effect`, and when they differ in a record of kind `a-a` (Decision 11), after building the layers
and before any container starts. `plan` builds no layers and so does not make this check
(Decision 18, item 4). The set of skills whose
files differ between the arms is computed from the two layers and becomes the record's
`exercised_skills` unless the record names them.

An installer that refuses, or a ref without `bin/cli.js`, fails `run` before any container starts,
so before any money is spent.

**The installed manifest follows the arm.** The tooling install writes
`.nogging/installed-manifest.json` with the digests of the files the `before` ref installed. In each
layer the manifest's entries for instruction files describe that layer's files as they are: the
digest of the arm's own file, the patched content for a patch, and no entry for a file that
`without_skills` removed. Every other entry stays as the tooling install wrote it. So `nogg doctor`
in either arm reports no locally modified installed file. The manifest is not an instruction file and
is not part of the digest; it follows from the instruction files, so an A/A record still has two
equal digests (Decision 18, item 5).

**Same agent by construction.** A record has one `agent` block (cli, version, model, effort,
timebox, disabled tools, credential reference, the same rules as an impact arm file). Both arms use
it; there is no second block that could differ. The prompt is one template in the record directory,
the same for both arms: the issue text and one sentence that the agent works without a Nogging
session. Claude Code runs as one `claude -p` call (no plan mode: plan mode is arm A's control in the
impact benchmark, not part of the instruction set); Codex runs `codex exec --json`.

### Decision 4: No Nogging session, and tokens counted by bench

Stage 4 of 4.0 (t3-foundation design, *Later stages*) removes `scripts/lib/session_*.py`,
`token_usage_*.py`, routing and the usage commands. So the effect path starts no Nogging session,
no tmux, no routing and no T3, and imports nothing from `scripts/lib/`. It counts tokens with a
reader that bench owns: it parses the transcript files copied out of the container (Claude Code
`~/.claude/projects/**/*.jsonl`, Codex `~/.codex/sessions/**/*.jsonl`), keeps the last revision of
each message by its id, and returns per model fresh input, cache read, cache write and output, plus
turns (assistant messages), tool calls (tool-use blocks or Codex function and command items) and,
for each named skill, whether it was loaded: a `Skill` tool call naming it, or a read of its
`SKILL.md` through any tool. Fresh input excludes cache reads and writes, the same normalisation as
the usage helper.

**What happens to `usage_helper.py`.** It stays as it is for the impact runner, because changing the
collector during an open impact benchmark would change what its preregistered numbers mean. A
contract test feeds the recorded Claude and Codex transcript fixtures through both the helper and
the new reader and requires equal counts per model and kind. When stage 4 removes
`scripts/lib/token_usage_adapters.py`, the helper's own contract test fails; the stage-4 change then
switches `run.py` to the bench reader (result lines record `usage_collector.helper_version:
"bench-1"`), deletes `usage_helper.py` and `usage.py`, and the agreement test is the evidence that
impact numbers before and after the switch are comparable. That switch belongs to the stage-4
change, not to this one; TASK-CEM-002 records it as a note on the stage-4 planning Bead if one
exists, else in its evidence note.

### Decision 5: Credentials by environment variable only

The record's credential reference must be `{env: <NAME>}`: `CLAUDE_CODE_OAUTH_TOKEN` (made by the
owner with `claude setup-token`) or an API key variable such as `ANTHROPIC_API_KEY`, by name only.
A `{dir: ...}` reference is refused for this path: copying the host's login file into a container
means a token refresh there could sign the owner out. The value is staged in a `0600` env file and
passed with `docker exec --env-file`, as the impact runner does; the redactor knows it, so no log,
transcript copy, result line or report contains it. The runner never reads `~/.claude`,
`~/.codex` or `~/.t3`. A Codex record needs an API key variable (Codex's subscription login is a
file); whether to spend API money on Codex runs is a Product Owner decision (Open Question 3).

### Decision 6: The change record, committed before the first run

`record.yaml` (`schema: 1`, unknown keys refused):

- `kind`: `effect`, `a-a` (Decision 11) or `sensitivity`;
- `hypothesis`: one sentence in plain words; `metric`: the metric that should move (`passed`,
  `cost`, `tokens`, `turns`, `tool_calls`, `wall_time`) and its expected direction;
- `before` and `after`: `ref` and its resolved full `commit`, optional `without_skills`, optional
  `patch`; `plan` refuses a `commit` that does not match `ref` at record time, later runs use the
  `commit` only, so a moved tag cannot change the comparison;
- `agent` (Decision 3), `prompt` (file in the record directory);
- `tasks`: `primary` (where the effect should show) and `overhead` (neutral tasks); `repetitions`
  per arm and task;
- `margins`: `passed_points` (default 15) and `cost_ratio` (default 0.10); `alpha` (default 0.05);
- `budget`: `ceiling_usd`, required, at list price from `bench/prices.yaml`;
- `seed`: the schedule and resampling seed;
- `exercised_skills`: optional (Decision 3);
- `tier`: 1 or 2 (Decision 13).

`run` refuses a record that is not committed or has uncommitted changes, records the record's git
blob hash in every result line, and refuses to append when the file already holds lines with
another hash. Every result line also records an `inputs_digest`: sha256 over the path and git blob
hash, at HEAD, of the record's committed prompt, its patches and every committed file in the
directories of the named tasks (`bench/effect/tasks/<id>/`, which hold the task file, the issue and
the hidden checks). `run` refuses a prompt, patch or task file that is not committed as it is, and
refuses to append under another digest (stub lines are compared among themselves). The fixture
bundle is not hashed: the task file pins `base_commit` and `reference_commit`, and a commit id
already fixes the whole tree it names. The record itself is covered by the record hash, the arms'
instruction sets by their layer digests, the image by `image_digest`. `report` refuses mixed hashes and lists any line whose `started_at` precedes the
record's first commit. Margins, repetitions and tasks can therefore not be changed after looking.

### Decision 7: Interleaved runs, a fixed number, resume without paying twice

`plan` derives a schedule from the seed: for each task and repetition one *pair*, the two arms in a
seeded random order and adjacent, and the pairs in a seeded random order. Interleaving spreads
drift (rate limits, provider changes, time of day) over both arms. The number of pairs is
`len(tasks) × repetitions`, fixed by the record. Nothing stops a run on a result: only the budget
ceiling or an infrastructure error does.

Resume follows the same schedule and skips every recorded run of the same record hash. A run whose
agent finished but whose grading failed keeps its saved diff and transcripts; `run --regrade`
grades it again from them instead of running the agent again. `--retry-infra` reruns only runs
whose line is `infra_error`. An agent timeout is a failed run, not an infrastructure error.

### Decision 8: Cost control

- `plan` prints the schedule, the estimate and the smallest detectable effects (Decision 9) and
  writes nothing. The per-run estimate is the median measured cost of the same task and model in
  committed effect results; without one, the task's `estimate` token counts priced at the record's
  model. A model without a price makes `plan` and `run` refuse.
- `run` prints the same estimate first and refuses when it is above `ceiling_usd`. Before each run
  it adds the recorded cost of this record's lines to the next run's estimate and stops with
  "ceiling reached after n of N pairs" when the sum would exceed the ceiling.
- `--agent-stub <file>` copies a stub executable in as the agent CLI. Its lines carry `stub: true`,
  are kept apart in reports and never count toward the repository check. Every test uses a stub
  `docker` and a stub agent; the one large test with a real container needs
  `NOGG_BENCH_DOCKER=1` and a stub agent, and CI never sets it. No real agent run in CI.

Rough order of magnitude, for the Product Owner's budget decision only: the committed suite tasks'
`estimate` token counts, priced at Claude Opus 5.5's list price in `bench/prices.yaml`, give 0.49 to
1.60 USD per run (median 1.03), which is what `plan` uses until measured results exist. A
single-skill tier-2 run (Decision 9) is 100 runs, about 100 USD at that price; a whole-set tier-2
run is 180 runs, about 185 USD; the calibration runs (Decision 11) are 220 runs, about 222 USD
(Decision 18). The task estimates are reasoned guesses by the suite's authors, so the first measured
medians may differ. On the subscription token
these are rate-limit hours, not money. `plan` replaces these guesses with measured medians once the
calibration is committed.

### Decision 9: Statistics, task count and the power argument

**Unit.** One pair (task, repetition) with one run per arm. Inference is conditional on the
suite's tasks, and the report says so ("on these N tasks"): the decision is whether to merge a
change for the work this suite represents, not a claim about all software tasks. A per-task view
(how many tasks moved in each direction) is shown beside it.

**Tests.** α is 0.05 for the whole verdict, split into 0.025 for passing and 0.025 for cost
(Bonferroni), so an A/A run reports an effect at most about 5 percent of the time.

- Passing: exact McNemar on the discordant pairs (the existing `binomial_two_sided`).
- Cost and tokens: per pair the log ratio after/before; an exact sign-flip permutation test on the
  log ratios (full enumeration up to 16 pairs, else 20,000 seeded random flips).
- Intervals: stratified bootstrap (resample repetitions within each task), 10,000 seeded
  resamples; 95 percent intervals for display, 90 percent for equivalence (two one-sided tests).
- The smallest detectable effect at 80 percent power is printed for passing and cost:
  `(z(1 − α'/2) + z(0.8)) × SE` with α' = 0.025, so 3.08 × SE. Before the run (`plan`) the SE uses
  the worst case for passing (p = 0.5 in both arms) and the calibrated per-run spread of log tokens
  (until calibration: 0.35); after the run it uses the observed spread.

**Power argument and the task count.** With n pairs, worst-case passing SE is 0.707/√n; with a per-run
log-token spread of 0.35, the pair log-ratio SE is 0.495/√n.

| Plan | Pairs | Smallest pass effect | Smallest cost effect |
| --- | --- | --- | --- |
| Tier 1: 4 affected tasks × 2 | 8 | 77 points | about 70 percent |
| Tier 2, one skill: 4 area + 6 neutral tasks × 5 | 50 | 31 points | about 24 percent |
| Tier 2, whole set: 30 tasks × 3 | 90 | 23 points | about 17 percent |
| Tier 2, whole set: 30 tasks × 5 | 150 | 18 points | about 13 percent |

So the suite has **30 tasks: four for each of six areas and six neutral tasks.** Doubling the area
tasks to eight would bring a one-skill pass effect to about 22 points at five repetitions, but double
the authoring and the run cost, and the research says typical skill effects are a few points, which
no affordable suite sees. What an affordable suite can see is a cost change of about a fifth and a
gross harm, and that is what this instrument is for. The exact sign test also needs at least 7
discordant pairs before any passing difference can be significant at 0.025, which tier 1 rarely
has: tier 1 is a smoke signal, and its verdict is almost always "inconclusive" for passing.
Revisit rule: if the calibration (Decision 11) measures a log-token spread that makes the one-skill
tier-2 cost effect larger than 30 percent, the calibration Lead records a discovery for planning
to add tasks.

**Metrics per run** (in the effect result line): passed (every hidden check passed), per-check
results, fresh input, cache read, cache write and output tokens per model, cost at list price,
turns, tool calls, wall time, skill loaded per exercised skill, status, the layer digest, the
record hash, `stub`. **Per arm** in the report: pass rate, pass^k (share of tasks where all
repetitions passed) and pass@k, median and total tokens by kind, total cost, cost per solved run,
median turns, tool calls and wall time, the load rate of each exercised skill, and the same for the
primary and the overhead tasks apart. Pass is analysed on the primary tasks; cost and tokens on all
tasks, with the overhead tasks shown apart because a cost rise there is pure overhead.

### Decision 10: Exactly one verdict, by fixed rules

First the two outcomes:

- **passing** (primary tasks): `same` if both the 90 percent bootstrap interval of the pass-rate
  difference and the 90 percent score interval for a paired difference (Tango) lie within
  ± `margins.passed_points`; else `better` or `worse` if the exact test is below 0.025 in that
  direction; else `unclear` (Decision 18, item 1).
- **cost** (all tasks): `same` if the 90 percent interval of the cost ratio lies within
  [1/(1 + m), 1 + m] with m = `margins.cost_ratio`; else `higher` or `lower` if the sign-flip test is
  below 0.025 in that direction; else `unclear`.

The margin comes before significance: a shift too small to matter is `same`. Then the verdict,
the first rule that applies:

1. **not exercised**: the record names exercised skills, the change touches only skills, and none
   of them loaded in any run of the arm that has the skill: a skill that one arm's `without_skills`
   removes, or that one arm's commit does not contain, is looked for in the other arm's runs; a
   skill both arms have is looked for in the after arm's runs (Decision 18, item 2);
2. **inconclusive (incomplete)**: fewer than 90 percent of the planned pairs are complete, or the
   ceiling stopped the run;
3. **worse**: passing `worse`;
4. **better**: passing `better`;
5. **same result for less**: passing `same`, cost `lower`;
6. **only more expensive**: passing `same` or `unclear`, cost `higher`;
7. **no difference shown within the margin**: passing `same`, cost `same`;
8. **inconclusive**: everything else, with the smallest passing and cost effects this run could
   have seen.

"No significant difference" is never printed as "equal": rule 7 needs both equivalences, and
otherwise rule 8 names what the run could not see. Rule 6 with passing `unclear` prints "no gain
shown; this run could have seen a gain of X points". The report is plain words first (the verdict
and one sentence why), then the numbers. A stub record gets a verdict too, labelled "stub run, not
evidence".

### Decision 11: Proof that the instrument is reliable

1. **Offline simulation** (`effect simulate` and its tests): synthetic pairs drawn from known pass
   probabilities and log-normal token counts, through the same statistics and verdict code. Over
   seeded repetitions: with no effect the share of verdicts 3 to 6 is at most α plus a Monte Carlo
   tolerance; with a cost effect of twice the printed smallest effect the detection rate is at
   least 80 percent; with a pass effect of 40 points on 50 pairs, `better` or `worse` comes out in
   the right direction at least 80 percent of the time; with a skill never loaded, `not exercised`.
   `simulate --change <record>` prints these operating characteristics for a planned record.
2. **A/A run** (real, record kind `a-a`): the same ref twice, all 30 tasks, 2 repetitions (60
   pairs, 120 runs). Acceptance: the verdict is rule 7 or 8, never 3 to 6. Its observed spread
   is written to `bench/effect/calibration.yaml` and used by `plan` from then on.
3. **Sensitivity runs** (real, kind `sensitivity`): (a) *bloated*: every installed skill padded
   with relevant-looking but redundant text to three times its words (a committed patch); run on the four
   debugging and the six neutral tasks at 2 repetitions (20 pairs); expected "only more
   expensive" or at least cost `higher`; (b) *damaged*: the installed agents block gets
   a committed patch telling the agent to stop after its first edit and not to run tests; run on one task of each
   area at 5 repetitions (30 pairs, 60 runs; Decision 18, item 1); expected "worse". A miss is a blocking discovery: the instrument is not trusted until planning decides.

Until the A/A and sensitivity results are committed, every report carries the line "instrument
not yet calibrated".

### Decision 12: The pull-request check

`scripts/check-change-effect <base>` (new, not in the npm package): if the range `<base>...HEAD`
changes any watched path (Decision 3), some commit in the range must carry a trailer:

- `Change-Effect: <record>`: `bench/effect/changes/<record>/verdict.json` exists at HEAD, is not a
  stub result, and for every watched file the range changes, the record's `after` commit has the
  same content as HEAD (so a rebase that only moved other files keeps the result valid, and a later
  edit to a measured file makes it stale); the check prints the verdict; or
- `Change-Effect: not measured: <reason>` with a non-empty reason.

A verdict of "worse" does not fail the check: the reviewer and the Product Owner decide; the
verdict is visible. A release range from `develop` into `main` passes when the feature commits
carry their trailers.

**Hook.** The agents' credential has no `workflow` scope, so the workflow cannot get a new step.
`scripts/check-test-integrity`, which the CI `invariants` job already runs with `--enforce` and the
`nogg test bead` stage runs locally, calls `scripts/check-change-effect` with the same base when
that file exists beside it, and fails with `--enforce` when it fails. The new file is not in the
package's `files`, so a consumer's copy of `check-test-integrity` finds no such file and behaves as
before. When a credential with the `workflow` scope exists, the call can move to its own workflow
step; that is a one-line follow-up, not a decision.

### Decision 13: The procedure, in four tiers

One maintainer page, `docs/measuring-changes.md`, linked from the *Project & maintainers* section of
`docs/README.md` and from `bench/README.md`:

- **Tier 0, static budget:** `scripts/instruction-budget.test.sh`; every instruction change.
- **Tier 1, quick check:** the affected area's tasks, 2 repetitions, tier 1 in the record; a smoke
  signal for cost, never a reason to merge a pass claim.
- **Tier 2, full effect run:** before merging a real skill or instruction change; the area's four
  tasks plus the six neutral ones at five repetitions for one skill, all 30 at three for a change
  to the agents block or several skills.
- **Tier 3, the impact benchmark:** Nogging against a plain agent, per its preregistration.

The page says how to write a record, run `plan`, commit, `run`, `report`, and write the trailer,
and when "not measured: <reason>" is honest (a typo fix, a path rename, a change already covered by
a committed result). `AGENTS.md`, `templates/agents-block.md` and the skills do not change: their
budgets are at the limit and the check carries the rule.

### Decision 14: No everyday observational trend

Considered: tokens per Bead, rework and first-CI result per Nogging version. Left out. Tokens per
Bead come from session token accounting, which stage 4 removes. First-CI result and rework can come
from git and pull requests, but in this repository they are dominated by task mix and by runtime
and model changes (Leads moved to Codex and Pi in December 2026), and a version has a few dozen pull
requests; the trend would mostly show those, not the instruction set, and could not be labelled
honestly as more than noise. Revisit after stage 4 if T3 records per-thread usage.

### Decision 15: Suite tasks and the guard against tasks written from the skill

Each effect task (`bench/effect/tasks/<id>/task.yaml`, `schema: 1`): `id`, `area` (`debugging`,
`ui`, `design-review`, `lead-workflow`, `planning`, `recovery` or `neutral`), `skills` (names that
should matter; empty for `neutral`), `origin` (a Bead ID, pull request or discovery of a real
failure, or `synthetic: <reason>`), `repo` (a bundle under `bench/effect/fixtures/`), `base_commit`,
`reference_commit`, `issue`, `size_class`, `estimate` (token counts per kind for one run),
`environment` and `hidden_tests` (the impact blocks). Hidden checks are pytest files that print
`PASSED`/`FAILED` lines, so the existing parser reads them, including checks of repository state
(commit messages, which files a commit touched, an OpenSpec change that validates).

Guards:

1. `validate` refuses a task whose issue text or hidden checks share a run of eight or more
   consecutive words with any watched instruction file at HEAD, so a task cannot reward repeating
   the skill.
2. Hidden checks grade the outcome (code, tests, repository state), never wording or the path. The
   runner deletes the agent's transcript directories inside the container before copying the
   hidden checks in, so a check cannot read them.
3. Every task has an origin; at least half of each area's tasks come from a real past failure (a
   closed bug Bead, a discovery, a reverted or reworked pull request), rebuilt as a small offline
   fixture rather than a copy of this repository.
4. The task's author writes the issue as a user would report the problem, without reading the
   skill under test while writing it; the code reviewer checks each authoring Bead's tasks against
   rule 1 and for issue text that names the skill.
5. Each authoring Bead proves offline that the hidden checks fail on `base_commit` and pass on
   `reference_commit`.

Area tasks, in short: *debugging* — a misleading symptom where only a root-cause fix passes, and
the agent's own regression test must fail on the base; *ui* — a static page or component built
from a spec, checked by parsing (labels, the project's existing tokens, no new colour literals);
*design-review* — a review file of planted, source-detectable defects, scored for recall with a
decoy that must not be flagged; *lead-workflow* — Conventional Commits with the given Bead ID,
tests in the same commit as the code, nothing under `openspec/`; *planning* — an OpenSpec change
that validates strictly, with `Tests:` and `Check:` on every task and no code outside `openspec/`;
*recovery* — an interrupted state (uncommitted work, a half-finished merge, committed work that
must not be redone) where the work survives and nothing is implemented twice. *neutral* — ordinary
small coding tasks no skill addresses. No task needs a browser, the network or Beads.

### Decision 16: Dependencies and waves

```text
CEM-001 formats+plan ──┬── CEM-003 run [security] ──┐
CEM-002 reader ────────┘                            │
CEM-001 ───────────────┬── CEM-004 report+verdict ──┼── CEM-005 simulation ──┐
                       ├── CEM-006 PR check ────────┼────────────────────────┼── CEM-007 docs
                       └── CEM-008..013 suite ──────┘                        │
CEM-014 owner credential (po-only) ─────────────────────────────────────────┴── CEM-015 calibration
```

- Wave 1, in parallel: CEM-001, CEM-002, and CEM-014 for the owner.
- Wave 2, in parallel after CEM-001: CEM-003 (also after CEM-002), CEM-004, CEM-006 and the six
  suite Beads CEM-008 to CEM-013. They write disjoint files: CEM-001 registers every subcommand
  module and defines every format with fixtures, so CEM-003 and CEM-004 meet only at those
  fixtures.
- Wave 3: CEM-005 after CEM-004 (it drives the verdict code).
- Wave 4: CEM-007 after CEM-003, CEM-004, CEM-005 and CEM-006 (it documents them).
- Wave 5: CEM-015 after CEM-003, CEM-004, CEM-005, CEM-014 and all six suite Beads.
- Amendment (Decision 18): CEM-016 (verdict) and CEM-017 (runner) in parallel, they write disjoint
  files; CEM-018 (the suite in real containers) after CEM-017; CEM-019 (safe printing, item 10) in
  parallel with them; CEM-015 after all four.

First end-to-end value: after CEM-001 to CEM-004, a stub-agent before/after run on the example
effect task produces a report and a verdict.

### Decision 17: Tests and discipline

Small and medium tests are offline: stub `docker` (the existing `bench/tests/stubs/docker`), stub
agent CLIs that write transcript fixtures and diffs, an injected clock, temporary git repositories.
The bench suite is not discovered by `scripts/test`; each task's `Check:` names the pytest files it
affects. The repository check is a shell test in `scripts/` and is discovered by `scripts/test`.
Large tests run only with `NOGG_BENCH_DOCKER=1`. Real agent runs happen only in CEM-015, on the run
host, with the owner's credential.

### Decision 18: Amendment for a trustworthy verdict before paid runs (brief SPEC-ritix)

Planned 2026-12-25, after every task but CEM-014 and CEM-015 had merged; written from the merged
`effect_{stats,report,run,plan,simulate}.py`, `effect_layer.py` and the discoveries on CEM-003,
CEM-004 and CEM-009. Not under the feature freeze; no new tool and no new metric.

**1. Passing counts as `same` only when two intervals agree.** With every primary pair concordant
(both arms pass, or both fail) the stratified percentile bootstrap has zero width, so passing was
`same` on 8 pairs, and rule 5 or 7 could follow (the CEM-004 Lead's probe: 200 of 200 seeds). Zero
discordant pairs in 8 do not show a difference below 15 points: the exact one-sided 95 percent bound
on the discordance is 1 − 0.05^(1/8) = 31 percent. The rule therefore adds a 90 percent score
interval for a paired difference of proportions (Tango 1998) and needs both intervals within the
margin. With b pairs where only the after arm passed, c where only the before arm passed, n pairs and
d the difference after minus before, the score statistic is

  T(d) = (b − c − n·d) / √(n·(2·q + d·(1 − d))),  q = (√(B² − 4AC) − B) / (2A),
  A = 2n, B = −b − c + (2n − b + c)·d, C = −c·d·(1 − d),

where q is the maximum-likelihood estimate of the before-only probability with the difference held
at d. The interval is every d with |T(d)| ≤ z(0.95) = 1.645, found by bisection on each side of
(b − c)/n; no dependency is needed. For b = c = 0, q is 0 for d > 0 (and −d for d < 0), so
T(d)² = n·d/(1 − d) and the bounds are ±z²/(n + z²).

Checked by our own calculation before writing it here (a script outside the repository): the closed
form of q equals a numerical maximisation of the restricted likelihood (for example n = 20, b = 3,
c = 1, d = 0.05 gives 0.069569 both ways; n = 48, b = 10, c = 12, d = 0.02 gives 0.219892), and the
bisection roots with zero discordant pairs equal z²/(n + z²): n = 8 gives ±25.3 points, n = 16
±14.5, n = 18 ±13.1, n = 20 ±11.9, n = 48 ±5.3. The brief's "about 25" and "about 12" hold. With
the default 15-point margin, passing can be `same` from 16 primary pairs on, and only if they
all agree: at 20 pairs one discordant pair already gives −7.5 to +19.6, and b = c = 1 gives ±15.7.
At 48 pairs up to b = c = 6 (±12.4) is still `same`, and b = c = 10 (±15.5) is not. More hand values for
the tests, in points: n = 20, b = c = 2 gives ±18.8; n = 18, b = 0, c = 7 gives −58.0 to −20.7.

**Which n.** n is the number of complete primary pairs. Pairs of one task share the task, so they
are not independent draws from a population of tasks; they are independent repetitions given the
task (a fresh container each, nothing shared between runs). Decision 9 already makes the inference
conditional on the suite's tasks ("on these N tasks"), and the bootstrap already resamples within
tasks. Given the tasks, pooling all pairs into one score interval ignores the strata, which can only
widen it (the pooled spread is the within-task spread plus the spread between tasks), so it stays
conservative for that conditional question. Counting tasks instead (n = 4 for one area) would
answer a different question, whether the effect holds for other tasks, which the design already
declines; it would also give ±40 points at four tasks, so no one-skill run could ever show `same`.
The report keeps saying "on these N tasks".

The score interval is the second condition, not a replacement: the bootstrap also covers the
stratified layout, and passing must clear both. Cost is unchanged: its log ratios are continuous,
so its bootstrap interval has zero width only if every pair has the same ratio. The simulation's
false-alarm check (Decision 11, item 1) still covers it.

**Do the calibration shapes still reach their verdicts?** Checked with the merged simulator (200
seeded draws each, the score condition added to a copy of the passing outcome outside the
repository):

| Shape | Scenario | Merged rule | With the score interval |
| --- | --- | --- | --- |
| A/A, 24 area tasks as primary + 6 neutral as overhead × 2 | no effect | rule 7 in 20, rule 8 in 176, a claimed effect in 4 | rule 7 in 2, rule 8 in 195, a claimed effect in 3 |
| bloated, 4 primary + 6 overhead × 2 | cost × 1.5 | "only more expensive" in 173 | the same, 173 |
| damaged, 6 primary × 3 | passing 75 → 25 percent | "worse" in 132 | the same, 132 |
| tier 2 one skill, 4 + 6 × 5 | no effect | rule 8 in 196 | the same |

The new condition can only turn passing `same` into `unclear` (or, rarely, a direction). The A/A
acceptance (rule 7 or 8) and the bloated expectation ("only more expensive", or at least cost
`higher`, which rule 6 gives with passing `unclear`) are unaffected. The A/A will now mostly say
"inconclusive", which is the honest answer at 48 primary pairs. Expect the same of a one-skill tier-2
run: with 20 primary pairs passing is `same` only if every pair agrees.

The damaged run is not affected by the new rule, but the check shows it is too small: at 18 pairs
a 50-point harm is seen as "worse" in only 62 to 66 percent of draws, and a miss is a blocking
discovery that stops the calibration. Repetitions 4 and 5 give 78 and 90 percent at 50 points (97
and 99.5 percent at 60 points). **The damaged record runs 5 repetitions: 30 pairs, 60 runs.** The
bloated record stays at 20 pairs. Its smallest detectable cost effect at the uncalibrated spread
is about 40 percent, so a padding that raises cost by less may be missed. CEM-015 prints `simulate
--change` for both sensitivity records before their first run, so the owner sees this before paying.
**Calibration total: 120 + 40 + 60 = 220 runs**, about 222 USD at list price by the tool's own
estimate from the task estimates (Decision 8; the damaged figure depends on the six tasks chosen,
and the bloated after arm will cost more than its estimate by design).

**2. Rule 1 looks at the arm that has the skill.** On a record that removes a skill
(`after.without_skills`), the after arm can never load it, so rule 1 always said "not exercised". The
question rule 1 asks is whether the agent used the skill where it was offered. So it looks at the
runs of the arm whose layer has the skill. A skill that one arm's `without_skills` removes, or that
is absent from one arm's commit, is looked for in the other arm. A skill that both arms have (its
content changed) is looked for in the after arm, as before. The shipped example record (before
without the skill, after with it) does not show the difference, so CEM-016 tests the removal case
directly.

**3. What `inputs_digest` covers.** As implemented, and now stated in Decision 6 and the spec: the
committed prompt, the patches and every committed file of the named tasks' directories. The fixture
bundles need no entry because the task files pin commit ids. No task: CEM-003 built it and tests
it ("the prompt and tasks cannot change after the first run").

**4. `plan` builds no layers; the spec is corrected, no task.** The spec said `plan` and `run` refuse
equal (`effect`) or different (`a-a`) layers. Building them means installing two refs per task,
running their installers as the host user (Decision 3), and takes minutes. `plan` is meant to be the
free, quick step before committing a record. `run` builds the layers and refuses before any
container starts, so nothing is spent on a wrong record either way. The scenarios now say `run`.

**5. The manifest follows the arm (task CEM-017).** Otherwise `nogg doctor` in the after arm
reports the changed skill as a locally modified installed file. That is a difference between the
arms outside the instruction set, and it names the skill under test. No reason against was found:
the manifest is written by the tooling ref's installer, and only its instruction-file entries change.

**6. Output that is not UTF-8 (task CEM-017).** `docker.py` (SPEC-n677's file, not edited here)
decodes docker output strictly. Hidden-check output with other bytes raises an error: the run
ends as `infra_error`, and in a regrade the error is not caught at all. The effect side decodes every
docker call it makes with the undecodable bytes replaced, as it already does for the repository
state and the diff. A check's PASSED/FAILED lines are ASCII, so replacing other bytes changes no
grade.

**7. Exit 126 and 137 (tasks CEM-016 and CEM-017).** 125 is docker's own failure. 126 (cannot run)
and 137 (killed) also happen inside a healthy container, for example a check killed for memory
because of the agent's code. Counting those as `infra_error` would drop the pair instead of failing
the run, and the drop can be uneven between the arms. So the rule is narrowed to what is certainly
docker: 125 always; 126 or 137 only when the container is no longer running afterwards. Otherwise the
run is graded as not passed, with the exit status in its reason. The report also shows the
`infra_error` count per arm and says when the two differ, so uneven exclusion stays visible either way.

**8. The UI area is all invented.** Recorded as a known limitation under Risks; no task.

**9. What the calibration checks (CEM-015 and task CEM-018).** Three things learned from the suite
reviews:

- Tasks that pass in every run of both arms have no room to show an improvement. The
  design-review issues list their ten rules, so that area may be one. The A/A report's per-task
  view names them, and CEM-015 records a discovery for planning naming every such task.
- Design-review runs that fail only `test_correct_code_is_not_flagged` (the decoy) suggest a fixture
  problem. If the decoy is flagged often in both arms, the area is not used for a verdict until its
  fixture is fixed.
- No suite task has run in a real container. The planning tasks install node and the OpenSpec CLI
  inside `python:3.13-slim`, and the recovery tasks build their state in setup. CEM-018 runs every
  suite task in real containers with a stub agent before any paid run: the reference passes and an
  agent that changes nothing fails, in both arms. It costs no money, so a broken environment is found
  for free.

**10. Text from a run is shown safely (task CEM-019, security assessment 2026-12-25).** `effect run`
prints text that the agent under test controls to the maintainer's terminal as it came: the model name
from the agent's own transcripts goes into the "model(s) ... have no price" refusal, is stored as the
line's reason and printed with the run line, and the last line of the container's error output is
taken the same way. An escape or operating-system command sequence in either would act on the
terminal, and a carriage return or newline would forge a line. One shared filter shows every C0 and
C1 control character, DEL and U+2028 and U+2029 as a backslash escape and leaves other text alone,
and every place of `run`, `report` and `plan` that prints such text or writes it into `report.md`
uses it. It acts at the point of output: `results.jsonl` keeps the value as it came, since JSON
escapes it, and the redactor still runs first on what is stored. Disjoint from CEM-016 to CEM-018
(it touches the printing code and the report's text, not the verdict or the layers); CEM-015 follows
it, so the first real runs print nothing the agent controls raw.

**For the owner, restated in CEM-014 and CEM-015.** 220 runs (A/A 120, bloated 40, damaged 60).
The tool's estimate is 0.49 to 1.60 USD per run at list price, about 222 USD in all, which
`plan` prints per record. The runs happen on the x86_64 PC with Docker (impact design Decision 22).
No paid run starts without the Product Owner's explicit yes and the ceiling they set.

## Risks / Trade-offs

- **Most single-skill pass effects will be invisible.** → Stated in every report through the
  smallest detectable effect; the instrument's strength is cost and gross harm (Decision 9).
- **Fixture tasks may not represent real work.** → Origins from real failures, outcome grading,
  neutral tasks; the impact benchmark (tier 3) remains the external check.
- **Known limitation: all four UI tasks are invented.** No closed UI failure Bead or pull request
  existed to rebuild (discovery on TASK-CEM-009), so guard 3 of Decision 15 (half of an area from
  real failures) is not met for `ui`. A UI result says less about real work than the other areas';
  the procedure page and a UI record's hypothesis should say so. A later Bead can replace one or two
  tasks when a real UI failure is closed.
- **Installing two refs could differ in more than instructions.** → Tooling from the `before` ref
  for both arms, digests in every line, refusal on equal or unexpected layers (Decision 3).
- **Credentials in containers.** → Environment variable only, `0600`, redacted, no login file
  (Decision 5); CEM-003 carries the `[security]` tag.
- **The PR check slows instruction changes.** → `not measured: <reason>` is always available and
  visible; the reviewer judges the reason.
- **A shipped script gains a call.** → It calls the new check only when the file exists, and the
  file is not shipped (Decision 12).
- **Cost.** → Estimate first, a hard ceiling, resume and regrade, stub paths (Decision 8).

## Migration Plan

Nothing to migrate. `bench/effect/` and `scripts/check-change-effect` are new. After CEM-006 merges,
every pull request that changes an instruction file needs a `Change-Effect:` trailer; the procedure
page announces it. Removing the change means deleting both and the one call in
`scripts/check-test-integrity`.

## Open Questions

Only Product Owner decisions; every technical point is decided above.

1. **Budget.** The hard ceiling for the calibration runs of CEM-015 (220 runs; the tool's own
   estimate from the task estimates is about 222 USD at list price, or rate-limit hours on the
   subscription token; Decision 18), and
   the default ceiling the procedure page recommends for one tier-2 run.
2. **The owner's credential step** (CEM-014): run `claude setup-token` and put
   `CLAUDE_CODE_OAUTH_TOKEN` into the run host's environment, never into a file in the repository.
3. **Codex as a second agent.** Codex runs need an API key variable and therefore API money. The
   default is Claude Code only; say whether tier-2 runs should also run on Codex, given that most
   Leads now run on Codex and Pi.
4. **The model for tier 2.** The default is the model the role runs in production (Claude Opus 5.5,
   effort high). A cheaper model would cut cost but measure a different agent; say if tier 1 may use
   one.
