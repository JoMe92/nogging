## ADDED Requirements

### Requirement: Every Python unit test file runs in the full run

In the Nogging repository, the full run of `scripts/test` (the full stage and
CI) SHALL run every `*_test.py` file under `scripts/` exactly once, whether or
not a shell suite names it. A shell suite SHALL NOT also run a Python test file
that the runner runs. Timings and failed-suite records SHALL name each Python
test file as its own suite.

#### Scenario: A Python test file no suite names still runs

- **WHEN** the full run of `scripts/test` runs in the Nogging repository and a `scripts/lib/*_test.py` file is named by no shell suite
- **THEN** that file runs once and its result counts toward the run's exit code

#### Scenario: A named file runs only once

- **WHEN** a Python test file used to be run by a shell suite as well
- **THEN** the full run runs it exactly once, and the timings name the Python file as its own suite

#### Scenario: A failing Python test file fails the run

- **WHEN** one Python test file fails in the full run
- **THEN** the run exits non-zero, and the failed-suite record names that file

### Requirement: An installed repository collects the same tests

The runner SHALL collect Python test files only in a repository it positively
recognises as the Nogging repository; a missing installed manifest alone SHALL
NOT count. In any other repository, the full run of `scripts/test` SHALL collect
the same tests as before, and SHALL NOT run that repository's `*_test.py` files.

#### Scenario: An installed repository is unchanged

- **WHEN** the full run of `scripts/test` runs in a repository Nogging was installed into, which holds its own `scripts/foo_test.py`
- **THEN** it collects the same tests as before this change, and `scripts/foo_test.py` does not run

#### Scenario: A repository without its manifest is unchanged

- **WHEN** a repository Nogging was installed into has lost its installed manifest and holds its own `scripts/foo_test.py`
- **THEN** the full run does not run `scripts/foo_test.py`

### Requirement: Python test files leave the checkout and the launcher cache alone

The runner SHALL start each Python test file, in a full run and under `--only`,
so that it writes no bytecode into the checkout and leaves the CLI launcher's
cache on for the `nogg` processes that the test starts.

#### Scenario: No bytecode in the checkout

- **WHEN** the full run or `--only` runs Python test files
- **THEN** no `__pycache__` directory appears under `scripts/`

#### Scenario: Child calls keep the launcher cache

- **WHEN** a Python test file run by the runner starts `nogg` twice with the same source
- **THEN** the second call loads the compiled entry that the first call wrote
