## MODIFIED Requirements

### Requirement: Runtime capabilities are explicit

`nogg session capabilities [--agent <agent>] [--profile <profile>] [--json]` SHALL
report, from what launch resolves and not from a separate hand-kept list, whether a
session of that agent and authority can launch child sessions, reach Dolt, push, open
a pull request, rebase without an operator, run in-process specialists, and run inside
an OS isolation boundary. Each answer SHALL name the control that enforces it:
`profile`, `sandbox`, `guard`, `launch` or `none`. The JSON SHALL carry
`schema_version: 2`, keep every earlier key and add the effective authority. An answer
that cannot be established SHALL read `unknown`. A `session launch` from a caller that
cannot write the required state SHALL refuse before side effects with a message that
names the reason and tells the caller to signal blocked, instead of surfacing a raw
filesystem error. No authority SHALL be widened.

#### Scenario: A sandboxed launch fails clearly

- **WHEN** a sandboxed Codex Lead runs `session launch` and the usage reservation path is read-only
- **THEN** it refuses with the named reason and creates no session, record or log

#### Scenario: A kickoff can be checked first

- **WHEN** the orchestrator runs `session capabilities --agent codex --profile trusted --json`
- **THEN** the output states whether that Lead can launch a reviewer session

#### Scenario: Every answer names what enforces it

- **WHEN** `session capabilities --agent pi --profile restricted --json` runs
- **THEN** each answer carries `enforced_by`, push names `guard`, and isolation reads `no` with `none`

#### Scenario: Isolation is never claimed without an OS boundary

- **WHEN** capabilities are derived for Claude, Codex with a workspace sandbox, and Pi
- **THEN** isolation reads `no` for Claude and Pi and `yes` for that Codex profile

## ADDED Requirements

### Requirement: The Console reads the same capability answer

`nogg api capabilities` SHALL return the version-2 capability answer for every
agent under the configured default profile, with a schema and an example, and
the Console's Agents page SHALL show for each agent the answers that are not
`yes`, the isolation answer in words and the enforcing control.

#### Scenario: The Console says where isolation is missing

- **WHEN** the Console's Agents page loads
- **THEN** the Pi line says that Pi runs without OS isolation and that its limits come from the guard

### Requirement: Missing isolation is reported, not enforced

Nogging SHALL NOT refuse a launch because its isolation answer is not `yes`,
and SHALL offer no setting that does (Product Owner decision of 2026-12-11: no
OS sandbox for Pi). `docs/agent-capabilities.md`, `docs/security-model.md` and
`docs/pi-primary.md` SHALL state that Pi and Claude run without OS isolation
under every profile, what limits them instead, and that Codex's restricted
level or an operator-provided VM or container is the way to OS isolation.

#### Scenario: A restricted Pi Lead launches without isolation

- **WHEN** `session launch --agent pi --role lead --bead <id>` runs with the restricted profile
- **THEN** the session starts, and `session capabilities --agent pi --json` reads isolation `no` enforced by `none`

#### Scenario: The consequence is written down

- **WHEN** `docs/security-model.md` is read
- **THEN** it says that Pi and Claude have no OS isolation by decision and names Codex's restricted level or an operator-provided VM or container as the alternative
