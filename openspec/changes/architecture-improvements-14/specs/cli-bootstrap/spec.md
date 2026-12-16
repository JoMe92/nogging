## ADDED Requirements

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
