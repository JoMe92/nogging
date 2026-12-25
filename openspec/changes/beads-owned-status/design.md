# Design: beads-owned-status

## Context

The Product Owner's decision of 2026-12-25 (brief on SPEC-jbec): plan steps 1 and 2 of the
Nogging-owned planning tool for 4.0 (epic SPEC-9nrk5), keep steps 3 and 4 as follow-up
SPEC-jbec.1. Step 1 moves task status into Beads alone. Step 2 makes Beads complete enough
that a Lead starts from `bd show`. The facts and the OpenSpec 2.4.1 checks are in
`proposal.md`. Every OpenSpec behaviour named here was checked against 2.4.1, the lockfile
version, in a scratch copy, not against the 1.13.2 that `npx` resolves in the main checkout.

t3-foundation's design ("Later stages") removes loops, wake, dispatch and the orchestrator
command in stage 3, and sessions, backends, routing and usage in stage 4. Planning,
materialize, the write guard, the hooks, `doctor` and `recover` stay in 4.0. Decision 10 says
which part of this change belongs where.

## Goals and non-goals

Goals: one home for status (Beads); a Lead's commits never touch `openspec/`; archive
readiness from Beads with a Git record written once, at archive; an epic per change and
complete task Beads; a changed plan reconciled into open Beads; existing trees and consumer
repositories keep working without a migration.

Non-goals, recorded as follow-up SPEC-jbec.1 and planned in no task here:

- Step 3: Nogging's own `validate`, `show`, `list` and `archive` commands.
- Step 4: moving prompts, CI, installer and consumer repositories off the `openspec` CLI, and
  dropping the `@fission-ai/openspec` dependency. This also covers removing the tick and
  `sync` exceptions from `scripts/check-openspec-writes` and retiring `task-done` and the
  sync timer.
- Any change to the sandbox broker, routing, loops, dispatch, session wake or Antigravity
  (feature freeze; stages 3 and 4).
- Archiving other changes or closing other Beads.

## Decisions

### Decision 1: `tasks.md` keeps the empty box as a format marker

A task row stays `- [ ] TASK-<ID> …`. While the change is live, no command ticks it. The row
is the plan; the box carries no status. `tasks.md` of a new change opens with one line:
"Status lives in Beads (`bd show <epic>`); the boxes stay empty until the archive record."

Reasons, from the 2.4.1 scratch check:

- An unticked row passes `openspec validate --strict`. The CI step
  (`npx openspec validate --all`) and the planner's strict check stay green with no change.
- A row without a checkbox fails `--strict` ("This change counts as 0 tasks"). A heading per
  task passed only while the file held no list item at all, which every real `tasks.md`
  breaks.
- Every Nogging parser (`TASK_RE`, the task mapping, `bead context`, the branch rule) reads
  `- [ ]` and `- [x]` today, so no parser and no consumer tree changes.

The cost: a person reading a live `tasks.md` sees empty boxes. The header line points to the
epic, and `openspec list` shows "0/N tasks" for a live change. That is wrong for status, and
the docs say to read `bd show <epic>` instead.

### Decision 2: Beads is the only status; the commands afterwards

| Command | After this change |
| --- | --- |
| `task-done <id>` | A completion check that changes no file. A closed, validly mapped Bead passes and prints "status lives in Beads; nothing to tick". An open Bead, a bad mapping or a fast-lane Bead over its limit still refuses, as today. It stages nothing and sends no broker request. It stays for one release so existing instructions and the `adaptive-ceremony` backstop keep working; removing it is step 4. |
| pre-commit hook | Admits no task tick. A staged `tasks.md` tick from an execution agent is refused like any other `openspec/` edit, and the message says that status lives in Beads and how to unstage it. `task-tick-check` refuses everything with the same message, for a hook copy older than this change. |
| `sync` | Writes nothing under `openspec/` and makes no commit. It keeps the read-only part: the mapping audit, quarantine, `last-success` and mapping health, so the timer, `/sync-now` and `doctor`'s sync lines keep working. |
| `doctor` | The ready-to-archive NOTE is unchanged in logic (it already reads Beads only) and names the next command, `nogg archive-record <change>`. |
| `recover` | Unchanged. LIMBO and `in_progress` classification already read Beads and Git. |
| `materialize` | Decisions 6 to 8. |
| `scripts/check-openspec-writes` (CI) | Unchanged. It still admits a pure tick with a Bead token and the `sync` trailer, so open pull requests with a tick from before this change keep passing. A tick that reaches CI is harmless: it is narrow, and status is no longer read from it. The pre-commit hook stops new ones. Narrowing CI is step 4. |

