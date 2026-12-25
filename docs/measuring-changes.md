# Measuring a change to Nogging

This page is for maintainers who change an instruction file (a skill, the agents block, a role file,
a command, a launch prompt) and want to know whether the change gives better results or only costs
more tokens. It covers four tiers of checking, the commands of `nogg-bench effect`, the
`Change-Effect:` trailer and when "not measured" is the honest answer.

The tool lives in [`bench/`](https://github.com/JoMe92/nogging/blob/develop/bench/README.md). It compares two instruction sets, everything else
equal, on a fixed suite of tasks, and prints one verdict. It does not compare Nogging with a plain
agent; that is the impact benchmark (tier 3).

## Read this first: what the numbers are worth

- **No calibration exists yet.** `bench/effect/calibration.yaml` comes with a later task
  (TASK-CEM-015). Until then the spread of token counts, and so every "smallest detectable effect",
  is an assumption. `plan` says "instrument not yet calibrated"; believe it.
- **With few pairs, "no difference shown" is weak.** It does not mean there is no difference. Read
  the smallest detectable effect that `plan` and `report` print before you read the verdict: if it
  is larger than any change you care about, the run could not have seen it.
- **Passing is `same` only with enough pairs that agree.** Passing counts as `same` only when two
  90 percent intervals of the after-minus-before difference both lie within the margin: the
  bootstrap interval, and a score interval for paired results (Tango). When every primary pair
  agrees (both arms pass, or both fail), the bootstrap interval has no width, but the score interval
  does: about ±25 points at 8 pairs and ±12 at 20. With the default 15-point margin, passing can be
  `same` from 16 primary pairs on. **With 20 primary pairs, passing is `same` only when every pair
  agrees**: one pair that differs already gives −7.5 to +19.6 points. At 48 pairs, nine pairs
  differing each way (nine where only after passed, nine where only before passed) still fit, but
  four that all differ in one direction do not.
- **The verdict holds for the suite's tasks only.** The report says "on these N tasks"; it is not a
  claim about all software work.

## The four tiers

| Tier | What | When | Cost |
| --- | --- | --- | --- |
| 0, static budget | `scripts/instruction-budget.test.sh` | every instruction change | none |
| 1, quick check | the affected area's tasks, 2 repetitions, `tier: 1` in the record | while you work | small; a smoke signal for cost, never a reason to merge a pass claim |
| 2, full effect run | the area's four tasks plus the six neutral ones at 5 repetitions for one skill; all 30 tasks at 3 repetitions for a change to the agents block or to several skills | before merging a real skill or instruction change | real money or usage limit: 10 tasks x 5 repetitions x 2 arms = 100 runs for one skill; 30 x 3 x 2 = 180 runs for the agents block or several skills |
| 3, impact benchmark | Nogging against a plain agent, per its [preregistration](https://github.com/JoMe92/nogging/blob/develop/bench/PREREGISTRATION.md) | per its own plan | per its own plan |

## What an effect run costs, and the rules that follow

An effect run starts a real agent in containers. It costs money or usage limit.

- A **ceiling** is required: `budget.ceiling_usd` in the record. `plan` and `run` print the
  estimate at list price and refuse an estimate above the ceiling. The Product Owner's ceiling for a
  tier 2 run is *to be set*; until then pick a ceiling you can justify and say so in the pull request.
- **A started agent counts, even when the run is cut off.** The recorded cost includes every started
  agent once; before each run the tool adds the next run's estimate and stops at the ceiling
  ("ceiling reached after n of N pairs", exit status 3). The report then says
  "inconclusive (incomplete)".
- **One run per record at a time.** A second `run` of the same record is refused at once.
- **CI never starts an effect run.** Only a maintainer does, by hand.
- **The credential is named by environment variable only.** The record holds
  `agent.credentials.env: <VARIABLE NAME>`; the owner sets the variable in the shell that starts the
  run. Never write its value into a file of a repository, a record, a prompt or a command line, and
  never paste it into a pull request. A credential directory is refused.
- **What the saved run files may contain.** Each run saves its diff, the agent's output and its
  transcripts under `bench/effect/changes/<record>/runs/`. Redaction covers the plain credential
  value, not encoded copies of it, so treat these files as sensitive. `runs/` is ignored by git
  (`bench/effect/.gitignore`); keep it that way and never force-add it. Only `record.yaml`, the
  prompt, `results.jsonl`, `report.md` and `verdict.json` are evidence.

## Write a record

A record is a directory `bench/effect/changes/<record>/` with `record.yaml` and the prompt it names.
Copy `bench/effect/changes/example-stub/` and edit it. The parts that matter:

- `kind: effect` compares two different instruction sets. `a-a` (same set on both sides) checks the
  tool's false alarms; `sensitivity` is for checking that a known change shows up.
- `before` and `after` name a `ref` and `commit`, optionally `without_skills` (skills left out of that
  side) or a `patch`. An `effect` record whose two sides are the same set is refused, and so is an
  `a-a` record whose sides differ.
- `hypothesis` and `metric` say in a sentence what you expect.
- `agent` pins the CLI, its version, the model and the effort, the timebox, the disabled web tools
  and the credential variable.
- `tasks.primary` and `tasks.overhead` name tasks under `bench/effect/tasks/`; `repetitions`,
  `margins` (`passed_points`, `cost_ratio`), `alpha`, `seed`, `tier` and `exercised_skills` follow.
- `budget.ceiling_usd` is required.

The record, its prompt and its patches must be **committed as they are** before `plan` (without
`--draft`) or `run` accepts them. Editing the record after its runs makes `report` refuse.

## Plan, run, report

All commands run from the repository root as `uv run --project bench nogg-bench effect <command>`;
`--change` takes the record name or its path. Read `--help` of each for the full flag list.

```text
effect plan   --change <record> [--draft]
effect run    --change <record> [--agent-stub <executable>] [--regrade] [--retry-infra]
effect report --change <record>
effect simulate [--change <record>] [--draws N] [--seed N]
```

- **`plan`** writes nothing and starts nothing. It prints the schedule, the estimate against the
  ceiling, and the smallest detectable effects (passing in points, cost in percent). `--draft`
  plans a record that is not committed yet. Read the smallest detectable effects first.
- **`run`** builds the two instruction layers, runs each scheduled pair in fresh containers, grades
  the outcome after the agent, and appends one result line per run to `results.jsonl`. Runs already
  recorded are skipped, so a stopped run resumes. `--regrade` grades again, without any agent, the
  runs whose agent finished but whose grading failed; `--retry-infra` runs `infra_error` runs again.
  Exit status: 0 done, 1 an `infra_error` run, 2 refused (nothing started), 3 stopped at the ceiling.
- **`report`** pairs the runs per task and repetition and writes `report.md` and `verdict.json`:
  every metric per arm, exact tests, bootstrap intervals, the smallest detectable effects and one
  verdict. It refuses if the record was edited after its runs, or if result lines disagree about
  the record or the inputs.
- **`simulate`** starts no agent and writes nothing. It draws synthetic pairs of known effects and
  prints how often the verdict raises a false alarm and how often it finds a real effect. Pass
  `--change` to use a planned record's shape. It exits 1 if a rate misses its bound.

Commit the record before the run, then commit `results.jsonl`, `report.md` and `verdict.json` after
the report so a reviewer can see them.

## The verdicts

| Verdict | Means |
| --- | --- |
| not exercised | none of the skills you changed loaded in any run of the arm that has the skill (the after arm, unless the after arm removes the skill or lacks it); the run says nothing about the change |
| inconclusive (incomplete) | too few complete pairs, or the ceiling stopped the run |
| worse | the after arm passed significantly fewer primary runs |
| better | the after arm passed significantly more primary runs |
| same result for less | passing was `same` (see below) and cost fell |
| only more expensive | cost rose and passing stayed the same, or no gain was shown |
| no difference shown within the margin | passing was `same` (both of its intervals within the margin) and cost stayed within its margin |
| inconclusive | none of the above; the run could not tell |

"Within the margin" and "no difference shown" are weak with few pairs: see the smallest detectable
effect. Passing is `same` only when its bootstrap interval and its score interval both lie within
the margin, so a run with fewer than 16 primary pairs (at the default 15-point margin) never shows
"no difference" for passing, and with 20 primary pairs only when every pair agrees. The report
prints both intervals. Its runs section counts infrastructure errors per arm and says when the arms
lost different numbers of runs: such pairs are left out, so uneven losses can bias the comparison.
A stub run is labelled "stub run, not evidence" and cannot be cited.

## Worked example: a skill change, without cost

This walks the whole path with the committed `example-stub` record and `bench/effect/stub-agent`, an
executable stand-in for the agent CLI. It answers `--version`, writes one transcript with fixed
usage and changes one trivial file. It fixes nothing, uses no network, reads no credential and never
prints its environment, so every graded run fails and the verdict is only "not exercised". The
example shows the path, not a result. It needs Docker, `uv` and a clone of the repository (use a
scratch clone, since it commits). Run every command from the repository root. The example record
names one commit of `develop` on both sides (`before` leaves out `nogging-debugging`), so it needs
no edit; for your own change, point `after` at the commit you want to measure.

```bash
# 1. Copy the example under a new name, and edit it for your skill, tasks and ceiling.
cp -r bench/effect/changes/example-stub bench/effect/changes/my-skill-check

# 2. Look at the plan before committing anything.
uv run --project bench nogg-bench effect plan --change my-skill-check --draft

# 3. Commit the record, then plan again for real.
git add bench && git commit -m "bench: my-skill-check record"
uv run --project bench nogg-bench effect plan --change my-skill-check

# 4. Run with the stand-in agent. `run` still wants the variable set: give it a throwaway,
#    non-secret word. The stand-in ignores it.
export CLAUDE_CODE_OAUTH_TOKEN=not-a-real-credential
uv run --project bench nogg-bench effect run --change my-skill-check --agent-stub ./bench/effect/stub-agent

# 5. Report.
uv run --project bench nogg-bench effect report --change my-skill-check
```

What `plan` prints (shortened):

```text
effect plan: my-skill-check (effect, tier 1)
schedule: 2 pairs, 4 runs, seed 20261225
estimate: USD 3.20 of ceiling USD 25.00 (13 percent), at list price for 4 runs
smallest detectable effects at 80 percent power, alpha 0.025 each (spread 0.35 ... default):
  passing: 154 points on 2 primary pairs (worst case); above 100, so no passing effect can be seen
  cost:    194 percent on 2 pairs
instrument not yet calibrated
```

What `run` prints (shortened):

```text
effect run: my-skill-check: estimate USD 3.20 of ceiling USD 25.00 for 4 runs at list price
effect run: my-skill-check-p0-after: completed, passed=false, USD 0.0105
  ... three more lines, one per run ...
effect run: 2 of 2 pairs complete
```

What `report` prints (shortened):

```text
verdict: not exercised
stub run, not evidence: None of the exercised skills (nogging-debugging) loaded in any after run,
so this run says nothing about the change on these 1 task.
instrument not yet calibrated
```

The stand-in never loads the skill, hence "not exercised". The `smallest detectable effects` lines
show why two pairs can say nothing: no passing effect can be seen at all.

**A stub run belongs in a record of its own.** The tool refuses a record that holds both stub and
real runs. For the real run, copy the record under a new name (`cp -r` again, a fresh directory
without `results.jsonl`), set your ceiling, remove `--agent-stub`, and have the owner export the
credential variable the record names in the shell that starts the run. Then commit `results.jsonl`,
`report.md` and `verdict.json` of the real record.

## The `Change-Effect:` trailer

A pull request that changes a watched instruction file (the list is
`bench/effect/watched-paths.txt`) fails CI unless some commit in it carries one of two trailers:

```text
Change-Effect: <record>
Change-Effect: not measured: <reason>
```

- `<record>` is the name of a committed, non-stub record of kind `effect` whose `verdict.json`
  exists and whose after commit has the content the pull request has for every watched file it
  changes. The check prints the verdict and never fails because the verdict is "worse"; a person
  reviews the verdict.
- `not measured: <reason>` needs a non-empty reason.

The trailer goes in the commit message body after a blank line, like `Co-Authored-By`. The check is
`scripts/check-change-effect <base>`.

## When "not measured" is honest

- A typo or wording fix with no change in meaning.
- A path rename or a move that changes no instruction.
- A change already covered by a committed result whose after commit has the same content.

It is not honest for a change to what an agent is told to do ("it is only a small rule"), nor
because a run is expensive. If you cannot afford tier 2, say so in the reason and run tier 1.

## See also

- [bench README](https://github.com/JoMe92/nogging/blob/develop/bench/README.md), "Effect runs"
- [Testing policy](testing-policy.md)
