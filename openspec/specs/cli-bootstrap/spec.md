# cli-bootstrap Specification

## Purpose
TBD - created by archiving change architecture-improvements. Update Purpose after archive.

## Requirements

### Requirement: Help-only CLI calls avoid repository setup

The Nogging CLI SHALL display top-level and command-group usage without
requiring repository configuration or canonical Git worktree discovery.
Help text and exit status SHALL remain stable. Commands that need project state
SHALL retain their existing validation and refusal behavior.

#### Scenario: Top-level help works without project configuration

- **WHEN** `./scripts/nogg --help` runs with a missing or invalid project config
- **THEN** it prints the CLI usage and exits successfully
- **AND** it does not report a configuration or Git repository error

#### Scenario: Command-group help works without project configuration

- **WHEN** `./scripts/nogg session --help` runs with a missing or invalid project config
- **THEN** it prints the session usage and exits successfully
- **AND** it does not report a configuration or Git repository error

#### Scenario: Project command still validates project state

- **WHEN** a command that needs project configuration runs with an invalid config
- **THEN** it refuses with the existing actionable configuration error

### Requirement: The Console's reader compiles once and runs each read fresh

The Console SHALL be able to hold one reader process that compiles
`scripts/nogg` from source once and runs each `nogg api` read the Console
makes in a new forked child that executes the whole script as a direct call
would, so that module-level state is read again for every read. The reader
SHALL compile again when the script changes and SHALL read or write no
compiled-code cache entry and no `__pycache__`.

#### Scenario: A configuration change between two reads

- **WHEN** the reader answers a read, `.nogging/config.json` is changed, and the Console makes a second read through the same reader
- **THEN** the second answer reflects the changed configuration

#### Scenario: Nothing compiled reaches the disk

- **WHEN** the reader has served reads that import library modules
- **THEN** no cache entry and no `__pycache__` directory was read or written for them

### Requirement: The Console's reader is reachable and bounded only for the Console

The reader SHALL take requests only over the standard input and output the
Console holds, SHALL serve only `api` verbs other than `caller` and
`watch`, and SHALL end a child with its process group at the request's
deadline or output cap. A restricted or sandboxed environment SHALL NOT
start a reader.

#### Scenario: A verb the reader does not serve

- **WHEN** the reader receives a request for `api caller`, `api watch` or any `ticket` or `planner` call
- **THEN** it refuses the request without forking, and the Console runs that call as a separate process

#### Scenario: A child past its deadline or cap

- **WHEN** a child outlives its request's deadline or prints more than its cap
- **THEN** the child and its process group are ended and the answer carries the timeout or size error the separate-process path gives

#### Scenario: A restricted environment

- **WHEN** the Console runs with a restricted session authority or a Codex sandbox in its environment
- **THEN** no reader starts and every read runs as a separate process

### Requirement: A read the reader cannot serve runs as before

A read the reader cannot serve SHALL run as a separate `nogg` process, as
without the reader, and SHALL answer the same document.

#### Scenario: The reader is gone

- **WHEN** the reader has exited or answers out of frame
- **THEN** that read runs as a separate process with the same answer, and a new reader is started only after a pause

### Requirement: Library modules load through one rule

`scripts/nogg` SHALL import every library module it loads lazily through
one rule that takes the module from the running copy's `scripts/lib`,
reading and writing no `__pycache__`, whether the script runs as a command
or is loaded as a module. A missing library module SHALL fail with the
module's name.

#### Scenario: Loaded as a module from another directory

- **WHEN** an entry point loads `scripts/nogg` as a module from another working directory and a command imports a library module lazily
- **THEN** the module comes from that copy's `scripts/lib` and no `__pycache__` appears under `scripts/`

#### Scenario: A missing library module

- **WHEN** a lazily loaded library module is absent from the copy
- **THEN** the command fails with a message naming the module

### Requirement: The doctor loads only for `nogg doctor`

`nogg doctor` and the diagnostics only it uses SHALL live in a library
module beside `scripts/nogg` that is loaded only when `doctor` runs; any
other command SHALL NOT load or compile it. The doctor's output, its line
order and its exit code SHALL NOT change, and a test's replacement of a
`scripts/nogg` helper SHALL still reach the doctor's diagnostics.

#### Scenario: Another command

- **WHEN** the operator runs `nogg task-sizing`
- **THEN** the doctor module is not loaded

#### Scenario: The doctor's output

- **WHEN** the operator runs `nogg doctor` on the golden test's repository
- **THEN** every line, its order and the exit code are as before

#### Scenario: The module is missing

- **WHEN** the doctor module is not installed beside `scripts/nogg`
- **THEN** `nogg doctor` fails naming the missing module and other commands still run

### Requirement: Start-up asks Git less and loads the web library late

