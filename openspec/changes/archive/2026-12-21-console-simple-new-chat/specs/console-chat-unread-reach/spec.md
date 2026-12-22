## MODIFIED Requirements

### Requirement: Conversations that have not ended come first

The bounded read of each conversation's newest agent message and the conversation selector SHALL order conversations whose session has not ended before conversations whose session has ended, keeping the role order and the newest start within each part. A session SHALL count as ended when its record has an end time or a terminal lifecycle state. The read's bounds SHALL stay unchanged. The selector SHALL show conversations that have not ended in one list without role headings, a pending start first, then the orchestrator, then the others by newest start, and SHALL show ended conversations as one collapsed group after them.

#### Scenario: Many ended Planner sessions and one running Lead

- **WHEN** more ended Planner sessions exist than the read's bound and one Lead session is running
- **THEN** the running Lead's conversation is within the bounded read and can be marked unread
- **AND** the selector lists it before every ended conversation

#### Scenario: An ended conversation is opened by a link

- **WHEN** the owner opens an ended conversation through a direct link
- **THEN** it opens and is shown as selected, in the ended group

### Requirement: A chat started from this device is unread from its first reply

A session that this device's "+" sheet started SHALL count as never read from its first message, so
that its first agent message marks it unread even when it arrives before the first unread read that
names the session. The device SHALL keep only the session names for this, at most 20, each with a title
of at most 60 characters cut from the first line of its first message, in this tab's session storage
only, and never the whole text. Every other conversation keeps the first-seen rule.

#### Scenario: The first reply arrives before the first poll

- **WHEN** the owner starts a session here and the agent's first message is already there when the
  unread read first lists the session
- **THEN** the selector marks the session unread and the Chat destination counts it

#### Scenario: A session started elsewhere

- **WHEN** this device sees a running session for the first time that it did not start
- **THEN** its existing messages are not marked unread
