## ADDED Requirements

### Requirement: The test commands keep their usage, refusals and records after leaving the main CLI

When the `test` and `run-quiet` commands move into their own module, their help,
standard error and exit code SHALL stay byte-identical for every command path
and refusal, with and without the help cache. A stage run SHALL record the same
fields, and doctor and `nogg api health` SHALL report the same testing lines.
The package SHALL ship the module, and a copy without it SHALL degrade as a copy
without the ceremony module does.

#### Scenario: Help is unchanged after the move

- **WHEN** `nogg --help`, `nogg test --help` and `nogg run-quiet --help` run before and after the move, with a cold and with a warm help cache, and from an empty directory
- **THEN** each prints the same bytes on standard output and standard error and exits with the same code

#### Scenario: Refusals are unchanged

- **WHEN** `nogg test` gets an option that its command does not take, or `nogg run-quiet` gets no `--` separator, an empty command or a command the session's deny rules forbid
- **THEN** standard error and the exit code equal those before the move

#### Scenario: A stage run records the same fields

- **WHEN** `nogg test changed` runs in a temporary repository with one passing and one failing suite
- **THEN** its run record has the same fields and values as before the move, apart from times and identifiers

#### Scenario: The nightly decision uses injected host facts

- **WHEN** the nightly suite checks the host load and core count
- **THEN** it passes those facts to the nightly decision without replacing any global of `scripts/nogg`
