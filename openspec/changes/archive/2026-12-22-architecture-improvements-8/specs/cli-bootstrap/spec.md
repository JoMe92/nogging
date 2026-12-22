## RENAMED Requirements

- FROM: `### Requirement: Every caller reuses compiled code from its repository's Git directory`
- TO: `### Requirement: Only a lowest-trust caller reuses compiled code from its repository's Git directory`

- FROM: `### Requirement: A test run's bytecode directory serves every caller of the run`
- TO: `### Requirement: A test run's bytecode directory serves only its lowest-trust callers`

## MODIFIED Requirements

### Requirement: Only a lowest-trust caller reuses compiled code from its repository's Git directory

The launcher SHALL keep compiled `scripts/nogg`, compiled `scripts/lib`
modules and rendered help in one directory inside the Git common directory of
the repository that holds the running copy. Only a caller at the lowest trust
level, a restricted session or a sandboxed Codex session, SHALL read or write
an entry there. Every other caller, the operator, the orchestrator, the
Console service and a trusted session included, SHALL compile from source and
SHALL NOT load an entry another process wrote. Every entry SHALL be
authenticated under a per-user key kept outside every Git directory, and an
entry that fails authentication SHALL NOT run. The launcher SHALL NOT read or
write the user cache directory for compiled code.

#### Scenario: A restricted caller reuses compiled code

- **WHEN** `nogg api version` runs twice with `NOGG_SESSION_AUTHORITY=restricted`
- **THEN** the second call loads `scripts/nogg` from an entry in the repository's Git common directory instead of compiling it, and prints the same output

#### Scenario: The operator reuses compiled code

- **WHEN** `nogg api version` runs twice with no session authority variable set
- **THEN** each call compiles `scripts/nogg` from source, loads and writes no entry in the repository's Git common directory, and prints the same output

#### Scenario: A worktree reuses the main checkout's entry

- **WHEN** a linked worktree holds a byte-identical `scripts/nogg`, the main checkout has run it once with `NOGG_SESSION_AUTHORITY=restricted`, and the worktree's first call also runs restricted
- **THEN** the worktree's first call loads the entry the main checkout wrote

#### Scenario: The operator compiles from source

- **WHEN** `nogg api version` runs with no session authority variable set and the Git directory holds a valid entry for the running source
- **THEN** the call compiles `scripts/nogg` from source, loads no entry and prints the same output

#### Scenario: A forged entry never runs

- **WHEN** the Git directory holds an entry under the digest of the running `scripts/nogg` whose code prints a marker and whose authentication does not match
- **THEN** no caller prints the marker

#### Scenario: The user cache is left alone

- **WHEN** an operator call, a trusted call and a restricted call each run `nogg`
- **THEN** the user cache directory's `nogging/bytecode` entries are neither read nor written

### Requirement: A test run's bytecode directory serves only its lowest-trust callers

When the directory that `scripts/test` gives its run exists, is owned by the
user and is private, the launcher SHALL use it instead of the Git directory
for a caller of that run at the lowest trust level. Every other caller of the
run SHALL compile from source.

#### Scenario: A restricted caller of the run

- **WHEN** a test of a run calls `nogg` with `NOGG_SESSION_AUTHORITY=restricted` and the run's directory is private
- **THEN** the call reads and writes entries only in the run's directory

#### Scenario: One compile per source for the run

- **WHEN** several tests of one run copy the same `scripts/nogg` into temporary repositories and call it with `NOGG_SESSION_AUTHORITY=restricted`
- **THEN** that source is compiled once for the run

#### Scenario: An operator-level caller of the run

- **WHEN** a test of a run calls `nogg` with no session authority variable set
- **THEN** the call compiles from source and writes no entry

#### Scenario: A leftover variable after the run

- **WHEN** the variable names a directory that no longer exists or that others can write
- **THEN** the call uses the Git directory rule and prints its normal output

### Requirement: Entry points that decide a boundary compile from source

