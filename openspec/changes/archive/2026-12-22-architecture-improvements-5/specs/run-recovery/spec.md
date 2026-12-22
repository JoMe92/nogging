## ADDED Requirements

### Requirement: doctor and recover read each source once per call

Within one call, `doctor`, `validate`, `audit` and `recover` SHALL list the
tracker once, read Pi's login state, the orchestrator status and the Bead
owners once, and enumerate the session records once. A caller's change to
its copy of a record SHALL NOT reach another caller. Nothing SHALL be cached
across calls. Output and exit codes SHALL stay as before.

#### Scenario: Output is unchanged

- **WHEN** `doctor`, `validate`, `audit` and `recover` run in a temporary repository with several changes, stub tracker, stub Pi and stub session records, before and after this change
- **THEN** each prints the same bytes and exits with the same code

#### Scenario: One tracker list and one Pi login read

- **WHEN** `doctor` runs with a stub tracker and a stub Pi that count their calls
- **THEN** the tracker list is called once and Pi's login state is read once

#### Scenario: A shared record copy stays private

- **WHEN** one check changes its copy of a session record during a `doctor` call
- **THEN** a later check in the same call reads the record as it is on disk

### Requirement: Per-change checks use a fixed number of git processes

`recover`'s check for materialized but uncommitted changes and the read of the
task map at a reference SHALL each start a fixed number of `git` processes,
whatever the number of changes, and SHALL report the same findings as before.

#### Scenario: The number of git processes does not grow with changes

- **WHEN** `recover` runs in temporary repositories with 3 and with 30 changes that have mapped Beads
- **THEN** both runs start the same number of `git` processes for those two checks

#### Scenario: Findings are kept

- **WHEN** one change with mapped Beads has a dirty `tasks.md` and another was never committed
- **THEN** `recover` reports both as materialized but uncommitted, as before
