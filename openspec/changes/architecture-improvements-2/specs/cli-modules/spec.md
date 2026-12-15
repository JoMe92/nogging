## ADDED Requirements

### Requirement: A command family moved out of the main CLI keeps its usage exactly

When a command family's parser and dispatch move from `scripts/nogg` into a
module, the help output, standard error and exit code of every subcommand path
SHALL stay byte-identical, with and without the launcher's help cache. The help
cache key SHALL cover every module that defines help text. The package SHALL
ship the module, and a help-only call SHALL still read no project
configuration or Git state.

#### Scenario: Help is unchanged after the move

- **WHEN** the ceremony family moves into its own module
- **THEN** `--help` for the top level and for each of `task-sizing`, `ceremony`, `fast-lane-check`, `triage`, `quick` and `lite` prints the same bytes and exit code as before, with a cold and with a warm help cache

#### Scenario: Editing a module refreshes cached help

- **WHEN** a module that defines help text changes after its help was cached
- **THEN** the next help call prints the new text

#### Scenario: Errors are unchanged

- **WHEN** `nogg triage` gets an invalid `--kind`, or `nogg quick` gets no title
- **THEN** standard error and the exit code equal those of the earlier release

#### Scenario: Help-only calls stay repository-free

- **WHEN** `nogg ceremony --help` runs from an empty directory without project configuration
- **THEN** it prints the usage and exits 0 without a configuration or Git error
