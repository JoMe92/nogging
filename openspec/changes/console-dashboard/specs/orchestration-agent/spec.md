## REMOVED Requirements

### Requirement: The orchestrator hands over a dashboard link only on request

**Reason**: The dashboard and its pairing links are retired. The Console's Dashboard page replaces it
(Product Owner decision of 2026-12-12).

**Migration**: See the requirements below. The orchestrator answers a dashboard request with a Console
login link, under the Console's existing login rules.

## ADDED Requirements

### Requirement: The orchestrator answers a dashboard request with the Console

When the Product Owner asks for the dashboard, the Orchestration Agent SHALL hand over a Console
login link under the Console's existing rules (only on request, one per request, only in its reply),
and SHALL name `#/dashboard`. It SHALL NOT run `nogg dashboard pair`, a dashboard bind or
`service enable`, and SHALL never read the dashboard secret.

#### Scenario: The Product Owner asks for the dashboard

- **WHEN** the Product Owner asks the orchestrator for the dashboard link
- **THEN** the orchestrator creates one Console login link, sends it in its reply, and names
  `#/dashboard`

### Requirement: The orchestrator reports a retired dashboard exposure

When `nogg doctor` or `nogg dashboard status` shows a retired dashboard exposure, the Orchestration
Agent SHALL tell the Product Owner. It SHALL run `nogg dashboard service disable` only when the
Product Owner asks.

#### Scenario: An old dashboard service still runs

- **WHEN** doctor warns that the retired dashboard unit is enabled
- **THEN** the orchestrator tells the Product Owner, and runs `service disable` only when asked
