## ADDED Requirements

### Requirement: The orchestrator starts and configures the Console for the Product Owner

The orchestrator prompt and `/orchestrate` SHALL state that the Orchestration Agent may run `nogg
console`, `console login [--rotate]`, `console service enable|disable|status` and `--bind` with a
literal private address, preferably the Tailscale one; that it starts the always-on Console with
`service enable` and leaves no `nogg console` process running; and that it never reads the Console
secret or a code file.

#### Scenario: The Product Owner asks for the Console on the phone

- **WHEN** the Product Owner asks the Orchestration Agent for the Console on the phone and no Console
  service is enabled
- **THEN** the prompt directs it to run `nogg console service enable --bind <Tailscale address>`, then
  `nogg console login --bind <address>`, and to send the printed link once in its reply

### Requirement: The orchestrator hands over a Console link only on request

The orchestrator prompt and `/orchestrate` SHALL state that the Orchestration Agent creates a Console
login link only when the Product Owner asks for one in the conversation, one link per request, and
sends it only to the Product Owner in its conversation reply, never into a Bead, a commit, a file, a
notification, a session message or another session. The rules for the dashboard SHALL stay as they
are.

#### Scenario: No link without a request

- **WHEN** nobody has asked for a Console link
- **THEN** the prompt forbids creating one

#### Scenario: The link stays out of durable places

- **WHEN** the Orchestration Agent holds a Console login link
- **THEN** the prompt forbids writing it into a Bead, a commit, a file, a notification or another
  session

#### Scenario: The dashboard rules are unchanged

- **WHEN** the Product Owner asks for the dashboard rather than the Console
- **THEN** the prompt still directs the Orchestration Agent to `nogg dashboard pair` and still forbids
  it to start a dashboard bind
