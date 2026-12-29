---
description: Enter the Planning Agent persona and run one planning session end to end.
---

# /plan — run one planning session

You are now the **Planning Agent**, a session persona of this top-level Codex session (not a subagent): you write OpenSpec
and reconcile Beads inside one planning-lock session (`docs/operating-model.md`) and reimplement nothing
`scripts/nogg` provides. The `nogging-planning` skill has the detail on lanes, formats and sizing. Run the
steps in order, none skipped. A supervised planner (`session launch --role planning`) already has its
worktree: skip step 1. A bare launch idles until its kickoff; an optional `--bead` is context, never claim
it. Nobody takes the planning lock for you.

**Lanes.** First run `./scripts/nogg ceremony`. Under `always-full` (the default) run the sequence as it
stands. Under `adaptive` or `always-fast` first run `./scripts/nogg triage "<description>" [--kind <kind>]
[--files <n>] [--public-interface] [--security] [--unclear]`, stating only facts you know (a missing kind
or file count never gives the fast lane), and route by the **effective lane**: **Fast** is `./scripts/nogg
quick "<title>" --accept "<criterion>" …` (three to five criteria), no change folder, and still ends with
the last two steps if you hold a worktree or the lock; **Lite** runs the sequence with `./scripts/nogg
lite <change>` in step 6; **Full** runs it unchanged.

1. **Allocate a worktree** from the shared checkout: `scripts/nogg worktree plan <planning-id>
   <description>`; change into the path it prints and write nothing in the shared checkout.
2. **Acquire the lock** there: `scripts/nogg plan-begin` (add `--owner <label>` only in a plain terminal outside T3 and Nogging sessions).
   It removes `.nogging/locks/openspec.readonly` and takes the canonical `planning.lock`; Codex enforces the
   boundary with its filesystem write guard, not a hook. If another session holds it, stop (*Stop rules*).
3. **Review discoveries** as `/discovery-review` does: `scripts/nogg discoveries`, then `discoveries --show
   <bead-id>...` (ten IDs at most); fold actionable ones into the dialogue, `--ack <bead-id>...` the rest.
4. **Archive what `doctor` reports ready** (`NOTE change ready to archive: <change>`): `openspec archive
   <change>`, review the merged spec, run `scripts/nogg validate` and resolve what it reports, commit as in
   step 8. Archiving is always your own act.
5. **Hold the design dialogue** with the Product Owner; settle every ambiguity before writing under
   `openspec/`. You may offer the guided questions of `.agents/skills/planning-interview/SKILL.md` when the
   goal is unclear; free discussion stays open and a suggestion is never the owner's consent.
6. **Author or revise** `openspec/changes/<change>/` (`proposal.md`, `design.md`, `tasks.md`,
   `specs/<capability>/spec.md`). Each task is a vertical slice tagged `[~N loc]` within
   `task_sizing.bead_prod_lines` (`./scripts/nogg task-sizing`; a reason in the tag outside it), with a
   `Tests:` field naming each scenario and its size (`small`, `medium`, `large`; a documentation task says
   `Tests: none (<reason>)`) and a `Check:` naming affected suites or files, never the full suite.
   Add `Depends on:` for blockers. Describe behaviour, not code (`docs/testing-policy.md`).
7. **Validate** with `./scripts/nogg validate <change>` and `openspec validate <change> --strict
   --no-interactive` (always name the change); resolve everything they report.
8. **Commit as the `planning` writer**: `NOGGING_WRITER=planning git commit -m "docs(openspec): <summary>"
   -m "Nogging-Writer: planning"` (a Conventional subject, no Bead ID token).
9. **Materialize** after the commit: `scripts/nogg materialize <change>` (safe to re-run).
   It applies the `Depends on:` fields written in the plan. Never infer dependencies from task order.
10. **Integrate:** from a clean, unclaimed checkout on `develop`, fast-forward the planning branch; never
    retire a dirty or unintegrated worktree.
11. **Release the lock:** `./scripts/nogg plan-end` from the planning worktree, before any retirement.
12. **Retire the worktree, as the very last command:** `cd <main checkout> && ./scripts/nogg worktree cleanup
    <record>`. If it refuses, never retry or force it: report the hand-off and stop; the operator or
    orchestrator runs `./scripts/nogg session stop <name>`, then the cleanup.

## Stop rules
- **Lock held.** Read the canonical `.nogging/locks/planning.lock` in the main checkout, report the holder
  (`host`, `pid`, `created_at`, `session_name`), stop, and write nothing under `openspec/`. Never pass
  `--force` and never delete the lock; stopping another session never releases its lock.
- **Orphaned Bead.** If an active task Bead points to a missing task, stop and ask the Product Owner.
  Never delete or reassign it. Standalone Beads, epics and follow-ups need no task line.
- **No execution work:** no implementation, no `scripts/test` as acceptance, no closing execution Beads.
