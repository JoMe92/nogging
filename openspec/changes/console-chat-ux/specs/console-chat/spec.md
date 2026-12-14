# console-chat Specification

## ADDED Requirements

### Requirement: Confirmed chat message text stays ephemeral during delivery

The Console SHALL pass confirmed chat message text to the existing protected
send command through standard input. The message text SHALL NOT be persisted
in a grant file, command arguments, environment variables, receipts, audit
records, Console logs or session events. Existing step-up, confirmation,
same-origin, CSRF, idempotency, recorded-target, readiness and single-attempt
delivery checks SHALL remain in effect.

#### Scenario: An enrolled owner confirms a supported chat message

- **WHEN** an enrolled owner completes step-up and confirms a bounded message
  to a supported recorded chat session
- **THEN** the existing protected send path receives the text as transient
  standard input and attempts delivery once
- **AND** receipts and audit records contain only the existing non-text
  delivery facts
- **AND** the message text is absent from persisted Console state, logs and
  session events

#### Scenario: A send cannot verify delivery

- **WHEN** the send command cannot verify whether the message arrived
- **THEN** the Console reports the existing unverified result
- **AND** it does not retry or persist the message text
