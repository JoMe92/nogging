## ADDED Requirements

### Requirement: The tool guards run isolated and fail closed

The Claude write guard and the Antigravity guard SHALL start Python
isolated from the working directory, `PYTHONPATH` and the user site
directory, and SHALL write no compiled file. Every statement of the Claude
write guard, its imports included, SHALL run so that any failure ends in
the blocking exit status with the boundary message. A shipped Antigravity
hook configuration SHALL start its guard the same way, and an installed
repository SHALL receive that configuration through `update`.

#### Scenario: A planted module in the working directory

- **WHEN** a `json.py` that exits 0 is in the working directory and an `Edit` targets a path under `openspec/` without this session's planning lock
- **THEN** the Claude write guard blocks the call with its boundary message

#### Scenario: A failing module on PYTHONPATH

- **WHEN** `PYTHONPATH` names a directory whose `json.py` raises on import and an `Edit` targets a path under `openspec/` without this session's planning lock
- **THEN** the Claude write guard exits with the blocking status, not with 1

#### Scenario: The Antigravity guard ignores PYTHONPATH

- **WHEN** `PYTHONPATH` names a directory with a module that shadows one the Antigravity guard imports and a tool call targets a path under `openspec/`
- **THEN** the guard denies the call as it would without that directory

#### Scenario: Honest decisions are unchanged

- **WHEN** the guards run over their existing allow and deny matrix
- **THEN** every decision, message and exit status equals the one before this change
