## MODIFIED Requirements

### Requirement: The mechanical subset runs unattended in CI

The mechanical subset of the acceptance procedure SHALL run in CI on every pull request and
on every push to `main` and `develop`, with no LLM, no Beads backend, and no human input. It
SHALL fail the build if install, validate, materialize, or the sync round-trip regresses. It
SHALL run once per CI event, as a step of the one required CI job, and SHALL NOT be repeated by
a script test.

#### Scenario: CI runs the mechanical subset

- **WHEN** CI runs for a pull request, or for a push to `main` or `develop`
- **THEN** the mechanical acceptance subset executes without a Beads backend or human input

#### Scenario: A regression fails the build

- **WHEN** a change breaks install, validation, materialization, or the sync round-trip
- **THEN** the mechanical acceptance subset fails
- **AND** the CI build is marked failed
