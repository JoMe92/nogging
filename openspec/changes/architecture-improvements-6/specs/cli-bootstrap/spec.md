## ADDED Requirements

### Requirement: Every caller reuses compiled code from its repository's Git directory

The launcher SHALL keep compiled `scripts/nogg`, compiled `scripts/lib`
modules and rendered help in one directory inside the Git common directory of
the repository that holds the running copy, and SHALL use it for every
caller, whatever its trust level. It SHALL NOT read or write the user cache
directory for compiled code. The keys, bounds and ownership checks of the
existing cache SHALL apply unchanged.

#### Scenario: The operator reuses compiled code

- **WHEN** `nogg api version` runs twice with no session authority variable set
- **THEN** the second call loads `scripts/nogg` from an entry in the repository's Git common directory instead of compiling it, and prints the same output

#### Scenario: A worktree reuses the main checkout's entry

- **WHEN** a linked worktree holds a byte-identical `scripts/nogg` and the main checkout has run it once
- **THEN** the worktree's first call loads the entry the main checkout wrote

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

The OpenSpec sandbox broker, the commit hook's `task-tick-check`, every load
of `scripts/nogg` in the session launcher and the Antigravity guard SHALL
compile `scripts/nogg` from source. They SHALL NOT load a compiled entry from
any cache directory or from the working tree, and SHALL NOT write one. The
Claude write guard SHALL load through the cache of the Git directory.

#### Scenario: A planted entry does not reach a boundary

- **WHEN** the Git directory's cache holds an entry, keyed on the exact digest of the running `scripts/nogg`, whose code prints a marker, and the sandbox broker, `task-tick-check`, the session launcher and the Antigravity guard run
- **THEN** none of them prints the marker, and each decides as it does without the entry

#### Scenario: The Claude write guard is fast after one call

- **WHEN** a repository has run `nogg` once and the Claude write guard then runs in a new worktree of it
- **THEN** the guard loads `scripts/nogg` from the Git directory's cache and decides as before

### Requirement: A test run's bytecode directory serves every caller of the run

When the directory that `scripts/test` gives its run exists, is owned by the
user and is private, the launcher SHALL use it for every caller of that run,
whatever its trust level. Otherwise the Git directory rule SHALL apply.

#### Scenario: One compile per source for the run

- **WHEN** several tests of one run copy the same `scripts/nogg` into temporary repositories and call it with no session authority variable set
- **THEN** that source is compiled once for the run

#### Scenario: A leftover variable after the run

- **WHEN** the variable names a directory that no longer exists or that others can write
- **THEN** the call uses the Git directory rule and prints its normal output
