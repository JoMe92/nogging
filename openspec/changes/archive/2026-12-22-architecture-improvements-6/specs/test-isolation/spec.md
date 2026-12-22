## ADDED Requirements

### Requirement: A test run stops the processes a test leaves behind

When a test ends, `scripts/test` SHALL find every process that the test
started and that still runs, including one that detached into its own session
or was reparented, print one line naming the test, the number of processes
and each command name, and stop them: `TERM`, a short wait, then `KILL`. A
leak SHALL NOT change the test's result or the run's exit code.
`docs/test-control.md` SHALL name the processes the runner cannot find.

#### Scenario: A detached process is stopped and named

- **WHEN** a test starts a process that detaches into its own session and the test ends without stopping it
- **THEN** the runner prints the test's name, one process and its command name, and the process no longer runs after the test

#### Scenario: A clean test prints nothing extra

- **WHEN** a test stops everything it started
- **THEN** the runner prints no leak line for it

#### Scenario: The herdr suite leaves nothing

- **WHEN** `scripts/session-herdr.test.sh` runs and passes
- **THEN** no process started by it runs after it ends, and the runner prints no leak line for it

### Requirement: A test run uses its own tmux socket directory

`scripts/test` SHALL give each run its own tmux socket directory under the
run's temporary root, short enough for a socket path, and SHALL clear `TMUX`
for its tests. A test SHALL NOT reach a tmux server of the operator. A test
that sets its own socket directory SHALL keep it.

#### Scenario: The operator's server is out of reach

- **WHEN** the host runs a tmux server named `nogging` and a test of a run asks `tmux -L nogging` for its sessions
- **THEN** the test finds no server

#### Scenario: A test's own socket directory is kept

- **WHEN** a test sets `TMUX_TMPDIR` itself
- **THEN** its tmux commands use that directory
