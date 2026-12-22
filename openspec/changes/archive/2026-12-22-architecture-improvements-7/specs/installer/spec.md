## ADDED Requirements

### Requirement: doctor reports whether Git runs Nogging's hooks

`nogg doctor` SHALL report, where Git reads hooks for its checkout
(honouring `core.hooksPath`), each of Nogging's `pre-commit`, `commit-msg`,
`pre-push` and `pre-rebase` hooks that Git does not run, as a warning naming
the next step, and an installed copy that differs from `scripts/hooks/` as a
note. These lines SHALL NOT change the exit code, `doctor` SHALL NOT write a
hooks directory, and it SHALL print no hook line when all four are current.

#### Scenario: No hook is installed

- **WHEN** `doctor` runs in a repository whose default hooks directory holds none of Nogging's hooks
- **THEN** it prints one warning naming the four hooks and `./scripts/install-hooks`
- **AND** its exit code is the same as without the warning

#### Scenario: An installed copy is out of date

- **WHEN** the default hooks directory holds all four hooks and one differs from `scripts/hooks/`
- **THEN** `doctor` prints a note naming that hook and `./scripts/install-hooks`

#### Scenario: A Beads hook lost its Nogging block

- **WHEN** `core.hooksPath` is the checkout's `.beads/hooks` and one hook file there has no Nogging block
- **THEN** `doctor` prints a warning naming that file and `./scripts/install-hooks`

#### Scenario: A tracked Beads hook directory

- **WHEN** `.beads/hooks` is tracked and a composed hook differs from its committed version
- **THEN** `doctor` prints a note that a checkout restores the committed hook without the Nogging block and that committing the composed hooks keeps it

#### Scenario: A custom hook path runs none of Nogging's hooks

- **WHEN** `core.hooksPath` names another directory whose hooks carry no Nogging block
- **THEN** `doctor` prints a warning naming that path and the hooks Git does not run there

#### Scenario: Everything is installed

- **WHEN** all four hooks are present and current where Git reads them
- **THEN** `doctor` prints no line about Git hooks
