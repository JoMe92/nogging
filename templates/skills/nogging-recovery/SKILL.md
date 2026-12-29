---
name: nogging-recovery
description: What to do at session start and after an interrupted run - recover before bd ready, LIMBO and resumable Beads, stale locks, Beads owned by another session. Read it when a session starts, when recover reports something, or when a run was interrupted.
---

# Recovery: resuming a run

A run can stop mid-way: the budget runs out, the process crashes, the connection
drops or the operator switches tools. On every session start, **before `bd ready`**:

1. Let the session-start hook prime Beads, or run `bd prime`.
2. Run `./scripts/nogg recover` once, as one blocking call.
3. Resolve each item by `docs/nogging/failure-recovery.md`, "Resuming an
   interrupted run".
4. Only then select work with `bd ready`.

A session launched for one Bead skips step 4 and reports what `recover` says
about any other Bead instead of resolving it; only `session kickoff --change`
widens that scope to the change.

## What `recover` reports

- **`LIMBO` or `resumable`**: committed work. Compare
  `git log --oneline --grep '\[<id>\]'` with the task line and finish only what
  is missing, then `./scripts/nogg test commit`, the evidence note and
  `bd close <id>`. **Never re-implement committed work.**
- **`owned by session <name>`**: not yours. Leave its worktree, branch, commits
  and notes alone and report it.
- **`may still be running`**: confirm with `./scripts/nogg session reap` first.
- **`in_progress`, `stale`, with a diff**: finish the diff, or `git stash` it
  and re-claim clean; record the choice in the Bead note. No diff:
  re-claim and work it normally.
- **Stale `planning.lock`**: confirm no planner runs, then
  `./scripts/nogg plan-end --force`; a lock naming a live session is refused.
  Stop, cleanup and recovery never release another session's planning lock.
- **Orphan Bead** (mapped task missing): an execution agent stops and reports it; a
  planning session restores the task line or cancels it with a reason, never
  deletes it.
- **Crashed session record**: `./scripts/nogg session reap`, then
  `./scripts/nogg session cleanup`.
- **Mid-merge or mid-rebase tree**: finish or abort it before resuming.

## The breadcrumb

The newest `progress:` note is the "where was I" signal in any tool: read it
first. Leave one with `./scripts/nogg bead progress <id> "<next step>"` before an
expensive step and before ending a turn `in_progress`.

## Done

Every reported item is resolved or reported, no committed work was redone, and
work selection starts only now. Two machines that wrote Beads before either
pulled: `docs/nogging/failure-recovery.md` and the `nogging-sessions` skill.
