## ADDED Requirements

### Requirement: The dev dependency tree has no high-severity advisory

`package.json` SHALL override `tar` to a release at or above 8.0.2 and `package-lock.json` SHALL
resolve it there, so that `npm audit` reports no high-severity finding and `openspec validate`
still runs.

#### Scenario: Audit is clean

- **WHEN** `npm audit` runs on the refreshed lockfile
- **THEN** it reports no high-severity vulnerability

#### Scenario: OpenSpec still validates

- **WHEN** `openspec validate <change> --strict --no-interactive` runs with the override
- **THEN** it succeeds on an existing change
