## ADDED Requirements

### Requirement: A downloaded installer runs only when its digest matches

Every script that runs a downloaded installer (nvm, dolt, bd in `scripts/bootstrap`; dolt, bd in
`scripts/hooks/session-start-cloud-bootstrap`) SHALL hold the installer's SHA-256 beside its pinned
version and SHALL compare it with the downloaded file before running it. On a mismatch it SHALL not
run the file, SHALL name the tool and both digests, and SHALL exit non-zero.

#### Scenario: A matching installer runs

- **WHEN** the downloaded installer's SHA-256 equals the pinned digest
- **THEN** the installer runs

#### Scenario: A changed installer is refused

- **WHEN** the downloaded installer differs from the pinned digest
- **THEN** it is not run, the tool and both digests are printed, and the script exits non-zero
