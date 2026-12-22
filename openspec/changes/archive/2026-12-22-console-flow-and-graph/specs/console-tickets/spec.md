## MODIFIED Requirements

### Requirement: A state-changing request is a named action with a CSRF token

Every state-changing request SHALL be a `POST` to `/api/v1/actions/<name>`; the names are
`ticket.plan`, `ticket.release`, `ticket.create`, `ticket.move`, `ticket.order`, `ticket.accept`,
`ticket.reject`, `ticket.rework`, `ticket.settings` and `ticket.roadmap`. It SHALL need a logged-in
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
`rework`, `settings` and `roadmap`, with an argument vector, a timeout and an output cap. No other
Console module SHALL start a process.

#### Scenario: Only allow-listed command words are started

- **WHEN** the contract test scans the Console's process-starting module
- **THEN** it finds only the command words `api` and `ticket`, and `ticket` only with an allow-listed
  verb, never `link`, and never the word `roadmap` as a command of its own

### Requirement: `nogg` ticket writes need the operator or a Console grant

`nogg ticket plan`, `release`, `create`, `move`, `order`, `accept`, `reject`, `rework`, `settings` and
`roadmap` SHALL run only for the `operator` caller class, or for the `unknown` class with a valid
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

### Requirement: The Roadmap shows the order of work beside its list

The Roadmap SHALL show, beside its list of changes on a wide screen and above it on a phone, a chart
of the `order` of `nogg api roadmap`: numbered steps in reading order, each listing its changes, which
run in parallel, with no date, duration or length. Suggested placements, contradicted steps and
conflicts SHALL be marked with their text. One line SHALL say that the order is the Product Owner's
recorded intent and does not yet steer which work starts.

#### Scenario: Parallel work is side by side

- **WHEN** the order is step 1 with A and B and step 2 with C and D
- **THEN** the chart shows A and B in step 1, then C and D in step 2, with no dates

#### Scenario: A phone shows steps as a list

- **WHEN** the Roadmap is opened at 360 CSS pixels
- **THEN** the chart is a vertical list of steps above the list of changes

### Requirement: The Product Owner moves work between steps

On every chart item the Product Owner SHALL be able to join another step, which runs the item in
parallel with it, or to make a new step before or after a step: by drag and drop on a pointer device,
and everywhere through a "Move" menu that needs no drag. A move SHALL run the named action
`ticket.roadmap`, which runs `nogg ticket roadmap` with a grant holding the change, the placement, the
step and the plan version.

#### Scenario: The menu moves without a drag

- **WHEN** the Product Owner chooses "Move", then "New step before step 1", on change D by keyboard
- **THEN** D is alone in the new step 1 and the others follow it

### Requirement: An allowed move writes only the plan record

An allowed move SHALL write the new steps and the next version to the one plan record, in one Beads
update, and SHALL write no Bead of any change. A move that changes nothing SHALL answer `unchanged`
and write nothing.

#### Scenario: Two independent changes are put in parallel

- **WHEN** A at step 1 and C at step 2 do not depend on each other and have no conflict, and the
  Product Owner drags C onto step 1
- **THEN** the plan holds A and C at step 1, its version rises by one, and no Bead of A or C changes

#### Scenario: A move to the same place changes nothing

- **WHEN** the Product Owner drops A onto the step it is already in
- **THEN** the answer is `unchanged` and the plan version stays the same

### Requirement: A move that must not happen is refused

`nogg ticket roadmap` SHALL check every move against the Beads and the plan of that moment, not the
browser's. It SHALL refuse with `must_not_run_in_parallel` when the change would share a step with a
change it depends on, that depends on it, or that it has a recorded conflict with; with
`would_run_before_prerequisite` when it would come before a prerequisite or after a dependent; with
`plan_changed` for a stale version; and with `unknown_change` for a change not open on the Roadmap.

#### Scenario: A conflict forbids parallel work

- **WHEN** A and B have the recorded conflict "both rewrite the router" and B is moved into A's step
- **THEN** the move is refused with `must_not_run_in_parallel` and the reason "both rewrite the
  router"

#### Scenario: A prerequisite cannot come later

- **WHEN** C depends on A and the Product Owner moves C to a new step before A
- **THEN** the move is refused with `would_run_before_prerequisite`

#### Scenario: A stale plan is refused

- **WHEN** two browsers hold plan version 4 and the first moves a change
- **THEN** the second browser's move is refused with `plan_changed`, and it shows the newer plan

### Requirement: A refusal names its evidence and is shown before the drop

A refusal SHALL name both changes and the evidence: the Bead ids and task ids of a dependency, or the
reason of a conflict. The Console SHALL show it as the reason. While a drag is under way, the Console
SHALL mark a forbidden target with the same reason, from the evidence it already holds, before the
drop.

#### Scenario: A dependency forbids parallel work

- **WHEN** C depends on A through SPEC-c1 waiting on SPEC-a1, and the Product Owner drags C onto A's
  step
- **THEN** the move is refused with `must_not_run_in_parallel`, naming A, C, SPEC-c1 and SPEC-a1, and
  the plan is unchanged

#### Scenario: The target is marked before the drop

- **WHEN** the Product Owner drags C over A's step and C depends on A
- **THEN** that step is marked as not allowed, with the reason, before the drop

### Requirement: Conflicts are recorded by the operator or a planner

`nogg roadmap conflict add <a> <b> --reason <text>`, `remove <a> <b>` and `list` SHALL read and write
the conflicts of the plan record. A reason SHALL have at most 200 characters and SHALL be stored and
shown as text. Adding and removing SHALL be allowed for the operator and for a planning session, and
SHALL be refused for a Lead, a specialist and the Orchestration Agent with `not_allowed`. The Console
SHALL NOT add or remove a conflict.

#### Scenario: A planner records a conflict

- **WHEN** a planning session runs `nogg roadmap conflict add a b --reason "both rewrite the router"`
- **THEN** the plan holds the conflict, and the Roadmap shows it on A and B

#### Scenario: A Lead cannot record a conflict

- **WHEN** a supervised Lead session runs `nogg roadmap conflict add a b --reason x`
- **THEN** it is refused with `not_allowed` and the plan is unchanged
