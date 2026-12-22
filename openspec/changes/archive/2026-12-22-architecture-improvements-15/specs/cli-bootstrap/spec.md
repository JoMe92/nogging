## ADDED Requirements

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
