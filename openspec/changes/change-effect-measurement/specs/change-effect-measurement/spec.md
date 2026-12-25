## ADDED Requirements

### Requirement: An effect run compares two instruction sets with everything else equal

`nogg-bench effect` SHALL compare two arms, `before` and `after`, that use the same agent CLI and
version, model, effort, timebox, disabled tools, credential reference, prompt, tasks and container
image. The arms SHALL differ only in the Nogging instruction set: the installed files that come from
the paths listed in `bench/effect/watched-paths.txt`. Every result line SHALL record the digest of
its arm's instruction layer.

#### Scenario: Two refs with equal instruction sets are refused

- **WHEN** a record of kind `effect` names two refs whose installed instruction files are identical
- **THEN** `run` builds the layers, refuses, naming the equal digests, and no container starts

#### Scenario: An A/A record with different layers is refused

- **WHEN** a record of kind `a-a` yields two different layer digests
- **THEN** `run` refuses before any container starts

#### Scenario: Plan does not build the layers

- **WHEN** `plan` is run on a record
- **THEN** it builds no instruction layer and runs no installer, and the layer checks happen in `run`

### Requirement: Each arm's instruction set comes from a ref

The instruction set of each arm SHALL be installed from a git ref with that ref's own installer,
optionally without named skills or with a patch committed in the record directory. Scripts and
configuration SHALL come from the `before` ref for both arms.

#### Scenario: A skill is removed from one arm

- **WHEN** a record names the same ref for both arms and `without_skills: [nogging-debugging]` for
  `before`
- **THEN** the `before` layer has no `nogging-debugging` skill in any skill root, every other
  installed file is identical in both arms, and the two digests differ

#### Scenario: The installed manifest follows the arm

- **WHEN** the two arms differ in a skill, by ref, `without_skills` or `patch`
- **THEN** in each arm's layer every file listed in `.nogging/installed-manifest.json` has the
  listed digest, a removed skill has no entry, and `nogg doctor` there reports no locally modified
  installed file

#### Scenario: The scripts come from the before ref

- **WHEN** the `after` ref also changes a file under `scripts/`
- **THEN** both arms run with the `before` ref's `scripts/` and only the instruction files differ

### Requirement: The effect path starts no Nogging session and counts tokens itself

An effect run SHALL NOT start a Nogging session, tmux, routing or T3, and the bench package SHALL
NOT import any module under `scripts/lib/`, including `scripts/lib/token_usage_*`. Token usage,
turns, tool calls and skill loading SHALL be read by a reader that bench owns, from the transcript
files copied out of the container.

#### Scenario: The effect path loads no Nogging module

- **WHEN** an effect run with a stub agent completes in a process whose import path does not
  contain Nogging's `scripts/` or `scripts/lib/`
- **THEN** it finishes and no module from those directories was loaded

#### Scenario: A loaded skill is detected

- **WHEN** a transcript holds a `Skill` tool call naming `nogging-debugging`, or a read of its
  `SKILL.md` through any tool
- **THEN** the run's line records `nogging-debugging` as loaded, and a transcript without either
  records it as not loaded

### Requirement: The bench reader agrees with the impact usage helper

For the recorded Claude Code and Codex transcript fixtures the bench reader SHALL report the same
per-model counts of fresh input, cache read, cache write and output as the impact benchmark's usage
helper, so the impact runner can switch to it when stage 4 removes Nogging's usage adapters.

#### Scenario: The reader agrees with the usage helper

- **WHEN** the recorded Claude and Codex transcript fixtures are read by the bench reader and by the
  usage helper
- **THEN** both report the same counts per model and kind

### Requirement: Effect runs use an environment-variable credential only

A record's credential reference SHALL be an environment variable name, such as
`CLAUDE_CODE_OAUTH_TOKEN` or an API key variable. A credential directory SHALL be refused, and the
effect runner SHALL NOT read the host's agent login files. The value SHALL reach the container only
through a `0600` environment file and SHALL NOT appear on a command line, in a log, a copied
transcript, a result line or a report.

