## ADDED Requirements

### Requirement: Every session has one state

Each entry of `nogg api sessions`, `nogg api session` and `nogg api watch` SHALL carry `state`, one of
`running`, `idle` or `ended`, derived by one rule: `ended` when the record has an end time, its
lifecycle is terminal or the live classification proves the process gone; `running` when not ended
and a turn is in progress or the session is starting; `idle` otherwise. `status` and `status_source`
SHALL stay unchanged and serve as the note after the state.

#### Scenario: A signalled Lead still up is idle

- **WHEN** a Lead's record says `running`, its latest signal is a fresh `done`, and no turn is in
  progress
- **THEN** its entry has `state` `idle` and `status` `done`

#### Scenario: A working Lead is running

- **WHEN** a Lead's live classification is `working`
- **THEN** its entry has `state` `running`

#### Scenario: A record left open is ended

- **WHEN** a record still says `running` but the live classification proves its process gone
- **THEN** its entry has `state` `ended`

### Requirement: Session counts use the one state

Every count of sessions that `nogg api` returns SHALL be a count by `state`. No reader SHALL count
lifecycle states of its own. `nogg api routing` SHALL list no session.

#### Scenario: Counts agree

- **WHEN** three sessions are `running`, four are `idle` and two are `ended`
- **THEN** every count in `nogg api` answers gives 3 running and 4 idle, and `nogg api routing` lists
  no session

### Requirement: `nogg api roadmap` returns the order of work

`nogg api roadmap` SHALL add an `order` section: the plan version; the steps, numbered from 1 with no
gaps, each with its open changes marked `recorded` or `suggested`; the dependencies between open
changes with their evidence; the recorded conflicts with their reasons; and a warning for every
recorded step that a dependency contradicts. The existing roadmap fields SHALL stay unchanged.

#### Scenario: A contradicted step warns

- **WHEN** B is recorded at step 1 and a new edge makes B depend on A, also at step 1
- **THEN** the order keeps B at step 1 and carries a warning that B now waits on A

#### Scenario: Existing roadmap fields are unchanged

- **WHEN** a client reads the roadmap fields it read before this change
- **THEN** they have the same names and values

### Requirement: Dependencies between changes are derived from open Beads

A change SHALL depend on another when one of its open Beads depends, by a `blocks` edge, on an open
Bead of the other, directly or through other open Beads, derived on every read. Closed Beads SHALL NOT
count. The evidence SHALL be the first such edge, as Bead ids with their task ids. A change with no
recorded step SHALL be suggested at the earliest step after every change it depends on.

#### Scenario: Parallel and then sequential

- **WHEN** changes A and B depend on nothing, and C and D each depend on A
- **THEN** the suggested order is step 1 with A and B, then step 2 with C and D

#### Scenario: Evidence is named

- **WHEN** C depends on A through Bead SPEC-c1 waiting on Bead SPEC-a1
- **THEN** the dependency from C to A carries SPEC-c1 and SPEC-a1 with their task ids

#### Scenario: A closed Bead does not hold work back

- **WHEN** C's only edge to A is from an open Bead of C to a closed Bead of A
- **THEN** C does not depend on A

### Requirement: `nogg api graph` returns the Beads graph and its layout

`nogg api graph` SHALL return, read-only, every Bead as a node (id, kind, change, task id, status,
issue type, priority, title cut to 120 characters, creation and close time), every dependency as an
edge with its type, a cluster per change plus clusters for human tickets and for other Beads by type,
and x and y for every node and cluster from a deterministic layered layout.

#### Scenario: The layout is deterministic

- **WHEN** `nogg api graph` is read twice over the same Beads
- **THEN** both answers have the same positions

#### Scenario: A dependency comes after what it waits on

- **WHEN** Bead SPEC-b depends on Bead SPEC-a in the same change
- **THEN** SPEC-b is in a later layer than SPEC-a

### Requirement: `nogg api graph` carries no person and is bounded

A node SHALL never carry an owner, assignee, creator, description or note, and titles SHALL pass the
existing redaction. The plan record of the order of work SHALL NOT be a node. Past 5000 nodes the
answer SHALL keep open nodes first, then the newest, and carry `truncated` and `total`.

#### Scenario: No person leaves the API

- **WHEN** a Bead has an owner and a creator address
- **THEN** its node has neither, and no field of the answer contains them

#### Scenario: A large graph is cut

- **WHEN** Beads holds 6000 Beads
- **THEN** the answer has 5000 nodes, every open Bead among them, and `truncated` true with `total`
  6000
