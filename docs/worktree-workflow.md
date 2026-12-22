# Worktree-based agent workflow

This page explains how agent runs are isolated in Git worktrees: one worktree
and one branch per planning or implementation run. It is for operators and for
agents following the workflow.

Every planning and implementation run owns one Git worktree and one branch.
The shared checkout is an integration surface, not an agent workspace.

## Planning

From a clean shared checkout, allocate a planning worktree from the latest
remote `develop`:

```bash
scripts/nogg worktree plan <planning-id> <description>
```

Change into the printed path, run `plan-begin` (in a plain terminal,
`plan-begin --owner <label>`; a session or a T3 thread owns the lock without
it), author and validate OpenSpec,
commit as the `planning` writer, materialize the Beads and wire their
dependencies explicitly. Fast-forward the planning branch into `develop` and
push `develop` before starting implementation. `plan-end` always precedes
worktree retirement: run it from the planning worktree as the lock's owner,
then, as the very last command, retire the worktree with `worktree cleanup`
from the surviving canonical checkout. Cleanup accepts only a clean,
integrated worktree:

```bash
scripts/nogg plan-end                                  # from the planning worktree
cd <main checkout>
scripts/nogg worktree cleanup <planning-record.json>   # last command
```

Validate with `scripts/nogg validate` plus `openspec validate <change> --strict
--no-interactive`. If cleanup refuses (the worktree is mounted into the
planner's sandbox, the caller's directory is inside it, or another session
works there), do not retry, force it or delete files by hand. Hand off:
`./scripts/nogg session stop <name>`, then `./scripts/nogg worktree cleanup <record>` from the canonical checkout, run by the operator or the Orchestration Agent.

## Implementation

Claim the assigned Bead first, then allocate its implementation worktree:

```bash
scripts/nogg worktree implement <bead-id> <type/change-slug>
```

Perform edits, validation, and Bead-tagged commits only in that worktree. Push
the branch and create or locate its pull request against `develop`:

```bash
scripts/nogg pr open --plan <change> --task <task-id> \
  --decision '<decision>' --validation '<check>' --limitation '<limitation>'
```

The PR record stores the earliest initial CI inspection time. After that time,
inspect required checks with `scripts/nogg pr ci`. Failed checks remain on
the same branch for diagnosis and repair; `ready_for_user_review` means stop
and ask the user to review. In the default pull-request flow it never means
self-merge. The one exception is an explicit `--full-access` launch for a named
change, which authorises the session to integrate that change into `develop`
itself; without that grant the agent leaves the merge to the user.

After user-directed integration, `worktree cleanup <record.json>` removes only
the exact clean worktree whose branch is contained in `develop`.

## Review changes

The agent classifies requested changes. Small, in-scope changes receive a Bead
and are resolved on the existing PR branch before CI is restored. Large or
uncertain architectural, interface, subsystem, or scope changes start a fresh
planning worktree and a new implementation cycle.
