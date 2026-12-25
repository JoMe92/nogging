# Measuring a change to Nogging

This page is for maintainers who change an instruction file (a skill, the agents block, a role file,
a command, a launch prompt) and want to know whether the change gives better results or only costs
more tokens. It covers four tiers of checking, the commands of `nogg-bench effect`, the
`Change-Effect:` trailer and when "not measured" is the honest answer.

The tool lives in [`bench/`](../bench/README.md). It compares two instruction sets, everything else
equal, on a fixed suite of tasks, and prints one verdict. It does not compare Nogging with a plain
agent; that is the impact benchmark (tier 3).

## Read this first: what the numbers are worth

- **No calibration exists yet.** `bench/effect/calibration.yaml` comes with a later task
  (TASK-CEM-015). Until then the spread of token counts, and so every "smallest detectable effect",
  is an assumption. `plan` says "instrument not yet calibrated"; believe it.
- **With few pairs, "no difference shown" is weak.** It does not mean there is no difference. Read
  the smallest detectable effect that `plan` and `report` print before you read the verdict: if it
  is larger than any change you care about, the run could not have seen it. A rule change for very
  small samples is planned, so this page quotes no exact bounds.
- **The verdict holds for the suite's tasks only.** The report says "on these N tasks"; it is not a
  claim about all software work.

## The four tiers

| Tier | What | When | Cost |
| --- | --- | --- | --- |
| 0, static budget | `scripts/instruction-budget.test.sh` | every instruction change | none |
| 1, quick check | the affected area's tasks, 2 repetitions, `tier: 1` in the record | while you work | small; a smoke signal for cost, never a reason to merge a pass claim |
| 2, full effect run | the area's four tasks plus the six neutral ones at 5 repetitions for one skill; all 30 tasks at 3 repetitions for a change to the agents block or to several skills | before merging a real skill or instruction change | real money or usage limit |
| 3, impact benchmark | Nogging against a plain agent, per its [preregistration](../bench/PREREGISTRATION.md) | per its own plan | per its own plan |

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
| not exercised | none of the skills you changed loaded in any after run; the run says nothing about the change |
| inconclusive (incomplete) | too few complete pairs, or the ceiling stopped the run |
| worse | the after arm passed significantly fewer primary runs |
| better | the after arm passed significantly more primary runs |
| same result for less | passing stayed within its margin and cost fell |
| only more expensive | cost rose and passing stayed the same, or no gain was shown |
| no difference shown within the margin | passing and cost both stayed within their margins |
| inconclusive | none of the above; the run could not tell |

"Within the margin" and "no difference shown" are weak with few pairs: see the smallest detectable
effect. A stub run is labelled "stub run, not evidence" and cannot be cited.

## Worked example: a skill change, without cost

This tries the whole path with the committed `example-stub` record and a stand-in agent, so nothing
is spent. It needs Docker and a stub agent: an executable that does what the agent CLI would do and
prints plausible usage output (the test fixture `STUB_AGENT` in `bench/tests/effect_fixtures.py` is
one). Stub runs are marked `stub: true` and the report calls them "not evidence".

```bash
# 1. Copy the example and edit it to name your skill, your tasks and your ceiling.
cp -r bench/effect/changes/example-stub bench/effect/changes/my-skill-check
$EDITOR bench/effect/changes/my-skill-check/record.yaml

# 2. Look at the plan before committing anything.
uv run --project bench nogg-bench effect plan --change my-skill-check --draft

# 3. Commit the record, then plan again for real.
git add bench/effect/changes/my-skill-check && git commit -m "bench: my-skill-check record [SPEC-xxxxx]"
uv run --project bench nogg-bench effect plan --change my-skill-check

# 4. Run with the stand-in agent. `run` still wants the variable set, so give it a throwaway
#    non-secret word; the stand-in agent ignores it.
export CLAUDE_CODE_OAUTH_TOKEN=not-a-real-credential
uv run --project bench nogg-bench effect run --change my-skill-check --agent-stub ./my-stub-agent

# 5. Report. A stub run is labelled "stub run, not evidence".
uv run --project bench nogg-bench effect report --change my-skill-check
```

For a real run, remove `--agent-stub`, keep `stub` runs out of the record, and have the owner export
the credential variable the record names in the shell that starts the run. Then commit
`results.jsonl`, `report.md` and `verdict.json`.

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

- [bench README](../bench/README.md), "Effect runs"
- [Testing policy](testing-policy.md)
