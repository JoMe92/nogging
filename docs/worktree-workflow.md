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

In a T3 thread or a worktree from `git worktree add` (created from `develop`),
adopt it with `worktree adopt --plan` instead (see
[Worktrees created by T3 or plain Git](#worktrees-created-by-t3-or-plain-git)).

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

## Worktrees created by T3 or plain Git

A worktree that a T3 thread or `git worktree add` created can serve as a
planning or implementation worktree once it is adopted:

```bash
scripts/nogg worktree adopt [<path>] --plan <planning-id> <description>
scripts/nogg worktree adopt [<path>] --bead <bead-id>     # a Bead you have claimed
```

`<path>` defaults to the current directory. Adopt records the worktree in the
main checkout's `.nogging/state/worktrees/`, with the origin `t3` when its path
lies under `/.t3/worktrees/` or `T3CODE_THREAD_ID` is set and not blank when it
adopts, and `git` otherwise (cleanup and `recover` read the record or the path,
never the caller's environment; a T3 with another base directory keeps worktrees in `<base>/worktrees/`,
and a T3 thread's shell has the variable; a wrong `t3` only keeps a directory, a
wrong `git` would delete T3's), and sets the planner or lead
commit identity, as `worktree plan` or `worktree implement` would. It renames a
branch that does not follow the convention to `plan/<planning-id>/<description>`
or the Bead's task branch (`feat/task-<area>-<number>`; a fast-lane Bead takes
`fix/fast-<bead-id>`, an unmapped one `chore/<bead-id>`). A T3 thread follows
its worktree after the rename. With `--keep-branch`, or when the branch already
tracks an upstream or exists on `origin`, the branch stays and adopt prints
`git push origin HEAD:<conventional>` instead. Adopt refuses the main checkout,
a worktree of another repository, a bare repository, a path Git does not list
as a worktree, a detached or protected branch, an existing conventional branch
and a path that already has a record.

After adoption `plan-begin`, `plan-end`, `task-done` and the pre-commit tick
check work there as in a worktree Nogging allocated. `recover` lists each
adopted worktree, and lists a linked worktree without a record as a NOTE with
its branch and the adopt command.

`worktree cleanup <record>` keeps its refusals for a dirty or unintegrated
worktree. For the origin `git` it is the normal cleanup. For the origin `t3` it
retires the record and deletes the branch only when no worktree has it checked
out; it never removes a directory under `.t3/worktrees/`, because T3 manages it
and removes it with the thread (T3 0.1.17 does that only through its worktree
cleanup settings, never on archive alone). When T3 already removed the
directory, cleanup retires the record once the branch is integrated or gone.

## After a merge

When the orchestrator has confirmed the merged head of its own task, it runs these commands
from the main checkout. Record the result on the Bead, including any `keep` reason. If the
session is still active, retry once it has finished. No timer or background watcher is needed.

```sh
git fetch origin
./scripts/nogg worktree sweep --branch feat/task-abc-001 --remote --apply
```

Use the actual head name. Without `--apply` the command previews the same checks. Without
`--remote` it leaves origin unchanged. `--apply` requires an unfenced operator or orchestrator
and one named branch or an explicit `--all`. The sweep asks origin for its default branch and
current `develop` tip. A missing commit means fetch and try again. A stale local `develop`
or a closed PR alone cannot prove integration.

For **old branches**, first review the full preview. Use `--all` only on an explicit request
covering the whole selected set. In a shared repository, prefer `--branch <name>` for each
approved branch. `--include-unrecorded` includes other contributors' branches too. Nogging
cannot tell whether they are still needed by another machine or an open PR.

```sh
./scripts/nogg worktree sweep --remote --include-unrecorded
./scripts/nogg worktree sweep --branch fix/old-task --remote --include-unrecorded --apply
```

The totals count local and origin branches separately. If `git branch -r` still lists names
already deleted on the server, inspect `git remote prune --dry-run origin`. After reviewing
that separate list, `git remote prune origin` removes stale tracking refs in this clone.

- A normal sweep considers only recorded work. An implementation needs a closed Bead and
  an allocated record. A planner needs a planning commit, local reflog evidence that the
  branch advanced and a released lock. For an older branch without a record, only
  conventional names without a checkout qualify, and only
  with `--include-unrecorded`. To handle an unrecorded checkout, inspect it with `nogg recover`
  and follow the adoption rules above. Never infer ownership from a directory name.
- Main, master, develop, the remote default and `sync_protected_branches` stay. So do mismatched
  local and remote tips, different published names and work without provable ancestry.
  Inspect squash and rebase merges individually. No patch comparison authorizes deletion.
- Locked, in-use, dirty and ambiguous checkouts stay, including ignored files such as `.env`.
  Review retained files in place. The sweep never forces removal. T3 alone removes its
  directories. Unlike the single-record cleanup above, sweep keeps a T3 record while its
  checkout exists, so a later sweep can finish local cleanup.
- Deletion on origin uses a lease for the observed tip. If origin refuses, the local work
  stays. After a successful deletion the sweep rechecks local work before removing the
  checkout and the exact local ref. If anything changes, the batch stops. Earlier actions
  can already have succeeded. Preview again, inspect the reported item and retry after
  the cause is resolved. A repeat skips work already gone.

## Review changes

The agent classifies requested changes. Small, in-scope changes receive a Bead
and are resolved on the existing PR branch before CI is restored. Large or
uncertain architectural, interface, subsystem, or scope changes start a fresh
planning worktree and a new implementation cycle.
