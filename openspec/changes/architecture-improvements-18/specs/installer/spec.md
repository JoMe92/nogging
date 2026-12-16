## ADDED Requirements

### Requirement: Node.js 22 is the minimum supported runtime

Every place that declares, checks or documents the supported Node.js
version SHALL name 22 as the minimum: both `package.json` engines, the
installer preflight, the `nogg console` start, the doctor baseline note,
the CI job that runs the oldest supported pair, and the user documentation.
The bootstrap SHALL treat any Node.js major of 22 or newer as present and
SHALL offer to install or upgrade only a missing or older Node.js.

#### Scenario: The installer on Node 20

- **WHEN** a user runs the installer with Node.js 20
- **THEN** the preflight refuses it as older than 22 and shows its upgrade hint

#### Scenario: The bootstrap on a newer LTS

- **WHEN** the bootstrap plans on a host whose Node.js major is 24
- **THEN** it reports Node.js as present and plans no Node.js install or upgrade

#### Scenario: The bootstrap on Node 20

- **WHEN** the bootstrap plans on a host whose Node.js major is 20
- **THEN** it plans an upgrade to its pinned line 22
