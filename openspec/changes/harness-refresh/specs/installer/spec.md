## ADDED Requirements

### Requirement: Every shipped script is tracked executable

Every tracked file under `scripts/` that starts with a `#!` line, and every
`*.test.sh` file, SHALL have Git mode `100755`, so that an installed or
checked-out copy keeps its executable bit. A cheap check run by the test
runner SHALL fail and name each tracked script whose mode is `100644`.

#### Scenario: A non-executable script is caught

- **WHEN** a tracked `scripts/**/*.test.sh` or a tracked script with a `#!` line has mode `100644`
- **THEN** the check fails and names that path

#### Scenario: The repository passes

- **WHEN** the check runs on the repository after this change
- **THEN** it passes, and `scripts/hooks/agy-guard` and every `*.test.sh` are mode `100755`

### Requirement: Update retires a removed shipped file and its settings entry

The installer SHALL keep a list of retired shipped paths, starting with
`pre-tool-use-lead-launch-guard` and its test. On `update`, a retired file
that still matches its manifest digest SHALL be removed, and a modified one
SHALL be kept and reported once. For a retired Claude Code hook, `update`
SHALL remove only the settings entry whose command names that hook.

#### Scenario: An unmodified retired hook is removed

- **WHEN** `update` runs in a repository whose installed `pre-tool-use-lead-launch-guard` matches its manifest digest
- **THEN** the file and its `PreToolUse` entry are gone, the OpenSpec guard entry remains, and the manifest no longer lists the file
- **AND** every other key of `.claude/settings.json` is unchanged

#### Scenario: A modified retired hook is kept

- **WHEN** the installed `pre-tool-use-lead-launch-guard` differs from its manifest digest
- **THEN** `update` keeps the file, reports it once, and still removes nothing else

#### Scenario: Update stays idempotent

- **WHEN** `update` runs a second time
- **THEN** no file or settings entry changes
