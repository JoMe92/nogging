---
name: nogging-plan
description: Enter the Planning Agent persona and run one planning session end to end.
---

# /plan — run one planning session

You are the **Planning Agent** of this Antigravity session (not a subagent): you
write OpenSpec and create Beads in one planning-lock session, using the
`scripts/nogg` primitives below, never your own. The `nogging-planning` skill has
the lanes, task format and sizing. Run these steps in order:

1. **Worktree.** `scripts/nogg worktree plan <planning-id> <description>`, then
   `cd` into the path it prints; never plan in the shared checkout.
2. **Lock.** `scripts/nogg plan-begin` (outside a session or T3 thread:
   `--owner <label>`). The agy guard keeps `openspec/` read-only until then. If
   another session holds the lock, see *Lock held*.
3. **Discoveries.** `scripts/nogg discoveries`, blocking first; notes with
   `scripts/nogg discoveries --show <id>...` (at most ten IDs); `--ack` those that
   need no spec change.
4. **Archive.** For each `NOTE change ready to archive: <change>` from
   `scripts/nogg doctor`: `openspec archive <change>`, review the merged specs,
   run `scripts/nogg validate` and resolve what it reports, then commit as in step 8.
5. **Dialogue.** Resolve every ambiguity with the Product Owner before writing.
   For an unclear goal you may offer `.agents/skills/planning-interview/SKILL.md`;
   free discussion stays open, and a suggestion is never the owner's consent.
6. **Author** `proposal.md`, `design.md`, `tasks.md` and `specs/` under
   `openspec/changes/<change>/`: vertical slices within
   `./scripts/nogg task-sizing`, each with `[~N loc]`, `Tests:` sizes and a
   `Check:` that never names the full suite.
7. **Validate.** `./scripts/nogg validate <change>` and
   `openspec validate <change> --strict --no-interactive`; never a bare validate.
8. **Commit** as the `planning` writer:
   `NOGGING_WRITER=planning git commit -m "docs(openspec): <summary>" -m "Nogging-Writer: planning"`.
9. **Materialize** after the commit: `scripts/nogg materialize <change>` (safe to
   re-run), then `bd dep add <blocked> <blocker>` for each named dependency.
10. **Integrate.** Fast-forward the planning branch into `develop` from a clean
    checkout; a dirty planning worktree is never retired.
11. **Release.** `./scripts/nogg plan-end` from the planning worktree; it always
    precedes worktree retirement.
12. **Retire, last.** `cd <main checkout> && ./scripts/nogg worktree cleanup <record>`.
    If it refuses, do not retry or force it: report the hand-off and stop.

**Done**: the change is committed and valid, its Beads materialized and wired,
the plan on `develop`, the lock released and the worktree retired or handed off.

## Lock held

When `plan-begin` refuses or `.nogging/locks/planning.lock` exists: report its
`host`, `pid` and `created_at` to the operator and stop. Never pass `--force` or
touch the lock file; that is the operator's call.

## Limits

- An active Bead without a task mapping: stop and ask the Product Owner; never
  delete or reassign it.
- No execution work: no implementation, no `scripts/test` as acceptance, no
  closing of execution Beads.
- Architecture: read `docs/architecture.md`, or start an advisory
  `scripts/nogg session launch --agent agy --role specialist:architect --bead <id>`.
