## REMOVED Requirements

### Requirement: The installer writes lean instructions when the switch is on

**Reason**: The Product Owner decided on 2026-12-23 (SPEC-mphzn) that one shipped block replaces
the full and lean pair. `ceremony.mode` no longer chooses instruction text.

**Migration**: The `installer` requirement "One instruction block and the Nogging skills ship in
every ceremony mode" replaces it. `update` writes the one block over an installed lean or full
block, and installs the skills in every mode.

### Requirement: The lean block keeps every hard rule

**Reason**: There is no lean block left. The one block is the only shipped block.

**Migration**: The `agent-instructions` requirement "Instruction files stay within a size budget"
keeps every hard rule in `AGENTS.md` and the one block, and its check enforces their size.
