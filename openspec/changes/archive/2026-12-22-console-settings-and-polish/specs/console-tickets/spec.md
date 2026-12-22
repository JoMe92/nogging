## MODIFIED Requirements

### Requirement: A state-changing request is a named action with a CSRF token

Every state-changing request SHALL be a `POST` to `/api/v1/actions/<name>`; the names are
`ticket.plan`, `ticket.release`, `ticket.create`, `ticket.move`, `ticket.order`, `ticket.accept`,
`ticket.reject`, `ticket.rework` and `ticket.settings`. It SHALL need a logged-in session, a JSON
body, a matching `Origin`, and a header `X-Nogg-Csrf` equal to the HMAC of the session id under the
Console secret. The token is served by `GET /api/v1/csrf` and compared in constant time. Each action
SHALL accept only its own allow-listed body keys and SHALL refuse any other key.

#### Scenario: An action without a CSRF token is refused

- **WHEN** a logged-in browser posts `ticket.plan` without `X-Nogg-Csrf`
- **THEN** the answer is 403 and no process starts

#### Scenario: Rotation kills the CSRF token

- **WHEN** the operator rotates the Console secret
- **THEN** an action with the old token and cookie is refused

#### Scenario: An unknown action is refused

- **WHEN** a logged-in browser posts `/api/v1/actions/session.send` with a valid token
- **THEN** the answer is 404 and no process starts

#### Scenario: A body key of another action is refused

- **WHEN** a logged-in browser posts `ticket.move` with a `plan_commit` key
- **THEN** the answer is 400 and no process starts

#### Scenario: A settings request takes only its own keys

- **WHEN** a logged-in browser posts `ticket.settings` with a `ticket` key
- **THEN** the answer is 400 and no process starts

### Requirement: The Console starts only `nogg api` and allow-listed ticket verbs

The Console's process-starting module SHALL start only `scripts/nogg api …` and `scripts/nogg ticket
<verb> …` with `<verb>` one of `plan`, `release`, `create`, `move`, `order`, `accept`, `reject`,
`rework` and `settings`, with an argument vector, a timeout and an output cap. No other Console module
SHALL start a process.

#### Scenario: Only allow-listed command words are started

- **WHEN** the contract test scans the Console's process-starting module
- **THEN** it finds only the command words `api` and `ticket`, and `ticket` only with an allow-listed
  verb, never `link`

### Requirement: `nogg` ticket writes need the operator or a Console grant

`nogg ticket plan`, `release`, `create`, `move`, `order`, `accept`, `reject`, `rework` and `settings`
SHALL run only for the `operator` caller class, or for the `unknown` class with a valid grant for that
act. They SHALL refuse the `session` and `orchestrator` classes and a missing or unrecognised class,
even with a grant.

#### Scenario: A Lead cannot release a ticket

- **WHEN** a supervised Lead session runs `nogg ticket release SPEC-ab12`
- **THEN** it is refused with `not_allowed` naming the class `session`, and nothing is recorded or
  launched

#### Scenario: A Lead cannot accept a result

- **WHEN** a supervised Lead session runs `nogg ticket accept SPEC-ab12`
- **THEN** it is refused with `not_allowed` naming the class `session`, and the ticket is unchanged

#### Scenario: The orchestrator cannot request a settings change

- **WHEN** the Orchestration Agent runs `nogg ticket settings --tier complex --agent codex --effort low`
- **THEN** it is refused with `not_allowed` naming the class `orchestrator`, and no Bead is created

#### Scenario: The operator needs no grant

- **WHEN** the operator runs `nogg ticket plan SPEC-ab12` at a login terminal
- **THEN** the gate lets it through

#### Scenario: The service class needs a grant

- **WHEN** a process of class `unknown` runs `nogg ticket create` without `--grant`
- **THEN** it is refused with `not_allowed` and no Bead is created

## ADDED Requirements

### Requirement: A settings change becomes one tracked Bead

`nogg ticket settings` SHALL validate its fields against the `tier_overrides` rules, refusing a bad
one with `bad_setting`, and SHALL create one Bead labelled `nogg:settings` naming the key
`tier_overrides.<tier>.<agent>` and the exact value, or reuse an open one for that value. It SHALL NOT
write `.nogging/config.json`, the model table, Git or `docs/acceptance/`.

#### Scenario: The value in force is unchanged

- **WHEN** the request names the value the project already has
- **THEN** the answer is `unchanged` and no Bead is created

#### Scenario: A settings request is created

- **WHEN** the Product Owner requests Codex model `gpt-6-luna` for tier `complex` from the Console
- **THEN** one Bead labelled `nogg:settings` names `tier_overrides.complex.codex` and that model, and
  `.nogging/config.json` is byte-for-byte unchanged

#### Scenario: A repeated request returns the same Bead

- **WHEN** the same request is sent again while its Bead is open
- **THEN** the same Bead is returned and no second one is created

#### Scenario: A conflicting request is refused

- **WHEN** a different value is requested for the same tier and agent while a request is open
- **THEN** it is refused with `settings_pending` naming the open Bead

#### Scenario: Antigravity cannot be overridden

- **WHEN** a request names agent `antigravity`
- **THEN** it is refused with `bad_setting` naming `agent`

### Requirement: A settings request may start one Lead within the cap

With `--start-lead`, `nogg ticket settings` SHALL launch one Lead on the settings Bead the way a rework
Lead is launched (release lock, `console.max_leads`, tier `routine`, the `lead` routing order, the
configured access level) with a kickoff that names the Bead. A full cap SHALL be refused with
`lead_cap_reached` and a usage denial with `usage_denied`, each keeping the Bead; a live Lead already on
the Bead SHALL be answered instead of a second launch.

#### Scenario: A Lead starts on a settings request

- **WHEN** the Product Owner requests a change with "Start a Lead now" and the cap has room
- **THEN** one Lead is launched on the settings Bead and kicked off

#### Scenario: A full cap keeps the request

- **WHEN** the same request is made with the cap full
- **THEN** it is refused with `lead_cap_reached` and the settings Bead stays open