Rows ticked before this change stay as they are and are still read. The existing audit rule
that a ticked row needs a closed Bead stays. No live tick is added or removed.

### Decision 3: What CI can and cannot check

CI has no Beads database: it is the private Dolt remote (`beads-private-remote`) and is not
given to CI. CI checks what the files and the history hold: OpenSpec format
(`openspec validate --all`), the write history (`check-openspec-writes`), the tests, the
instruction budgets and `Change-Effect:` trailers. It cannot check status, archive readiness,
mapping drift, or whether a `Depends on:` Bead ID exists. Those run where Beads is reachable:
`nogg validate <change>`, `materialize`, `doctor` and `archive-record`, all on a developer
host or in a session. The new `Depends on:` file check (Decision 7) needs no Beads, so a later
step can add it to CI. This change does not touch the CI workflow.

### Decision 4: Status when Beads is lost or not synced

Today the ticks are a second copy of closure in Git. After this change, a live change's
status is only in Beads:

- The Dolt database and its private remote are the durable copy. `multi_machine` sessions
  already pull at start and push after a Bead write, and `doctor` already reports unpushed
  Dolt state. An unsynced machine shows older status until it pulls. That is the same delay
  Bead notes and claims already have.
- Git keeps the work evidence: every execution commit carries its Bead token (`[SPEC-…]`,
  enforced by `commit-msg`), and `recover` already finds committed-but-not-closed Beads from
  it. If the database and its remote are both lost, a Bead's commits are still found by token.
  Closure is not: it is redone by hand from that evidence. This is the accepted risk.
- The archive record (Decision 5) writes closure into Git once per change, so an archived
  change keeps its full record without Beads.

### Decision 5: The archive record, written from Beads

`nogg archive-record <change>` is a planning command. It refuses unless all of these hold:
the caller is the planning lock's owner, by the same admission the write guard and
`writer-check` use; the change is live; and the same completion check `doctor` uses says the
change is ready. It then writes into the change directory:

- `execution-log.md`: one entry per mapped Bead, in task order, in today's entry format:
  closure key, Bead ID, closure time, commit references or "none found", and the note after
  the same privacy filter `sync` used (a note the filter cannot clear is withheld whole). An
  entry whose closure key is already in the log (written by an older `sync`) is not written
  again.
- `tasks.md`: every mapped row ticked, with the tick logic that exists today.

It stages and commits nothing. It prints the next steps: review the record, run
`openspec archive <change>` (no `--yes` is needed, because every row is ticked), run
`nogg validate`, commit as the `planning` writer, then `bd close <epic>`. A second run changes
nothing and says so. Reasons: the 61 archived changes all have ticked rows and an execution
log, so archives stay alike; `openspec archive` keeps its own incomplete-task check as a
second guard; and the Git record is one planning commit per change instead of one per task.

### Decision 6: One epic per change, and complete task Beads

`materialize <change>` first finds or creates the change epic:

| Field | Value |
| --- | --- |
| type, title | `epic`; `<change>: <title of proposal.md>` |
| labels | `openspec:change:<change>`, `openspec:epic` |
| spec id | `openspec/changes/<change>` |
| description | the proposal's "Why" section, cut at 4 000 characters with a pointer to the file |
| design | `openspec/changes/<change>/design.md` when it exists |

