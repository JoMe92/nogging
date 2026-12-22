## ADDED Requirements

### Requirement: A hook writes the same event on either path

A lifecycle event that `session emit` records SHALL be the same line,
apart from its timestamp, whether the launcher's hook path or the full
CLI writes it, in the same events file: the session's own record's
canonical store when that record exists there, else the checkout's
store. Both paths SHALL rotate a file at its cap, set aside a link or
other non-regular file and never follow it, and SHALL refuse a call
outside a supervised session with the same message and exit code.

#### Scenario: Same line on both paths

- **WHEN** a Pi session's `turn_end` hook input is written once through the hook path and once through the full CLI
- **THEN** both lines are equal apart from the timestamp, and both are in the session's own events file

#### Scenario: A linked events file

- **WHEN** the session's events file is a symbolic link
- **THEN** the hook path sets it aside and writes a new regular file, never the link's target

### Requirement: One secret-redaction rule

The secret-name patterns, the names that hold no credential, the
`name=value` scrubber and the secret environment values SHALL be defined
once, in one library module, and used by `scripts/nogg`, the loop
configuration and the hook path. Their output SHALL be unchanged.

#### Scenario: A secret in hook input

- **WHEN** hook input holds a secret environment variable's value and a `TOKEN=` assignment
- **THEN** both are redacted in the event line, on either path

#### Scenario: The loop configuration

- **WHEN** a loop prompt holds a secret-named assignment
- **THEN** the loop configuration refuses it as before, using the shared rule
