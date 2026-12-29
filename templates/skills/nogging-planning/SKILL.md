---
name: nogging-planning
description: Running a planning session - the lane (fast, lite or full), the lite and full spec formats, task sizing, the Tests and Check fields, and the fixed order from plan-begin to worktree cleanup. Read it when you run a planning session, pick a lane, or write or size tasks.
---

# Planning: lanes, formats and the planning session

Only the Planning Agent writes `openspec/`, holding `.nogging/locks/planning.lock`.
The `/plan` commands and `.nogging/launch-prompts/planning.md` win over this summary.

## The lane

`./scripts/nogg ceremony` prints the mode; under `always-full` every task is full.
Otherwise `./scripts/nogg triage "<description>" [--kind …] [--files <n>]` picks:

- **Fast**: a small fix, refactor, test or config change in one or two files.
  `./scripts/nogg quick "<title>" --accept "<criterion>" …` makes one Bead with
  three to five criteria; no change is written.
- **Lite**: three or more files, or facts missing. `./scripts/nogg lite <change>`
  scaffolds a `proposal.md` with the completeness sections and a short `tasks.md`.
- **Full**: a feature, a public interface, security, anything unclear:
  `proposal.md`, `design.md`, `specs/` deltas and `tasks.md`.

A missing kind or file count never gives the fast lane; a `needs-spec` Bead goes
back through triage.

## Tasks

- Write behaviour and its check; paths, commands, flags and config keys, not functions.
- Size a vertical slice within `task_sizing.bead_prod_lines`
  (`./scripts/nogg task-sizing`). Tag each line `[~N loc]`, production lines only;
  outside the range give the reason (`[~80 loc: security fix]`); split one above it.
- `Tests:` names each scenario with a size, `small`, `medium` or `large`
  (`docs/nogging/testing-policy.md`); a documentation task says `Tests: none (<reason>)`.
- `Check:` names the affected suites or test files, never the full suite;
  `validate` and `materialize` refuse that.
- Write `Depends on:` with blocking task or Bead IDs. Never infer edges from order.

## The fixed order

1. `./scripts/nogg worktree plan <planning-id> <description>` from updated
   `origin/develop`, and work only there (a supervised planner gets it at launch).
2. Run `./scripts/nogg plan-begin`. Add `--owner <label>` only outside T3 and Nogging sessions.
3. Review discoveries: `./scripts/nogg discoveries`, then
   `./scripts/nogg discoveries --show <id>...`, `--ack` for those needing no change.
4. Write the change; validate with `./scripts/nogg validate <change>` and
   `openspec validate <change> --strict --no-interactive`, never bare.
5. Commit with `NOGGING_WRITER=planning` and the `Nogging-Writer: planning` trailer.
   Then run `./scripts/nogg materialize <change>` to apply the named edges.
6. Fast-forward the planning branch into `develop`.
7. `./scripts/nogg plan-end` from the planning worktree: it always precedes worktree
   retirement. Last, `./scripts/nogg worktree cleanup <record>` from the canonical
   checkout; if it refuses, report the hand-off and stop, never force it.

Stop, cleanup and recovery never release another session's planning lock, and a
held lock never makes `openspec/` writable for an execution role. Stop if a task Bead
points to a missing task. Never delete it. Standalone Beads need no task line.

**Done**: the change is committed and valid, its Beads materialized and wired, the
plan on `develop`, the lock released and the worktree retired or handed off.
