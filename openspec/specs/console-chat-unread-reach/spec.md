# console-chat-unread-reach Specification

## Purpose
Defines how unread agent messages reach the Product Owner outside the open
conversation: marks in the conversation selector, a count on the Chat destination
and opt-in notifications of new Orchestrator replies.

## Requirements

### Requirement: Unread conversations are marked outside the open conversation

The Console SHALL mark, in the conversation selector, each conversation that has agent messages newer than this device's read cursor for it. It SHALL show on the Chat destination how many conversations have unread messages. Read state SHALL stay on the device. A conversation never opened on this device SHALL count as unread only for messages newer than when this device first saw it.

#### Scenario: A Lead writes while the owner reads the Orchestrator

- **WHEN** a Lead conversation gets a new agent message while the owner has the Orchestrator conversation open
- **THEN** the selector marks the Lead conversation as unread
- **AND** opening it and reading to the end removes the mark

#### Scenario: The owner is elsewhere in the Console

- **WHEN** the Orchestrator writes a new message while the owner is on another Console page
- **THEN** the Chat destination shows one conversation with unread messages

#### Scenario: A conversation first seen on this device

- **WHEN** this device sees a conversation for the first time
- **THEN** its existing messages are not marked unread

### Requirement: The newest message of each conversation comes from a bounded read

The newest agent message of each chat-eligible conversation SHALL come from an authenticated, read-only read that is bounded in bytes per conversation and in the number of conversations, and that returns identity and cursor without message text. A conversation whose newest message cannot be determined within that bound SHALL be reported as unknown, never as read.

#### Scenario: The newest message lies within the bound

- **WHEN** a conversation's newest agent message lies within the byte bound
- **THEN** the read returns its cursor and the conversation's identity, and no text

#### Scenario: The newest message cannot be found within the bound

- **WHEN** the bounded read finds no agent message in a conversation's recent transcript
- **THEN** that conversation is reported as unknown and its unread state is not cleared

#### Scenario: An unauthenticated caller

- **WHEN** a caller without a Console login asks for the read
- **THEN** it is refused and no transcript is read

### Requirement: An opted-in device can choose notifications of Orchestrator replies

A device that opted in to notifications SHALL be able to choose, separately and off by default, to be notified of new replies of the selected Orchestrator conversation. Subscribing, unsubscribing and the summary SHALL keep their existing login, device and origin checks.

#### Scenario: The device did not choose reply notifications

- **WHEN** the Orchestrator writes a new agent message and the device chose only waiting-list notifications
- **THEN** no push is sent for the reply

#### Scenario: A request without the device's login

- **WHEN** a request to choose reply notifications lacks the login, the enrolled device or the CSRF token
- **THEN** it is refused and the choice is not stored

### Requirement: A new Orchestrator reply is pushed without its text

With reply notifications chosen, the Console SHALL send the device an empty push when the Orchestrator's newest agent message advances, at most once per existing per-device gap. The summary the device fetches SHALL carry the number of new replies and no message text, and a tap on the notification SHALL open the Orchestrator conversation.

#### Scenario: The Orchestrator replies while the phone is locked

- **WHEN** a device chose reply notifications and the Orchestrator writes a new agent message
- **THEN** the device receives one push whose notification names the Orchestrator and the number of new replies
- **AND** tapping it opens the Orchestrator conversation

#### Scenario: Several replies arrive in quick succession

- **WHEN** three replies arrive within the per-device gap
- **THEN** the device receives one push whose summary counts three new replies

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

### Requirement: An open conversation shows that another one has unread messages

While a conversation is open, its header SHALL show a mark with the number of other conversations that
hold unread agent messages, from the same device-local read state as the selector, on every width and
also where the Chat destination is hidden. The open conversation SHALL NOT count itself. With none
unread nothing is shown. The mark SHALL be part of the title control's accessible name.

#### Scenario: A Lead writes while the owner reads the Orchestrator on a phone

- **WHEN** the owner has the Orchestrator conversation open full screen on a phone and a Lead
  conversation gets a new agent message
- **THEN** the header's title shows a mark with the count 1 without opening the selector
- **AND** opening that Lead conversation and reading to its end removes the mark

#### Scenario: Nothing else is unread

- **WHEN** only the open conversation has unread messages
- **THEN** the header shows no mark
