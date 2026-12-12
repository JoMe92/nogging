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
