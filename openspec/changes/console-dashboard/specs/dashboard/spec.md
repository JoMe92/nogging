## REMOVED Requirements

### Requirement: The dashboard is an optional foreground command

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: The server binds to private addresses only

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: A non-loopback bind requires an access token

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: The link is opened once and then remembered

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: Requests are checked before they are served

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: Responses carry a strict policy and use local assets only

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: Server resources are bounded

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: The dashboard adds no state

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: `console-api` "The insights cache is private and is the only write".

### Requirement: One background refresher keeps per-source snapshots

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: `console-dashboard` "Dashboard reads are shared and paced" and the insights cache.

### Requirement: Reading tokens does not disturb usage collection

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: `console-api` "Reading tokens does not disturb usage collection".

### Requirement: Gaps are shown honestly

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: `console-dashboard` "Gaps are shown, not zeroed" and "Loading and stale sources say so".

### Requirement: The API exposes allow-listed fields only

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: `console-api` "Insights answers carry no person" and "Insights text is cleaned like ticket text".

### Requirement: Bead text is rendered as text

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: `console-dashboard` "The Dashboard only reads".

### Requirement: The start page shows statistics from metadata

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The `console-dashboard` requirements on the Work and Usage history pages.

### Requirement: The table lists every Bead

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Board's kind filter and the Graph's list view (design Decision 2).

### Requirement: The detail view shows one Bead with its evidence

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console ticket page and `console-dashboard` "A Bead's ticket page shows its work record".

### Requirement: The graph is scoped

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Roadmap frontier and flow and the Console Graph (design Decision 2).

### Requirement: The layout is deterministic and always terminates

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console Graph's deterministic layout (design Decision 2).

### Requirement: The interface works on desktop and phone

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's responsive navigation and `console-dashboard` "The Dashboard fits a phone".

### Requirement: The dashboard ships with init and update and stays quiet when unused

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The retirement requirements of this capability on doctor, `update` and `remove`.

### Requirement: A network exposure without a terminal needs the operator's recorded consent

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: The consented service binds exactly what was consented

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: A one-time pairing link signs a phone in

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: Only the operator or the Orchestration Agent mints a link

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: Exposure and pairing are recorded

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: The Console's login, network bind and service replace it; `nogg dashboard service disable` ends an old exposure.

### Requirement: An operator terminal is a login session, not an agent's pseudo-terminal

**Reason**: The separate dashboard app is retired. The Console's Dashboard page replaces it, under the Console's one login, bind and service (Product Owner decision of 2026-12-12).

**Migration**: `console-api` "The operator-terminal test keeps its conditions".

## ADDED Requirements

### Requirement: The retired dashboard command serves nothing

`nogg dashboard` SHALL serve nothing. The foreground server, `--bind`, `--list-binds`,
`--rotate-token`, `pair` and `service enable` SHALL refuse. Each SHALL print one line saying that the
dashboard is now the Console's Dashboard page, naming `nogg console` and `#/dashboard`, and SHALL exit 2.
None of them SHALL open a socket, create a secret, connect to the control socket or write a file.

#### Scenario: The operator starts the old dashboard

- **WHEN** the operator runs `nogg dashboard --bind 100.101.102.103` at a login terminal
- **THEN** it exits 2 with a line naming `nogg console` and `#/dashboard`, opens no socket and creates
  no secret

#### Scenario: A pairing link is asked for

- **WHEN** the Orchestration Agent runs `nogg dashboard pair`
- **THEN** it is refused with the Console pointer, and no link is minted

### Requirement: An old dashboard unit does not come back

`nogg dashboard service run` SHALL refuse with exit 78, which the dashboard unit does not restart.
`nogg dashboard status` SHALL stay read-only and open to every caller.

#### Scenario: An old unit restarts after the update

- **WHEN** an enabled `nogg-dashboard-<slug>.service` restarts after the update
- **THEN** `service run` exits 78, and systemd does not start it again

### Requirement: `service disable` ends every old exposure

`nogg dashboard service disable` SHALL stay open to the operator at a terminal and to the
Orchestration Agent, and SHALL refuse every other session. It SHALL stop, disable and delete the unit
and delete the consent, the dashboard secret and a stale control socket. It SHALL append `revoked`
with the caller to the audit trail and keep that trail. It SHALL succeed without a unit, and a second
run SHALL change nothing.

#### Scenario: An old server is still running

- **WHEN** an old dashboard server still runs and the operator runs `service disable`
- **THEN** the unit is stopped and deleted, the secret is gone, and the old server refuses every
  browser session

#### Scenario: A terminal-only user cleans up

- **WHEN** no unit exists but a dashboard secret does
- **THEN** `service disable` deletes the secret and succeeds

#### Scenario: A Lead tries to clean up

- **WHEN** a Lead session runs `nogg dashboard service disable`
- **THEN** it is refused, and nothing is deleted

### Requirement: Doctor names a remaining dashboard exposure

`nogg doctor` SHALL print a WARN while the dashboard unit file exists or a server answers on the
dashboard control socket. It SHALL print a NOTE while only the dashboard secret or consent remains.
Both SHALL name `nogg dashboard service disable`. Doctor SHALL say nothing about the dashboard when
only the audit trail remains.

#### Scenario: Doctor with an old enabled unit

- **WHEN** `nogg-dashboard-<slug>.service` is enabled
- **THEN** doctor prints a WARN naming `nogg dashboard service disable`

#### Scenario: Doctor after the clean-up

- **WHEN** only `.nogging/state/dashboard/audit.jsonl` remains
- **THEN** doctor prints nothing about the dashboard

### Requirement: Update removes the dashboard files and names the step first

`update` SHALL remove the retired dashboard files through the installer's `retired` list, and SHALL
keep and report a file that the consumer modified. While the dashboard unit is enabled, `update` and
`remove` SHALL list `./scripts/nogg dashboard service disable` as their first next step.

#### Scenario: A consumer updates

- **WHEN** a consumer runs `update` to this release with the dashboard unit enabled
- **THEN** the unmodified dashboard files are removed, and the first next step is
  `./scripts/nogg dashboard service disable`
