## ADDED Requirements

### Requirement: The installer manages the T3 project file

`init` and `update` SHALL create `t3.json` from `templates/t3/t3.json` when it is
absent. When it exists and parses, they SHALL add or refresh only the script named
"Nogging worktree setup" and keep every other key and script. An unparsable `t3.json`
SHALL be left unchanged and reported with a fix hint. `remove` SHALL remove only that
script, and the file only if nothing else remains.

#### Scenario: A fresh install gets t3.json

- **WHEN** `init` runs in a repository without `t3.json`
- **THEN** `t3.json` holds the Nogging setup script and parses as JSON

#### Scenario: An existing t3.json keeps its own scripts

- **WHEN** `t3.json` has a `build` script and `update` runs twice
- **THEN** the file holds the `build` script unchanged and exactly one Nogging setup script

#### Scenario: A broken t3.json is not touched

- **WHEN** `t3.json` is not valid JSON and `update` runs
- **THEN** the file is unchanged and the report names it with a fix hint

### Requirement: The worktree setup script checks a new T3 worktree

The setup script SHALL run `./scripts/nogg t3 setup` with `runOnWorktreeCreate` true and
`async` false. `nogg t3 setup` SHALL check that it runs in a linked worktree of this
repository, that `bd` reaches the shared database, and whether Git runs Nogging's
hooks. It SHALL print the exact `bd` error on failure, never start, stop or restart a
Dolt server, write no file, and print the next command for a planner and a Lead.

#### Scenario: Setup reports an unreachable Beads database

- **WHEN** `nogg t3 setup` runs in a linked worktree and `bd` cannot reach its database
- **THEN** it exits non-zero, prints the `bd` error, and no Dolt process is started

#### Scenario: Setup names the next commands

- **WHEN** `nogg t3 setup` succeeds
- **THEN** it prints the `worktree adopt --plan` and `worktree adopt --bead` commands and writes no file

### Requirement: The T3 setup script needs a one-time import and the flow does not depend on it

T3 0.1.17 runs the `t3.json` setup script only after a person uses "Import from t3.json"
in the project's settings in T3, once per project. Nogging SHALL state this step in
`init`'s next steps, in `doctor` and in `docs/using-with-t3.md`, and SHALL NOT write T3's
data to perform it. Every Nogging step SHALL stay safe when the import was never done:
the planning, adopt and Lead commands run their own checks, and the docs tell an agent
to run `./scripts/nogg t3 setup` by hand in a new worktree.

#### Scenario: init names the import step

- **WHEN** `init` finishes in a repository that now holds `t3.json`
- **THEN** its next steps name "Import from t3.json" in the T3 project settings as a one-time step, and say that `./scripts/nogg t3 setup` is run by hand until then

#### Scenario: Nothing is written to T3

- **WHEN** `init`, `update`, `doctor` or `nogg t3 setup` runs
- **THEN** no file under T3's own data directory is read or written

### Requirement: doctor reports T3

`doctor` SHALL report whether `t3` is on `PATH` with its version against the tested
version, and whether `t3.json` parses and carries the setup script. When it carries the
script, the line SHALL say that T3 runs it only after "Import from t3.json" in the
project settings.

#### Scenario: doctor reports a missing setup script

- **WHEN** `t3` is on `PATH` and `t3.json` lacks the setup script
- **THEN** `doctor` prints the `t3` version and a NOTE naming the missing script and `update`

#### Scenario: doctor states the import step

- **WHEN** `t3.json` carries the setup script
- **THEN** the `doctor` line names the script as present in the file and says T3 runs it only after "Import from t3.json" in the project settings
