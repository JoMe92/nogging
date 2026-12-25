## ADDED Requirements

### Requirement: The `/plan` archive step writes the archive record first

In `/plan`'s archive step, the planner SHALL run `nogg archive-record <change>` before
`openspec archive <change>`, commit the record with the archive as the `planning` writer, and
close the change epic after that commit. The step SHALL NOT pass `--yes` to `openspec archive`.

#### Scenario: A ready change is archived with its record

- **WHEN** `/plan` is invoked and `doctor` reports a change ready to archive
- **THEN** its archive record is written first, then the change is archived without `--yes` and validated
- **AND** the record and the archive are in one `planning` commit, after which the epic is closed