The mapping rules gain one valid kind: a Bead with `openspec:epic` and exactly one change
label and no task label is the change epic. Like a follow-up, it satisfies no task and blocks
only through explicit edges. Two epics for one change, or an epic with a task label, is a
mapping defect that names the Beads, and materialize refuses that change. Archive readiness
ignores the epic.

Each task Bead gets these fields. Plain text from the plan; nothing serialized:

| Field | Value |
| --- | --- |
| title, labels | as today, plus `tier:<routine\|standard\|complex>` from the row's tier tag and `security` when the row has `[security]` |
| parent | the change epic, created with `--no-inherit-labels` so the task gets no epic label |
| spec id | `openspec/changes/<change>#<TASK-ID>`, so `bd list --spec openspec/changes/<change>#` lists the change |
| description | the task's whole block from `tasks.md` (row and body), as written, with a first line naming the file |
| acceptance | the row's behaviour sentence, then its `Tests:` and `Check:` text |
| design | the design file, each decision the task cites (number and heading), and the change's spec delta files whose capability the task names |
| dependencies | `blocks` edges from the task's `Depends on:` field (Decision 7) |

The first step of the task checks the installed `bd` for each flag used (`--parent`,
`--no-inherit-labels`, `--spec-id`, `--acceptance`, `--design`) and records the version on the
Bead. A missing flag is a blocking discovery, not a workaround.

### Decision 7: Dependencies are written in the plan

A task block may carry `Depends on: <id>, <id>.` Each id is a TASK ID of this change, a TASK
ID of another live or archived change, or a Bead ID. It replaces the hand wiring step of the
planning sequence with one the plan records. Wiring by hand stays allowed, and reconciliation
never removes an edge.

- `nogg validate <change>` checks the field from the files alone: every TASK ID exists, no
  task names itself, and the change's own edges form no cycle. Bead IDs are checked only when
  Beads is reachable.
- `materialize` resolves every id to a Bead before its first write and refuses the change,
  naming each id, when one has no Bead (for example, a task of a change that is not yet
  materialized). It then adds each missing `blocks` edge.
- A task without the field gets no edge from materialize, as today.

### Decision 8: A changed plan is reconciled into open Beads

Running `materialize <change>` again compares each mapped Bead with the plan. The plan owns
the fields of Decision 6: title, description, acceptance, spec id, design, the `tier:` and
`security` labels, and the parent. People own everything else: status, assignee, priority,
notes, every other label, and edges the plan does not name.

- For a Bead that is not closed, a field the plan owns that differs is updated, and
  materialize prints one line per Bead naming the fields. A Lead's `bead context` already
  reports that the plan changed after the Bead was created.
- A missing `Depends on:` edge is added. An edge the plan does not name is reported and kept.
- A closed Bead is never changed.
- A mapped task without an epic parent (a change materialized before this change) gets the
  epic as its parent only while the Bead is open.
- A task that left the plan while its Bead is open is reported as an orphan and left alone,
  as the planning rules already require.
- A run with nothing to change writes nothing.

### Decision 9: Open changes and consumer repositories

Both forms are read, and nothing migrates:

- An open change with ticked rows keeps them. Status comes from Beads. The archive record
  ticks the remaining rows and skips log entries an older `sync` already wrote.
- Its Beads get their fields, their epic and their edges the next time a planner runs
  `materialize <change>`. No bulk run over all changes is part of this change (Open Question
  2).
- A consumer repository gets the new behaviour with `nogg update`. Its `openspec/` tree is
  valid as it is, and its CI template is unchanged.

### Decision 10: What belongs before and after stages 3 and 4

Built here, because it lives in parts 4.0 keeps: materialize and validate, the task mapping,
the pre-commit hook and `writer-check`, `task-done`'s check, `sync`'s read-only audit,
`doctor`, `archive-record`, the instruction texts and the docs.

Deliberately not built here, because stage 3 or 4 removes the code:

- The sandbox broker (`scripts/openspec-sandbox`, session code, stage 4) is not changed.
  `task-done` simply stops calling it; the broker's tick action goes with the sessions.
