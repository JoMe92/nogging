# cli-modules Specification

## Purpose
TBD - created by archiving change architecture-improvements-2. Update Purpose after archive.

## Requirements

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

### Requirement: The worktree and pr commands keep their usage and refusals after leaving the main CLI

When the `worktree` and `pr` commands move into their own module, their help,
standard error and exit code SHALL stay byte-identical for every command path
and refusal, with and without the help cache. Every worktree record, branch,
lock and pull request they write SHALL stay the same.

#### Scenario: Help is unchanged after the move

- **WHEN** `nogg --help`, `nogg worktree --help`, the help of each `worktree` subcommand, `nogg pr --help`, `nogg pr open --help` and `nogg pr ci --help` run before and after the move, with a cold and a warm help cache and from an empty directory
- **THEN** each prints the same bytes on standard output and standard error and exits with the same code

#### Scenario: Refusals are unchanged

- **WHEN** a `worktree` or `pr` command is refused in a temporary repository: an unclaimed Bead or a bad branch for `implement`, a dirty, unintegrated or unknown worktree for `cleanup`, a missing record or a live session for `rebase`, or `pr open` without `--plan`
- **THEN** standard error, the exit code and the files left behind equal those before the move

### Requirement: Callers of the worktree code keep working after the move

`doctor`, `recover`, `worktree repair`, a planning `session launch` and the
sandbox broker's rebase SHALL keep working through the moved code. The package
SHALL ship the module, and a copy without it SHALL degrade as a copy without the
ceremony module does.

#### Scenario: Shared readers still work

- **WHEN** `doctor` and `recover` run in a temporary repository with a recorded worktree whose integrity is broken, and a planning session is launched there with a stub agent
- **THEN** they report the same lines as before the move, and the launch allocates the same planning worktree

#### Scenario: A bare copy without the module

- **WHEN** `scripts/nogg` runs from a copy whose `scripts/lib/` lacks the worktree module
- **THEN** it degrades as it does without the ceremony module, and commands outside the family still run
