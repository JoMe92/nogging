# Nogging with T3

T3 can host planning and implementation threads without starting a Nogging session.
The same OpenSpec, Beads and Git boundaries apply. This integration is based on T3
0.1.17; the live acceptance run remains separate from the source-based checks.

## Install and set up

Install Nogging in the repository as described in the Installation guide of the Nogging package (`docs/installation.md`),
then run `./scripts/nogg doctor`. `init` and `update` create or refresh the
Nogging worktree setup entry in `t3.json`, preserving other entries. An invalid
file is reported and left untouched. The entry is `./scripts/nogg t3 setup`, run
synchronously: it checks the linked worktree, Beads access and Git hooks, then
prints the next commands. It never starts or restarts Dolt.

**Two first commits.** `init` leaves the payload uncommitted and prints how to commit it
through the hooks, without `--no-verify`. First the scaffold, with the `install` writer
(`git add openspec && NOGGING_WRITER=install git commit -m "chore(install): scaffold openspec" -m
"Nogging-Writer: install"`). Then one Bead for the install, `bd create "Install Nogging" -t task
--silent`, and the rest of the payload with its token in the subject:
`git add -A && git commit -m "chore(install): add the Nogging payload [<bead-id>]"`. Read
`git status` first: `git add -A` also stages your own untracked files, such as a `.env`, so leave out
any file that is not from the install and stage the rest by path. The Installation guide of the
Nogging package (`docs/installation.md`) describes the same two commits under "The first install commit".

**One-time import.** T3 0.1.17 reads the scripts of `t3.json` only after a person
uses **Import from t3.json** in the project's settings in T3, once per project;
until then T3 runs no setup script. Nogging does not write T3's data to do this
for you. `init`'s next steps and `doctor` name the step. Nothing depends on it:
the planning, adopt and Lead commands run their own checks, and an agent runs
`./scripts/nogg t3 setup` by hand in a new worktree before proceeding.

After the import T3 skips setup scripts for a worktree an agent creates unless the
thread is in Full access with the default interaction mode; run
`./scripts/nogg t3 setup` by hand there too. Investigate any failure rather than
bypassing it.

## Adopt and plan

In the linked worktree, adopt it before work:

```sh
./scripts/nogg worktree adopt --plan <planning-id> <description>
./scripts/nogg plan-begin
```

Adopt records the origin `t3` when the path lies under `/.t3/worktrees/` or
`T3CODE_THREAD_ID` is set and not blank, so a T3 with another base directory
(`<base>/worktrees/`) is never cleaned up by `worktree cleanup`; otherwise the
origin is `git` and cleanup removes the directory. Cleanup reads the recorded origin,
not `T3CODE_THREAD_ID`, so running it in a thread never keeps a `git` worktree.

A Nogging session owns the lock if present; otherwise the T3 thread identified
by `T3CODE_THREAD_ID` owns it. If the provider's shell does not supply that
variable, use a terminal owner instead: `./scripts/nogg plan-begin --owner
<label>` with a kebab-case label. Do not pass `--owner` in a session or T3
thread. Planning outside a session requires a linked worktree, not the main
checkout. Only the owner in that checkout may write and commit the plan or end
its lock. Validate and commit the plan as planning writer before materializing
Beads, then run `./scripts/nogg plan-end`; see [Planning](operating-model.md#planning-only).

A thread ID is an environment claim, not proof against a hostile process running
as the same user. Guards, commit checks and review are backstops, not a sandbox.
Execution agents never write `openspec/`, including by shell. See the
[security model](security-model.md).

## Delegate a Lead

For an authorized, ready Bead, have the parent run `./scripts/nogg bead delegate
<id>` and pass its complete text to `delegate_task` with `isolation:"worktree"`.
The child claims the Bead itself and adopts its worktree with `./scripts/nogg
worktree adopt --bead <id>`. It follows the handed-off task and staged test,
commit, evidence, close and task-done rules; it does not edit OpenSpec. It returns
four headings: `Commits:`, `Tests:`, `Open points:` and `PR:`. The final message
names the PR or the committed branch if not pushed, instead of a session signal.
The `Commits:` line holds the commit SHAs only, nothing else on that line. The
parent validates and records the response with `./scripts/nogg bead return
<id> --file <path>` (or `--file -` for standard input), run from the main checkout
or the Bead's worktree, not from a planning worktree. Keep progress breadcrumbs
and evidence notes on the Bead throughout.

## Schedules and cleanup

The four prompts under `templates/t3/schedules/` cover ready work, progress,
issue triage and security review. Use them with T3 `schedule_task`; they read
first, report briefly, do not merge or write OpenSpec, and start work only via
the authorized flow. They do not enable Nogging's loops.

After integration, use `./scripts/nogg worktree cleanup <record>` as described
in [Worktree workflow](worktree-workflow.md). For a T3 worktree Nogging retires
the record but does not remove T3's directory; T3 manages it with the thread.
In 3.x Nogging's session supervision, session signals, session wake and its
orchestrator remain session-based; a T3 thread does not become a Nogging session.
