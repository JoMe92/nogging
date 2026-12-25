## REMOVED Requirements

### Requirement: The example change round-trips OpenSpec to Beads to execution to sync

**Reason**: `sync` no longer ticks or logs a closure. Replaced by "The example change
round-trips OpenSpec to Beads to execution to the archive record".

**Migration**: `scripts/acceptance.sh` and `docs/acceptance.md` follow the new round-trip.

## ADDED Requirements

### Requirement: The example change round-trips OpenSpec to Beads to execution to the archive record

The acceptance procedure SHALL carry a canned example change through materialization, a
simulated execution and the archive record. Closing an example Bead and running the mechanical
sync SHALL change no plan file. The archive record SHALL be written once.

#### Scenario: Materialize creates one Bead per task

- **WHEN** the acceptance procedure materializes the canned example change
- **THEN** one epic and one Bead for each task in the example's `tasks.md` are created

#### Scenario: A closed example Bead changes no plan file

- **WHEN** one example Bead is closed and the mechanical sync runs
- **THEN** the example change's files are unchanged and no commit is made

#### Scenario: The archive record is written once

- **WHEN** every example Bead is closed and the archive record runs twice
- **THEN** after the first run every example task is ticked and the log holds one entry per Bead
- **AND** the second run reports that it changed nothing