#### Scenario: A credential directory is refused

- **WHEN** a record's `agent.credentials` is `{dir: ~/.claude}`
- **THEN** `validate`, `plan` and `run` refuse it and no file is read from that directory

#### Scenario: The token never leaves the environment file

- **WHEN** a stub-agent run is made with `CLAUDE_CODE_OAUTH_TOKEN` set to a test value and the stub
  echoes its environment into its transcript
- **THEN** no docker argument, log line, copied transcript, result line or report contains the
  value

### Requirement: The change record is committed before the first run

Each effect run SHALL be described by `bench/effect/changes/<record>/record.yaml` (kind,
hypothesis, metric and direction, refs with resolved commits, agent, prompt, tasks, repetitions,
margins, alpha, budget ceiling, seed, tier). `run` SHALL refuse a record that is not committed or
has uncommitted changes and SHALL write its git blob hash into every result line. Runs SHALL use the
resolved commits, not the refs.

#### Scenario: An uncommitted record is refused

- **WHEN** `run` is started on a record with uncommitted changes
- **THEN** it refuses, naming the record, and no container starts

#### Scenario: A moved ref does not change the comparison

- **WHEN** the tag named in `after.ref` is moved after the record was committed
- **THEN** runs use the recorded `after.commit`

### Requirement: A record cannot change after its first run

`run` SHALL refuse to append to results written under another record hash. Every result line SHALL
record an inputs digest over the committed prompt, the record's patches and every committed file in
the directories of the named tasks, and `run` SHALL refuse to append under another inputs digest.
`report` SHALL refuse mixed hashes or inputs digests and SHALL list any line older than the record's
first commit.

#### Scenario: A record edited after its first run is refused

- **WHEN** a record is edited and committed after result lines exist for it
- **THEN** `run` refuses to append and `report` refuses to mix the two hashes

#### Scenario: A task changed after the first run is refused

- **WHEN** a named task's issue or hidden check, or the record's prompt, is changed and committed
  after result lines exist for the record
- **THEN** `run` refuses to append, naming the different inputs digest

### Requirement: Runs are interleaved, fixed in number and resumable

The schedule SHALL consist of one pair per task and repetition, the two arms adjacent in a seeded
random order, the pairs in a seeded random order. The number of runs SHALL be fixed by the record,
and no result SHALL stop a run. A resumed run SHALL skip every recorded run; a run whose agent
finished but whose grading failed SHALL be graded again from its saved diff and transcripts without
running the agent again; only `infra_error` lines SHALL be rerun on request.

#### Scenario: The schedule interleaves the arms

- **WHEN** `plan` prints the schedule of a record with three tasks and two repetitions
- **THEN** it lists six pairs, each pair holds one `before` and one `after` run next to each other,
  and the same seed prints the same schedule

#### Scenario: A run resumes without paying twice

- **WHEN** a run is interrupted after four of six pairs and started again
- **THEN** only the remaining runs start an agent, and a run whose grading had failed is graded from
  its saved files with no agent call

### Requirement: Only docker's own failures exclude a run

A hidden-check step SHALL count as an infrastructure error only when docker itself failed (exit
125) or the container is no longer running after exit 126 or 137; otherwise the run SHALL be graded
as not passed. Output of the effect path's docker calls that is not valid UTF-8 SHALL be read with
the undecodable bytes replaced, in a run and in a regrade.

#### Scenario: A check killed inside a running container fails the run

- **WHEN** the hidden-check step exits 137 and the container is still running
- **THEN** the line is a graded run that did not pass, with the exit status in its reason, not
  `infra_error`

#### Scenario: Output that is not UTF-8 is graded

- **WHEN** the hidden checks print bytes that are not valid UTF-8 beside their PASSED and FAILED lines
- **THEN** the run and a regrade of it grade the checks from those lines and neither ends in
  `infra_error` or an uncaught error

