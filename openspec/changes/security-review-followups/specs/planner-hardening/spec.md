## ADDED Requirements

### Requirement: Planning turns are capped across the whole Console

The Console SHALL cap the planner turns running at once across all owners, in
addition to the per-owner cap, and SHALL refuse a turn over the cap with a named
code and no side effect. A running turn SHALL end when its device is revoked.

#### Scenario: The server-wide cap is reached

- **WHEN** the number of running planner turns across owners equals the cap and another owner starts a turn
- **THEN** the turn is refused with a named code, nothing starts, and an earlier owner's turn keeps running

#### Scenario: A revoked device stops its running turn

- **WHEN** an owner revokes a device while that device's turn is streaming
- **THEN** the stream ends and the turn is cancelled before the next heartbeat

### Requirement: The planner's readers refuse credential files

The planner's file readers SHALL refuse a path that names a credential file or
directory: `.netrc`, `.npmrc`, `.pgpass`, `.git-credentials`, `.ssh/`, `.aws/`,
`.gnupg/`, `.kube/config` and `.docker/config.json`, at any depth, in addition to
the existing private paths. The refusal names the rule and never reads the file.

#### Scenario: A credential file is refused

- **WHEN** the planner asks to read `.npmrc`, `sub/.netrc` or `.ssh/config`
- **THEN** the reader refuses before opening the file

#### Scenario: A similarly named source file is read

- **WHEN** the planner asks to read `docs/netrc-format.md`
- **THEN** the reader returns it

### Requirement: A guided interview record always has room for the owner to move on

An interview record SHALL stop growing before it reaches the private-state file
limit: asking a question or revising an answer SHALL be refused with a named
conflict once the record passes 48 KiB, and each question SHALL keep only its
latest revisions. Changing the mode, skipping, and reopening a question SHALL still succeed.

#### Scenario: The record is full

- **WHEN** an interview record is past 48 KiB and the owner asks another question
- **THEN** the route answers 409 with a named code and the record is unchanged

#### Scenario: A full record can still change mode

- **WHEN** the record is at that size and the owner switches the mode or reopens a question
- **THEN** the change is saved

### Requirement: Owner records are pruned, updated under a lock and written whole

An owner record with no active device and no draft SHALL be removed after a
grace period, so enrolment does not stop for good at the owner-folder limit. An
update of an owner record SHALL take a bounded lock, so two Console processes
sharing one state folder lose no device entry. A failed create SHALL leave no
partial file.

#### Scenario: An empty owner no longer counts

- **WHEN** the owner-folder limit is reached by owners with no active device and no draft, past the grace period
- **THEN** enrolment removes them and succeeds

#### Scenario: Two processes add a device

- **WHEN** two processes add a device to one owner at the same moment
- **THEN** both devices are in the record afterwards

#### Scenario: A create fails halfway

- **WHEN** writing a new state file fails
- **THEN** no file is left under its name

### Requirement: The conversation ledger holds its limits and its lock

After the conversation ledger of TASK-NCW-009 is on `develop`, its lock SHALL be
taken over by exactly one process when it looks stale and SHALL never block the
server while it waits, the reply text kept in memory for a turn SHALL stop
growing at the stored limit, a fork SHALL write its new chat under that chat's
lock, and the fork replay SHALL indent every Unicode line break.

#### Scenario: Two processes find a stale lock

- **WHEN** two processes judge the same lock stale at once
- **THEN** one takes it and the other waits or fails, and neither removes the other's new lock

#### Scenario: A reply longer than the stored limit

- **WHEN** a turn streams more reply text than the stored limit
- **THEN** memory holds no more than the limit and the stored reply is marked clipped

#### Scenario: A fork replays a line separator

- **WHEN** a forked turn's text holds U+2028, U+2029, U+0085, a vertical tab or a form feed
- **THEN** the replay indents each as a line break and injects no new instruction line
