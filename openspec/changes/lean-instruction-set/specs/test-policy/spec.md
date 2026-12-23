## MODIFIED Requirements

### Requirement: Agents receive the policy and the stages, not the full suite

`templates/agents-block.md`, `templates/claude-block.md`, `AGENTS.md`, `CLAUDE.md`,
the launch prompts, the Lead skills and the specialist definitions SHALL reference
the test policy and SHALL direct execution agents to run `nogg test changed` while
working and `nogg test commit` before each commit, in place of running
`scripts/test`. They SHALL state that `nogg test bead` runs in CI, or locally only
with a reason recorded in the Bead note, and that `nogg test full` is reserved for
releases, the nightly run and explicit, recorded exceptions.

#### Scenario: A Lead reads its block

- **WHEN** a Lead reads the installed agent instructions
- **THEN** they name `nogg test changed` for working and `nogg test commit` before a commit
- **AND** they leave `nogg test bead` to CI unless a reason is recorded
- **AND** they link the test policy
- **AND** no instruction tells a Lead to run `scripts/test` or `nogg test bead` once per Bead
