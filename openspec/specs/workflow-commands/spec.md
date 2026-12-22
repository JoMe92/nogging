# workflow-commands Specification

## Purpose

Defines canonical operator planning, discovery review and synchronization commands over Nogging workflow primitives.

## Requirements

### Requirement: The `/plan` command runs a complete planning session

The project SHALL provide a `/plan` command that creates an isolated planning
worktree and a dedicated planning branch from current `develop`, injects the
Planning Agent persona there, and drives one planning session in a fixed order:
acquire the planning lock, review pending discoveries, archive any change
`doctor` reports as ready (merging its `specs/` deltas and validating before
any new change content is authored), hold the design dialogue, author or
revise the OpenSpec change, validate it, commit the `openspec/` changes as the
`planning` writer, materialize its Beads, integrate the committed planning
branch into `develop`, and release the planning lock. The command SHALL NOT
perform execution work, write planning artifacts in the caller's shared
checkout, force a planning lock that another session holds, or remove a dirty
or unintegrated planning worktree.

#### Scenario: A planning session uses its own worktree

- **WHEN** `/plan` is invoked with no planning lock held
- **THEN** a dedicated planning worktree and branch from current `develop` are
  created before any `openspec/` file is written
- **AND** the pending discoveries are reviewed before the change is authored
- **AND** the planning lock is acquired only for that planning session

#### Scenario: A planning session follows the prescribed order

- **WHEN** planning artifacts are ready
- **THEN** the change is validated and committed before its Beads are materialized
- **AND** the committed planning branch is integrated into `develop` before a
  clean planning worktree is eligible for removal
- **AND** the planning lock is released at the end of the session

#### Scenario: A completed change is archived before new content is authored

- **WHEN** `/plan` is invoked and `doctor` reports a change ready to archive
- **THEN** that change is archived — its `specs/` deltas merged and the
  archive validated — before any new `openspec/` content is written for this
  session's own change

#### Scenario: Nothing is ready to archive

- **WHEN** `/plan` is invoked and `doctor` reports no change ready to archive
- **THEN** the session proceeds directly to the design dialogue with no
  archive step performed

#### Scenario: The planning lock is already held

- **WHEN** `/plan` is invoked and `.specforge/locks/planning.lock` is held by another session
- **THEN** the command reports the lock holder and stops
- **AND** it does not force or overwrite the lock

#### Scenario: An orphaned Bead halts the session

- **WHEN** during a `/plan` session an active Bead is found with no matching task mapping
- **THEN** the session stops and asks the Product Owner to resolve the orphan explicitly
- **AND** the Bead is not deleted automatically

### Requirement: The `/discovery-review` command triages discoveries without the planning lock

The project SHALL provide a `/discovery-review` command that lists every pending
discovery with blocking discoveries first and offers, per discovery, to carry it
into a planning session, acknowledge it so it stops being surfaced, or leave it
pending. The list SHALL be an index with one line per pending discovery, and
the command SHALL show the human-readable note of each discovery it walks the
operator through before offering the outcomes. The command SHALL NOT acquire
the planning lock and SHALL NOT write any file under `openspec/`.

#### Scenario: Pending discoveries are shown blocking-first

- **WHEN** `/discovery-review` is invoked and one or more discoveries are pending
- **THEN** the discoveries are listed as an index, one line each
- **AND** discoveries whose Bead status is `blocked` appear before the others

#### Scenario: A discovery's note is shown before its outcome is offered

- **WHEN** `/discovery-review` walks the operator through a pending discovery
- **THEN** it shows that discovery's human-readable note with `nogg discoveries --show <id>`
- **AND** only then offers to carry it, acknowledge it or leave it pending

#### Scenario: Review does not enter planning mode

- **WHEN** `/discovery-review` is invoked
- **THEN** no planning lock is acquired
- **AND** no file under `openspec/` is created or modified

#### Scenario: A discovery is acknowledged

