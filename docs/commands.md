# Command reference

This page lists every `scripts/nogg` subcommand for operators, Lead Agents and
the Planning Agent: what it is for, the forms you will use most, which role
runs it, and where to read more. It follows `scripts/nogg --help`, one section
per top-level subcommand. Run `./scripts/nogg <command> --help` for the full
option list of any entry.

The guides stay the place to learn a workflow. The command tables in
[Running work in sessions](running-work-in-sessions.md#quick-reference) and the
[Operating model](operating-model.md#commands) are shorter and link here.

## t3

Run `./scripts/nogg t3 setup` in a linked worktree before adopting it.
It verifies the Git identity against any supplied T3 paths, reads one Bead at most
with auto-start disabled and reports missing hooks. A wrong checkout or failed
tracker read exits 1. It prints the planner and Lead adoption commands.
See [Nogging with T3](using-with-t3.md).

## credential-helper

**Purpose.** Git credential helper that mints a short-lived GitHub App token in
memory for one agent identity, so no token is stored or put on a command line.

**Common forms.**

```bash
./scripts/nogg credential-helper <slug> get
```

**Used by.** Git itself, after an operator configures an agent identity. Agents
do not call it by hand.

**Read more.** [Agent identities](agent-identities.md).

## repo-state

**Purpose.** Print the canonical repository state (branch, worktree, planning
lock and related facts) without writing anything. It resolves the shared
checkout from inside any linked worktree.

**Common forms.**

```bash
./scripts/nogg repo-state --cwd "$PWD"
```

**Used by.** Any role, when it is unclear which checkout it is standing in.

**Read more.** [Failure recovery](failure-recovery.md).

## token-usage

**Purpose.** Local token accounting for supervised sessions: collect, report,
export, import and sync. It reports tokens only, not cost or quota percent.

**Common forms.**

```bash
./scripts/nogg token-usage status
./scripts/nogg token-usage report
./scripts/nogg token-usage report --group-by bead --from 2026-10-01 --to 2026-11-01   # tokens per Bead and per production line
./scripts/nogg token-usage session <name>
```

**Used by.** The operator and the Orchestration Agent. `sync` is for a trusted
operator or orchestrator only.

**Read more.** [Token usage](token-usage.md).

## bead

**Purpose.** What a Lead needs about one Bead, the same for every runtime. `bead context` prints
the Bead's task brief: the Bead, its task line, the requirements and design Decisions it cites,
the non-goals, the dependencies, the discoveries, the rules, the newest progress and hand-off,
the test runs and the next step, each with its source. It only reads. `bead progress` and
`bead discovery` write the Bead's progress note and discoveries after checking them.

**Common forms.**

```bash
./scripts/nogg bead context <id>
./scripts/nogg bead context <id> --json
./scripts/nogg bead context <id> --section <name> [--full]
./scripts/nogg bead delegate <id>
./scripts/nogg bead return <id> --file <path|->
./scripts/nogg bead progress <id> "<what is done, what is next>"
./scripts/nogg bead discovery <id> [--blocking] "<what was found, the evidence, the follow-up>"
./scripts/nogg bead checks <id> [--json]
./scripts/nogg bead handoff <id> [--next "<text>"]
```

Any role or the operator. The text is capped at 16 KiB, and a cut section names the
`--section <name> --full` command that reloads it; `--json` carries the same content with
`schema_version: 1`. A missing task mapping and a plan changed after the Bead was created are
said in the brief; when Beads is unreachable the brief says so, still prints the OpenSpec and
Git sections, and exits 3. `bead checks` says per `nogg test` stage whether a recorded run proves
it on the Bead's current worktree state (`proven`, `stale` naming the changed files, `failed`,
`missing` or `unknown`), and shows the hand-off and the human decision apart; a note never proves
a stage, and a commit with the Bead's token on an earlier holder's branch after the newest
hand-off is flagged as a late commit. `bead handoff` appends a prose `handoff:` note (owner, Git
reference, open criteria, evidence, failed attempts, next step) so another runtime continues from
the brief; only the holding Lead or the operator writes it. See [Work context](work-context.md).

`delegate` prints a bounded, read-only hand-off for an open mapped Bead, including the task,
requirements, child rules and return format. Give it as one text to the child. `return` reads a
UTF-8 file (or standard input with `-`), checks the `Commits:`, `Tests:`, `Open points:` and
`PR:` headings, rejects serialized data, and verifies each listed commit and its Bead token before
appending one `return:` note. It uses the same caller and directory checks as `progress` and
writes nothing on refusal.

`progress` appends `progress: <text>`; `discovery` adds the `discovery` label and the prose, and
`--blocking` also sets the Bead `blocked`. Inside a supervised session only its own Bead, and
never from a planning, loop, specialist or read-only session; the operator may write any Bead.
The text must be prose (not JSON, not mostly `key: value` lines), at most 4 KiB, a discovery at
least 40 characters, and the working directory inside the Bead's worktree or the main checkout.
A refusal exits 2 before `bd` runs; a `bd` failure exits 1. Raw `bd update` stays valid. See
[Work context](work-context.md).

## plan

**Purpose.** The two ends of a planning hand-off to a T3 `delegate_task` planner child: the text
the child gets, and the check and record of what it returns. Neither command takes the planning
lock or touches `openspec/`.

**Common forms.**

```bash
./scripts/nogg plan delegate <brief-bead> <planning-id> <description>
./scripts/nogg plan return <brief-bead> --file <path|->
```

**Used by.** An orchestrator chat, or the operator, from the main checkout.

`delegate` prints one text for an open brief Bead and writes nothing: the Bead's description and
notes (quoted as data, newest lines kept, within the 16 KiB of `bead context`), the `worktree adopt
--plan <planning-id> <description>` command, the planner's rules, the line that says how the child
treats a message from the Product Owner, and the return format `Change:`, `Commits:`, `Beads:`,
`Open questions:`. It points to the planning skill for the sequence and does not copy it. A closed
or unknown Bead is refused and nothing is printed.

`return` reads a UTF-8 file (or standard input with `-`) and accepts it only when all four headings
are present, `Commits:` and `Beads:` hold nothing but SHAs or Bead IDs, the text holds no JSON or
`key: value` block, each commit exists, carries the `Nogging-Writer: planning` trailer and is
reachable from local `develop`, and each Bead carries `openspec:change:<change>` of the named
change. It then appends one `return:` note to the brief Bead, as `bead return` does. A refusal
names the wrong part, exits 2 and writes nothing; so does a closed brief Bead or a run outside the
main checkout. `bead delegate` carries the same Product Owner line for a Lead child. See
[Work context](work-context.md).

## usage

**Purpose.** Inspect read-only quota observations for an agent, and optionally
install the statusline capture used by the launch usage gate.

**Common forms.**

```bash
./scripts/nogg usage --agent claude
./scripts/nogg usage --agent codex --model <model-name> --json
./scripts/nogg usage --agent pi
./scripts/nogg usage install-statusline [--dry-run] [--json]
./scripts/nogg usage uninstall-statusline [--dry-run] [--json]
```

`--dry-run` prints the intended `settings.json` diff and writes nothing;
`uninstall-statusline` restores only the previous `statusLine` key.

For `--agent pi` the command reads the shared Z.ai snapshot and, when it is
stale, runs one bounded probe through Pi's own key resolver; set
`PI_NOGG_USAGE_PROBE=0` to make it cache-only.

**Used by.** The operator and the Orchestration Agent.

**Read more.** [Usage limits](usage-limits.md) (see [Pi via Z.ai](usage-limits.md#pi-via-zai)) and the
[launch usage gate](running-work-in-sessions.md#launch-usage-gate).

## validate

**Purpose.** Strict check that the OpenSpec tasks and the Beads that map to them
agree. It exits non-zero on any defect.
It also adds a task sizing NOTE for open tasks whose `[~N loc]` estimate is
below the configured minimum without a reason, or that mostly carry no estimate
(see [task-sizing](#task-sizing)). A NOTE never changes the exit code.
When the ceremony mode is not `always-full` (see [ceremony](#ceremony)), it
adds a NOTE for each open task whose text, outside its `Tests:` and `Check:`
fields, names a code identifier: a call such as `parse_config()`, a
`snake_case` or `CamelCase` name in backticks, or an `UPPER_CASE` constant.
Paths, command lines, flags and dotted lower-case configuration keys are not
noted. See [Operating model](operating-model.md#task-sizing).
A lite change is checked as well: it is refused while `ceremony.mode` is
`always-full`, on an OpenSpec older than 1.17.0, and when it fills fewer than
`ceremony.lite.min_score` of its eight completeness sections; the refusal names
the missing sections. A lite change that passes gets a NOTE with its score. A
full change is never scored (see [lite](#lite)).

With a change name, `validate <change>` reports only what decides whether that
live change can be materialized and worked: its task-format findings, its
lite-spec score and refusals, its task-sizing NOTEs, and every mapping defect
`materialize <change>` would refuse (repository-wide ones and those of this
change; both commands use the same scoped mapping gate). Mapping defects of
other changes are left out and counted on one line. It exits 0 when nothing
about the change fails, 1 otherwise, and 2 for a name that is not a live change
(an archived change is not live). It runs no host check and writes no file.

**Common forms.**

```bash
./scripts/nogg validate <change>   # one change, as a planner validates it
./scripts/nogg validate            # the whole repository
```

**Used by.** The Planning Agent before it commits a change (`validate <change>`; the archive step of `/plan` keeps the bare form, which checks the
merged specs of the whole repository), and a Lead Agent before it finishes.

**Read more.** [Operating model](operating-model.md).

## doctor

**Purpose.** Report tool availability, locks, mapping errors, session helpers
and the last sync failure, without modifying data. Run it first when something
looks wrong.

**Common forms.**

```bash
./scripts/nogg doctor
./scripts/nogg doctor --recover
./scripts/nogg doctor --sandbox
```

**Used by.** Everyone. `--recover` adds the interrupted-run checks; `--sandbox`
adds slow probes inside the Codex sandbox.

**Read more.** [Failure recovery](failure-recovery.md).

## audit

**Purpose.** Run the same invariant checks as `doctor` and write a timestamped
local report.

**Common forms.**

```bash
./scripts/nogg audit
```

**Used by.** The operator and the Planning Agent, after a mapping or Bead
repair.

**Read more.** [Failure recovery](failure-recovery.md).

## recover

**Purpose.** Read-only scan for an interrupted run: Beads left in progress,
branches ahead of the base branch, worktrees nobody owns. It lists adopted
worktrees, and each linked worktree without a record as a NOTE with the
`worktree adopt` command. It exits non-zero when a decision is needed.

**Common forms.**

```bash
./scripts/nogg recover
```

**Used by.** A Lead Agent before `bd ready` when resuming, and the operator
after a crash or a tool switch.

**Startup progress.** `recover`, `doctor` and `worktree implement` can wait on
the tracker, Git or a fetch. At a terminal they print one status line on stderr
before the first slow call, then name any phase that outlasts a second and
repeat it with the elapsed time every ten seconds (a phase with a known timeout
says so). stdout, exit codes and what the commands read or write do not change,
and a piped run prints nothing extra. `NOGG_PROGRESS=1` forces the lines on,
`NOGG_PROGRESS=0` or `NOGG_QUIET=1` turns them off. Run these commands as one
blocking call and do not poll them.

**Read more.** [Operating model](operating-model.md#resuming-an-interrupted-run)
and [Failure recovery](failure-recovery.md).

## sync

**Purpose.** Audit OpenSpec task mappings against Beads, including closed tasks.
Record local health and quarantine affected changes. Sync makes no Git commit,
changes no task row and writes no execution log on `develop`. The optional timer
runs a pass every 30 seconds. `--now` allows an operator check on a protected
branch. Planning locks, detached HEAD and interrupted Git operations still block it.

**Common forms.**

```bash
./scripts/nogg sync --now
```

**Used by.** The operator, through `/sync-now`. It reports lock contention
instead of retrying.

**Read more.** [Operating model](operating-model.md) and
[Failure recovery](failure-recovery.md).

## discoveries

**Purpose.** List the discoveries Leads recorded on Beads, blocking ones first,
from one `bd list`. The default output is an index: the count lines, then one
line per discovery with its status, ID, title (cut at 100 characters) and the
line count of its note. `--show` prints the whole notes of the named
discoveries, acknowledged ones too, and exits 1 when an ID is not a discovery.
`--full` prints every note, the output before the index. `--change <name>`
keeps one change's discoveries. `--ack` records that a planning session has
seen them and combines with no other option.

**Common forms.**

```bash
./scripts/nogg discoveries
./scripts/nogg discoveries --show <bead-id> [<bead-id>...]
./scripts/nogg discoveries --full
./scripts/nogg discoveries --change <name>
./scripts/nogg discoveries --ack <bead-id>
```

**Used by.** The Planning Agent, through `/discovery-review`.

**Read more.** [Operating model](operating-model.md#discoveries).

## plan-begin

**Purpose.** Take the planning lock, which makes `openspec/` writable for the
lock's owner only: the Nogging session, else the T3 thread
(`T3CODE_THREAD_ID`), else the terminal owner named with `--owner`.

**Common forms.**

```bash
./scripts/nogg plan-begin                  # in a planning session or a T3 thread
./scripts/nogg plan-begin --owner <label>  # in a plain terminal
```

**Used by.** The Planning Agent. A T3-thread or terminal owner plans in a
linked worktree; the main checkout is refused. `--force` is a last resort for
a stale lock and never ends another owner's fresh lock.

**Read more.** [Operating model](operating-model.md) and
[Worktree workflow](worktree-workflow.md).

## plan-end

**Purpose.** Release the planning lock and make `openspec/` read-only again.
Always run it before the planning worktree is retired.

**Common forms.**

```bash
./scripts/nogg plan-end
```

**Used by.** The Planning Agent, from the planning worktree. Only the lock's
owner ends a fresh lock (a terminal owner from the lock's checkout, or
elsewhere with `--owner <label>`); anyone else may run `plan-end --force` only
once a T3-thread or terminal lock is stale. `recover` names the owner and the
release command.

**Read more.** [Operating model](operating-model.md) and
[Worktree workflow](worktree-workflow.md).

## materialize

**Purpose.** Create the change epic, missing task Beads and `Depends on:` links
from the committed plan. Repeating the command reconciles plan-owned fields on
open tasks and preserves closed Beads. It reports extra blockers and orphans.
See [Task format and Bead fields](operating-model.md#task-format-and-bead-fields).

**Common forms.**

```bash
./scripts/nogg materialize <change>
```

**Used by.** The Planning Agent, after the change is committed.

**Read more.** [Operating model](operating-model.md).

## task-done

**Purpose.** Check a closed Bead and its task mapping after `bd close`.
Status lives in Beads. On `develop` this command changes no files and stages
nothing. It refuses an open Bead, unreadable tracker data and conflicting or
ambiguous mappings. A standalone Bead, epic or follow-up needs no task line.
A missing or archived task is reported without writing a replacement.

**Common forms.**

```bash
./scripts/nogg task-done <bead-id>
```

For a closed fast-lane Bead (label `ceremony:fast`) there is no task line: the
command ticks nothing, says so and exits zero. That applies only while
`ceremony.mode` is not `always-full`. It refuses, with `needs-spec`, a
fast-lane Bead whose branch is over a limit (see
[`fast-lane-check`](#fast-lane-check)).

**Used by.** A Lead Agent, after `bd close`.

**Read more.** [Operating model](operating-model.md) and
[Failure recovery](failure-recovery.md).

## writer-check

The pre-commit hook uses `./scripts/nogg writer-check planning` to verify a live
lock and its owner in this checkout, or `./scripts/nogg writer-check install` for
the first scaffold. A `sync` claim is refused. Setting an environment variable
alone cannot authorize an edit. See [Architecture](architecture.md#the-openspec-write-boundary).

## task-tick-check

`./scripts/nogg task-tick-check` remains for older hooks. It rejects staged plan
changes. Leads use [task-done](#task-done) and keep `openspec/` out of their commits.

## task-sizing

**Purpose.** Print the Bead and commit line ranges in effect: the `task_sizing`
key of `.nogging/config.json`, or its defaults (Bead 400–1000 production lines,
commit 100–600 lines). Each range says whether it is configured or the default.

**Common forms.**

```bash
./scripts/nogg task-sizing
```

**Used by.** The Planning Agent when it sizes tasks, and a Lead Agent when it
splits a Bead into commits.

**Read more.** [Configuration](configuration.md#task_sizing) and
[Operating model](operating-model.md#task-sizing).

## ceremony

**Purpose.** Print the ceremony mode in effect and its limits: the `ceremony`
block of `.nogging/config.json`, or its defaults (`always-full`, a fast lane of
2 production files and 200 lines, a lite minimum score of 6). Each line says
whether the value is configured or the default; a bad value is a WARN on
stderr and keeps the default.

**Common forms.**

```bash
./scripts/nogg ceremony
```

**Used by.** An operator who checks the switch, and the planning prompts and
hooks that ask for the mode instead of parsing the file.

**Read more.** [Configuration](configuration.md#ceremony).

## fast-lane-check

**Purpose.** Stop a fast-lane Bead that outgrew its limits. It exits 1 and prints
`needs-spec`, the counts, the limit and the Lead's next steps when the Bead carries
`ceremony:fast` and its branch changes more production files or lines than
`ceremony.fast_lane.max_files` and `max_lines` allow. The count runs from the
branch's merge point with `develop` plus what is staged; test files do not count.

**Common forms.**

```bash
./scripts/nogg fast-lane-check <bead-id>
```

It is silent under `always-full` and for any other Bead, and where the tracker
cannot be read it warns and exits zero.

**Used by.** The commit hook, after its Bead-token check. `nogg test commit`,
`nogg test bead` and `task-done` apply the same measurement.

**Read more.** [Operating model](operating-model.md#when-a-fast-lane-bead-outgrows-its-limits).

## triage

**Purpose.** Pick a lane for a piece of work by fixed rules, from its
description and the facts you state. The rules, in order: the full spec for
`--kind feature` or `pipeline`, `--public-interface`, `--security`, `--unclear`
or a trigger word in the description (security, credential, token, permission,
authentication, migration, schema, public API, pipeline, new command); a lite
spec for `--files` 3 or more; the fast lane for `--kind bug`, `refactor`,
`test` or `config` with `--files` 1 or 2; a lite spec otherwise, so a missing
kind or file estimate never gives the fast lane. The output names the mode,
the rules' lane, the effective lane and every rule that fired. Under
`always-full` the effective lane is always full, under `adaptive` it is the
rules' lane, under `always-fast` it is always fast. The same input always
gives the same output.

**Common forms.**

```bash
./scripts/nogg triage "Off-by-one in the page counter" --kind bug --files 2
./scripts/nogg triage "Rotate the API token on expiry" --kind bug --files 1 --json
./scripts/nogg triage "Tidy the help text" --bead <bead-id>
```

`--bead <id>` appends one line, `triage: <effective lane> (mode <mode>; rules: <lane>): <reasons>`, to that Bead's note.

**Used by.** An operator or the Planning Agent, before deciding how much
specification a piece of work gets.

**Read more.** [Configuration](configuration.md#ceremony).

## quick

**Purpose.** Create one fast-lane Bead for a small task, without an OpenSpec
change. The command runs the [triage](#triage) on the title and the facts you
state, and creates the Bead only when the effective lane is fast. The Bead
carries the label `ceremony:fast`, your acceptance criteria in its acceptance
field and the triage line in its note, and no `openspec:` label. The command
prints the Bead ID on standard output.

It refuses, and creates nothing, in three cases, checked in this order:

- `ceremony.mode` is `always-full`, the default;
- you gave fewer than 3 or more than 5 `--accept` criteria;
- the triage puts the task in the lite or the full lane. The refusal names the
  lane and the rule that decided, and points to a planning session.

**Common forms.**

```bash
./scripts/nogg quick "Off-by-one in the page counter" --kind bug --files 1 \
  --accept "The counter shows 10 on page 10" \
  --accept "A test reproduces the bug" \
  --accept "No other page changes"
```

The flags `--kind`, `--files`, `--public-interface`, `--security` and
`--unclear` are those of `triage`.

**Used by.** An operator or the Planning Agent, for a small bug fix, refactor,
test or configuration change.

**Read more.** [Operating model](operating-model.md#the-fast-lane) and
[Configuration](configuration.md#ceremony).

## lite

**Purpose.** Write a lite change, `openspec/changes/<change>/`, from the shipped
template: a `proposal.md` with `## Why`, `## What` and the eight completeness
sections, an `.openspec.yaml` that marks the change lite and needs no spec
deltas, and a `tasks.md` with one task line. Every line to fill in starts with
`TODO(lite)`. The command refuses, and writes nothing, when `ceremony.mode` is
`always-full`, when no planning session holds the lock, when the installed
OpenSpec is older than 1.17.0 (or missing), when the name is not lower-case
words joined by hyphens, and when the change already exists.

**Common forms.**

```bash
./scripts/nogg lite <change>
```

**Used by.** The Planning Agent, between `plan-begin` and `plan-end`, for a
piece of work that triage puts in the lite lane.

**Read more.** [Operating model](operating-model.md#lite-specs) and
[Configuration](configuration.md#ceremony).

## run-quiet

**Purpose.** Run one long command, such as a test suite or a build, as a single
blocking call that prints a single line. The command's stdout and stderr go to a
log file in full, and its stdin is `/dev/null`. On success it prints
`ok: <command> (<seconds> s)` and removes its default log. On failure it prints
a `FAIL (exit <code>)` line with the log path and the last lines of the log (40
unless `--tail N` says otherwise), then exits with the command's exit code. A
death by signal N exits 128+N, and a command that is not found exits 127. The
default log is a new `nogg-run-quiet.*.log` file in `$TMPDIR`; `--log PATH`
names one that is always kept. The command runs without a shell, so wrap a
pipeline in `bash -c '...'`. SIGINT and SIGTERM are passed on to the command.
The `--` before the command is required. Credential-looking values (a
`*TOKEN*=`/`*SECRET*=` argument, a `Bearer` header, a known token prefix) are
masked in the printed command, never in the log.

A deny rule only sees `nogg run-quiet`, so the wrapper applies them itself: the
command floor (`sudo`, `rm -rf`, `dd`, `mkfs`, `shutdown`, `reboot`) and, inside
a supervised session, that session's own `Bash(...)` deny rules (for example a
restricted profile's `git push`), found by the session's name in this
checkout's or the canonical checkout's session store; a named session with no
record is refused. A denied command anywhere in the argv (behind
`env`, `timeout`, `xargs` or `find -exec`) or in a `<shell> -c` script is
refused with exit 2 before anything runs.

A suite or a build (`scripts/test`, a `*.test.sh`, `pytest`, `make
test|check|build`, `npm test`, `npm run build`, `cargo`/`go` `test|build`) first
takes one of the host-wide test slots, as `nogg test` does, and runs at `nice`
10 with `NOGG_TEST_JOBS` set to its share of the cores. With no free slot it
prints `waiting for a test slot (position k)` and exits 75 if none frees within
`testing.slot_wait_seconds`. Any other command is never gated.

**Common forms.**

```bash
./scripts/nogg run-quiet -- scripts/test
./scripts/nogg run-quiet --tail 80 --log /tmp/build.log -- npm run build
```

**Used by.** A Lead Agent or specialist that runs a long command. Waiting is one
blocking call, so the agent never polls the running command. A passing suite
leaves one line in the context, not its whole output.

**Read more.** [Operating model](operating-model.md).

## test

**Purpose.** Run one test stage through `run-quiet`, under its budget and the
session's deny rules, and leave one record. `changed` and `commit` cover the
tracked changes and untracked files, `bead` adds the branch's diff from its
merge-base, and `full` runs everything. Commands come from `testing.stages`, or
from fallbacks that keep an existing repository working. A stage that ran nothing
prints `skipped: <stage> ran no tests (<reason>)` and exits 0. A run above its
budget prints an `over budget:` line and keeps its exit code. The stages in
`testing.heavy_stages` (by default `bead` and `full`; every stage in the Nogging
repository) hold one of the host-wide test slots; `bead` and `full` print their
five slowest tests.

`full` is refused with exit 77 wherever CI runs it, unless `--release` (an
operator shell or the Orchestration Agent), `--nightly` (outside any supervised
session) or `--allow-full "<reason>"` permits it. The exit code is the stage's
own, 77 when refused and 75 when no test slot came free in time.

`bead` also prints the Bead's test-line count against `task_sizing.bead_test_lines`
and ends with the test-integrity rule; `integrity` runs that rule alone, and
`testing.integrity: enforce` makes an uncleared finding exit 1. `report` prints the
daily cost and trend of the run records. The `doctor` NOTEs read the same records.

**Common forms.**

```bash
./scripts/nogg test changed
./scripts/nogg test commit
./scripts/nogg test bead [--base <ref>] [--bead <id>]
./scripts/nogg test full --allow-full "migration touches every test"
./scripts/nogg test full --release
./scripts/nogg test integrity [--base <ref>]
./scripts/nogg test report [--days N] [--json]
./scripts/nogg test report --candidates [--ratio R]
./scripts/nogg test nightly
```

**Used by.** A Lead Agent or specialist at each testing moment, the operator
before a release.

**Read more.** [Test control](test-control.md) and
[Configuration](configuration.md#testing).

## session-hooks

**Purpose.** Install, inspect or remove the one user-level Codex `Stop` hook that
gives Codex Leads the stop guard. It merges a constant entry into
`~/.codex/hooks.json`, records trust through Codex's own app-server and reads the
result back from `hooks/list`. `status` reports `trusted`, `untrusted`, `modified`
or `missing`, says `unknown` when Codex cannot be asked, and never fails. `remove`
reverses both and leaves every other hook, and its trust, alone.

**Common forms.**

```bash
./scripts/nogg session-hooks status --agent codex
./scripts/nogg session-hooks install --agent codex
./scripts/nogg session-hooks remove --agent codex
```

**Used by.** The operator, once per machine. `init` and `update` never do this,
because it writes personal configuration, and because installing it removes the
Codex sandbox as a boundary on that host: see the known limit in the security
model first.

**Read more.** [Using Nogging with Codex](using-with-codex.md) and the
[Security model](security-model.md#the-codex-stop-hook).

## codex-prompts-link

**Purpose.** Link the repository's Codex prompts into your Codex home as
`nogging-<name>.md` so Codex can run them as slash prompts.

**Common forms.**

```bash
./scripts/nogg codex-prompts-link
./scripts/nogg codex-prompts-link --unlink
```

**Used by.** The operator, once per machine, when using Codex.

**Read more.** [Using Nogging with Codex](using-with-codex.md).

## pi-ext

**Purpose.** List the Nogging Pi extensions under `.pi/nogging/extensions/`,
and install or remove one for standalone Pi through Pi's own package command.
`list` is read-only: it shows whether `pi_extensions` enables each extension
and whether your personal Pi `settings.json` (under `PI_CODING_AGENT_DIR` or
`~/.pi/agent`, never `auth.json`) names its path. `install` and `remove` run
`pi install` or `pi remove` with the main checkout's
`.pi/nogging/extensions/<name>/index.ts`, even from a linked worktree, so the
entry survives worktree cleanup. They refuse an unknown name or a missing `pi`,
never edit Pi's settings themselves and never pass `-l`.

**Common forms.**

```bash
./scripts/nogg pi-ext list
./scripts/nogg pi-ext install glm-usage
./scripts/nogg pi-ext remove glm-usage
```

**Used by.** The operator, once per machine, when using standalone Pi. `init`
and `update` never do this, because it writes personal configuration. `doctor`
prints a NOTE for an enabled extension that is not installed, for
`npm:pi-glm-usage` configured next to `glm-usage` (run `pi remove
npm:pi-glm-usage`), and for an install whose path no longer exists.

**Read more.** [Using Nogging with Pi](using-with-pi.md#enabling-optional-extensions--pi_extensions).

## models

**Purpose.** Print the model-selection table, look up the model and effort for
an agent and tier, or validate the table with `check`. It makes no live probe.

**Common forms.**

```bash
./scripts/nogg models
./scripts/nogg models --agent codex --tier standard
./scripts/nogg models check
```

**Used by.** Lead Agents, the Orchestration Agent and the operator.

**Read more.** [Model selection](model-selection.md).

## route

**Purpose.** Inspect the agent routing file: `check` validates it and exits
non-zero naming every error; without `check` it prints every role's entries
with their effective per-tier model and effort. `--role <role>` previews one
launch's routing decision read-only (exit 0, 75 or 1 as the launch would) with
`--bead`, `--tier`, `--skip-agent`, `--agent`, `--profile`, `--backend` and
`--json`; it launches nothing and writes no record, log, worktree or
reservation.

**Common forms.**

```bash
./scripts/nogg route
./scripts/nogg route check
./scripts/nogg route --role lead --bead <bead-id> --tier standard
./scripts/nogg route --role lead --bead <bead-id> --tier standard --skip-agent codex --json
```

**Used by.** Lead Agents, the Orchestration Agent and the operator.

**Read more.** [Configuration](configuration.md#agent_routing_file).

## worktree

**Purpose.** Allocate and safely manage isolated Git worktrees, so each agent
works on its own checkout.

**Read more.** [Worktree workflow](worktree-workflow.md).

### worktree plan

Allocate a planning worktree from updated `origin/develop`.

```bash
./scripts/nogg worktree plan <planning-id> <description>
```

**Used by.** The Planning Agent, at the start of `/plan`.

### worktree implement

Allocate an implementation worktree for a Bead that is already claimed. It
refuses a Bead another Lead holds or may still hold, and refuses when it cannot
tell.

```bash
./scripts/nogg worktree implement <bead-id> <branch>
```

A fast-lane Bead (label `ceremony:fast`) takes the branch
`<type>/fast-<bead-id>`, with the Bead ID in lower case, for example
`fix/fast-<bead-id>`. The command refuses another branch for it, and it
refuses the fast-lane branch while `ceremony.mode` is `always-full`.

**Used by.** A Lead Agent, before it writes any code.

### worktree adopt

Record a linked worktree that T3 or `git worktree add` created as a planning
(`--plan`) or implementation (`--bead`, a claimed Bead) worktree, with the origin
`t3` or `git`, the persona identity and the conventional branch name. It refuses
the main checkout, another repository, a bare repository and a path that
already has a record.

```bash
./scripts/nogg worktree adopt [<path>] --plan <planning-id> <description> [--keep-branch]
./scripts/nogg worktree adopt [<path>] --bead <bead-id> [--keep-branch]
```

`--keep-branch` keeps a non-conforming branch and prints the push refspec to
the conventional name instead of renaming; a branch that already tracks an
upstream or exists on `origin` is always kept that way.

**Used by.** A planner or Lead working in a T3 thread or a worktree it created
itself. See [Worktree workflow](worktree-workflow.md#worktrees-created-by-t3-or-plain-git).

### worktree cleanup

Retire one clean worktree whose branch is integrated into `develop`. It refuses
a dirty or unintegrated one. For an adopted worktree of origin `t3` it retires
the record and an unused branch and keeps the directory, which T3 removes with
the thread.

```bash
./scripts/nogg worktree cleanup <record>
```

**Used by.** The Planning Agent or operator, from the surviving shared checkout.
See [Stop and clean up](running-work-in-sessions.md#stop-and-clean-up).

### worktree rebase

Rebase an implementation worktree onto `origin/develop` with the safety checks
Nogging needs. Use it instead of `git rebase`.

```bash
./scripts/nogg worktree rebase [<record>] [--continue | --abort]
```

**Used by.** A Lead Agent whose branch fell behind. See
[Bring a Lead branch up to date](running-work-in-sessions.md#bring-a-lead-branch-up-to-date).

### worktree repair

Dry-run, or with `--apply` fix, a worktree whose recorded paths no longer
exist.

```bash
./scripts/nogg worktree repair <record>
./scripts/nogg worktree repair <record> --apply
```

**Used by.** The operator. See [Failure recovery](failure-recovery.md).

## pr

**Purpose.** Open or find the pull request for an implementation branch and
watch its required checks.

**Read more.** [Worktree workflow](worktree-workflow.md).

### pr open

Create, or locate, the open pull request that targets `develop`.

```bash
./scripts/nogg pr open --plan <change> --task <task-id> --validation "<what you ran>"
```

**Used by.** A Lead Agent once its work is committed and pushed.

### pr ci

Inspect the required checks of the pull request after the initial wait.

```bash
./scripts/nogg pr ci
```

**Used by.** A Lead Agent, to repair failing checks in the same worktree.

## orchestrator

**Purpose.** Run and inspect the always-on Orchestration Agent that a systemd
user service keeps alive.

**Read more.** [The always-on Orchestration Agent](running-work-in-sessions.md#the-always-on-orchestration-agent)
and [Operating model](operating-model.md#orchestration).

### orchestrator run

The idempotent supervisor the systemd unit runs. `--force` reclaims a lock only
after you have verified it is stale.

```bash
./scripts/nogg orchestrator run
```

**Used by.** The systemd unit, not you.

### orchestrator start

Record which runtime the service supervises and start it: install or re-enable the
rendered unit, reload the user units and start it. With no option the saved selection
is kept, and with none saved it is Claude/native. `--agent codex` without `--control`
means Happier unless the saved Codex selection is native; changing the agent resolves
that agent's own control. The selection lives in `.nogging/state/orchestrator.json` of
the main checkout, also when you run the command from a linked worktree. Repeating a
start of the running selection changes nothing.

It refuses before anything changes when the runtime, its sign-in or Happier is missing,
the pair is unsupported (Claude/happier), the state file is corrupt or of another
version, another orchestrator may still be live (stop it first), or trust is missing:
Codex needs your own prior trust of exactly this repository and of every hook handler
it loads, and Claude refuses a repository whose trust dialog it records as not
accepted. It never logs in, trusts a folder, enables lingering or writes a user-global
file. If a `systemctl` step fails after the checks, the selection stays recorded and
the message names the step; fix it and run the command again. The supported pairs are Claude/native, Codex/native and Codex/Happier.
Only the native pairs support verified exact resume.

```bash
./scripts/nogg orchestrator start [--agent claude|codex] [--control native|happier]
```

**Used by.** The operator.

### orchestrator status

Show the unit's state, whether user lingering is on, the lock holder, the selection and its
exact-trust preflight, and the live session: its authority label and retained-floor status, the
conversation and Happier IDs, readiness, the exit reason, whether exact resume is verified for the
selection, and where its usage is attributed (or `unknown`). `--json` prints the same as one
versioned document (`schemas/orchestrator-status/v1/status.schema.json`, `schema_version` 1).
`session list`, `doctor` and `recover` print the same line. Read-only.

```bash
./scripts/nogg orchestrator status [--json]
```

**Used by.** The operator.

### orchestrator stop

Stop and disable the unit, end the session and release the lock. Safe to repeat.

```bash
./scripts/nogg orchestrator stop
```

**Used by.** The operator.

### orchestrator model

Show the orchestrator's model choice and the allowed choices (`default` and the
tier rows `nogg models` resolves for the selected orchestrator agent), or set one.
`--set` records the tier in the canonical state; when the orchestrator is live and
idle it restarts into the same conversation with the new tier, otherwise the
choice applies at the next start. A model name, an unknown tier, Happier control,
an unverified exact resume, an unreconciled stop and a turn in progress are
refused with nothing changed; the current choice answers "already".
[Operating model › The orchestrator's model choice](operating-model.md#the-orchestrators-model-choice).

```bash
./scripts/nogg orchestrator model [--json]
./scripts/nogg orchestrator model --set <default|routine|standard|complex>
```

**Used by.** The operator.

### orchestrator restart

Restart the unit and relaunch the session with the current prompt and settings.
`--supervisor-only` keeps the live session.

```bash
./scripts/nogg orchestrator restart [--supervisor-only]
```

**Used by.** The operator.

## session

**Purpose.** Start and supervise agent sessions in a terminal backend (tmux, or
the experimental herdr backend), and steer, watch and retire them.

**Read more.** [Running work in sessions](running-work-in-sessions.md).

### session herdr-server

Start, or verify, the dedicated herdr server. The herdr backend is
experimental.

```bash
./scripts/nogg session herdr-server start
```

**Used by.** The operator, from the host. See
[Using Nogging with herdr](using-with-herdr.md).

### session launch

Start a supervised session for a role. It changes no Beads.

```bash
./scripts/nogg session launch --role lead --bead <bead-id>
./scripts/nogg session launch --role planning --planning-id <id> --description <description>
./scripts/nogg session launch --role lead --bead <bead-id> --agent codex --tier standard
```

Without `--agent`, a role with a list in the agent routing file launches the first
entry that passes; `--skip-agent <name>` (repeatable, routed launches only) skips an
agent for that launch, for example after a provider runtime limit. Preview the
decision with `route --role`. The launch prints one `routing=` line for the Bead note. See
[Running work in sessions](running-work-in-sessions.md#choosing-the-agent) and `route`
below.

**Used by.** The operator and the Orchestration Agent. A specialist cannot
launch sessions.

### session list

List sessions with their reconciled state, agent, backend and launch profile.
Without a flag the table lists every record when piped or redirected, as it
always did. On a terminal it lists every active session and the newest few
stopped ones, and says how many it left out; `--all` lists the full history.

```bash
./scripts/nogg session list [--running] [--brief] [--bead <id>] [--role <role>] [--all] [--json]
```

`--running` keeps live sessions, including one whose liveness could not be
confirmed (marked `?` in the brief view). `--bead` and `--role` filter by Bead
and role (`--role specialist` matches every `specialist:<type>`); the filters
combine by intersection. `--brief` prints one short line per session: name,
Bead, role, agent, tier, state and age, with the warnings kept. The brief
running view of ten live sessions among hundreds of records is well under 2 KiB.
`--json` prints the complete, sanitised and stably ordered answer, never capped.

**Used by.** The operator and the Orchestration Agent. See
[Watch without touching](running-work-in-sessions.md#watch-without-touching).

### session attach

Attach your terminal to a session. `--read-only` blocks input.

```bash
./scripts/nogg session attach <name> [--read-only]
```

**Used by.** The operator. See
[Attach and steer](running-work-in-sessions.md#attach-and-steer).

### session log

Print a session's log, or follow it, without attaching. With no option it
prints the whole file; `--follow` tails it.

```bash
./scripts/nogg session log <name> [--follow | --tail <n> | --since <ISO time> | --summary]
```

`--tail <n>` (1 to 500) prints the last readable lines, without terminal escape
sequences and with secrets redacted, and says when it cut anything. `--since`
keeps lines that start with an ISO 8601 time with a zone at or after it; it says
so when the log has no such timestamps, never guesses a clock without a zone, and
combines with `--tail`. `--summary` reads only the structured lifecycle events
and prints the last event with its age and the last explicit `session signal`
with its age and any pull request number; an old signal is labelled `(old)`, a
missing or unreadable event stream is `unknown`, and a signal is never turned
into a finished verdict. For a long command, use
[`run-quiet`](#run-quiet) rather than reading its log.

**Used by.** The operator and the Orchestration Agent.

### session stop

Interrupt a session, end it after the grace period and record a terminal state.
Safe to repeat.

```bash
./scripts/nogg session stop <name> --reason "<why>"
```

**Used by.** The operator and the Orchestration Agent.

### session reap

Mark sessions whose backend session vanished as failed, so they can be cleaned
up. A live session is untouched.

```bash
./scripts/nogg session reap
```

**Used by.** The operator.

### session cleanup

Retire the record and archive the logs of a finished session. It refuses a live
one.

```bash
./scripts/nogg session cleanup [<name>] [--reap]
```

**Used by.** The operator and the Orchestration Agent. See
[Stop and clean up](running-work-in-sessions.md#stop-and-clean-up).

### session watch

Poll sessions and report progress, stalls and usage-limit events as lines or
JSON lines.

```bash
./scripts/nogg session watch
./scripts/nogg session watch --format jsonl --once
```

**Used by.** The operator and the Orchestration Agent.

### session send

Send a verified instruction into a running session.

```bash
./scripts/nogg session send <name> "<instruction>"
```

**Used by.** The operator and the Orchestration Agent. See
[Steering from outside](running-work-in-sessions.md#attach-and-steer).

### session nudge

Wake a session that has stopped on unsent input, optionally with a message.

```bash
./scripts/nogg session nudge <name> --message "<instruction>"
```

**Used by.** The operator and the Orchestration Agent.

### session kickoff

Deliver the first instruction once a launched session is ready. `--change`
authorises a Lead to execute a whole change instead of one task.

```bash
./scripts/nogg session kickoff <name> [--message "<instruction>"] [--change <change>]
```

**Used by.** The operator and the Orchestration Agent.

### session sweep

Read-only liveness report for running sessions that have a Bead. `--checks`
adds a remote look at each pull request's checks.

```bash
./scripts/nogg session sweep [--checks]
```

**Used by.** The operator and the Orchestration Agent. See
[Explicit CI check observations](running-work-in-sessions.md#sweep-work-scope-and-integration).

### session checks-ack

Acknowledge the cached check observation of a session, so it stops showing as
unseen.

```bash
./scripts/nogg session checks-ack <name> [--fingerprint <fingerprint>]
```

**Used by.** The operator and the Orchestration Agent, after reviewing the
checks.

### session resume-when-ready

Wait out an account-wide usage limit, then send the session its resume message.

```bash
./scripts/nogg session resume-when-ready <name> [--message "<instruction>"]
```

It resumes once per limit, after the reset and never before it. A session that
is not at its limit, works again, started a turn since, or was stopped or
signalled `done` gets nothing, and so does a limit the dispatcher already
resumed.

**Used by.** The operator and the Orchestration Agent. See
[Usage limits](usage-limits.md).

### session emit

Append a normalized lifecycle event to the calling session's own event file.
Agent hooks call it; it only works inside a launched session. Hook JSON on
stdin is read up to 64 KiB, invalid input is tolerated, and only a fixed set
of fields is kept: the source, an error kind, the notification type, the count
of background tasks and a redacted one-line excerpt of the last agent message
(at most 300 characters). The file is rotated at 256 KiB. A `Notification`
other than a question (for example `idle_prompt`) records nothing.

```bash
./scripts/nogg session emit <event>
./scripts/nogg session emit turn_end --guard [--runtime <agent>]
```

The events are `turn_start`, `turn_end`, `needs_input`, `turn_error` and
`session_end`; Claude Code's launch settings wire them to `UserPromptSubmit`,
`Stop`, `Notification`, `StopFailure` and `SessionEnd`. `--guard` is the `Stop`
hook of an autonomous Lead: a stop with gaps prints `decision: "block"` once and
records `guard_continue` instead of `turn_end`. `--runtime` names the hook's own
runtime, so a Codex child inside a Claude session cannot speak for it.

**Used by.** Agent hooks, not people.

### session capabilities

Report what a Lead of an agent and authority can do: launch child sessions, reach
Dolt, push, open a pull request, rebase without an operator, run in-process
specialists, and run inside an OS isolation boundary. Every answer is derived from
what `session launch` resolves, and one that cannot be established reads `unknown`,
which a caller treats as no. Each answer names the control that enforces it
(`enforced_by`: `profile`, `sandbox`, `guard`, `launch` or `none`). `isolation`
reads `yes` only for Codex with a workspace or read-only sandbox; Claude Code and
Pi read `no`, and the answer's `limited_by` names what limits them instead. A
missing isolation is reported, never enforced: no launch is refused for it (see
[agent capabilities](agent-capabilities.md)).

The JSON carries `schema_version: 2`, keeps every version-1 key (`agent`,
`profile`, `capabilities`, and for Pi `os_isolation`) and adds
`effective_authority`: the profile label, `read_only`, `command_floor` (`on` or
`lifted`), `openspec_fence` (`on` or `off`) and, for Pi, the guard's `authority`.
A profile a Lead cannot launch under (Codex host access, `danger-full-access`) answers
`no` everywhere, enforced by `launch`, with `launch: refused` and the `refusal`.
Antigravity's answers are not derived and read `unknown`.

```bash
./scripts/nogg session capabilities --agent codex --profile trusted
./scripts/nogg session capabilities --agent claude --profile restricted --json
```

**Used by.** The Orchestration Agent, before it writes a requirement into a
kickoff.

### session completion-check

Report this session's gaps: `dirty` (uncommitted or untracked changes), `unpushed`
(no upstream, or commits ahead) and `no-signal`. It uses local git only and reads
the Bead's implementation worktree when one is allocated. It exits 1 with gaps and
0 without them, and it exits 0 on any internal error, because a guard fails open.

```bash
./scripts/nogg session completion-check
./scripts/nogg session completion-check --json
```

**Used by.** The stop guard on every runtime, and a Lead checking itself.

### session signal

State that this supervised session is `blocked` or `done`, with a reason of at
most 300 characters. It needs neither the network nor Dolt, so a restricted
Lead can run it, and it refuses outside a supervised session. A signal is a
fact for `session watch`, which reports it as its own event; it never changes
the classified state, so a session that signalled still reads `idle`. The
command prints whether dispatch is on and what to do next.

```bash
./scripts/nogg session signal blocked "worktree rebase refused: needs an unfenced operator"
./scripts/nogg session signal done "PR #321 open"
```

**Used by.** A Lead, at the end of its work. The Bead note still carries the
prose.

### session dispatch

Run one deterministic follow-up pass, with no model. It reads every live Lead with a
Bead and every planning session, decides from their real state, and acts: an idle
Lead with gaps or red CI gets a fixed nudge, and what needs a decision is queued in
`.nogging/state/dispatch/queue.json`. Nothing depends on a hook having fired, and a
pass that is repeated does nothing twice. A fact it cannot read, such as a failing
`gh` or `bd`, is `unknown` and produces no action. It never merges, answers a prompt,
launches a session or chooses a model.

Every pass re-evaluates the queue, so a condition that clears before delivery simply
disappears. What stays ready goes to the orchestrator as one digest of at most 1.5 KiB
that starts with `[nogg wake`, through the same verified send as a `send` loop and only
while the orchestrator sits at its prompt: idle, or waiting on nothing but its own
background job. A busy or absent orchestrator, or typed input in its composer, keeps
the items for a later pass. The `wake` keys of
[`session_dispatch`](configuration.md#session_dispatch) set the timing.

Dispatch is on by default. With `session_dispatch.enabled: false` it prints that it is
disabled and does nothing. It runs
only in the main checkout and is refused in every supervised session, except with
`--dry-run`, which reports the actions and sends, stops and writes nothing. When
another pass holds `.nogging/locks/dispatch.lock` it exits 0. Every run is one pass,
and `--once` says so for a scheduler.

During a [`pause`](#pause) a pass still observes, queues, audits and retires merged
sessions, and sends no digest, nudge or `limit` resume. The first pass at or after the
end of a pause ends it. Inside `quiet_hours` it sends the orchestrator no digest, urgent
items included, and goes on nudging Leads.

A pass also keeps a Claude orchestrator's cache warm while work is active, with one
fixed line after `keep_warm_after`. With nothing active, in quiet hours or during a
pause it sends one `/compact` instead, and the cache then lapses. Both go only to an
idle orchestrator with an empty composer, and neither counts as a wake.

```bash
./scripts/nogg session dispatch --once
./scripts/nogg session dispatch --dry-run --json
```

**Used by.** An operator or an external scheduler. State, the queue and the
`dispatch.jsonl` audit log live under `.nogging/state/dispatch/`. See
[`session_dispatch`](configuration.md#session_dispatch).

### session inbox

Show the wake queue: the pending items, why delivery is held, the last wakes and the
recent actions from the audit log. During a pause it says so and counts the held items.
It only reads, and works with the dispatcher off. Item text is agent output, cleaned
and labelled as data.

```bash
./scripts/nogg session inbox
./scripts/nogg session inbox --json
```

**Used by.** Every session. The orchestrator reads it when a digest ends in
`Overflow:`.
## loop

**Purpose.** Define recurring work in a repository file, approve its exact
contents on this host, and inspect its schedule, state and run history. The
definitions and prompts are versioned unless `loops_file` points to an ignored
host-local path. Runtime state and approvals always stay under
`.nogging/state/loops/` in the main checkout.

**Common forms.**

```bash
./scripts/nogg loop add dependency-check --every 5d --start 2026-10-28T03:00 \\
  --mode launch --agent codex --tier routine --prompt-file ./dependency-check.md
./scripts/nogg loop list
./scripts/nogg loop show dependency-check
./scripts/nogg loop log dependency-check --limit 20
./scripts/nogg loop pause dependency-check
./scripts/nogg loop resume dependency-check
./scripts/nogg loop run-now dependency-check
./scripts/nogg loop approve dependency-check
./scripts/nogg loop remove dependency-check
./scripts/nogg loop tick
```

**Used by.** Operators and the Orchestration Agent. Mutations are refused in
supervised sessions except the Orchestration Agent; reads are available to all
roles.

**Read more.** [Scheduled loops](scheduled-loops.md).


### loop add

Define a schedule and send or launch action with `--prompt` or `--prompt-file`.
The command validates the prompt, writes the definition, and approves that exact
definition on this host. With `multi_machine` on, an enabled loop must name `--host`;
the command checks the whole resulting configuration first and refuses a hostless
loop before it writes a prompt, a definition or an approval.

### loop list

Show the host status, next slot in local time and UTC, and last recorded outcome.
Use `--json` for the versioned read contract.

### loop show

Show the definition, approval status, next five slots and active run. Use
`--json` for machine-readable output.

### loop log

Show run history newest first. `--limit` bounds the number of events; an absent
or empty history is an empty result. Use `--json` for machine-readable output.

### loop pause

Pause one loop on this host without editing its versioned definition.

### loop resume

Resume one loop on this host and clear its suspended status.

### loop run-now

Run one approved loop immediately through usage and target admission, without
applying its schedule or time window. A busy target is reported as skipped.

### loop approve

Display the mode, target or agent, tier, authority and prompt hash, then approve
the definition currently on disk for this host.

### loop remove

Remove the definition and its prompt while retaining run history. It also removes only
that loop's approval; every other loop keeps its own. With `multi_machine` on, it is the
repair for a stored enabled loop that has no `host`: removing that one entry succeeds when
every remaining loop is valid, so no manual edit of `loops.json` is needed. Any other
invalid entry still makes the command refuse and leaves every file unchanged.

### loop tick

Evaluate every enabled loop once. The command runs only in the main checkout,
refuses every supervised session, and exits successfully when another tick
holds the scheduler lock.

During a [`pause`](#pause) it logs each due slot of a loop outside `keep_loops` once as
`paused-global`, starts nothing for that loop and writes no state for it, so a loop
paused on its own stays paused. It goes on supervising runs that already started. It
ends a pause at its time first, with the dispatcher on or off.

## pause

**Purpose.** Hold automation while you are away. The orchestrator gets no digest,
running Leads get no nudge or `limit` resume, and loops outside `--keep-loop` do not
run. The queue, the audit log and the retirement of merged sessions go on, nothing is
lost, and when the pause ends what it held reaches the orchestrator as one digest of
at most 1.5 KiB. What does not fit follows in the next wake, and `session inbox` shows it.
A pause stops no session and no timer, and blocks no launch made on purpose: `loop
run-now` and `session launch` still work.

**Common forms.**

```bash
./scripts/nogg pause --until 2026-11-03            # until 00:00 local on that date
./scripts/nogg pause --until 2026-11-03T08:30      # until that local time
./scripts/nogg pause --days 3 --keep-loop morning-report
./scripts/nogg pause --status
./scripts/nogg pause --status --json
```

`--days n` is `n` times 24 hours from now. The end must lie in the future and at most
60 days away, so a forgotten pause ends by itself, at the first `loop tick` or
`session dispatch --once` at or after it. `--keep-loop` may repeat, and each name must
exist in the loops file. A refused end or name writes nothing. A second `pause`
replaces the end and the kept loops and keeps the original start. The state is
`.nogging/state/pause.json` in the main checkout, and a file that cannot be used counts
as not paused and is a `doctor` WARN.

**Used by.** An operator, and the Orchestration Agent when the Product Owner says they
will be away. `pause` is refused in every other supervised session and outside the main
checkout. `--status` only reads and works in every session. `doctor`, `session list`,
`loop list` and `session inbox` show a pause too.

## resume

**Purpose.** End a pause now. If an item appeared or cleared during it, one `resumed`
item is queued with the length of the pause, how many items were seen, how many cleared
on their own and the sessions that finished, and it goes out with the held items as one
digest on the next idle pass. A pause in which nothing happened queues nothing and costs
no wake. With no pause it says so and exits 0.

**Common forms.**

```bash
./scripts/nogg resume
```

**Used by.** The same callers as `pause`, under the same refusals. A loop paused with
`loop pause` stays paused.
