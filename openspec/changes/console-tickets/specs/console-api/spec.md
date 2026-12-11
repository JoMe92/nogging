## ADDED Requirements

### Requirement: `nogg api` has read-only ticket, roadmap and evidence verbs

In addition to the stage-one verbs, `nogg api` SHALL accept `tickets`, `ticket <id>`, `roadmap` and
`evidence <bead> <sha256>`, with the same document envelope and exit codes, and a published schema and
example per verb under `schemas/console-api/v1/`.

#### Scenario: The ticket documents match their schemas

- **WHEN** `nogg api tickets`, `nogg api ticket <id>` and `nogg api roadmap` run against the test
  fixtures
- **THEN** each document satisfies its schema under `schemas/console-api/v1/`

### Requirement: Ticket verbs read Beads without starting or changing anything

The ticket, roadmap and evidence verbs SHALL read Beads only with `bd --readonly --sandbox` and Dolt
auto-start disabled. They SHALL never start Dolt, and SHALL change no Bead, session record or file
outside `nogg`'s own cache. A Dolt server that does not answer SHALL be the error
`beads_unavailable`.

#### Scenario: Reading tickets changes nothing

- **WHEN** `nogg api tickets` runs while the Dolt server is stopped
- **THEN** it prints an error document with `error.code` `beads_unavailable`, no Dolt server is
  started, and no Bead or file changes

### Requirement: Ticket answers carry no person data

No ticket, roadmap or evidence answer SHALL carry a field that names a person (owner, creator,
assignee, closer or actor). Every free-text field SHALL go through `nogg`'s redactor and secret
scrubber and lose control characters except line breaks. Every email address in it SHALL be replaced
by `<address>`.

#### Scenario: An address in a note is replaced

- **WHEN** a Bead's notes contain `someone@example.org`
- **THEN** `nogg api ticket <id>` shows `<address>` in its place

#### Scenario: Owner fields are left out

- **WHEN** a Bead has `owner`, `created_by` and `assignee` set
- **THEN** none of those fields or their values appears in `nogg api tickets` or `nogg api ticket`

### Requirement: `nogg api tickets` returns the board

`nogg api tickets` SHALL return every Bead that is not closed, plus the Beads closed within the last 14
days (at most 100). Each entry SHALL carry id, title, status, priority, type, labels, parent, ready
mark, open blocker and dependent counts, kind (`ticket` or `execution`), change, task id and, for a
human ticket, its stage.

#### Scenario: Execution Beads are marked

- **WHEN** a Bead carries `openspec:task:TASK-X-001` and another carries no `openspec:` label
- **THEN** the first has kind `execution` and the second kind `ticket`

#### Scenario: Old closed Beads are left out

- **WHEN** a Bead was closed 20 days ago
- **THEN** it is not listed

### Requirement: `nogg api tickets` reports the planning lock and launch settings

`nogg api tickets` SHALL also return whether the canonical planning lock is held and by which session,
the values of `console.max_leads`, `console.lead_access` and `console.planning_access`, and the number
of live Lead sessions of the checkout.

#### Scenario: A held lock is named

- **WHEN** a planning session holds the canonical planning lock
- **THEN** `nogg api tickets` reports the lock as held by that session's name

### Requirement: The ticket stage is derived from facts on every read

For a human ticket, `nogg api` SHALL derive its stage on every read and store nothing. The stages are
`none`, `planning`, `planner-ended`, `plan-review`, `in-work`, `review` and `done`, decided from the
ticket's planner session records, its `nogg:change:<change>` link, its release record, the Beads of
the linked change and its own status. A planner session for a ticket has role `planning` and planning
id `ticket-<id>` or `ticket-<id>-r<N>`.

#### Scenario: A live planner means planning

- **WHEN** a planning session `ticket-spec-ab12` is running and the ticket has no link
- **THEN** ticket `SPEC-ab12` has stage `planning`

#### Scenario: A planner that ended without a link

- **WHEN** the only planner session of a ticket has stopped and the ticket has no link
- **THEN** its stage is `planner-ended`

#### Scenario: A linked change with Beads awaits review

- **WHEN** ticket `SPEC-ab12` carries `nogg:change:board-filters`, that change exists on `develop` with
  three Beads, and no release is recorded
- **THEN** its stage is `plan-review`

#### Scenario: A released plan with open Beads is in work

- **WHEN** a ticket has a release record and its change still has an open Bead
- **THEN** its stage is `in-work`

#### Scenario: Every Bead closed means review

- **WHEN** a released ticket's change has all its Beads closed
- **THEN** its stage is `review`

#### Scenario: A closed ticket is done

- **WHEN** the ticket Bead is closed
- **THEN** its stage is `done`

### Requirement: `nogg api ticket` shows one ticket

`nogg api ticket <id>` SHALL return the Bead's listed fields plus its description and notes (each at
most 16 KiB; for notes the last 16 KiB), its dependencies and dependents with title and status, its
parent and its children. An unknown or malformed id SHALL be the error `unknown_ticket`.

#### Scenario: An unknown ticket is an error

- **WHEN** an operator runs `nogg api ticket SPEC-nope`
- **THEN** the document's `error.code` is `unknown_ticket` and the exit code is 1

#### Scenario: Long notes keep their end

- **WHEN** a Bead's notes are 40 KiB long
- **THEN** `nogg api ticket` returns their last 16 KiB

### Requirement: `nogg api ticket` shows a human ticket's plan and progress

For a human ticket, `nogg api ticket <id>` SHALL add a `plan` section and a `progress` section. The
`plan` section holds the linked change, its tasks with done mark and Bead status, the planner sessions
with live status, and the release record. The `progress` section holds, per Bead of the change, its
status, its Lead sessions with live status, and the latest signal.

#### Scenario: Progress shows a running Lead

- **WHEN** a released ticket's change has a Bead held by a live Lead session that is `working`
- **THEN** that Bead's progress entry names the session with status `working`

#### Scenario: The plan lists the change's tasks

- **WHEN** a ticket is linked to a change with three tasks
- **THEN** its `plan` section lists the three tasks with their done marks and Bead statuses

### Requirement: `nogg api roadmap` shows the changes and their tasks

`nogg api roadmap` SHALL return the changes under `openspec/changes/` without `archive/`. Each change
SHALL carry its name, a summary of at most 300 characters from its proposal, its tasks (id, done mark,
first sentence of at most 200 characters, tags, mapped Bead and its status), done and total counts,
state (`open`, or `done` when every mapped Bead is closed) and the human tickets linked to it.

#### Scenario: A task shows its Bead status

- **WHEN** a change's task `TASK-X-002` maps to a Bead in progress
- **THEN** the roadmap shows `TASK-X-002` with that Bead and status `in_progress`

### Requirement: The roadmap is ordered and lists recent archives

`nogg api roadmap` SHALL put changes with open tasks first, newest planning commit first, and done
changes last. It SHALL also list the ten most recently archived changes by name and date.

#### Scenario: Archived changes are not active

- **WHEN** a change exists only under `openspec/changes/archive/`
- **THEN** it is not among the active changes and appears among the recently archived ones
