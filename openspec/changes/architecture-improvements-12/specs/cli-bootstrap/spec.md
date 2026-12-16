## ADDED Requirements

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