- **WHEN** the operator chooses to acknowledge a discovery during `/discovery-review`
- **THEN** the discovery is recorded as acknowledged through the acknowledgement mechanism
- **AND** a subsequent `/discovery-review` no longer lists that discovery

### Requirement: The `/sync-now` command forces an immediate reconciliation

The project SHALL provide a `/sync-now` command that triggers a reconciliation
pass immediately rather than waiting for the timer. When a resident sync daemon
is running it SHALL be signalled to reconcile; otherwise a reconciliation pass
SHALL be run directly. When the sync lock is already held, the command SHALL
report the contention and exit without retrying.

#### Scenario: No daemon is running

- **WHEN** `/sync-now` is invoked and no sync daemon PID file names a live process
- **THEN** a reconciliation pass is run directly
- **AND** the result of the pass is reported

#### Scenario: A daemon is running

- **WHEN** `/sync-now` is invoked and a sync daemon PID file names a live process
- **THEN** that process is signalled to reconcile now
- **AND** the command reports that the running daemon was triggered

#### Scenario: The sync lock is held

- **WHEN** `/sync-now` runs a reconciliation pass while the timer holds the sync lock
- **THEN** the command reports that the lock is held
- **AND** it exits without retrying

### Requirement: Orchestration launches use a scoped supported permission path

Nogging SHALL document scoped supervised session commands for orchestrator child launches, preserve unrelated user permissions, and report missing permission prerequisites or unsupported classifier combinations through doctor. It SHALL NOT fall back to direct unsupervised agent invocation, silently change global permission modes, or install persistent services to make a launch succeed.

#### Scenario: Missing launch permissions

- **WHEN** an orchestrator lacks the supported launch permission setup
- **THEN** doctor names the missing setup and the deliberate supported remedy

#### Scenario: Permission denial

- **WHEN** a supervised child launch is denied
- **THEN** the caller reports the denial and does not create an unprofiled child

### Requirement: Planning validation names its change

`nogg validate <change>` SHALL report what decides whether the named live
change can be materialized and worked: its task-format and lite-spec findings,
its task-sizing and task-ID NOTEs, and every mapping defect that
`materialize <change>` would refuse. It SHALL exit 0 when nothing about the
change fails, whatever other changes hold, and SHALL state how many mapping
defects of other changes it left out.

#### Scenario: Another change's defect does not fail this change

- **WHEN** a change is valid and a Bead of another change has incomplete OpenSpec labels
- **THEN** `nogg validate <change>` exits 0 and prints one line saying it left out one defect of another change
- **AND** a bare `nogg validate` still fails and names that Bead

#### Scenario: A defect of this change fails it

- **WHEN** an open task of the named change has no Bead yet and its `Check:` demands the full suite
- **THEN** `nogg validate <change>` fails and names that task

#### Scenario: validate and materialize agree on mapping defects

- **WHEN** a mapping defect is repository-wide or scoped to the named change
- **THEN** `nogg validate <change>` fails on it and `materialize <change>` refuses it
- **AND** when the defect is scoped only to another change, `nogg validate <change>` passes and `materialize <change>` is not refused for it

### Requirement: Change validation stays local to the change

`nogg validate <change>` SHALL run no host check and write no file. A name
that is not a live change SHALL be refused with exit code 2. A bare
`nogg validate` SHALL behave as before. The `/plan` prompts SHALL validate the
planned change with `nogg validate <change>` beside
`openspec validate <change> --strict --no-interactive`.

#### Scenario: No host check and no write

- **WHEN** `nogg validate <change>` runs in a repository with no tmux, herdr, systemd or Pi and no OpenSpec sentinel
- **THEN** it reports only the change's findings and leaves every file as it was

#### Scenario: An unknown or archived change is refused

- **WHEN** `nogg validate <name>` names no live change
- **THEN** it exits 2 with a message naming `<name>`

#### Scenario: The planning prompts name the change

- **WHEN** a runtime's `/plan` prompt reaches its validation step
- **THEN** it runs `nogg validate <change>` and `openspec validate <change> --strict --no-interactive` for the planned change
