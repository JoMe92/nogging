## ADDED Requirements

### Requirement: A chat started from this device is unread from its first reply

A session that this device's "+" sheet started SHALL count as never read from its first message, so
that its first agent message marks it unread even when it arrives before the first unread read that
names the session. The device SHALL keep only the session names for this, at most 20, and no text.
Every other conversation keeps the first-seen rule.

#### Scenario: The first reply arrives before the first poll

- **WHEN** the owner starts a session here and the agent's first message is already there when the
  unread read first lists the session
- **THEN** the selector marks the session unread and the Chat destination counts it

#### Scenario: A session started elsewhere

- **WHEN** this device sees a running session for the first time that it did not start
- **THEN** its existing messages are not marked unread