Resolving the canonical repository state SHALL start at most three Git
processes when the checkout is supported, and SHALL give the same state
and the same refusal for each unsupported layout as before. `scripts/nogg`
SHALL import the web request library only when it makes a web request.
The write guards' decisions SHALL NOT change.

#### Scenario: A linked worktree

- **WHEN** a command starts in a linked worktree
- **THEN** the canonical state names the same main checkout, common directory and checkout roots as before
- **AND** at most three Git processes were started to resolve it

#### Scenario: An unsupported layout

- **WHEN** the state is resolved in a bare repository or outside a work tree
- **THEN** the refusal message is the one given before

#### Scenario: A command without a web request

- **WHEN** the operator runs `nogg task-sizing`
- **THEN** the web request library is not imported

### Requirement: The Console's reader keeps library code compiled in memory

The Console's reader SHALL compile the running copy's library modules
from source once, in its own memory, and SHALL give each read the
compiled code of every module whose source is unchanged, compiling again
any module whose identity changed. The identity SHALL include the inode
change time, so a same-size rewrite that keeps the modification time is
seen. The reader SHALL read or write no cache entry and no `__pycache__`
for them, and every answer SHALL be the one a separate process gives.

#### Scenario: A library module is edited between two reads

- **WHEN** the reader has served a read and a library module it imports is rewritten with the same size and its old modification time
- **THEN** the next read runs the rewritten module

#### Scenario: An unchanged module is not compiled again

- **WHEN** the reader serves two reads that import the same unchanged library module
- **THEN** neither child compiles that module from source

#### Scenario: Nothing compiled reaches the disk

- **WHEN** the reader has served reads that import library modules
- **THEN** no cache entry and no `__pycache__` directory was read or written for them

### Requirement: A reader failure costs only one read

When the reader cannot create the pipe or the child for a read, it SHALL
release what it opened, answer that read as one it cannot serve and keep
serving. The reader SHALL end a read's process group before it releases
the child's process ID, both at the deadline and when the read's output
drain ends.

#### Scenario: A fork fails

- **WHEN** creating the child of a read fails
- **THEN** that read is answered as refused, the Console runs it as a separate process, and the next read through the same reader is served

#### Scenario: A child leaves a process behind

- **WHEN** a read's child exits while a process it started in its group still holds the output
- **THEN** that process is ended when the drain ends and the read is answered

#### Scenario: No signal after the release

- **WHEN** a child has exited and its drain or deadline ends
- **THEN** the group signal is sent before the child's process ID is released, never after

### Requirement: The Board's write verbs load only for `ticket`

The board, plan and release verbs of `nogg ticket` SHALL live in a library
module that only `nogg ticket` loads, and every other `nogg` command SHALL
run without loading it. Their answers, refusals and exit codes SHALL not
change. The fail-closed rule that decides which Lead sessions are live for
release, rework and settings SHALL be defined once.

#### Scenario: Another command runs

- **WHEN** `nogg task-sizing` runs
- **THEN** the Board verbs' module is not loaded

#### Scenario: A board verb runs

- **WHEN** the Console runs a release, a rework, a settings change or a board move through `nogg ticket`
- **THEN** the answer and the exit code are the same as before the move

#### Scenario: A Lead's liveness is unknown

- **WHEN** a release, a rework or a settings change that starts a Lead finds a Lead whose backend cannot prove it gone
- **THEN** that Lead still counts as live and holds its Bead

### Requirement: A lifecycle hook without a stop check skips the CLI compile

The launcher SHALL answer `scripts/nogg session emit <event>`, given at
most a `--runtime` of `claude`, `codex` or `pi`, from a library module
without reading or compiling `scripts/nogg`. The library modules it loads
SHALL follow the trust rule of every other call: only a caller at the
lowest trust level loads a cached entry.

#### Scenario: A trusted prompt hook

- **WHEN** a trusted supervised Claude session's `UserPromptSubmit` hook runs `session emit turn_start`
- **THEN** the event is appended without `scripts/nogg` being compiled

### Requirement: The hook path leaves every other form to the full CLI

The launcher SHALL leave to the full CLI, before anything is written:
`--guard` on `turn_end`, a session whose agent is Antigravity, a Claude
orchestrator's `turn_end`, help, any other option or argument, a missing
module, a configuration it cannot read, and a main checkout it cannot
tell from the `.git` files without a process.

#### Scenario: The stop check stays with the full CLI

- **WHEN** a hook runs `session emit turn_end --guard`
- **THEN** the full CLI runs it and its stop check, as before

#### Scenario: An unrecognised form

- **WHEN** a hook runs `session emit` with help, an unknown option or an extra argument
- **THEN** the full CLI answers it with the message and exit code it gives today, and nothing was written before

### Requirement: The Console runs one reader, only while it serves

