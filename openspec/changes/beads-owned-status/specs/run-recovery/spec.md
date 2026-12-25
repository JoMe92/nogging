## MODIFIED Requirements

### Requirement: doctor reports a change ready to archive

`doctor` SHALL report, as a NOTE, every live (non-archived) change under `openspec/changes/`
whose every mapped task Bead is closed, using the closed-inclusive Beads listing that
materialize uses and ignoring the change epic. The NOTE SHALL name the next command,
`nogg archive-record <change>`. It SHALL NOT fail `doctor` or change its exit code, like every
other advisory NOTE `doctor` prints.

#### Scenario: A fully-closed change is surfaced

- **WHEN** every task Bead mapped to a live change is closed
- **AND** `doctor` runs
- **THEN** it prints a NOTE naming that change as ready to archive and the `archive-record` command
- **AND** `doctor`'s exit code is unchanged

#### Scenario: A partially-closed change is not surfaced

- **WHEN** a live change has at least one open or in-progress mapped task Bead
- **AND** `doctor` runs
- **THEN** it does not report that change as ready to archive
