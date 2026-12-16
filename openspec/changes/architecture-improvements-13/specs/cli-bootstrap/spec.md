## ADDED Requirements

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