The Console SHALL start at most one reader for a running server and none
for a one-shot command: the checks of `nogg console service run`,
`nogg console login` and every other service action SHALL make their
reads without a reader.

#### Scenario: The service starts

- **WHEN** `nogg console service run` starts and serves
- **THEN** one reader process runs beside the Console

#### Scenario: A login link

- **WHEN** `nogg console login` checks the version and the caller
- **THEN** no reader is started

### Requirement: No compile failure or early-closed output stops the reader

The reader SHALL treat any error from reading or compiling a library
module as that module left to the child, and any error from compiling
`scripts/nogg` as a refusal of that one read. When a read's output ends
before its child has exited, the reader SHALL keep serving the other
reads and SHALL finish that read when the child exits or, at its
deadline, end its process group and answer it `timeout`.

#### Scenario: A source too deep to compile

- **WHEN** compiling a library module raises a recursion or memory error
- **THEN** the read is served with that module compiled by the child, and the reader keeps serving

#### Scenario: A child closes its output and keeps running

- **WHEN** a read's child closes its standard output and sleeps while a second read arrives
- **THEN** the second read is answered without waiting, and the first is answered `timeout` with its group ended at its deadline

### Requirement: The `api` verbs load only for `api`

The `nogg api` verbs and the helpers only they reach SHALL live in a
library module that only `nogg api` loads. Every `api` answer, refusal
and exit code SHALL stay as it is. Without the module, `nogg api` SHALL
fail naming it and every other command SHALL still run.

#### Scenario: Another command

- **WHEN** `nogg task-sizing` runs
- **THEN** the `api` module is not loaded

#### Scenario: The module is missing

- **WHEN** the `api` module is absent from `scripts/lib`
- **THEN** `nogg api version` fails naming it, and `nogg task-sizing` answers as before

### Requirement: The CLI starts without `dataclasses`

`scripts/nogg` SHALL NOT import `dataclasses` at start, and SHALL import
`socket`, `uuid`, `getpass` and `base64` only where they are used. Its
value classes SHALL keep their fields, defaults, equality and
immutability.

#### Scenario: A plain call

- **WHEN** `nogg task-sizing` runs
- **THEN** neither `dataclasses` nor `inspect` nor `socket` is loaded

### Requirement: The launcher's caches stay bounded

The CLI launcher SHALL keep at most 24 compiled entries and 256 rendered-help
entries in its cache directory. A cache hit SHALL mark its entry as used, and a
write that leaves more entries than the bound SHALL remove the least recently
used ones. A missing, concurrently removed or unwritable entry SHALL NOT fail
the call. The call SHALL then compile or render as without a cache.

#### Scenario: Many worktrees do not grow the cache past its bound

- **WHEN** `nogg` runs from 30 different checkouts in turn
- **THEN** the cache directory holds at most 24 compiled entries, and the entries for the most recently used checkouts are still present

#### Scenario: An oversized cache is pruned

- **WHEN** the cache directory already holds more entries than the bound from an earlier release
- **THEN** the next call that writes an entry leaves at most the bound, keeping the most recently used

#### Scenario: Concurrent pruning is harmless

- **WHEN** two `nogg` calls prune the same cache at the same time, or one removes an entry the other is about to read
- **THEN** both calls print their normal output and exit with their normal code

### Requirement: One compiled copy serves every copy of the same source

The CLI launcher SHALL key a compiled `scripts/nogg` entry on the source and the
interpreter only, so that every checkout and every copied `scripts/nogg` with the
same source uses one entry. A call that loads a shared entry SHALL report its own
file path in `__file__` and in tracebacks, as a call without the cache does.

#### Scenario: Copies of the same source compile once

- **WHEN** `nogg` runs from 30 temporary repositories that each hold a copy of the same `scripts/nogg`, with one cache directory
- **THEN** `scripts/nogg` is compiled once and the cache holds one compiled entry for it

#### Scenario: A traceback names the running copy

- **WHEN** a call that loaded a shared entry raises an uncaught error
- **THEN** its traceback names the path of the copy that ran, not the path of the copy that was compiled first

#### Scenario: A changed source gets its own entry

- **WHEN** one copy of `scripts/nogg` differs by one byte
- **THEN** that copy is compiled and runs its own source

### Requirement: Library modules load from the bounded cache

The modules under `scripts/lib/` that a call imports SHALL load from compiled
entries in the launcher's cache directory, keyed on the module's source and the
interpreter. The launcher SHALL keep at most 512 such entries, removing the least
recently used first, and SHALL leave standard-library modules to Python's own
handling.

#### Scenario: A second call compiles no library module

- **WHEN** `nogg api health` runs twice with the same cache directory
- **THEN** the second call compiles no module under `scripts/lib/`, and both print the same document apart from its generation time

#### Scenario: The bound holds

