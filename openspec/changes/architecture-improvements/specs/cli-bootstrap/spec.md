## ADDED Requirements

### Requirement: Help-only CLI calls avoid repository setup

The Nogging CLI SHALL display top-level and command-group usage without
requiring repository configuration or canonical Git worktree discovery.
Help text and exit status SHALL remain stable. Commands that need project state
SHALL retain their existing validation and refusal behavior.

#### Scenario: Top-level help works without project configuration

- **WHEN** `./scripts/nogg --help` runs with a missing or invalid project config
- **THEN** it prints the CLI usage and exits successfully
- **AND** it does not report a configuration or Git repository error

#### Scenario: Command-group help works without project configuration

- **WHEN** `./scripts/nogg session --help` runs with a missing or invalid project config
- **THEN** it prints the session usage and exits successfully
- **AND** it does not report a configuration or Git repository error

#### Scenario: Project command still validates project state

- **WHEN** a command that needs project configuration runs with an invalid config
- **THEN** it refuses with the existing actionable configuration error
