## ADDED Requirements

### Requirement: Phone access uses tailnet-only HTTPS

The Console SHALL support operator-managed Tailscale Serve HTTPS for phone
access while its application listener stays on loopback. Access SHALL be tailnet
only, use Secure cookies and validate the expected host. Setup SHALL never enable
Funnel or a public bind and SHALL fail closed if HTTPS cannot be verified.
Disabling access SHALL remove only this Console's Serve mapping; loopback and
unrelated Tailscale configuration SHALL remain unchanged.

#### Scenario: The operator enables phone access on a healthy tailnet

- **WHEN** the operator enables access and Tailscale Serve provides the expected tailnet HTTPS name
- **THEN** a tailnet phone reaches the Console over HTTPS through its loopback listener and receives a Secure session cookie

#### Scenario: Tailscale or HTTPS is unavailable

- **WHEN** Tailscale is missing, Serve is unavailable or the HTTPS name cannot be verified
- **THEN** setup reports the reason and creates no public listener or Funnel configuration

#### Scenario: An off-tailnet client attempts access

- **WHEN** a client outside the configured tailnet requests the Console Serve name
- **THEN** it cannot reach the Console

#### Scenario: Public or Funnel exposure is requested

- **WHEN** the Console phone-access flow is asked to create a public or Funnel endpoint
- **THEN** the request is refused without changing Tailscale Serve or Funnel state

#### Scenario: The operator disables phone access

- **WHEN** the operator disables the Console Serve endpoint
- **THEN** only this Console's Serve mapping is removed, unrelated Tailscale Serve configuration remains intact, and loopback access continues
