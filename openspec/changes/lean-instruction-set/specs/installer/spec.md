## ADDED Requirements

### Requirement: One instruction block and the Nogging skills ship in every ceremony mode

`init` and `update` SHALL write the same Nogging blocks, from `templates/agents-block.md` and
`templates/claude-block.md`, and SHALL install every skill under `templates/skills/` into
`.claude/skills/` and `.agents/skills/`, whatever the target's `ceremony.mode` is. `update` SHALL
replace an earlier lean or full block between the Nogging markers. `doctor` SHALL NOT warn that a
block does not match the mode.

#### Scenario: Both modes install the same block and the skills

- **WHEN** `init` runs once in a repository without a `ceremony` block and once in one whose mode is `adaptive`
- **THEN** both get the same Nogging blocks in `AGENTS.md` and `CLAUDE.md`
- **AND** both get every Nogging skill under `.claude/skills/` and `.agents/skills/`

#### Scenario: An old lean block is replaced

- **WHEN** `update` runs in a repository whose `AGENTS.md` carries the lean block with the line `<!-- nogging:instructions lean -->`
- **THEN** the Nogging block in `AGENTS.md` equals `templates/agents-block.md` and the marker line is gone
- **AND** text outside the Nogging markers is unchanged

#### Scenario: No mismatch warning remains

- **WHEN** `doctor` runs in an install whose mode is `adaptive`
- **THEN** it prints no warning about the block and the mode

### Requirement: Update retires the skills Nogging no longer ships

`update` SHALL remove a skill file that Nogging no longer ships (the OpenSpec workflow skills,
`.agents/skills/.openspec-target`, the Beads skill and `planner-handoff`) only when Nogging recorded
it as installed and it is unmodified, by its digest in `.nogging/installed-manifest.json` or, without
that manifest, a release baseline. It SHALL keep and name an edited copy, leave alone a same-named
file Nogging did not record, and remove a directory only when it is left empty.

#### Scenario: An unmodified retired skill is removed

- **WHEN** `update` runs in an install whose manifest records an unmodified `.agents/skills/openspec-propose/SKILL.md`
- **THEN** the file and its emptied directory are gone, and the manifest no longer lists the file

#### Scenario: An edited retired skill is kept

- **WHEN** the installed `.agents/skills/beads/SKILL.md` differs from its recorded digest
- **THEN** `update` keeps it and names it in its report as locally modified

#### Scenario: A file Nogging did not install is left alone

- **WHEN** `.agents/skills/openspec-explore/SKILL.md` exists but the manifest has no entry for it and no release baseline matches it
- **THEN** `update` leaves it in place and does not name it as removed
