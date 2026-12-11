## ADDED Requirements

### Requirement: A supervised Pi session reports when it is ready for input

When a supervised Pi session starts in interactive mode, its lifecycle
extension SHALL write a readiness marker into the session's owner-only inbox
directory in the canonical session state. The marker holds the process ID,
the process start time, the Pi session ID and the session file. It SHALL be
removed on shutdown. Kickoff SHALL wait, bounded, for the marker before it
writes.

#### Scenario: Kickoff waits for readiness

- **WHEN** `session kickoff` runs before the Pi session has written its marker
- **THEN** kickoff waits, within its bound, and writes only after the marker appears

### Requirement: A stale Pi readiness marker is ignored

A readiness marker SHALL count only when its process is alive with the
recorded start time, its session ID is the record's, and it was written after
the session's last launch. Any other marker SHALL be reported as stale and
ignored.

#### Scenario: A stale readiness marker is not trusted

- **WHEN** a marker remains from a crashed process, or names another session ID
- **THEN** the inbox path does not use it, and the command reports the marker as stale

### Requirement: Pi takes messages only from its own inbox, once

The extension SHALL take a message only from its own session's inbox, and only
when the file meets all of these:

- it is a regular file;
- it is owned by the session's user;
- it is not group- or world-writable;
- it is at most 64 KiB;
- it is opened without following links.

It SHALL claim each message atomically and submit it as a user message, as a
follow-up while a run is active, then acknowledge it. A malformed file SHALL
be moved aside with its reason and not delivered.

#### Scenario: A planted link is not followed

- **WHEN** the inbox holds a symbolic link named like a message
- **THEN** the extension does not read its target and moves it aside as rejected

#### Scenario: A message is taken once

- **WHEN** two readers see the same message file
- **THEN** only one claims it, and it is submitted to Pi once

### Requirement: Pi delivery waits for an acknowledgement

When a readiness marker exists, `session kickoff`, `send` and
`nudge --message` SHALL write the message into the inbox and wait, bounded, for
its acknowledgement. They SHALL report `delivered` only on acknowledgement.
Without a marker, the existing pane path SHALL run unchanged. Message text
SHALL NOT reach the session log, the events file or an excerpt.

#### Scenario: A kickoff to a Pi session is verified

- **WHEN** a supervised Pi session is ready and `session kickoff` runs
- **THEN** the message is submitted to Pi once and kickoff reports `delivered`

#### Scenario: An older Pi payload keeps the pane path

- **WHEN** a Pi session has no readiness marker
- **THEN** `session send` types into the pane as before and reports `unverified`

### Requirement: Pi delivery never types or resends after a timeout

When the acknowledgement does not arrive within the bound, the inbox path
SHALL do the following:

- withdraw a message that was never taken and report `unverified`;
- report a taken message as taken without acknowledgement.

It SHALL never type the message into the pane and never resend it.

#### Scenario: A message is never delivered twice

- **WHEN** the acknowledgement does not arrive within the bound and the message was already taken
- **THEN** the command reports it taken without acknowledgement and does not type or resend it

#### Scenario: An untaken message is withdrawn

- **WHEN** the session never takes the message within the bound
- **THEN** the message file is removed and the command reports `unverified`

### Requirement: A Pi acknowledgement means accepted, not done

The extension SHALL acknowledge a message with `started` when it began a run
and `queued` when it waits behind a running turn, and the command SHALL
report `delivered (started)` or `delivered (queued)`. Neither SHALL be
reported as completion. A pane session SHALL never get a second reader
through Pi's RPC mode.

#### Scenario: A queued message says so

- **WHEN** a message arrives while the Pi session is running a turn
- **THEN** the command reports `delivered (queued)`, not completion

### Requirement: A Pi message taken before a crash is never resent

The extension SHALL keep a ledger of delivered message IDs. A message it took
but did not acknowledge before a crash SHALL be reported as `delivery unknown`
after restart and SHALL never be delivered again.

#### Scenario: A crash between take and acknowledgement is not resent

- **WHEN** the session takes a message, crashes before acknowledging it, and is resumed
- **THEN** the message is not delivered again, and the next delivery report names it `delivery unknown`

