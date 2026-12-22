## ADDED Requirements

### Requirement: A changed Console test file runs alone

When `scripts/test --only` is given Console test files
(`console/test/<name>.test.js`), it SHALL run only those files, each at most
once, through the Console runner. A changed Console helper, stub or fixture
under `console/test/`, or the runner `scripts/console.test.sh` itself, SHALL
still run the whole Console suite. The runner's skips for a missing or too old
Node.js, its exit code and its result lines SHALL stay as they are.

#### Scenario: One changed test file runs only that file

- **WHEN** `scripts/test --only console/test/ticket-board.test.js` runs
- **THEN** only that file's tests run, and the result names the one file

#### Scenario: A helper change still runs the whole suite

- **WHEN** a file under `console/test/helpers/` is among the changed paths
- **THEN** every Console test file runs once, as before

#### Scenario: A failing named file fails the run

- **WHEN** one of two named Console test files fails
- **THEN** the run exits non-zero and the failed-suite record names the Console suite as it does today

#### Scenario: Node.js missing still skips

- **WHEN** `node` is not installed and a Console test file is named
- **THEN** the run prints the existing skip line and exits 0
