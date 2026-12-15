## ADDED Requirements

### Requirement: Installer composes hooks with the active Beads hook path

When Git's `core.hooksPath` resolves to the repository's `.beads/hooks`, the
installer SHALL make Nogging's `pre-commit`, `commit-msg`, `pre-push` and
`pre-rebase` checks run from that active directory. It SHALL preserve the
existing Beads hook behavior and invoke it exactly once before the corresponding
Nogging check. If either hook refuses, Git SHALL receive a nonzero result.
Installation SHALL be idempotent and SHALL NOT overwrite an unrecognized hook
or change `core.hooksPath`.

#### Scenario: Beads and Nogging pre-commit hooks both run

- **WHEN** Git uses this repository's `.beads/hooks` and the installer runs
- **AND** `.beads/hooks/pre-commit` contains the Beads-managed hook
- **THEN** a commit runs the Beads hook once before Nogging's pre-commit check
- **AND** the commit is refused if either hook returns nonzero

#### Scenario: Missing Beads hook receives the Nogging check

- **WHEN** Git uses this repository's `.beads/hooks`
- **AND** no pre-push hook exists there
- **THEN** a push runs Nogging's pre-push check from the active hook directory

#### Scenario: Repeated installation does not duplicate hooks

- **WHEN** the installer runs more than once with the same Beads hook setup
- **THEN** each existing hook behavior still runs exactly once
- **AND** Git configuration and unrecognized hook files retain their contents

#### Scenario: Ambiguous hook ownership refuses without mutation

- **WHEN** Git uses `.beads/hooks` and a hook file cannot be identified safely
- **THEN** installation refuses with the hook path and a recovery hint
- **AND** no hook file or Git configuration is changed

## MODIFIED Requirements

### Requirement: Installer reports an unusable hook path

When `core.hooksPath` resolves to a path other than this repository's
`.beads/hooks` or `.git/hooks`, the installer SHALL leave it unchanged and warn
that Nogging's local Git hooks are not active. The warning SHALL identify the
configured path and point to the documented recovery guidance.

#### Scenario: core.hooksPath diverts Git hooks

- **WHEN** `init` runs in a repository whose `core.hooksPath` points outside
  `.git/hooks` and `.beads/hooks`
- **THEN** the configured value and files in that directory remain unchanged
- **AND** the installer warns that Nogging's local Git hooks are not active
