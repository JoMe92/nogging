## ADDED Requirements

### Requirement: A session event is written only for a session-shaped name

`session emit`, `session signal` and `session completion-check` SHALL
refuse a `NOGG_SESSION_NAME` that does not match the session name shape
(a lower-case letter or digit, then up to 200 lower-case letters, digits,
`_` or `-`), with a message naming the rule and the exit code of an unset
name, before they read their input or write anything. The hook path SHALL
leave such a name to the full CLI. Every name a session launch makes
SHALL still be accepted.

#### Scenario: A name that leaves the session store

- **WHEN** a hook runs `session emit turn_start` with `NOGG_SESSION_NAME` set to `../../x` or to an absolute path
- **THEN** the command fails as it does for an unset name, with a message naming the rule
- **AND** no file is created or changed outside the sessions directory

#### Scenario: A launched session's name

- **WHEN** `NOGG_SESSION_NAME` is `sf-lead-spec-abc-20261216t120000-0a1b`
- **THEN** the event is appended to that session's events file as before
