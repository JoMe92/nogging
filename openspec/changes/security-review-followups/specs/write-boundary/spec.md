## ADDED Requirements

### Requirement: The shipped commit hook reads every staged path exactly

The shipped `pre-commit` hook SHALL decide whether a commit changes `openspec/`
from NUL-separated path names, so that no byte in a file name, including
non-ASCII bytes, a quote or a newline, hides an `openspec/` path from the check.
An execution commit that stages any path under `openspec/` SHALL be refused
unless it is the one verified checkbox tick.

#### Scenario: A non-ASCII OpenSpec path is still refused

- **WHEN** an execution commit stages `openspec/changes/x/é.md`
- **THEN** the hook refuses the commit and names the OpenSpec boundary

#### Scenario: A path with a quote or a newline is still refused

- **WHEN** an execution commit stages an `openspec/` path whose name holds a double quote or a newline
- **THEN** the hook refuses the commit

#### Scenario: Planning and the verified tick still pass

- **WHEN** a planning commit, or the one verified checkbox tick, stages `openspec/` paths
- **THEN** the hook accepts it exactly as before
