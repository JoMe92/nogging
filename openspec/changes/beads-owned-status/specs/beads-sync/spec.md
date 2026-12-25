## REMOVED Requirements

### Requirement: Closed mapped Beads are reconciled into OpenSpec

**Reason**: Task status lives only in Beads (requirement "Task status lives only in Beads").
`sync` no longer ticks a task or appends an execution-log entry; the archive record writes
both once, at archive (requirement "The archive record is written from Beads").

**Migration**: None for a repository. Rows and log entries an older `sync` wrote stay and are
still read. `nogg update` ships the read-only `sync`.

### Requirement: Closing a valid non-task Bead needs no checkbox

**Reason**: No Bead needs a checkbox any more. Requirement "task-done checks a closure and
changes no file" covers mapped, standalone, follow-up and fast-lane Beads alike, and keeps
the refusals this requirement had.

**Migration**: None. `task-done` keeps its name and exit codes for a closed or open Bead.

## MODIFIED Requirements

### Requirement: Materialization is idempotent across closed Beads

`scripts/nogg materialize` SHALL NOT create a second Bead for a task that already has a
mapped Bead, whatever that Bead's status, and SHALL NOT create a second epic for a change
that already has one. The check for an existing mapped Bead or epic SHALL list closed Beads as
well as open ones, so that running materialize again for a partly done change does not
duplicate the Beads of finished tasks. A run that finds nothing to create or update SHALL
write nothing.

#### Scenario: Re-materializing a partly-done change creates no duplicates

- **WHEN** every task of a change is already mapped to a Bead and some of those Beads are closed
- **AND** `scripts/nogg materialize <change>` runs again
- **THEN** no new Bead and no second epic is created

#### Scenario: Only a newly added task is materialized

- **WHEN** a change gains one new task and its other tasks are mapped to Beads that are now closed
- **AND** `scripts/nogg materialize <change>` runs
- **THEN** exactly one Bead is created, for the new task, as a child of the existing epic

### Requirement: Execution-log entries record closure evidence

Each execution-log entry, now written by the archive record, SHALL record the Bead ID, the
closure timestamp, the Bead's human-readable note after the privacy filter, and any
implementation commit references that can be found. When none can be found, the entry SHALL
still be written and SHALL say so.

#### Scenario: Entry includes commit references when present

- **WHEN** the archive record writes the entry of a closed Bead whose commits carry its token
- **THEN** the entry lists those commit references
- **AND** it holds the Bead ID, the closure timestamp and the Bead's note

#### Scenario: Entry is written even without a commit reference

- **WHEN** the archive record writes the entry of a closed Bead and no commit reference can be found
- **THEN** the entry is still written
- **AND** it says that no implementation commit reference was found

#### Scenario: The Bead note is preserved verbatim

- **WHEN** the archive record writes the entry of a closed Bead whose note passes the privacy filter
- **THEN** the note text appears in the entry without being reformatted or truncated

## ADDED Requirements

### Requirement: Task status lives only in Beads

A task's status SHALL be read only from its mapped Bead. While a change is live, no Nogging
command SHALL tick a task row or write an execution-log entry under `openspec/`. A task row
SHALL keep the form `- [ ] TASK-<ID> …`. A row ticked before this requirement SHALL stay valid
and be read. Archive readiness SHALL be computed from Beads alone, as `doctor` already does.

#### Scenario: Closing a Bead changes no plan file

- **WHEN** a Lead closes a mapped Bead and runs `task-done`
- **THEN** no file under `openspec/` changes and nothing is staged

#### Scenario: Parallel Leads of one change do not conflict

- **WHEN** two Leads close Beads of the same change on separate branches and both branches are merged
- **THEN** neither branch has a change under `openspec/` and no merge conflict arises in `tasks.md`

#### Scenario: A legacy ticked row is still read

- **WHEN** a live change has a row ticked by an older `task-done` and its Bead is closed
- **THEN** validation, the mapping audit and the archive readiness accept it

### Requirement: Sync reconciles without writing the plan

`sync` SHALL keep its mapping audit, its quarantine of affected changes, its mapping health
and its last-success record. It SHALL write no file under `openspec/` and SHALL make no
commit. The timer and `/sync-now` SHALL keep calling it.

