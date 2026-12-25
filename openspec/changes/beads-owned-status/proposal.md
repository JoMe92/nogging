# Keep task status in Beads and make Beads complete

## Why

The Product Owner decided on 2026-12-25 (brief on SPEC-jbec, part of 4.0, epic SPEC-9nrk5)
to plan steps 1 and 2 of the Nogging-owned planning tool now and keep steps 3 and 4 as a
follow-up (SPEC-jbec.1).

Today a task's status lives twice: in Beads and as a ticked box in `tasks.md`. Facts from the
last 30 days (brief, verified 2026-12-25):

- 796 of 2917 commits touch `openspec/`; 579 of them are only one tick. Every Lead's last
  commit carries an `openspec/` change, and parallel Leads of one change edit the same file.
- The tick needs its own machinery: `task-done` stages a verified tick, the pre-commit hook and
  the CI history check admit it, the sandbox broker relays it, and `sync` writes ticks and
  execution-log entries in commits of its own.
- Of 1194 mapped Beads, 115 have acceptance criteria, none a spec reference or a design
  pointer, and the median description is empty. A Lead reads `tasks.md` to learn what a Bead
  is. `bd create` already supports `--spec-id`, `--acceptance`, `--design`, `--parent` and
  `--metadata`; the sentence in `docs/architecture.md` that Beads has no custom fields is out
  of date.
- `doctor` already computes archive readiness from Beads alone; the ticks add nothing to it.

Checked with OpenSpec 2.4.1, the lockfile version, in a scratch copy (the main checkout's
`npx` resolves 1.13.2; every behaviour below is from 2.4.1):

- A row `- [ ] TASK-…` that is never ticked passes `validate --strict`.
- A task row without a checkbox fails `validate --strict` with "This change counts as 0 tasks".
- `openspec archive` of a change with unticked rows stops with `archive_tasks_incomplete`
  unless it gets `--yes`. With every row ticked it archives without a prompt.

## What Changes

- **BREAKING** Task status lives only in Beads. `tasks.md` is the plan: its rows keep the
  empty box `- [ ]` as a format marker, and no command ticks it while the change is live.
  `task-done` checks a closure and changes no file; the pre-commit hook no longer admits a
  task tick; `sync` writes nothing under `openspec/` and makes no commit. A Lead's commits
  never touch `openspec/`, so parallel Leads never conflict on `tasks.md`.
- Archive readiness stays computed from Beads. A new planning command,
  `nogg archive-record <change>`, writes the change's Git record from Beads in the archive
  step: one execution-log entry per mapped Bead and every row ticked, so the archived change
  reads as archives do today and `openspec archive` needs no `--yes`.
- Materialize creates one epic per change, and each task Bead gets a description, acceptance
  criteria, a spec reference, a design pointer, its tier and security labels, the epic as its
  parent and the blocking edges the plan names in a new `Depends on:` field. A Lead starts
  from `bd show <id>`.
- Running materialize again reconciles a changed plan into the open Beads. It never touches
  closed Beads, notes, status or assignee, and it never removes an edge.
- `AGENTS.md`, the shipped agent blocks, the skills, `/plan` and the docs say where status
  lives. `docs/architecture.md` loses the outdated sentence.
- One live acceptance run, held for the Product Owner.

Not in this change (design Non-goals; follow-up SPEC-jbec.1): Nogging's own validate, show,
list and archive commands (step 3); moving prompts, CI, installer and consumer repositories
off the `openspec` CLI and dropping the npm dependency (step 4). The `openspec/` tree and
format, TASK IDs, the write guard, the planning lock, the `Nogging-Writer` trailer and review
before merge all stay.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `beads-sync`: status only in Beads; sync without writes; the epic; complete Beads; plan
  dependencies; reconciliation; the archive record; `task-done` without a tick.
- `sync-safety`: the immediate tick is removed.
- `lead-completion-evidence`: bundling the tick is removed.
- `consumer-evidence-safety`: the pre-commit guard admits no task tick and no `sync` writer;
  the note privacy filter moves from `sync` to the archive record.
- `run-recovery`: the ready-to-archive NOTE names the archive record.
- `workflow-commands`: `/plan`'s archive step writes the archive record first.
- `acceptance`: the round-trip ends in the archive record, not a sync tick.

## Impact

- Code: `scripts/nogg` (materialize, sync, `task-done`, validate, `archive-record`),
  `scripts/lib/task_tick.py`, `scripts/lib/plan_records.py`, `scripts/lib/writer_check.py`,
  `scripts/hooks/pre-commit`, `scripts/lib/doctor_cli.py`, `scripts/acceptance.sh`.
- Instructions (watched files, `Change-Effect:` trailer): `AGENTS.md`,
  `templates/agents-block.md`, the lead and session skills, the sync-now skill, `/plan` and
  `/sync-now` for Claude Code, Codex and Pi, the planning launch prompt.
- Docs: `docs/architecture.md`, `docs/operating-model.md`, `docs/commands.md`,
  `docs/failure-recovery.md`, `docs/security-model.md`, `docs/work-context.md`, CHANGELOG.
- Consumer repositories: no migration. Their trees and ticks stay valid; `nogg update` ships
  the new behaviour, and the next materialize of a change fills its Beads.
- Unchanged: `scripts/check-openspec-writes` and the CI workflow; the sandbox broker; loops,
  dispatch, session wake, routing and the session code (t3-foundation stages 3 and 4).