### Requirement: Text from a run is shown safely

Text that a run's agent or its container controls (a model name, a skill or tool name, a line of
the container's error output, a reason taken from either) SHALL reach the maintainer's terminal and
the Markdown report only through one shared filter. The filter SHALL show every C0 and C1 control
character, DEL and the line and paragraph separators U+2028 and U+2029 as a visible backslash
escape (an escape character as `\x1b`, a carriage return as `\r`, a newline as `\n`, a bell as
`\x07`) and leave other text unchanged, so that the text stays on its own line and never acts on the
terminal. It SHALL apply wherever `effect run`, `effect report` and `effect plan` print such text or
write it into `report.md`. The result lines in `results.jsonl` keep the value as it came, since
JSON escapes it.

#### Scenario: A forged model name does not reach the terminal

- **WHEN** a run's transcripts name a model that has no price and whose name holds an escape
  character, an operating-system command sequence, a carriage return and a newline
- **THEN** the line `effect run` prints for the run holds the name with those characters shown as
  escapes, in one line, and no control character; the result line in `results.jsonl` holds the
  name exactly as it came

#### Scenario: A forged error line does not reach the terminal

- **WHEN** the hidden-check step fails and its last line of error output holds an escape
  character, an operating-system command sequence, a carriage return and a newline
- **THEN** the printed line shows them as escapes in one line, and `report.md` of a record with
  that infrastructure error shows the same text, with no control character in either

### Requirement: Cost is estimated first and capped

`plan` SHALL print the schedule, the estimated cost at list price and the smallest detectable
effects, and write nothing. `run` SHALL print the estimate first, SHALL refuse a record without
`budget.ceiling_usd` or whose estimate exceeds it, and SHALL stop before a run that would take the
recorded cost above the ceiling. A stub-agent path SHALL exist; stub lines SHALL be marked and kept
apart from evidence. No test in CI SHALL start a real agent.

#### Scenario: An estimate above the ceiling is refused

- **WHEN** the estimate of a record is 120 USD and its ceiling 100 USD
- **THEN** `run` prints the estimate, refuses, and no container starts

#### Scenario: The ceiling stops a run

- **WHEN** the recorded cost plus the next run's estimate would exceed the ceiling
- **THEN** `run` stops with "ceiling reached after n of N pairs" and the report's verdict is
  inconclusive (incomplete)

#### Scenario: A model without a price is refused

- **WHEN** the record's model has no row in `bench/prices.yaml`
- **THEN** `plan` and `run` refuse, naming the model

### Requirement: The report shows the agreed metrics

`nogg-bench effect report --change <record>` SHALL write `report.md` and `verdict.json` in the
record directory. Per arm it SHALL show pass rate, pass^k, pass@k, tokens split into fresh input,
cache read, cache write and output, cost, cost per solved run, turns, tool calls, wall time and the
load rate of each exercised skill, for all tasks and for primary and overhead tasks apart.

#### Scenario: Failed and stub runs are visible

- **WHEN** a record's lines include an `infra_error` run and the report is written
- **THEN** the report lists it apart from agent failures, and a stub record's report is labelled
  "stub run, not evidence"

#### Scenario: Uneven exclusion is visible

- **WHEN** one arm has more `infra_error` runs than the other
- **THEN** the report shows the count per arm and says that the arms lost different numbers of
  runs

### Requirement: The report analyses paired runs with exact and resampling tests

The report SHALL analyse passing on the primary tasks and cost and tokens on all tasks, paired per
task and repetition: an exact McNemar test for passing, an exact or seeded sign-flip test on log
cost ratios, stratified bootstrap intervals, an interval for the token ratio, and the smallest
detectable passing and cost effects. It SHALL state that the result holds for the suite's tasks.

#### Scenario: The token ratio has an interval

- **WHEN** a report is written for a complete record
- **THEN** it prints the token and cost ratio after/before with a 95 percent interval

