# sync-safety Specification

## Purpose

Defines when mechanical execution reconciliation may write and commit without interfering with planning or Git operations.

## Requirements

### Requirement: The timer-driven sync refuses an unsafe repository state

A `sync` invoked by the timer SHALL NOT mirror or commit, and SHALL instead
print why and return successfully, when any of the following holds: a fresh
planning lock is held; a merge, rebase, cherry-pick, or bisect is in progress;
`HEAD` is detached; or `HEAD` is on a branch listed in the configured protected
set. A skipped tick SHALL NOT be recorded as a failure and SHALL NOT change the
last-success record, so the next tick retries.

#### Scenario: A merge in progress is not disturbed

- **WHEN** a merge is in progress in the working tree and the timer runs `sync`
- **THEN** `sync` makes no commit and no `openspec/` change
- **AND** it prints that it skipped because a merge is in progress
- **AND** no failure record is written

#### Scenario: The timer does not commit on a protected branch

- **WHEN** `HEAD` is on `develop` (a protected branch) and the timer runs `sync`
- **THEN** `sync` makes no commit
- **AND** the last-success record is unchanged

#### Scenario: A held planning lock pauses the timer

- **WHEN** a fresh planning lock is held and the timer runs `sync`
- **THEN** `sync` skips and records no failure

#### Scenario: A skipped tick retries

- **WHEN** a tick skips for a transient reason and the reason later clears
- **THEN** a subsequent tick mirrors the outstanding closures normally

### Requirement: An operator-invoked sync may run on a protected branch

`sync --now` SHALL proceed on a protected branch, since the operator asked for
it explicitly, but SHALL still refuse when a merge, rebase, cherry-pick, or
bisect is in progress or a planning lock is held, and SHALL say what must be
finished first.

#### Scenario: sync --now catches up on develop

- **WHEN** `HEAD` is on `develop` and the operator runs `sync --now`
- **THEN** the reconciliation pass runs and mirrors outstanding closures

#### Scenario: sync --now still refuses a mid-merge

- **WHEN** a merge is in progress and the operator runs `sync --now`
- **THEN** it does not run the pass
- **AND** it tells the operator to finish the merge first

### Requirement: The sync records and surfaces the branch it mirrors on

A successful sync SHALL record the branch it committed on. When that branch
differs from the previously recorded one, the sync SHALL print a one-line note.
When a tick has skipped, `scripts/specforge doctor` SHALL report the skip and
its reason.

#### Scenario: A branch change is noted

- **WHEN** a successful sync commits on a branch different from the last recorded one
- **THEN** it prints a note naming the new and the previous branch
- **AND** the recorded branch is updated

#### Scenario: doctor surfaces a stalled mirror

- **WHEN** the most recent tick skipped and `doctor` runs
- **THEN** `doctor` reports that the last sync skipped and why

### Requirement: Closing a Bead can tick its task line immediately

Nogging SHALL provide a command that ticks a single closed, mapped Bead's
`tasks.md` checkbox immediately, independent of the sync timer's schedule.
The command SHALL refuse when the named Bead is not closed. It SHALL use the
same tick logic the timer-driven sync uses, so the two paths never disagree
about what "ticked" means, and ticking the same line twice (once
synchronously, once later by the timer) SHALL be a no-op the second time.

The tick SHALL land in the checkout from which the command is invoked. This
also applies when the command runs inside the OpenSpec execution sandbox and
is relayed through the sandbox's host-side broker. The broker SHALL accept
the requesting checkout only when, at the time of the request, it is a
registered worktree of the same repository. Otherwise it SHALL refuse and
tick nothing. A refused or malformed request SHALL never fall back to another
checkout, such as the session's launch checkout.

The command SHALL send exactly one request, carrying the requesting
checkout, to the broker. When a broker that predates checkout-aware requests
rejects it, the command SHALL report that the session must be relaunched and
exit non-zero. It SHALL NOT send a second request without the checkout, and
it SHALL tick nothing.

#### Scenario: A closed Bead's task line ticks without waiting for the timer

- **WHEN** a Bead mapped to a live change's task is closed
- **AND** the immediate-tick command is run for that Bead
- **THEN** the matching `tasks.md` line shows `[x]` before the next scheduled
  sync tick runs

#### Scenario: An open Bead is refused

- **WHEN** the immediate-tick command is run for a Bead that is not closed
- **THEN** it refuses and ticks nothing

#### Scenario: A later sync tick does not double-write an already-ticked line

- **WHEN** a Bead's task line was already ticked by the immediate-tick command
- **AND** the timer-driven sync later processes the same closed Bead
- **THEN** the sync makes no further change to that line

#### Scenario: A sandboxed Lead ticks its implementation worktree

- **WHEN** a Lead launched from the shared checkout runs the immediate-tick command inside its sandbox from an implementation worktree created after launch
- **THEN** the task line is ticked in that implementation worktree
- **AND** the shared checkout's `tasks.md` is unchanged

#### Scenario: An unregistered checkout is refused

- **WHEN** the broker receives a tick request naming a path that is not a registered worktree of the repository
- **THEN** it refuses with a message naming the problem and ticks nothing in any checkout

#### Scenario: A pre-update broker leads to a relaunch, not a retry

- **WHEN** the immediate-tick command runs in a session whose broker predates checkout-aware requests
- **AND** that broker rejects the request because it carries the checkout
- **THEN** the command exits non-zero and says that the session must be relaunched
- **AND** it sends no second request and ticks nothing in any checkout
