# Run the Nogging flow in T3 threads and plain terminals

## Why

The Product Owner decided on 2026-12-22 (epic SPEC-9nrk5) to rebuild Nogging on
T3 Code as release 4.0.0, a breaking change. After the rebuild Nogging is the rule
set (OpenSpec intent, Beads work, Git implementation) and T3 is the place where
agents run. This change is stage 1: the whole flow must work in a T3 thread or a
plain terminal without a Nogging session, before any later stage removes the
session machinery.

Read in the source on 2026-12-22, not yet tested live:

- `scripts/lib/openspec_guard.py` admits every writer under a fresh planning lock
  that names no session. Outside a Nogging session the lock is "standalone", so any
  T3 thread or terminal agent in any worktree of the repository may write
  `openspec/` while one planner holds the lock. The Pi guard
  (`.pi/extensions/nogging-guard.ts`) repeats the same rule in its own code.
- The tool guards cover file tools, not shell commands (Pi excepted). Without a
  Nogging session there is no OS fence. T3 starts threads with full access by
  default. Git hooks run only where they are installed (this repository has none in
  its hooks directory), and CI checks commit messages but not who changed
  `openspec/`.
- T3 0.1.17 creates worktrees under `~/.t3/worktrees/<repo>/` on `t3/...` branches.
  `nogg worktree cleanup` accepts only a worktree with a Nogging record, and the
  branch-name rule of the pre-push hook and CI refuses `t3/...`.
- T3 sets `T3CODE_THREAD_ID` for a thread's processes, runs `t3.json` scripts with
  `runOnWorktreeCreate`, and offers `delegate_task` (a child thread that gets only
  the task text) and `schedule_task`.
- `AGENTS.md` is at 12 971 of its 13 000-byte budget.

## What Changes

- **BREAKING** The planning lock names exactly one owner: the Nogging session, else
  the T3 thread (`T3CODE_THREAD_ID`), else an explicit terminal owner
  (`plan-begin --owner <label>`). Only that owner may write `openspec/`, and only in
  the checkout the lock opened; other threads and terminals stay refused. A lock
  without an owner no longer opens the boundary. Applies to the shared guard, the Pi
  guard, `writer-check`, `plan-end` and the `recover`/`doctor` reports.
- `nogg worktree adopt` records a worktree that T3 or plain `git worktree add`
  created, so `plan-begin` … `plan-end`, `task-done`, `recover` and
  `worktree cleanup` work in it.
- A CI history check refuses an introduced commit that changes `openspec/` without a
  writer trailer or the one task checkbox; `doctor` warns about uncommitted
  `openspec/` edits outside the lock's checkout. A workflow template ships for
  consumer repositories.
- A `t3.json` template with a worktree setup script; `init`/`update`/`remove` and
  `doctor` handle it.
- `nogg bead delegate <id>` renders the hand-off for `delegate_task`;
  `nogg bead return <id>` checks the child's return and records it. Prompt templates
  replace the loops for T3 `schedule_task`.
- `AGENTS.md` rules for work without `session signal`, and a docs page
  "Nogging with T3".
- One live acceptance in T3, held for the Product Owner.

Nothing is removed in this stage. `design.md` lists the later stages.

## Capabilities

### New Capabilities

- `t3-integration`: the delegate hand-off and return, the schedule templates, the
  "Nogging with T3" page and the live acceptance.

### Modified Capabilities

- `tool-agnostic-write-boundary`: the planning lock has one owner.
- `write-boundary`: the tool guard admits only the owner; the CI history check.
- `agent-worktrees`: planning may run in an adopted worktree; adoption and cleanup
  of foreign worktrees.
- `installer`: `t3.json` and the worktree setup script.
- `agent-instructions`: rules for runs without a Nogging session.

## Impact

`scripts/lib/openspec_guard.py`, `scripts/lib/writer_check.py`, `scripts/nogg`
(plan-begin, plan-end, worktree, bead, doctor, recover), `scripts/lib/worktree_cli.py`,
`scripts/lib/recover_cli.py`, `scripts/lib/bead_cli.py`, `.pi/extensions/nogging-guard.ts`,
`scripts/hooks/`, `.github/workflows/nogging-validate.yml`, `bin/lib/` (installer),
`templates/`, `AGENTS.md`, `templates/agents-block*.md`, `docs/`. Feature freeze: no
task adds a feature to dispatch, loops, session wake or Antigravity; the schedule
templates are T3 prompts, not loop features, and the Antigravity guard changes only
through the shared guard module as a security fix.
