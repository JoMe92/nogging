## MODIFIED Requirements

### Requirement: CI enforces public release quality

CI SHALL use least-privilege token permissions, pin third-party actions to
immutable revisions, scan dependencies and repository contents for known
security issues, validate documentation links and package contents, and test
the supported Node and Python range or mark unsupported combinations
explicitly. A pull request SHALL be tested once per push, on the newest
supported Node and Python, in one required job without a version matrix, and a
newer run SHALL cancel the run it supersedes. The oldest supported Node and
Python pair SHALL be tested on every push to `main`. The dependency
vulnerability scan and the dependency review SHALL run but SHALL NOT fail the
build, because their findings do not come from the change under review.

#### Scenario: A pull request changes distributed code or documentation

- **WHEN** CI evaluates the pull request
- **THEN** functional, acceptance, package-content, documentation, dependency, and security checks run with read-only permissions unless a job documents a narrower required write permission

#### Scenario: One run per pull-request push

- **WHEN** a commit is pushed to a pull-request branch other than `main` or `develop`
- **THEN** the workflow runs once, for the `pull_request` event only
- **AND** a run still in progress for an older commit of that pull request is cancelled

#### Scenario: A dependency advisory does not fail the build

- **WHEN** the dependency vulnerability scan or the dependency review reports a finding
- **THEN** the finding is shown in the run
- **AND** the required job still succeeds if every other check passes

#### Scenario: The oldest supported runtimes are tested on main

- **WHEN** a commit is pushed to `main`
- **THEN** a job runs the installer and core command tests on the oldest supported Node and Python
