## ADDED Requirements

### Requirement: doctor and recover read worktree integrity once per call

`doctor` and `recover` SHALL classify the integrity of each recorded
implementation worktree at most once per call; inside `doctor`, the
`recover` section SHALL reuse the result of that one read. They SHALL
resolve the upstream tree once per repository per call and SHALL decide a
worktree whose status lists no path is clean without further Git
processes. Their output lines, their order and the exit code SHALL stay as
before.

#### Scenario: doctor classifies each worktree once

- **WHEN** `doctor` runs in a main checkout with several implementation worktrees
- **THEN** each worktree's status is read once in that call and the upstream tree is resolved once

#### Scenario: The findings are unchanged

- **WHEN** one recorded worktree is half-applied, one mixed, one dirty and the rest clean
- **THEN** `doctor` and `recover` report the half-applied and the mixed worktree with the same lines and hints as before, and nothing for the others

#### Scenario: Golden output is unchanged

- **WHEN** `doctor` runs against the fixtures of its golden snapshots and `recover` against its fixtures
- **THEN** their output and exit codes equal those before this change

### Requirement: The installer-leftover scan skips runtime state

The scan for installer leftovers (`*.nogging-new` and `*.orig` files) SHALL
not descend into `.nogging/state`. It SHALL find the same leftovers
everywhere else.

#### Scenario: Runtime state is not walked

- **WHEN** `.nogging/state` holds many session files and one file named `x.orig`
- **THEN** the scan does not read that directory and does not report that file

#### Scenario: Leftovers elsewhere are still found

- **WHEN** `scripts/nogg.nogging-new` and `docs/a.md.orig` exist
- **THEN** `doctor` reports both as before

### Requirement: doctor and recover decode the session store once per call

`doctor` and `recover` SHALL decode the session store at most once per call
and SHALL give each caller within that call its own copy of the records,
so a change one caller makes reaches no other.

#### Scenario: One decode per doctor call

- **WHEN** `doctor` runs over a store with several session records
- **THEN** each record file is read and decoded at most once in that call

#### Scenario: Callers stay isolated

- **WHEN** one caller within a `doctor` call changes a field of a record it received
- **THEN** a later caller in the same call receives the record as stored
