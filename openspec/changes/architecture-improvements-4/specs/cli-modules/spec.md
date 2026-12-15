## ADDED Requirements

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
