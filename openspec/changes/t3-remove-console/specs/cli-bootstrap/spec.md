## MODIFIED Requirements

### Requirement: Library modules load from the bounded cache

The modules under `scripts/lib/` that a call imports SHALL load from compiled
entries in the launcher's cache directory, keyed on the module's source and the
interpreter. The launcher SHALL keep at most 512 such entries, removing the least
recently used first, and SHALL leave standard-library modules to Python's own
handling.

#### Scenario: A second call compiles no library module

- **WHEN** `nogg ceremony` runs twice with the same cache directory
- **THEN** the second call compiles no module under `scripts/lib/`, and both print the same output

#### Scenario: The bound holds

- **WHEN** more than 512 different library-module entries have been written
- **THEN** the cache holds at most 512 of them, the most recently used kept

### Requirement: A test run keeps out of the operator's cache

`scripts/test` SHALL give all tests of one run one shared launcher bytecode
directory under its own temporary root and remove it when the run ends. Every
other cache SHALL stay separate per test. No test SHALL make `nogg` write into
the operator's cache directory. A test that tests the cache itself MAY set its
own directory.

#### Scenario: A test run leaves the operator's cache alone

- **WHEN** a run of the CLI, doctor and session suites ends
- **THEN** the operator's `nogging` cache directory has the same entries, contents and times as before the run

#### Scenario: Fixtures share one compile per source

- **WHEN** several tests of one run copy the same `scripts/nogg` into temporary repositories
- **THEN** that source is compiled once for the run, apart from tests that set their own cache directory

#### Scenario: Other caches stay per test

- **WHEN** two tests of one run write usage reservations side by side
- **THEN** each sees only its own reservations

### Requirement: Only a lowest-trust caller reuses compiled code from its repository's Git directory

The launcher SHALL keep compiled `scripts/nogg`, compiled `scripts/lib`
modules and rendered help in one directory inside the Git common directory of
the repository that holds the running copy. Only a caller at the lowest trust
level, a restricted session or a sandboxed Codex session, SHALL read or write
an entry there. Every other caller, the operator, the orchestrator and a
trusted session included, SHALL compile from source and
SHALL NOT load an entry another process wrote. Every entry SHALL be
authenticated under a per-user key kept outside every Git directory, and an
entry that fails authentication SHALL NOT run. The launcher SHALL NOT read or
write the user cache directory for compiled code.

#### Scenario: A restricted caller reuses compiled code

- **WHEN** `nogg ceremony` runs twice with `NOGG_SESSION_AUTHORITY=restricted`
- **THEN** the second call loads `scripts/nogg` from an entry in the repository's Git common directory instead of compiling it, and prints the same output

#### Scenario: The operator reuses compiled code

- **WHEN** `nogg ceremony` runs twice with no session authority variable set
- **THEN** each call compiles `scripts/nogg` from source, loads and writes no entry in the repository's Git common directory, and prints the same output

#### Scenario: A worktree reuses the main checkout's entry

- **WHEN** a linked worktree holds a byte-identical `scripts/nogg`, the main checkout has run it once with `NOGG_SESSION_AUTHORITY=restricted`, and the worktree's first call also runs restricted
- **THEN** the worktree's first call loads the entry the main checkout wrote

#### Scenario: The operator compiles from source

- **WHEN** `nogg ceremony` runs with no session authority variable set and the Git directory holds a valid entry for the running source
- **THEN** the call compiles `scripts/nogg` from source, loads no entry and prints the same output

#### Scenario: A forged entry never runs

- **WHEN** the Git directory holds an entry under the digest of the running `scripts/nogg` whose code prints a marker and whose authentication does not match
- **THEN** no caller prints the marker

#### Scenario: The user cache is left alone

- **WHEN** an operator call, a trusted call and a restricted call each run `nogg`
- **THEN** the user cache directory's `nogging/bytecode` entries are neither read nor written

## REMOVED Requirements

### Requirement: The Console's reader compiles once and runs each read fresh

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: The reader served only the Console; `nogg` commands run as separate processes, as every other caller already does.

### Requirement: The Console's reader is reachable and bounded only for the Console

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: The reader served only the Console; `nogg` commands run as separate processes, as every other caller already does.

### Requirement: A read the reader cannot serve runs as before

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: The reader served only the Console; `nogg` commands run as separate processes, as every other caller already does.

### Requirement: The Console's reader keeps library code compiled in memory

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: The reader served only the Console; `nogg` commands run as separate processes, as every other caller already does.

### Requirement: A reader failure costs only one read

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: The reader served only the Console; `nogg` commands run as separate processes, as every other caller already does.

### Requirement: The Board's write verbs load only for `ticket`

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: `nogg ticket` is gone; no command loads the Board's modules.

### Requirement: The Console runs one reader, only while it serves

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: The reader served only the Console; `nogg` commands run as separate processes, as every other caller already does.

### Requirement: No compile failure or early-closed output stops the reader

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: The reader served only the Console; `nogg` commands run as separate processes, as every other caller already does.

### Requirement: The `api` verbs load only for `api`

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: `nogg api` is gone with the Console, its only reader.
