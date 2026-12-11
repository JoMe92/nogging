## ADDED Requirements

### Requirement: A run record holds the worktree state it tested

Each `nogg test` run record SHALL hold `state`: the head commit, a SHA-256 of
the diff against the head, and a SHA-256 of the untracked paths with their
contents, files over 1 MiB counted by size only. Computing it SHALL take at
most 2 s; past that the field SHALL read `unknown` and the run SHALL keep its
result. A record without `state` SHALL count as unknown.

#### Scenario: A dirty tree is fingerprinted

- **WHEN** `nogg test changed` runs in a worktree with an uncommitted edit and an untracked file
- **THEN** the record's `state` differs from the record of the same head with a clean tree

#### Scenario: A slow fingerprint does not fail the run

- **WHEN** computing the state exceeds its bound
- **THEN** the record's `state` reads `unknown` and the run's exit code is unchanged