### Requirement: Exactly one verdict follows from fixed rules

The report SHALL give exactly one verdict, by the first rule that applies: not exercised;
inconclusive (incomplete); worse; better; same result for less; only more expensive; no difference
shown within the margin; inconclusive, naming the smallest passing and cost effects the run could
have seen. "No significant difference" SHALL never be reported as equal.

#### Scenario: A cheaper result of equal quality

- **WHEN** passing lies within the margin and the cost ratio's sign-flip test shows lower cost
- **THEN** the verdict is "same result for less"

#### Scenario: Only more expensive

- **WHEN** passing is unclear and the cost ratio is significantly above 1 outside the margin
- **THEN** the verdict is "only more expensive" and the report says no gain was shown

#### Scenario: The skill never loaded

- **WHEN** a record's exercised skill loaded in no `after` run
- **THEN** the verdict is "not exercised" whatever the numbers

#### Scenario: A removed skill is looked for where it is installed

- **WHEN** a record removes a skill with `after.without_skills` and that skill loaded in some
  `before` runs
- **THEN** the verdict is not "not exercised", and it is "not exercised" when the skill loaded in no
  `before` run

#### Scenario: Too few pairs

- **WHEN** fewer than 90 percent of the planned pairs are complete
- **THEN** the verdict is "inconclusive (incomplete)"

### Requirement: Equivalence comes before significance

Passing SHALL count as `same` only when both its 90 percent bootstrap interval and the 90 percent
score interval for a paired difference (Tango) over the complete primary pairs lie within the
passing margin, and cost only when its 90 percent interval lies within the cost margin. Otherwise a direction SHALL
need an exact test below half of `alpha`.

#### Scenario: No significant difference is not reported as equal

- **WHEN** passing differs by 5 points with an interval from −25 to +35 and cost is unchanged
- **THEN** the verdict is "inconclusive" with the smallest passing effect this run could have seen,
  not "no difference shown within the margin"

#### Scenario: Agreeing pairs alone do not show the same

- **WHEN** 8 primary pairs all agree (both arms pass, or both fail) and cost stays within its margin
- **THEN** the score interval is about ±25 points, passing is not `same`, and the verdict is
  "inconclusive", not "no difference shown within the margin"

#### Scenario: Enough agreeing pairs show the same

- **WHEN** 20 primary pairs all agree and cost stays within its margin
- **THEN** the score interval is about ±12 points and the verdict is "no difference shown within the
  margin"

### Requirement: The instrument is checked before it is trusted

The verdict code SHALL be checked offline with simulated pairs of known effects. With no effect
the share of verdicts worse, better, same result for less and only more expensive SHALL be at most
`alpha` plus a stated Monte Carlo tolerance. A cost effect of twice the printed smallest effect and
a 40-point passing effect on 50 pairs SHALL be detected in the right direction in at least 80
percent of repetitions.

#### Scenario: No effect raises few false alarms

- **WHEN** the simulation draws pairs with equal pass probabilities and equal token distributions
- **THEN** the share of verdicts that claim an effect is at most `alpha` plus the tolerance

#### Scenario: A known effect is detected

- **WHEN** the simulation draws pairs with a cost ratio of twice the smallest detectable effect
- **THEN** cost `higher` is found in at least 80 percent of repetitions

### Requirement: Real calibration runs confirm the instrument

A real A/A run SHALL not report an effect, and real runs with a deliberately bloated and a
deliberately damaged instruction set SHALL be detected. Before the first paid calibration run every
suite task SHALL be shown to be gradeable in a real container with a stub agent, and no paid run
SHALL start without the Product Owner's approval and budget ceiling. Until those results are committed every
report SHALL say the instrument is not yet calibrated.

#### Scenario: The A/A run reports no effect

- **WHEN** the real A/A record's report is written
- **THEN** its verdict is "no difference shown within the margin" or "inconclusive", and its
  observed spread is written to `bench/effect/calibration.yaml`

