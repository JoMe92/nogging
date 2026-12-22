# Host capacity and test evidence

## Purpose

Keep test host load, agent admission and historical test evidence separately observable.

## ADDED Requirements

### Requirement: Warn about likely slow test temporary storage

Doctor SHALL report a nonfatal note when the effective temporary path is on a verified high-risk WSL storage configuration. It SHALL preserve the user's path and avoid a write benchmark or recommendation to exceed available memory.

#### Scenario: A WSL kernel uses a non-tmpfs test temporary directory

- **WHEN** a WSL kernel uses a non-tmpfs test temporary directory
- **THEN** the note explains the risk, current source and a reversible option with a memory and retention warning

#### Scenario: The filesystem cannot be determined or the path already uses tmpfs

- **WHEN** the filesystem cannot be determined or the path already uses tmpfs
- **THEN** no unsupported performance claim or automatic change is made

### Requirement: Set host-local limits for heavy tests

An operator SHALL be able to override only documented heavy-test capacity settings locally. Doctor and test output SHALL report the effective values and their source. All checkout paths on the same host SHALL use the same local settings and shared slot namespace.

#### Scenario: Two hosts have differing local settings for the same project

- **WHEN** two hosts have differing local settings for the same project
- **THEN** each uses its own validated capacity without changing tracked files

#### Scenario: A local setting is invalid or tries to override a command or authority

- **WHEN** a local setting is invalid or tries to override a command or authority
- **THEN** the override is ignored with a clear diagnostic and the safe tracked setting remains effective

### Requirement: Limit concurrent sessions separately from test capacity

A configured per-agent launch ceiling SHALL count applicable active and reserved sessions on the project host. Concurrent launches SHALL not exceed the ceiling. Test slots and provider quota decisions SHALL remain independent and existing sessions SHALL never be terminated to satisfy a lower cap.

#### Scenario: Two launch attempts race for one remaining agent slot

- **WHEN** two launch attempts race for one remaining agent slot
- **THEN** one is admitted at most and the other receives an actionable limit reason

#### Scenario: An agent is at capacity while another agent and the test host have spare capacity

- **WHEN** an agent is at capacity while another agent and the test host have spare capacity
- **THEN** only launches covered by that ceiling are refused and diagnostics explain its scope

### Requirement: Find a comparable full-suite timing baseline before handoff

The test report SHALL identify recent comparable full-run timing for the same revision, host and test configuration. It SHALL identify missing evidence and SHALL never turn a timing comparison into validation of a different change or an implicit full run.

#### Scenario: A matching recent successful full run exists

- **WHEN** a matching recent successful full run exists
- **THEN** the report shows its source, age, duration and scope without running tests

#### Scenario: The tree, host, command, environment or revision differs or provenance is incomplete

- **WHEN** the tree, host, command, environment or revision differs or provenance is incomplete
- **THEN** the comparison is marked unavailable or historical and required checks remain due

### Requirement: Identify costly test areas for human review

The existing test reports SHALL surface a bounded list of review candidates based on recorded runtime and observed test and production changes. Findings SHALL carry evidence, limitations and the existing test integrity rule. No test SHALL be removed, skipped or weakened by the report.

#### Scenario: An area has high measured runtime or unusually large test changes

- **WHEN** an area has high measured runtime or unusually large test changes
- **THEN** the report identifies the evidence and suggests manual inspection without declaring redundancy

#### Scenario: The source mapping is ambiguous, production changes are zero or timing is absent

- **WHEN** the source mapping is ambiguous, production changes are zero or timing is absent
- **THEN** the report states the missing fact instead of inferring an orphan, infinite ratio or need to delete
