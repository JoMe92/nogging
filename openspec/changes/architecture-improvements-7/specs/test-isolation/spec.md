## ADDED Requirements

### Requirement: A fixture's planning commands never reach the source repository

A test that loads `scripts/nogg` from the source checkout and points it at a
fixture SHALL NOT create, change, rename or remove any file under the source
repository's main checkout's `.nogging` directory through a planning stop,
`plan-begin`, `plan-end`, `doctor`'s sentinel bootstrap or a ticket lock. A
regression test SHALL prove this by recording the paths written during those
calls, not by comparing the directory before and after, so a live planner on
the same host cannot change its result.

#### Scenario: A live planner keeps its boundary while the planning suites run

- **WHEN** a planner holds the planning lock of a repository and that repository's planning suites run through `scripts/test`
- **THEN** the repository's sentinel is not written and the planner can still write under `openspec/`

#### Scenario: Writes are recorded, not compared

- **WHEN** the regression test runs a fixture planner's stop, `plan-end`, `plan-begin`, the sentinel bootstrap and a ticket lock in-process
- **THEN** every path it records as written lies inside the fixture

### Requirement: Planning suites wait for events, not for a fixed short time

A planning test that waits for a launched process to report something SHALL
wait until it appears or a deadline long enough for a cold start under load
passes, and SHALL continue as soon as it appears.

#### Scenario: A slow cold start still passes

- **WHEN** a launched planner takes several seconds to print that it acquired the planning lock
- **THEN** the suite waits for the line and passes
