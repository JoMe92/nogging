## ADDED Requirements

### Requirement: A model switch holds termination only in its own process

While a model switch restarts the orchestrator, `nogg orchestrator model` SHALL delay SIGTERM and
SIGINT until the stop-to-start window ends, and SHALL then act on them. Every program it starts SHALL
begin with the normal signal handling, not with those signals blocked.

#### Scenario: A program started in the window

- **WHEN** the restart starts a program during the window
- **THEN** that program's blocked-signal set does not hold SIGTERM or SIGINT

#### Scenario: A signal during the window

- **WHEN** SIGTERM arrives while the window is open
- **THEN** the switch finishes its restart first and the process then ends as SIGTERM asks
