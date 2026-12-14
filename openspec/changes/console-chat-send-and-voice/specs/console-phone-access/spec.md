## ADDED Requirements

### Requirement: Phone access uses tailnet-only HTTPS

The Console SHALL serve phone access through HTTPS on dedicated Tailscale port
8443 while the app listens only on loopback. The endpoint SHALL be tailnet-only,
verify host and port, use Secure cookies, accept a valid empty Serve state, and
never enable Funnel or public binds. Setup and disable SHALL preserve unrelated
mappings and refuse port 8443 conflicts.

#### Scenario: The operator enables phone access beside another app on port 443

- **WHEN** the operator enables access and port 443 already has another root mapping
- **THEN** Tailscale Serve maps the Console loopback listener at the root on HTTPS port 8443, leaves the port 443 mapping unchanged, and the Console uses its port-bearing tailnet URL with a Secure session cookie

#### Scenario: The operator enables phone access with an empty Serve configuration

- **WHEN** Tailscale reports a valid Serve configuration with no existing handlers
- **THEN** the Console configures and verifies its port 8443 mapping without treating the empty state as unknown

#### Scenario: Tailscale or HTTPS is unavailable

- **WHEN** Tailscale is missing, Serve is unavailable or the HTTPS name cannot be verified
- **THEN** setup reports the reason and creates no public listener or Funnel configuration

#### Scenario: The Console's dedicated port is already owned

- **WHEN** another Serve mapping or public Funnel state conflicts with the Console root mapping on port 8443
- **THEN** setup refuses without changing any Serve or Funnel configuration

#### Scenario: An off-tailnet client attempts access

- **WHEN** a client outside the configured tailnet requests the Console Serve name
- **THEN** it cannot reach the Console

#### Scenario: Public or Funnel exposure is requested

- **WHEN** the Console phone-access flow is asked to create a public or Funnel endpoint
- **THEN** the request is refused without changing Tailscale Serve or Funnel state

#### Scenario: The operator disables phone access

- **WHEN** the operator disables the Console Serve endpoint
- **THEN** only this Console's root mapping on port 8443 is removed, mappings on other ports remain intact, and loopback access continues