- **WHEN** more than 512 different library-module entries have been written
- **THEN** the cache holds at most 512 of them, the most recently used kept

### Requirement: The library-module cache is never stale and never writes the checkout

The launcher SHALL never write bytecode into the checkout and SHALL never serve
a changed module from an older entry. `PYTHONDONTWRITEBYTECODE` SHALL turn the
library-module cache off as it turns off the compiled `scripts/nogg` entry. A
missing, removed or unreadable entry SHALL NOT fail the call.

#### Scenario: An edited module is used at once

- **WHEN** a module under `scripts/lib/` changes between two calls
- **THEN** the second call runs the changed module

#### Scenario: The checkout stays clean

- **WHEN** any `nogg` command runs
- **THEN** no `__pycache__` directory appears under `scripts/`

#### Scenario: The switch still turns the cache off

- **WHEN** `PYTHONDONTWRITEBYTECODE` is set
- **THEN** the call writes no cache entry and prints the same output as with the cache

#### Scenario: A corrupt entry falls back

- **WHEN** a library-module entry is truncated or removed while a call starts
- **THEN** the call compiles that module from source and prints its normal output

### Requirement: Argument parsing skips absent message catalogs

When no translation catalog exists for the active language settings, building
the CLI's argument parser SHALL NOT look one up. Help, usage and error text SHALL
stay byte-identical. Where a catalog exists, the text SHALL be translated as
before this change.

#### Scenario: Help is byte-identical

- **WHEN** the top-level help and the help of every command family are printed before and after this change, with a cold and a warm help cache
- **THEN** standard output, standard error and the exit code are the same

### Requirement: A test run keeps out of the operator's cache

`scripts/test` SHALL give all tests of one run one shared launcher bytecode
directory under its own temporary root and remove it when the run ends. Every
other cache SHALL stay separate per test. No test SHALL make `nogg` write into
the operator's cache directory. A test that tests the cache itself MAY set its
own directory.

#### Scenario: A test run leaves the operator's cache alone

- **WHEN** a run of the Console API, CLI and session suites ends
- **THEN** the operator's `nogging` cache directory has the same entries, contents and times as before the run

#### Scenario: Fixtures share one compile per source

- **WHEN** several tests of one run copy the same `scripts/nogg` into temporary repositories
- **THEN** that source is compiled once for the run, apart from tests that set their own cache directory

#### Scenario: Other caches stay per test

- **WHEN** two tests of one run write usage reservations side by side
- **THEN** each sees only its own reservations

### Requirement: The launcher uses only a private cache directory

The launcher SHALL load a cached entry only from a cache directory that the
user owns and that no group or other user can write. Otherwise it SHALL compile
without the cache. An entry SHALL be keyed on the bytecode magic number, the
cache tag and the optimisation level as well as the source.

#### Scenario: A shared cache directory is not used

- **WHEN** the cache directory is writable by the group
- **THEN** the call compiles from source, loads no entry and prints its normal output

#### Scenario: Another interpreter misses

- **WHEN** an entry was written by an interpreter with a different bytecode magic number or optimisation level
- **THEN** the call does not load it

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

### Requirement: The launcher finds the repository without a process

The launcher SHALL find the Git common directory from the running file's
resolved path by reading files, without starting a process and without
reading `GIT_DIR` or `GIT_COMMON_DIR`. Without a usable Git directory a call
SHALL compile from source and print its normal output.

#### Scenario: The repository is found without a process

- **WHEN** the launcher locates the Git common directory of a linked worktree whose `.git` is a file, with `GIT_DIR` set to another repository
- **THEN** it starts no process and uses the common directory of the repository that holds the running file

#### Scenario: No Git directory

- **WHEN** `scripts/nogg` runs from a copy that is not inside a Git repository
- **THEN** the call compiles from source, writes no entry and prints its normal output

#### Scenario: A Git directory the caller cannot write

- **WHEN** the caller cannot write the Git common directory
- **THEN** the call loads an existing valid entry or compiles from source, and prints its normal output

### Requirement: No compiled file is read from or written to the working tree

No `nogg` command and no entry point that loads `scripts/nogg` as a module
SHALL write a compiled file under `scripts/` in the working tree, and none
SHALL run a compiled file found there. Library modules SHALL load through the
launcher's own finder.

#### Scenario: The working tree stays clean

- **WHEN** `nogg` commands, the Claude write guard, the session launcher and the OpenSpec sandbox broker run in a fresh checkout
- **THEN** no `__pycache__` directory appears under `scripts/`

#### Scenario: A compiled file in the working tree is ignored

- **WHEN** `scripts/__pycache__` and `scripts/lib/__pycache__` hold compiled files whose recorded time and size match their sources but whose code prints a marker
- **THEN** no `nogg` command and no entry point prints the marker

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
