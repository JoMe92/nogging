## MODIFIED Requirements

### Requirement: File classes have distinct write strategies

The installer SHALL treat each installed path according to its class:

- **Tool and documentation files** (verbatim files in `manifest.verbatim`, `manifest.verbatimDirs`, and `manifest.docs`) SHALL be copied verbatim. On routine `update` and idempotent re-`init`, verbatim files SHALL be overwritten only when their current content matches the recorded installation baseline or matches the new upstream content. When local modifications are detected, the installer SHALL NOT silently overwrite the local file; it SHALL preserve the local file, write the upstream content to `<file>.nogging-new`, and emit a warning. When `--force` is specified, the installer SHALL back up the local file to `<file>.orig` before overwriting.
- **Scaffold files** (`openspec/config.yaml`, `openspec/project.md`, `.nogging/config.json`, `.nogging/model-selection.json`) SHALL be written only when absent and SHALL NOT be overwritten (except items marked `onUpdate`).
- **Foreign files** (`.claude/settings.json`, `.codex/hooks.json`, `.gitignore`, `AGENTS.md`) SHALL be merged idempotently, preserving existing unrelated content, and SHALL be created when absent. An existing `CLAUDE.md` SHALL be merged only as the `installer` requirements "The installer writes no CLAUDE.md" and "Claude Code loads AGENTS.md beside a CLAUDE.md the target keeps" say, and SHALL never be created.
- **Rendered files** (systemd service and timer units) SHALL be generated with the target repository's absolute path and a per-repository unit name.

#### Scenario: Scaffold file is preserved

- **WHEN** `init` runs in a repository that already has `openspec/project.md`
- **THEN** the existing `openspec/project.md` is left unchanged

#### Scenario: Tool file is refreshed

- **WHEN** `update` runs after a new release changed `scripts/nogg`
- **THEN** the repository's `scripts/nogg` is replaced with the released version

#### Scenario: Foreign file keeps unrelated content

- **WHEN** the installer merges into a `.claude/settings.json` that already contains unrelated hooks and settings
- **THEN** those unrelated hooks and settings remain intact after the merge

#### Scenario: Unmodified verbatim file is updated cleanly

- **WHEN** `update` runs and an installed verbatim file matches its recorded baseline hash while upstream has changed
- **THEN** the file is overwritten with the new upstream content
- **AND** the updated SHA-256 hash is recorded in the manifest

#### Scenario: Locally modified verbatim file is preserved by default

- **WHEN** `update` runs and an installed verbatim file differs from both its recorded baseline hash and the new upstream content
- **THEN** the existing local file is left unchanged
- **AND** the upstream version is written alongside as `<file>.nogging-new`
- **AND** the installer logs a warning naming the preserved file and the `<file>.nogging-new` path

#### Scenario: Locally modified verbatim file is overwritten with --force

- **WHEN** `update --force` runs and an installed verbatim file differs from its recorded baseline hash
- **THEN** the existing local file is copied to `<file>.orig`
- **AND** the file is overwritten with the new upstream content
- **AND** the installer logs a warning noting the backup path

## ADDED Requirements

### Requirement: One instruction block and the Nogging skills ship in every ceremony mode

`init` and `update` SHALL write the same Nogging block, from `templates/agents-block.md`, into
`AGENTS.md`, and SHALL install every skill under `templates/skills/` into `.claude/skills/` and
`.agents/skills/`, whatever the target's `ceremony.mode` is. `update` SHALL replace an earlier lean
or full block between the Nogging markers. `doctor` SHALL NOT warn that a block does not match the
mode.

#### Scenario: Both modes install the same block and the skills

- **WHEN** `init` runs once in a repository without a `ceremony` block and once in one whose mode is `adaptive`
- **THEN** both get the same Nogging block in `AGENTS.md`
- **AND** both get every Nogging skill under `.claude/skills/` and `.agents/skills/`

#### Scenario: An old lean block is replaced

- **WHEN** `update` runs in a repository whose `AGENTS.md` carries the lean block with the line `<!-- nogging:instructions lean -->`
- **THEN** the Nogging block in `AGENTS.md` equals `templates/agents-block.md` and the marker line is gone
- **AND** text outside the Nogging markers is unchanged

#### Scenario: No mismatch warning remains

- **WHEN** `doctor` runs in an install whose mode is `adaptive`
- **THEN** it prints no warning about the block and the mode

### Requirement: The installer writes no CLAUDE.md

`init` and `update` SHALL NOT create a `CLAUDE.md`. `update` and `remove` SHALL take the Nogging
instructions between the Nogging markers out of an installed `CLAUDE.md`, keeping at most the
import-only block of the next requirement, and SHALL delete the file only when nothing but
whitespace and Nogging's markers is left. When `bd init` during `init` creates a `CLAUDE.md` that
holds nothing but bd's managed Beads block, `init` SHALL delete it and report it.

