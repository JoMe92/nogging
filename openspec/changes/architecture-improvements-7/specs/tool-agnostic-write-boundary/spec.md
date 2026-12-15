## ADDED Requirements

### Requirement: The sentinel and the planning lock are found in one place at the moment of use

The OpenSpec sentinel, the planning lock and the locks that serialise
planning work on tickets SHALL be found in the canonical locks directory of
the repository root the command is acting on, looked up when they are read
or written. No path to them SHALL be fixed when `scripts/nogg` is loaded. A
command that releases a planning lock SHALL write the sentinel in the same
directory as that lock.

#### Scenario: A linked planning worktree closes its main checkout's boundary

- **WHEN** `plan-end` runs in a linked planning worktree whose main checkout holds the planning lock
- **THEN** the lock is removed and the sentinel is written in that main checkout's `.nogging/locks`

#### Scenario: A repointed root moves every planning path with it

- **WHEN** `scripts/nogg` is loaded from one repository and its root is then pointed at a second repository before a planning session is stopped
- **THEN** the planning lock is released and the sentinel written in the second repository's main checkout
- **AND** nothing is written under the first repository's main checkout's `.nogging`
