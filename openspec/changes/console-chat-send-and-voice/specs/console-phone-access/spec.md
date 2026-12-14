## ADDED Requirements

### Requirement: Phone access uses tailnet-only HTTPS

The Console SHALL serve phone access through HTTPS on a dedicated Tailscale
port, defaulting to 8443, while the app listens only on loopback. `console
service enable` SHALL accept a port override. The Console SHALL verify the exact
host and port, use Secure cookies, accept an empty Serve configuration, check
Funnel state for its own host and port, and fail closed on conflicts or
unparseable status without modifying foreign mappings.

#### Scenario: The default port avoids a foreign mapping on port 443

- **WHEN** the operator enables access and port 443 already has another root mapping
- **THEN** Tailscale Serve maps the Console loopback listener at the root on HTTPS port 8443, leaves the port 443 mapping unchanged, and the Console uses the exact port-bearing Host and Origin with a Secure session cookie

#### Scenario: The operator configures a different port

- **WHEN** the operator enables the Console service with a supported HTTPS Serve port override
- **THEN** the selected port is stored and used for the Console mapping, status, disable operation, URL, Host and Origin checks

#### Scenario: The requested port is owned by another app

- **WHEN** the operator requests a Serve port whose root mapping belongs to another app, including port 443
- **THEN** the Console refuses without falling back, overwriting or removing that mapping

#### Scenario: The operator enables phone access with an empty Serve configuration

- **WHEN** Tailscale reports the exact empty Serve configuration `{}`
- **THEN** the Console configures and verifies its selected port mapping without treating the empty state as unknown

#### Scenario: Tailscale or HTTPS is unavailable

- **WHEN** Tailscale is missing, Serve is unavailable or the HTTPS name cannot be verified
- **THEN** setup reports the reason and creates no public listener or Funnel configuration

#### Scenario: The Console's selected port has Funnel enabled

- **WHEN** Tailscale reports `AllowFunnel` enabled for the Console's own host and selected port
- **THEN** setup refuses without changing any Serve or Funnel configuration

#### Scenario: Tailscale returns unparseable Serve status

- **WHEN** Tailscale Serve status is malformed or has an unrecognized structure other than `{}`
- **THEN** setup fails closed without changing any Serve or Funnel configuration

#### Scenario: An off-tailnet client attempts access

- **WHEN** a client outside the configured tailnet requests the Console Serve name
- **THEN** it cannot reach the Console

#### Scenario: Public or Funnel exposure is requested

- **WHEN** the Console phone-access flow is asked to create a public or Funnel endpoint
- **THEN** the request is refused without changing Tailscale Serve or Funnel state

#### Scenario: The operator disables phone access

- **WHEN** the operator disables the Console Serve endpoint
- **THEN** only this Console's exact root mapping on its selected port is removed, mappings on other ports remain intact, and loopback access continues