#### Scenario: A fresh install has no CLAUDE.md

- **WHEN** `init` runs in a repository without a `CLAUDE.md`
- **THEN** the repository has no `CLAUDE.md` afterwards
- **AND** `AGENTS.md` carries the Nogging block

#### Scenario: Update removes an old Nogging-only CLAUDE.md

- **WHEN** `update` runs in an install whose `CLAUDE.md` holds nothing but the Nogging block
- **THEN** `CLAUDE.md` is gone and the report names it as removed

#### Scenario: Update keeps the user's text

- **WHEN** `update` runs in an install whose `CLAUDE.md` holds the Nogging block and a section the user wrote
- **THEN** the old Nogging instructions are gone from it, the user's section is unchanged and the file stays

#### Scenario: A CLAUDE.md that bd wrote during init is removed

- **WHEN** `init` runs in a repository without a `CLAUDE.md` and a stub `bd init` writes one holding only its managed Beads block
- **THEN** the repository has no `CLAUDE.md` after `init` and the report says that bd's file was removed
- **AND** the hooks `bd init` wrote into `.claude/settings.json` and `.codex/hooks.json` stay

### Requirement: Claude Code loads AGENTS.md beside a CLAUDE.md the target keeps

When a target keeps its own `CLAUDE.md` or `.claude/CLAUDE.md`, `init` and `update` SHALL make
Claude Code load `AGENTS.md` as well, by the one mechanism design Decision 12 selects: the
"Project instructions" setting in the project `.claude/settings.json` if Claude Code honours it at
project scope, otherwise a Nogging block in that file holding only an `@AGENTS.md` line. The user's
text SHALL stay unchanged, and `update` SHALL replace or remove only what Nogging wrote.

#### Scenario: A target with its own CLAUDE.md loads AGENTS.md

- **WHEN** `init` runs in a repository whose `CLAUDE.md` holds a section the user wrote
- **THEN** the selected mechanism is in place and the user's section is unchanged

#### Scenario: Rerunning is idempotent

- **WHEN** `update` runs twice in that repository without a payload change
- **THEN** the second run changes no file

### Requirement: doctor warns when Claude Code would not load AGENTS.md

`doctor` SHALL print a warning, never a failure, that names the file and the fix when a
`CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the repository root or in a parent directory
would keep Claude Code from loading `AGENTS.md` and the mechanism of design Decision 12 is not in
place. It SHALL warn when the `claude` on `PATH` is older than 2.1.277, and say nothing about the
version when `claude` is not installed.

#### Scenario: A shadowing CLAUDE.md is named

- **WHEN** `doctor` runs in an install with a `CLAUDE.md` in a parent directory and no mechanism in place
- **THEN** it warns naming that file and the fix

#### Scenario: An old Claude Code is named

- **WHEN** `doctor` runs with a stub `claude` that reports version 2.1.260
- **THEN** it warns that Claude Code 2.1.277 or later is needed to read `AGENTS.md`

#### Scenario: A clean install is quiet

- **WHEN** `doctor` runs in an install with no `CLAUDE.md` anywhere and a stub `claude` that reports 2.1.357
- **THEN** it prints neither warning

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

### Requirement: Update retires the specialist definitions Nogging no longer ships

`update` SHALL remove `.claude/agents/architect.md`, `ui-ux-designer.md`, `backend-engineer.md`,
`frontend-engineer.md` and `test-runner.md` only when Nogging recorded the file and it is
unmodified, by its manifest digest or, without a manifest, a release baseline. It SHALL keep and
name an edited copy and leave alone a file Nogging did not record. `init` SHALL install
`code-reviewer.md` as the only specialist definition.

#### Scenario: An unmodified removed specialist is retired

- **WHEN** `update` runs in an install whose manifest records an unmodified `.claude/agents/backend-engineer.md`
- **THEN** the file is gone, the manifest no longer lists it, and `.claude/agents/code-reviewer.md` is refreshed

#### Scenario: An edited removed specialist is kept

- **WHEN** the installed `.claude/agents/architect.md` differs from its recorded digest
- **THEN** `update` keeps it and names it in its report as locally modified

#### Scenario: A legacy install loses its unmodified specialists

- **WHEN** `update` runs in an install without a manifest whose `.claude/agents/test-runner.md` matches a release baseline
- **THEN** the file is gone, and a same-named file that matches no baseline is left in place

#### Scenario: A fresh install has one specialist

- **WHEN** `init` runs in a fresh repository
- **THEN** `.claude/agents/` holds only `code-reviewer.md`

#### Scenario: Persona entries of an install stay

- **WHEN** `update` runs in an install whose `.nogging/config.json` has a `backend-engineer` persona
- **THEN** the entry is unchanged