#### Scenario: Sync with closed Beads makes no commit

- **WHEN** some mapped Beads are closed and `sync` runs
- **THEN** no file under `openspec/` changes, no commit is made, and the last-success record is updated

#### Scenario: A mapping defect is still reported

- **WHEN** one change has a malformed mapping and `sync` runs
- **THEN** that change is named as quarantined and the run exits as a partial sync, as before

### Requirement: task-done checks a closure and changes no file

`nogg task-done <id>` SHALL succeed for a closed Bead that is validly mapped to a task, or is a
standalone, follow-up or fast-lane Bead within its limits, and SHALL print that status lives in
Beads and there is nothing to tick. It SHALL refuse an open Bead, an invalid or unreadable
mapping and a fast-lane Bead over its limit, with the reasons it gives today. It SHALL change
no file, stage nothing and send no request to a sandbox broker. Running it twice SHALL give
the same result.

#### Scenario: A closed mapped Bead passes without a write

- **WHEN** `task-done` runs for a closed Bead mapped to a live task
- **THEN** it exits 0, the working tree and the index are unchanged, and no broker request is sent

#### Scenario: An open Bead is refused

- **WHEN** `task-done` runs for a Bead that is not closed
- **THEN** it exits non-zero, names the status, and changes nothing

#### Scenario: A fast-lane violation still refuses

- **WHEN** a closed fast-lane Bead's branch exceeds the configured limit and `task-done` runs
- **THEN** the existing refusal applies

### Requirement: A change has one epic

`materialize <change>` SHALL find or create one Bead of type `epic` for the change, labelled
`openspec:change:<change>` and `openspec:epic`. Such a Bead SHALL be a valid mapping that
satisfies no task and blocks only through explicit edges. Archive readiness SHALL ignore it.

#### Scenario: The first materialize creates the epic

- **WHEN** `materialize` runs for a change with no epic
- **THEN** one epic is created, titled with the change name and the proposal's title, with spec id `openspec/changes/<change>`, the proposal's "Why" section as description (cut at 4 000 characters with a pointer to the file) and the design file as design field
- **AND** every task Bead it creates is a child of that epic

#### Scenario: A second epic is refused

- **WHEN** a change already has two Beads labelled as its epic, or its epic also carries a task label
- **THEN** materialize refuses that change, names the Beads, and creates nothing

#### Scenario: The epic does not hold back the archive

- **WHEN** every mapped task Bead of a change is closed and its epic is open
- **THEN** `doctor` reports the change ready to archive

### Requirement: A materialized task Bead is complete

Each task Bead that `materialize` creates SHALL carry, as plain text from the plan, enough for a
Lead to start from `bd show`: a description, acceptance criteria, a spec id, a design pointer,
its tier and security labels and the change epic as parent.

#### Scenario: A Lead starts from the Bead

- **WHEN** `materialize` creates the Bead of a task tagged `[complex] [security]` that cites Decision 2 and names one capability
- **THEN** its description is the task's whole block with a first line naming `tasks.md`
- **AND** its acceptance criteria are the row's behaviour sentence and its `Tests:` and `Check:` text
- **AND** its spec id is `openspec/changes/<change>#<TASK-ID>`
- **AND** its design field names the design file, Decision 2 with its heading and that capability's delta file
- **AND** it carries the labels it carries today plus `tier:complex` and `security`, and the epic is its parent

#### Scenario: The epic's labels are not inherited

- **WHEN** a task Bead is created as a child of the epic
- **THEN** it carries no `openspec:epic` label

#### Scenario: The change's Beads are listed by spec id

- **WHEN** `bd list --spec openspec/changes/<change>#` runs after materialize
- **THEN** it lists exactly that change's task Beads

### Requirement: Dependencies come from the plan

A task block MAY carry `Depends on:` with TASK IDs of this or another live or archived change, or
Bead IDs. `nogg validate <change>` SHALL check the TASK IDs from the files alone, and Bead IDs
only when Beads is reachable. `materialize` SHALL resolve every id before its first write and add
each missing `blocks` edge. A task without the field SHALL get no edge from materialize.