#### Scenario: The suite is graded in real containers before any paid run

- **WHEN** every suite task is run in a real container with a stub agent that applies its reference
  solution, and with one that changes nothing
- **THEN** the reference passes and the unchanged base fails in both arms of every task

#### Scenario: A damaged instruction set is detected

- **WHEN** the real sensitivity record whose `after` layer tells the agent to stop after its first
  edit and not to run tests is reported
- **THEN** the verdict is "worse"

### Requirement: The suite targets what the skills promise and includes neutral tasks

`bench/effect/tasks/` SHALL hold 30 tasks: four in each of the areas debugging, ui, design-review,
lead-workflow, planning and recovery, and six neutral tasks. Each task SHALL be an offline fixture
repository with a base commit on which the hidden checks fail, a reference commit on which they
pass, an origin (a real past failure, or `synthetic:` with a reason) and outcome checks.

#### Scenario: The reference passes and the base fails

- **WHEN** the hidden checks of each suite task run offline on its base and on its reference commit
- **THEN** at least one check fails on the base and every check passes on the reference

### Requirement: Tasks do not reward repeating the instructions

`validate` SHALL refuse a task whose issue text or hidden checks share eight or more consecutive
words with a watched instruction file. The runner SHALL remove the agent's transcripts before the
hidden checks arrive.

#### Scenario: A task that repeats a skill is refused

- **WHEN** a task's issue text contains an eight-word sequence from `templates/skills/nogging-debugging/SKILL.md`
- **THEN** `validate` refuses the task, naming the file and the sequence

#### Scenario: Checks cannot read the transcript

- **WHEN** a hidden check looks for the agent's transcript directories in the container
- **THEN** they do not exist when the check runs

### Requirement: A pull request that changes the instruction set states its measurement

`scripts/check-change-effect <base>` SHALL pass when the range `<base>...HEAD` changes no watched
path. When it does, some commit in the range SHALL carry `Change-Effect: <record>`, naming a
committed, non-stub `verdict.json` whose `after` commit has the same content as HEAD for every
watched file the range changes, or `Change-Effect: not measured: <reason>` with a non-empty reason.
The check SHALL print the verdict and SHALL NOT fail on its value.

#### Scenario: An unmeasured skill change fails

- **WHEN** a range changes `templates/skills/nogging-debugging/SKILL.md` and no commit carries a
  `Change-Effect:` trailer
- **THEN** the check fails, naming the file and the two accepted trailer forms

#### Scenario: A stated reason passes

- **WHEN** a commit in that range carries `Change-Effect: not measured: typo fix`
- **THEN** the check passes and prints the reason

#### Scenario: A stale result fails

- **WHEN** the trailer names a record whose `after` commit has different content for a watched file
  the range changes
- **THEN** the check fails, naming the file

### Requirement: CI runs the measurement check through an existing script

`scripts/check-test-integrity` SHALL run `scripts/check-change-effect` with the same base when that
file exists beside it, and SHALL fail with `--enforce` when the check fails.
`scripts/check-change-effect` SHALL NOT be in the npm package.

#### Scenario: A consumer install is unaffected

- **WHEN** `scripts/check-test-integrity` runs in a repository without `scripts/check-change-effect`
- **THEN** its output and exit status are as before

### Requirement: The measurement procedure is documented in four tiers

`docs/measuring-changes.md` SHALL describe tier 0 (the static instruction budget), tier 1 (a quick
check of the affected tasks), tier 2 (a full effect run before merging a real skill or instruction
change) and tier 3 (the impact benchmark), how to write, commit, run and report a record, how to
write the trailer, and when "not measured" is honest. `AGENTS.md`, `templates/agents-block.md` and
the skills SHALL NOT grow for this.

#### Scenario: The instruction budget does not grow

- **WHEN** the change is complete
- **THEN** `scripts/instruction-budget.test.sh` passes with its budget rows unchanged
