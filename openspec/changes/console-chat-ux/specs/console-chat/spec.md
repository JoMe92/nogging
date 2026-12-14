# console-chat Specification

## Modified Requirements

### Requirement: The chat view is read-only

Transcript selection, paging, jump controls and unread cursors SHALL only read
recorded conversations and Console-side state. The existing Reply composer is
the only send surface. Before the existing enrolled-device step-up, it SHALL
show only the Reply entry and step-up explanation; after step-up it SHALL use
the existing explicit confirmation and send checks. No transcript or
navigation action SHALL start, resume, steer, wake, stop or launch a session.

#### Scenario: An owner browses a transcript without step-up

- **WHEN** the owner selects or pages through a recorded transcript
- **THEN** the Console performs only the existing authenticated read
- **AND** no message or session-control operation is sent

#### Scenario: An owner opens Reply before step-up

- **WHEN** the selected transcript supports the existing Reply flow and no
  valid step-up is available
- **THEN** the Console shows the Reply entry and step-up explanation
- **AND** it exposes no active composer

#### Scenario: An owner views the orchestrator conversation

- **WHEN** the chat view is displayed
- **THEN** it provides transcript reading, unread navigation and the existing
  protected Reply entry
- **AND** it sends no text or control operation without explicit confirmation
  through the existing Reply safeguards

### Requirement: The generic chat view shows conversation boundaries and unread state

The Console SHALL present ordered messages in a reusable per-agent chat
component selected from the recorded session list. Each message SHALL show its
sender and source time when available, and message content SHALL remain inert
text with bounded size and unsafe control characters removed. The view SHALL
keep the first and latest message and sender easy to reach, mark the first
unread message with a divider, and provide navigation to the start, latest and
older history. A missing source timestamp SHALL be shown as unavailable rather
than inferred. Transcript content SHALL NOT trigger a session action.

#### Scenario: An owner opens a recorded conversation

- **WHEN** the owner selects a recorded Orchestrator, Planner or Lead session
- **THEN** the view shows that session's ordered messages with sender and
  source time where available
- **AND** the first and latest message summaries identify their sender
- **AND** the selected session's unread cursor remains separate from other
  conversations

#### Scenario: A reader opens a conversation with unread messages

- **WHEN** messages follow the Console-side cursor
- **THEN** the view shows an unread divider before the first unread message
- **AND** advancing the cursor changes only Console-side unread state

#### Scenario: New messages arrive while the owner is reading on a phone

- **WHEN** a new message arrives while the reader is above the latest message
- **THEN** the view preserves the reading anchor and shows the unread count
- **WHEN** a new message arrives while the reader is at the latest message
- **THEN** the view follows it smoothly

#### Scenario: A reader navigates a long transcript

- **WHEN** the transcript contains more messages than one bounded page
- **THEN** the owner can load older messages and jump to the first or latest
  message
- **AND** paging and reconnect recovery do not duplicate or silently skip a
  message

#### Scenario: A transcript contains markup or control characters

- **WHEN** a message contains HTML-looking text, Markdown or unsafe control
  characters
- **THEN** the Console displays it as inert text after sanitization
- **AND** it does not create markup or an action

## ADDED Requirements

### Requirement: Chat is the home destination

Chat SHALL be visible in desktop and phone navigation. The home view SHALL
select the latest available recorded Orchestrator conversation without
starting a session.

#### Scenario: An owner opens Chat on desktop or phone

- **WHEN** the owner follows the Chat destination or opens the home address
- **THEN** Chat is reachable from the desktop rail and the phone navigation
- **AND** the home view selects the latest available recorded Orchestrator
  conversation without starting a session

### Requirement: Chat access requirements are explained

A login-required response SHALL preserve the selected chat route through
login. Non-loopback HTTP SHALL explain that phone access requires the existing
operator-managed tailnet HTTPS path. When Reply needs device enrollment, the
Console SHALL explain that requirement without changing authentication or
send protections.

#### Scenario: The browser needs login before reading Chat

- **WHEN** a chat or session read returns login-required
- **THEN** the Console shows the login flow rather than an empty conversation
- **AND** after login it returns to the selected chat route

#### Scenario: The owner uses a non-loopback HTTP address

- **WHEN** the Console is opened over HTTP from a non-loopback address
- **THEN** it explains that phone access needs the operator-managed tailnet
  HTTPS path
- **AND** it does not claim that HTTPS or phone access is configured

#### Scenario: Reply needs an enrolled device

- **WHEN** the owner requests Reply without an enrolled device
- **THEN** the Console explains how the existing enrollment requirement applies
- **AND** it does not offer an active composer or weaken send protections

### Requirement: Transcript availability states are distinct

The Console SHALL distinguish an empty transcript from missing, unsupported,
offline and failed transcript reads. It SHALL offer a safe retry where
available and SHALL NOT start, resume or control an agent.

#### Scenario: A transcript is empty or cannot be read

- **WHEN** no recorded conversation exists or the selected source is missing,
  unsupported, offline or unreadable
- **THEN** the Console identifies the specific state and offers a safe retry
  where possible
- **AND** it does not silently present an error as an empty successful chat

### Requirement: The Chat view keeps the existing protected composer reachable

The Chat view SHALL keep a Reply entry reachable while the transcript scrolls.
Before a valid enrolled-device step-up, it SHALL show the existing Reply and
step-up entry without an active composer. After step-up, it SHALL keep the
composer reachable while preserving the existing explicit confirmation and
send checks. It SHALL NOT change message targets, authorization or delivery
semantics.

#### Scenario: An enrolled owner opens Reply before step-up

- **WHEN** the selected transcript supports the existing Reply flow and no live
  step-up is available
- **THEN** the chat dock offers Reply and explains the step-up requirement
- **AND** it exposes no active message composer and sends no request

#### Scenario: The owner completes step-up and sends a message

- **WHEN** the owner completes the existing step-up and explicitly confirms a
  bounded message
- **THEN** the composer remains reachable while reading the transcript
- **AND** the existing enrolled-device, origin, CSRF, target, readiness,
  idempotency, audit and single-attempt checks remain in force
- **AND** a later message requires the existing fresh one-use step-up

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
