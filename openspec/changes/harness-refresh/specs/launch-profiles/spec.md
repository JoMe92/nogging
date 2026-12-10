## ADDED Requirements

### Requirement: Every runtime enforces the same command-floor spellings

Nogging SHALL define one canonical command-floor list in `scripts/nogg`,
covering the common spellings of recursive force-delete, `sudo`, `dd`,
`mkfs`, host power commands and the fork bomb. The Claude effective settings,
the Codex execution-policy file, the Pi guard and the Antigravity guard SHALL
each cover that list. No shipped profile SHALL carry a floor entry in another
spelling. The `orchestrator` role stays the single documented exception.

#### Scenario: Guards refuse every canonical spelling

- **WHEN** `rm -rf`, `rm -fr`, `rm -Rf`, `rm -fR`, `rm -r -f`, `rm -f -r`, `rm --recursive --force`, `sudo`, `dd`, `mkfs`, `mkfs.ext4`, `shutdown`, `reboot` and the fork bomb are each passed to the Pi guard and to the Antigravity guard
- **THEN** each guard refuses every one of them

#### Scenario: Rule files hold the whole list

- **WHEN** the Claude effective settings of a `restricted` and a `trusted` launch and the Codex execution-policy file are read
- **THEN** each holds a rule for every canonical floor command
- **AND** no shipped profile holds a floor entry in a non-canonical spelling

#### Scenario: The orchestrator exception is unchanged

- **WHEN** a session is launched with `--role orchestrator` under the `orchestrator` profile
- **THEN** its effective settings deny none of the floor commands

### Requirement: A restricted session stays offline and hands over an unpushed branch

The `restricted` profile SHALL deny the GitHub CLI in addition to its existing
network denials, so that it makes no outbound network request through a
listed client. A restricted session SHALL end its run by committing its work
and signalling `done` with the branch name and the words "not pushed". It
SHALL NOT try to push or open a pull request. The instruction files and the
`no-autonomous-claim` launch prompt SHALL state this ending.

#### Scenario: The GitHub CLI is denied under restricted

- **WHEN** the effective settings of a `restricted` Claude launch are read
- **THEN** they deny `gh` together with `curl`, `wget` and `WebFetch`

#### Scenario: The restricted prompt states the hand-off

- **WHEN** the `no-autonomous-claim` launch prompt is read
- **THEN** it tells the session to commit and signal `done` with the branch name and "not pushed", and not to push

### Requirement: doctor reports dead, malformed or stale local permission rules

When the checkout holds a `.claude/settings.local.json`, `doctor` SHALL print
NOTE lines, never failures, for shadowed, malformed and stale rules and for
floor denies in a non-canonical spelling. Each kind SHALL show a count and at
most three examples. `doctor` SHALL NOT modify the file or print a value that
looks like a credential.

#### Scenario: Shadowed and malformed rules are noted

- **WHEN** the tracked settings allow `Bash(*)` and the local file allows `Bash(git status*)` and `Bash(git commit -m ' *)`
- **THEN** doctor prints a NOTE counting one shadowed rule and a NOTE naming one malformed rule
- **AND** its exit status is unchanged and the local file is byte-identical afterwards

#### Scenario: Stale paths and odd floor spellings are noted

- **WHEN** the local file allows `Bash(bash -n scripts/gone)` for a missing script and denies `Bash(rm -rf *)`
- **THEN** doctor prints a NOTE for one stale rule and a NOTE for one non-canonical floor spelling

#### Scenario: No local file, no note

- **WHEN** the checkout has no `.claude/settings.local.json`
- **THEN** doctor prints no local-permission NOTE

### Requirement: The security model maps every rule set to its enforcement

`docs/security-model.md` SHALL contain a *Permission rule sets* section. For
each runtime and authority level it SHALL list the rule source, what enforces
it (OS sandbox, mount fence, hook, permission rule or approval prompt) and the
known gap. It SHALL state that a tracked allow rule merges into every Claude
session started in the repository, `restricted` ones included, and that
permission rules guide an agent while the sandbox, the fence and the hooks
are the boundaries.

#### Scenario: The merge consequence is documented

- **WHEN** a reader looks up the `restricted` Claude row
- **THEN** it says that a tracked `Bash(*)` allow makes the deny list the only command restriction in that repository
