## ADDED Requirements

### Requirement: The instructions cover runs without a Nogging session

`AGENTS.md`, `templates/agents-block.md` and `templates/agents-block-lean.md` SHALL
carry a section "Working without a Nogging session". It SHALL state that such a run ends
with a final message in the return format of `nogg bead return` and a pushed pull
request or a named committed branch, in place of `session signal`; that the evidence
note and `progress:` breadcrumbs stay; that only the planning lock's owner writes
`openspec/`; and that no shell command writes under `openspec/`.

#### Scenario: The section is present

- **WHEN** `AGENTS.md` and both shipped blocks are read after this change
- **THEN** each contains the section "Working without a Nogging session" with the four rules

### Requirement: The new section keeps the budget and the hard rules

Every hard rule SHALL stay in `AGENTS.md` and its size budget SHALL hold.
Session-specific detail MAY move to `docs/operating-model.md` behind a one-line pointer.

#### Scenario: The budget holds

- **WHEN** the instruction budget check runs after this change
- **THEN** it passes for `AGENTS.md`

#### Scenario: Every hard rule survives the move

- **WHEN** session detail moved to `docs/operating-model.md`
- **THEN** hard rules 1 to 6 are still in `AGENTS.md` and a pointer names the moved text