#### Scenario: A plan edge becomes a Beads edge

- **WHEN** TASK-X-002 says `Depends on: TASK-X-001.` and the change is materialized
- **THEN** the Bead of TASK-X-002 is blocked by the Bead of TASK-X-001

#### Scenario: An unknown task is refused before any write

- **WHEN** a task names a TASK ID that exists in no `tasks.md`
- **THEN** `nogg validate <change>` and `materialize` refuse, naming the ID, and no Bead is created

#### Scenario: A self edge or a cycle is refused

- **WHEN** a task names itself, or two tasks of a change each name the other
- **THEN** `nogg validate <change>` refuses and names them, also with Beads unreachable

#### Scenario: A task of an unmaterialized change is refused

- **WHEN** a task names a task of another change that has no Bead yet
- **THEN** materialize refuses the change, names the ID, and creates nothing

### Requirement: A changed plan is reconciled into open Beads

Running `materialize <change>` again SHALL bring the fields the plan owns into each mapped Bead
that is not closed: title, description, acceptance criteria, spec id, design field, the `tier:`
and `security` labels and the parent. It SHALL never change a closed Bead, nor any Bead's status,
assignee, priority, notes or other labels, and SHALL never remove an edge.

#### Scenario: An open Bead follows a changed task

- **WHEN** a task's text changes after its Bead was created and the Bead is open
- **AND** `materialize <change>` runs
- **THEN** the Bead's description and acceptance criteria match the new text, its notes and status are unchanged, and one output line names the updated fields

#### Scenario: A closed Bead is left alone

- **WHEN** a task's text changes after its Bead was closed
- **AND** `materialize <change>` runs
- **THEN** the closed Bead is unchanged

#### Scenario: A hand-wired edge is kept

- **WHEN** an open Bead has a `blocks` edge its task's `Depends on:` does not name
- **AND** `materialize <change>` runs
- **THEN** the edge stays and materialize reports it

#### Scenario: An older change gets its epic

- **WHEN** a change materialized before epics existed has one open and one closed task Bead
- **AND** `materialize <change>` runs
- **THEN** an epic is created, the open Bead becomes its child, and the closed Bead is unchanged

#### Scenario: A removed task's Bead is reported

- **WHEN** a task left the plan while its Bead is open
- **AND** `materialize <change>` runs
- **THEN** the Bead is reported as an orphan and left unchanged

#### Scenario: Nothing differs

- **WHEN** the plan and the Beads already agree
- **THEN** materialize makes no tracker write

### Requirement: The archive record is written from Beads

`nogg archive-record <change>` SHALL write a ready change's Git record from Beads: one
execution-log entry per mapped Bead in task order and every mapped row ticked. It SHALL admit
only the planning lock's owner, by the write guard's own admission, and only a live change that
the completion check `doctor` uses reports ready. It SHALL stage and commit nothing.

#### Scenario: A ready change gets its record

- **WHEN** the planning lock's owner runs `archive-record` for a change whose every mapped Bead is closed
- **THEN** every row of its `tasks.md` is ticked, its `execution-log.md` holds one entry per Bead, and nothing is staged
- **AND** it prints the next steps: review, `openspec archive <change>`, `nogg validate`, the `planning` commit and closing the epic

#### Scenario: The record lets the archive run without a prompt

- **WHEN** `archive-record` has run for a change
- **AND** `openspec archive <change>` runs without `--yes`
- **THEN** it archives the change without reporting incomplete tasks

#### Scenario: A change that is not ready is refused

- **WHEN** a mapped Bead of the change is open and `archive-record` runs
- **THEN** it refuses, names the open Bead, and writes nothing

#### Scenario: A caller without the lock is refused

- **WHEN** `archive-record` runs in a checkout or session that does not own the planning lock
- **THEN** it refuses and writes nothing

#### Scenario: Entries an older sync wrote are not repeated

- **WHEN** a change's `execution-log.md` already holds the entry of one closed Bead
- **AND** `archive-record` runs
- **THEN** that entry appears once and the other Beads get one entry each

#### Scenario: A second run is a no-op

- **WHEN** `archive-record` runs again after a complete record
- **THEN** it changes nothing and says so
