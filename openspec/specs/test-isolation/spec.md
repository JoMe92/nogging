# test-isolation Specification

## Purpose
Ensure planning and OpenSpec-guard regression tests can run directly from a
supervised session without inheriting operator authority or contacting live state.

## Requirements

### Requirement: Planning and guard test entry points isolate inherited context generically

Every script test that executes planning commands or OpenSpec guards SHALL remove all
inherited exported `NOGG_*` variables and `NOGGING_ROOT` before fixture setup, module imports
or child processes, through the one shared helper `scripts/lib/test-env.sh`. The repository
test runner SHALL apply the same helper. Fixtures SHALL explicitly supply any required session
context after cleanup. Unrelated environment settings and the invoking parent's context SHALL
remain unchanged. Production authority and guard enforcement SHALL remain unchanged. The
isolation SHALL be proven once at the helper, in-process, and once end to end by running the
boundary sections of the planning suite under a combined poisoned context. A test file SHALL NOT
rerun other suites to prove it.

#### Scenario: Direct execution under a supervised session

- **WHEN** the boundary sections of the planning suite run under a combined session context with role, name, fence markers, an invalid root and an arbitrary future `NOGG_` variable
- **THEN** its fixture processes see only the explicitly supplied fixture context and the sections behave as they do from a clean shell
- **AND** the parent retains its original session identity and environment

#### Scenario: The helper clears every inherited variable

- **WHEN** the shared helper runs in a shell with role-only, name-only or combined session variables and an unrelated variable
- **THEN** every `NOGG_*` variable and `NOGGING_ROOT` is unset and the unrelated variable keeps its value

#### Scenario: A fixture deliberately tests execution denial

- **WHEN** a fixture supplies an execution role after test environment cleanup
- **THEN** the real guard still refuses protected OpenSpec writes

#### Scenario: Shared cleanup is nested or has no matching variables

- **WHEN** cleanup runs repeatedly or no matching variables are exported
- **THEN** it succeeds under strict shell error handling and preserves unrelated settings

### Requirement: Fixture task ticks never reach the live session broker

Affected direct test entry points and the test runner SHALL discard the caller's
task-broker address before any fixture action. Regression checks SHALL verify
zero contacts with an injected listening sentinel. Tests needing a broker SHALL
use their own isolated fixture endpoint after cleanup.

#### Scenario: A live-looking broker is inherited

- **WHEN** a planning or guard test inherits a listening broker endpoint and runs task-done fixtures
- **THEN** that endpoint receives no connection or request
- **AND** task ticks are confined to the fixture's own state or broker

### Requirement: Fixtures that copy the host configuration pin the session backend

A script test that copies the host repository's `.nogging/config.json` into a
scratch repository SHALL pin the scratch repository's session backend to
`tmux` through one shared helper, unless the test exists to exercise another
backend, in which case it SHALL select that backend explicitly and install the
libraries that backend needs. A fixture SHALL NOT inherit the host's
`session_backend` value, and a fixture SHALL NOT copy herdr libraries only to
make an inherited choice load. The helper SHALL change no other key of the
copied configuration.

A static regression check SHALL fail, naming the suite, when a script test copies the host
configuration without the helper and without declaring a backend. The helper's own checks SHALL
show that a host configuration selecting herdr yields a scratch configuration selecting tmux.
No suite SHALL be rerun under a herdr host configuration to prove this.

#### Scenario: Host config selects herdr

- **WHEN** the helper pins a host `.nogging/config.json` whose `session_backend` is `herdr`
- **THEN** the scratch repository's config says `tmux`

#### Scenario: Other keys are preserved

- **WHEN** the helper pins a host config that carries `personas`, `tier_overrides` and custom keys
- **THEN** the pinned copy carries the same values for every key except `session_backend`

#### Scenario: A new suite copies the host config raw

- **WHEN** a script test copies `.nogging/config.json` from the host without the helper and without declaring a backend
- **THEN** the regression check fails and names the suite

#### Scenario: Backend suites keep their own selection

- **WHEN** a suite exists to exercise the herdr backend
- **THEN** it keeps selecting herdr explicitly and is unaffected by the helper

### Requirement: Regression tests are portable

New or changed regressions SHALL run offline on GitHub runners with no real Beads/Dolt,
PID-range assumptions, user-namespace creation or existing tmux/herdr server. Optional runtime
skips SHALL be explicit, SHALL print their reason and SHALL NOT skip required shell or Python
isolation coverage.

#### Scenario: A fresh GitHub runner executes the regressions

- **WHEN** no Beads/Dolt service, existing session server or namespace privilege is available
- **THEN** required regressions execute using isolated fixtures, bounded child lifetimes and valid short socket paths

#### Scenario: A host-only suite skips

- **WHEN** a suite that needs user namespaces or Dolt runs on a runner without them
- **THEN** it exits successfully and prints why it skipped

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

### Requirement: A fixture's planning commands never reach the source repository

A test that loads `scripts/nogg` from the source checkout and points it at a
fixture SHALL NOT create, change, rename or remove any file under the source
repository's main checkout's `.nogging` directory through a planning stop,
`plan-begin`, `plan-end`, `doctor`'s sentinel bootstrap or a ticket lock. A
regression test SHALL prove this by recording the paths written during those
calls, not by comparing the directory before and after, so a live planner on
the same host cannot change its result.

#### Scenario: A live planner keeps its boundary while the planning suites run

- **WHEN** a planner holds the planning lock of a repository and that repository's planning suites run through `scripts/test`
- **THEN** the repository's sentinel is not written and the planner can still write under `openspec/`

#### Scenario: Writes are recorded, not compared

- **WHEN** the regression test runs a fixture planner's stop, `plan-end`, `plan-begin`, the sentinel bootstrap and a ticket lock in-process
- **THEN** every path it records as written lies inside the fixture

### Requirement: Planning suites wait for events, not for a fixed short time

A planning test that waits for a launched process to report something SHALL
wait until it appears or a deadline long enough for a cold start under load
passes, and SHALL continue as soon as it appears.

#### Scenario: A slow cold start still passes

- **WHEN** a launched planner takes several seconds to print that it acquired the planning lock
- **THEN** the suite waits for the line and passes