The OpenSpec sandbox broker and every load of `scripts/nogg` in the session
launcher SHALL compile `scripts/nogg` from source. The Claude write guard and
the Antigravity guard SHALL NOT load `scripts/nogg` or the launcher at all and
SHALL compile only the module that holds their decision, from source.
`nogg writer-check`, `nogg task-tick-check` and `nogg fast-lane-check` SHALL
compile only the modules that hold their decisions, from source. None of
these entry points SHALL load a compiled entry from any cache directory or
from the working tree, and none SHALL write one.

#### Scenario: A planted entry does not reach a boundary

- **WHEN** the Git directory's cache holds an entry, keyed on the exact digest of the running `scripts/nogg`, whose code prints a marker, and the sandbox broker, the commit checks, the session launcher, the Claude write guard and the Antigravity guard run as a restricted caller
- **THEN** none of them prints the marker, and each decides as it does without the entry

#### Scenario: The Claude write guard is fast after one call

- **WHEN** a repository has run `nogg` once and the Claude write guard then runs in a new worktree of it
- **THEN** the guard loads neither `scripts/nogg` nor an entry from the Git directory's cache, compiles only the module that holds its decision from source, and decides as before

#### Scenario: A planted compiled module is ignored

- **WHEN** `scripts/lib/__pycache__` holds a compiled file for a boundary module whose recorded time and size match its source but whose code prints a marker
- **THEN** neither guard and none of the three commit checks prints the marker

## ADDED Requirements

### Requirement: The tool guards decide without the CLI

The Claude write guard and the Antigravity guard SHALL take their OpenSpec
decision from one module under `scripts/lib/` that imports only the standard
library, loaded by its path beside the hook file and never from `sys.path`
or the working directory. `scripts/nogg` SHALL use the same functions from
that module and SHALL hold no second definition of them. Every decision,
message and exit code SHALL stay as before.

#### Scenario: The guard does not need the CLI

- **WHEN** a fixture copy replaces `scripts/nogg` with a file that exits 99 and the Claude write guard runs for a path outside `openspec/`, a path under `openspec/` with the sentinel present, with no planning lock, with a stale lock, with another session's lock and with this planning session's own live lock
- **THEN** each call allows or blocks exactly as the same call does with the real `scripts/nogg`

#### Scenario: One definition

- **WHEN** `scripts/nogg` is loaded as a module
- **THEN** its guard decision and repository-state functions are the objects the guard module defines, and its source holds no definition of them

### Requirement: A tool guard without its module fails closed

If the guard module is missing or fails, the Claude write guard SHALL block
the tool call and the Antigravity guard SHALL deny it.

#### Scenario: A missing module blocks the Claude write guard

- **WHEN** the guard module is missing and an `Edit` targets a path outside `openspec/`
- **THEN** the Claude write guard blocks the call with its boundary message and exit code 2

#### Scenario: A failing module denies the Antigravity call

- **WHEN** the guard module raises while the Antigravity guard checks a tool call
- **THEN** the Antigravity guard answers `deny`

### Requirement: The commit checks decide without compiling the CLI

`nogg writer-check`, `nogg task-tick-check` and `nogg fast-lane-check` SHALL
run from modules under `scripts/lib/` without compiling `scripts/nogg`,
whether a Git hook or a person runs them. `scripts/nogg` SHALL use the same
functions and record formats from those modules. Each command's stdout,
stderr and exit code SHALL stay as before for every case.

#### Scenario: Same answers through the hooks

- **WHEN** a fixture copy replaces `scripts/nogg` behind the launcher with a file that exits 99 and the installed `pre-commit` and `commit-msg` hooks run a planning commit with a live lock and without one, a sync commit with matching and mismatching evidence, a task-done tick, a non-tick `openspec/` change and a fast-lane commit under `always-full`
- **THEN** each hook accepts or refuses exactly as with the real `scripts/nogg`, with the same message

#### Scenario: Golden output

- **WHEN** the three commands run across their allow and refuse cases, `bd` reachable and unreachable
- **THEN** stdout, stderr and exit code equal the golden record taken before the change

#### Scenario: No tracker under the default mode

- **WHEN** `nogg fast-lane-check <bead>` runs under `ceremony.mode` `always-full`
- **THEN** it prints nothing, exits 0 and starts no `bd` process
