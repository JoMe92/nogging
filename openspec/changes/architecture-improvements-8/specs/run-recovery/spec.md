## ADDED Requirements

### Requirement: Archive readiness classifies each Bead once per call

The list of changes ready to archive, which `doctor` and the Console's
release page show, SHALL classify each Bead's mapping once per call, not
once per live change. The changes it lists, the completion reason of a
scoped completion check and `doctor`'s output SHALL stay as before.

#### Scenario: Same changes, one classification per Bead

- **WHEN** a tracker with several live changes, closed and open mapped Beads, follow-ups, a Bead with conflicting labels and a blocking dependency is read for archive readiness
- **THEN** the list of ready changes equals the list before this change, and each Bead's mapping is classified once

#### Scenario: doctor output is unchanged

- **WHEN** `doctor` runs against the fixtures of its golden snapshots
- **THEN** its output and exit code equal the snapshots

### Requirement: The commit check walks history only for a change missing from HEAD

`doctor` and `recover` SHALL treat a live change whose directory is in
`HEAD`'s tree as committed without walking history. They SHALL walk history
only for live changes whose directory is not in `HEAD`, stopping once all of
those are found. A change that was never committed SHALL still be reported
as before.

#### Scenario: Every change is in HEAD

- **WHEN** every live change directory is in `HEAD` and `recover` runs
- **THEN** no history walk runs and no change is reported as never committed

#### Scenario: A change that was never committed

- **WHEN** one live change directory is untracked and the others are in `HEAD`
- **THEN** `recover` reports that change as materialized but never committed, as before

#### Scenario: A change removed from HEAD but in history

- **WHEN** a live change directory is in the working tree, was committed earlier and was deleted from `HEAD`
- **THEN** the history walk finds it and it is not reported as never committed
