## ADDED Requirements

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
