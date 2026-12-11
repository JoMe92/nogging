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

### Requirement: A launch can require isolation

With `session_isolation_required` set to `true` (default `false`), `session
launch` SHALL refuse before side effects an agent and profile whose isolation
answer is not `yes`, naming the agent, the profile and the reason. The
orchestrator role SHALL be exempt and the launch SHALL say so. `doctor` SHALL
name the configured agents the key would refuse.

#### Scenario: Required isolation refuses Pi

- **WHEN** `session_isolation_required` is `true` and `session launch --agent pi --role lead --bead <id>` runs
- **THEN** the launch is refused naming Pi, the profile and the missing isolation, and no record or backend session is created
