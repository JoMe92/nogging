## MODIFIED Requirements

### Requirement: Planning runs in an isolated worktree
The system SHALL require each planning session to begin from the current
`develop` ref in a dedicated Git worktree on a dedicated planning branch: one that
`worktree plan` creates, or a linked worktree that T3 or `git worktree add` created
from `develop` and `worktree adopt --plan` recorded. The planning branch SHALL be
uniquely named, identify the planning run and its subject, and not be shared with
another active agent. Planning artifacts SHALL be committed on that branch before it
is integrated into `develop`. The worktree SHALL carry the `planner` persona's commit
identity (the `commit-identity` capability), isolated from every other worktree.

#### Scenario: A planning request starts from develop
- **WHEN** an agent starts a planning session for a named change
- **THEN** it creates or adopts a dedicated worktree and planning branch from the
  current `develop` ref before writing planning artifacts

#### Scenario: Planning artifacts are isolated and integrated
- **WHEN** the planning session validates successfully
- **THEN** its artifacts are committed on the planning branch and that branch
  is integrated into `develop` before the planning worktree is cleaned up

#### Scenario: The planning worktree carries the Planner identity
- **WHEN** a planning worktree is allocated or adopted
- **THEN** its `user.name`/`user.email` are the `planner` persona's,
  isolated from every other worktree and the shared checkout

## ADDED Requirements

### Requirement: A worktree created by T3 or plain Git is adopted

`nogg worktree adopt [<path>] (--plan <planning-id> <description> | --bead <id>)`
SHALL record an existing linked worktree of this repository under
`.nogging/state/worktrees/`, with the origin `t3` when its path lies under
`/.t3/worktrees/` and `git` otherwise. It SHALL refuse the main checkout, a worktree of
another repository, a bare repository and a path that already has a record. It SHALL
set the commit identity `worktree plan` or `worktree implement` would set.

#### Scenario: A T3 worktree becomes a planning worktree

- **WHEN** `worktree adopt <t3-path> --plan t3a t3-foundation` runs on a clean T3 worktree
- **THEN** a record with origin `t3` and kind `planning` exists and the planner identity is set

#### Scenario: Adoption refuses the main checkout and foreign repositories

- **WHEN** `worktree adopt` names the main checkout or a worktree of another repository
- **THEN** it refuses and writes no record

### Requirement: A worktree adopted inside a T3 thread is origin t3

A T3 started with another base directory keeps its worktrees outside `/.t3/worktrees/`.
`worktree adopt` SHALL therefore record origin `t3` whenever `T3CODE_THREAD_ID` is set and
not blank in the adopting environment, whatever the path. Choosing `t3` only keeps a
directory; choosing `git` would let cleanup delete T3's own.

#### Scenario: A T3 worktree under another base directory is still origin t3

- **WHEN** `worktree adopt` runs with `T3CODE_THREAD_ID` set on a worktree under `<base>/worktrees/` where `<base>` is not `.t3`
- **THEN** the record has origin `t3` and a later `worktree cleanup` keeps the directory

#### Scenario: A plain Git worktree outside a thread is origin git

- **WHEN** `worktree adopt` runs without `T3CODE_THREAD_ID` (or with a blank one) on a worktree outside `/.t3/worktrees/`
- **THEN** the record has origin `git`

### Requirement: An adopted worktree gets a conventional branch

`worktree adopt` SHALL give the branch the conventional name
(`plan/<planning-id>/<description>`, or the Bead's task branch) when it does not
conform, so the pre-push hook and CI accept it. When renaming is not safe for the
worktree's origin it SHALL keep the branch and print the push refspec to the
conventional name.

#### Scenario: A t3 branch is renamed

- **WHEN** a T3 worktree on branch `t3/x` is adopted with `--plan t3a t3-foundation`
- **THEN** its branch is `plan/t3a/t3-foundation`, or the output names `git push origin HEAD:plan/t3a/t3-foundation`

### Requirement: The worktree commands work in an adopted worktree

`plan-begin`, `plan-end`, `task-done` and `worktree cleanup` SHALL work in an adopted
worktree as in one Nogging allocated. `recover` SHALL list a linked worktree without a
record as a note naming the adopt command.

#### Scenario: A plain Git worktree completes a task

- **WHEN** a worktree from `git worktree add` was adopted with `--bead SPEC-abc`
- **AND** the Bead is closed and `task-done SPEC-abc` runs there
- **THEN** the task checkbox is ticked and staged in that worktree and the pre-commit hook accepts it

#### Scenario: An unrecorded worktree is reported

- **WHEN** a linked worktree has no record
- **THEN** `recover` lists it as a note with its branch and the adopt command

### Requirement: Cleanup leaves a T3 directory to T3

Cleanup of an adopted worktree of origin `t3` SHALL keep today's cleanliness and
integration refusals, retire the record, delete the branch only when no worktree has it
checked out, and SHALL NOT remove the directory.

#### Scenario: Cleanup keeps the T3 directory

- **WHEN** an integrated, clean adopted worktree of origin `t3` is cleaned up
- **THEN** its record is retired, the directory is kept and the output says T3 removes it with the thread

#### Scenario: Cleanup of an adopted worktree still refuses unfinished work

- **WHEN** an adopted worktree is dirty or its branch is not in `develop`
- **THEN** cleanup refuses and leaves the record, worktree and branch intact
