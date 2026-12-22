## MODIFIED Requirements

### Requirement: A state-changing request is a named action with a CSRF token

Every state-changing request SHALL be a `POST` to `/api/v1/actions/<name>`; the names are
`ticket.plan`, `ticket.release`, `ticket.create`, `ticket.move`, `ticket.order`, `ticket.accept`,
`ticket.reject`, `ticket.rework`, `ticket.settings` and `ticket.roadmap`. The workspace SHALL additionally allow only the named workspace actions. It SHALL need a logged-in
session, a JSON body, a matching `Origin`, and a header `X-Nogg-Csrf` equal to the HMAC of the session
id under the Console secret. The token is served by `GET /api/v1/csrf` and compared in constant time.
Each action SHALL accept only its own allow-listed body keys and SHALL refuse any other key.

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

#### Scenario: A roadmap move takes only its own keys

- **WHEN** a logged-in browser posts `ticket.roadmap` with a `ticket` key
- **THEN** the answer is 400 and no process starts

### Requirement: The Console starts only `nogg api` and allow-listed ticket verbs

The Console's process-starting module SHALL start only `scripts/nogg api …` and `scripts/nogg ticket
<verb> …` with `<verb>` one of `plan`, `release`, `create`, `move`, `order`, `accept`, `reject`,
`rework`, `settings` and `roadmap`, plus the exact workspace verbs, with an argument vector, a timeout and an output cap. No other
Console module SHALL start a process.

#### Scenario: Only allow-listed command words are started

- **WHEN** the contract test scans the Console's process-starting module
- **THEN** it finds only the command words `api` and `ticket`, and `ticket` only with an allow-listed
  verb, never `link`, and never the word `roadmap` as a command of its own

### Requirement: `nogg` ticket writes need the operator or a Console grant

`nogg ticket plan`, `release`, `create`, `move`, `order`, `accept`, `reject`, `rework`, `settings` and
`roadmap` and every workspace verb SHALL run only for the `operator` caller class, or for the `unknown` class with a valid
grant for that act. They SHALL refuse the `session` and `orchestrator` classes and a missing or
unrecognised class, even with a grant.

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

#### Scenario: The orchestrator cannot reorder the roadmap

- **WHEN** the Orchestration Agent runs `nogg ticket roadmap --change a --join 1 --version 3`
- **THEN** it is refused with `not_allowed` naming the class `orchestrator`, and the plan is unchanged

#### Scenario: The operator needs no grant

- **WHEN** the operator runs `nogg ticket plan SPEC-ab12` at a login terminal
- **THEN** the gate lets it through

#### Scenario: The service class needs a grant

- **WHEN** a process of class `unknown` runs `nogg ticket create` without `--grant`
- **THEN** it is refused with `not_allowed` and no Bead is created


## ADDED Requirements

### Requirement: Workspace actions have specific grants

The Console SHALL expose only the additional ticket actions in the workspace allow-list, with
identical verb suffixes in the CLI. Each SHALL require its own typed, bounded
payload and single-use grant bound to the exact operation, target, version and
owner. Body data SHALL NOT select the command, agent authority or a shell.
Unshipped actions SHALL remain unavailable.

#### Scenario: A draft approval cannot start implementation

- **WHEN** a caller presents a transfer grant to the release handler
- **THEN** the request is refused before any launch or mutation

#### Scenario: A stopped worker is not an alias for its replacement

- **WHEN** a grant is used against another instance or another project
- **THEN** the request fails and the audit contains no prompt or credential

#### Scenario: A private response cannot carry arbitrary control keys

- **WHEN** a reply includes a command field or a generic session name
- **THEN** the server refuses it before transport and records only the safe failure category

### Requirement: Workspace allow-list

The allowed suffixes SHALL be limited to these named operations.

- Owner and draft lifecycle: `ticket.pair`, `ticket.revoke`, `ticket.draft`, `ticket.archive`, `ticket.erase`.
- Conversation: `ticket.prompt`, `ticket.cancel`, `ticket.fork`, `ticket.context`, `ticket.research`.
- Plan: `ticket.revise`, `ticket.prepare`, `ticket.transfer`, `ticket.recover`.
- Delivery: `ticket.enrol`, `ticket.queue`, `ticket.policy`, `ticket.defer-decision`, `ticket.answer`, `ticket.guide`, `ticket.stop-lead`.

#### Scenario: Unknown workspace operation

- **WHEN** a caller supplies a verb outside the allow-list
- **THEN** no child process starts and the response discloses no private data