- No routing code reads the new `tier:` label. Routing is removed in stage 4. The label is plain
  data for a person, a T3 role or the Lead.
- Nothing in loops, dispatch, session wake or the orchestrator command changes (stage 3,
  feature freeze). The sync timer keeps running the read-only `sync`. Replacing or removing it
  is step 4.
- `nogg_launch`'s list of boundary commands keeps `task-tick-check`. The command now refuses
  everything, so no session code changes.

### Decision 11: Instructions and their measurement

Rule 3 in `AGENTS.md` and `templates/agents-block.md` loses the tick sentence. It says: close
with `bd close <id>`, run `task-done` as the completion check, and know that status lives in
Beads, so a Lead's commits never touch `openspec/`. The lead and session skills, the sync-now
prompts and skill, and the `/plan` prompts (the archive step and `Depends on:`) follow. The
`AGENTS.md` budget holds: the rule gets shorter. Every one of these files is watched, so the
pull request carries a `Change-Effect:` trailer by `docs/measuring-changes.md`. Removing a step
changes what an agent is told, so "not measured" is honest only if the reason says that no
tier-1 run was affordable (Open Question 3). `docs/architecture.md` loses the sentence that
Beads has no custom fields.

### Decision 12: One live acceptance, held for the Product Owner

After the other tasks, a live run in a scratch repository: plan a two-task change with
`Depends on:`, materialize, `bd show` holds every field, two Leads in parallel worktrees close
their Beads and merge with no `openspec/` change, a changed plan is reconciled (an open Bead
is updated, a closed one is not), then `archive-record`, `openspec archive` without `--yes`,
and the planning commit. The report `docs/acceptance/<date>-beads-owned-status.md` records each
step and ends with an empty `Signed-off-by:` line for the Product Owner.

## Order and dependencies

TASK-BOS-001 (status out of the files) goes first: it is step 1, and the later tasks rely on
nothing ticking. TASK-BOS-002 (complete Beads) and TASK-BOS-003 (reconciliation) follow in that
order: they share `materialize` and the mapping rules. TASK-BOS-004 (archive record) needs the
epic and the untouched tick logic. TASK-BOS-005 (instructions and docs) describes what exists.
TASK-BOS-006 (acceptance) is last. All six touch `scripts/nogg` or the texts that describe it,
so they run one after another. Every edge is wired explicitly with `Depends on:`.

No open task of another change edits these code paths (checked 2026-12-25 against every
unticked task of the live changes). The running Lead SPEC-aegwb works in `bench/`.

## Risks

- A Lead on a branch from before this change runs the old `task-done`, which stages a tick,
  and the new hook refuses the commit. The refusal names `git restore --staged <file>` and why.
  Nothing is lost.
- An open change epic appears in `bd ready` (Beads lists epics as ready). An agent could claim
  it. The docs say that an epic is not work, and the Lead rules already say to work only a
  claimed task (Open Question 1).
- Reconciliation overwrites a hand edit of a field the plan owns. The docs say: change the
  plan, not the Bead.
- If Beads and its remote are both lost, live status is lost (Decision 4).

## Open Questions

Each has a default this plan uses. Only the Product Owner can change it.

1. Should the ready-work instructions filter epics (`bd ready --exclude-type epic`)?
   Default: no instruction change beyond "an epic is not work" in the docs. `AGENTS.md`
   stays as small as possible.
2. Should one planner run backfill Beads fields and epics for every live change, instead of
   waiting for each change's next materialize? Default: no bulk run. Each change is filled
   when a planner next materializes it.
3. Is "not measured" acceptable for the instruction change of TASK-BOS-005, or is a tier-1
   effect run required? Default: the Lead runs tier 1 if it is affordable, and otherwise
   writes "not measured" with that reason. The reviewer decides.
4. When should the CI history check stop admitting a pure tick and the `sync` trailer?
   Default: in step 4 (SPEC-jbec.1), once no open pull request carries an old tick.
