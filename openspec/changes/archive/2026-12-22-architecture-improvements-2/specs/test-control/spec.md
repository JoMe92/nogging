## ADDED Requirements

### Requirement: Every staged run names its failed suites

`scripts/test` SHALL be able to write a result file naming each suite it ran,
its seconds and whether it failed. This repository's `changed`, `commit` and
`bead` stages and the shipped default stages SHALL pass that file to
`nogg test`, so each run record holds the failed suite names and the slowest
suites. `nogg test report` SHALL list the most often failing suites of its
window. A malformed result file SHALL NOT change a run's exit code or status.

#### Scenario: A failing suite is named

- **WHEN** a `changed` run fails because one of its two suites fails
- **THEN** the run record names that suite as failed and lists both suites with their seconds

#### Scenario: The report ranks failing suites

- **WHEN** one suite failed in three runs of the window and another in one run
- **THEN** `nogg test report` lists the first suite above the second, with counts 3 and 1 and the last failure time of each

#### Scenario: A broken result file

- **WHEN** the result file is truncated
- **THEN** the run keeps its exit code and status, and its record carries no suite detail

#### Scenario: A passing run

- **WHEN** every suite passes
- **THEN** the record has no failed names and still lists the slowest suites
