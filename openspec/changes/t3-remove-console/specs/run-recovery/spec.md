## MODIFIED Requirements

### Requirement: Archive readiness classifies each Bead once per call

The list of changes ready to archive, which `doctor` shows, SHALL classify each Bead's mapping once per call, not
once per live change. The changes it lists, the completion reason of a
scoped completion check and `doctor`'s output SHALL stay as before.

#### Scenario: Same changes, one classification per Bead

- **WHEN** a tracker with several live changes, closed and open mapped Beads, follow-ups, a Bead with conflicting labels and a blocking dependency is read for archive readiness
- **THEN** the list of ready changes equals the list before this change, and each Bead's mapping is classified once

#### Scenario: doctor output is unchanged

- **WHEN** `doctor` runs against the fixtures of its golden snapshots
- **THEN** its output and exit code equal the snapshots
