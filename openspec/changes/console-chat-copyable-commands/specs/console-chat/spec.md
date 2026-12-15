## ADDED Requirements

### Requirement: Chat renders a safe Markdown subset

The Console SHALL render paragraphs, line breaks, inline code, fenced code,
bold and italic emphasis, and ordered or unordered lists. It SHALL build
transcript content from text nodes and allow-listed elements only. HTML-looking
text, Markdown links, images and unsupported syntax SHALL remain inert text.

#### Scenario: An owner reads formatted agent messages

- **WHEN** a message contains paragraphs, line breaks, emphasis, lists, inline
  code and fenced code
- **THEN** those supported forms are visually distinct and readable
- **AND** unsupported link and image syntax remains visible without becoming an
  active link or image

#### Scenario: A transcript contains hostile HTML

- **WHEN** a message contains tags, event-like attributes or script-looking
  content
- **THEN** the content appears as inert text and creates no active element

### Requirement: Chat code is scrollable and copyable

The Console SHALL render code as distinct monospace text that preserves
whitespace, scrolls horizontally and does not wrap. Every fenced block SHALL
have a copy control. Inline code SHALL have one when it starts with `!`, `$`,
`./`, `../` or `/`, or contains a command word followed by arguments.

#### Scenario: An owner copies a command

- **WHEN** an owner activates **Kopieren** for a fenced block or
  command-like inline span
- **THEN** only the displayed code text, without Markdown delimiters, is copied
- **AND** the control has a 44 px or larger touch target
- **AND** no command is run or sent to an agent

#### Scenario: Clipboard access is unavailable or refused

- **WHEN** clipboard writing is unavailable or fails, including on plain HTTP
- **THEN** only the matching code element's text is selected for manual copy
- **AND** the Console shows a brief **Kopiert** confirmation without moving the
  transcript

### Requirement: Jump navigation does not cover messages

The Console SHALL keep **Zum Anfang** in the compact conversation header and
place **Zur neuesten Nachricht** in a reserved corner of the transcript. The
floating control SHALL appear only while the reader is away from the bottom.
Neither control SHALL cover a message or create a separate row above the pane.

#### Scenario: A reader moves through a conversation

- **WHEN** the reader is at the bottom of the transcript
- **THEN** the floating latest-message control is hidden
- **WHEN** the reader moves away from the bottom
- **THEN** a small round control appears in the reserved corner without
  covering message text
- **AND** **Zum Anfang** remains reachable from the compact header

### Requirement: Chat messages have a calm sender-specific layout

The Console SHALL show agent messages full-width without heavy borders or a
side bar, and owner messages in a compact right-aligned bubble. Sender and
source time SHALL remain visible in subdued text, with readable spacing and
line length on desktop and phone.

#### Scenario: An owner and agent exchange long messages

- **WHEN** a conversation contains messages from the owner and an agent
- **THEN** their layouts are visually distinct and sender and source time remain
  readable
- **AND** long message content stays within the conversation width

### Requirement: Chat sends use enrolled-device login and in-app confirmation

The Console SHALL allow a chat send only from a valid Console login on an
enrolled device and after explicit in-app confirmation for each message. It
SHALL preserve login expiry, device revocation, CSRF, same-origin, message-size,
target eligibility and readiness, idempotency, and an audit record without
message text. Message text SHALL pass through standard input only. Chat sends
SHALL NOT require terminal-code step-up; other privileged actions SHALL retain
their existing step-up.

#### Scenario: An owner confirms or cancels a chat message

- **WHEN** an owner with a valid enrolled-device login confirms a message to an
  eligible, ready conversation in the Console
- **THEN** the Console sends one message and reports its delivery status
- **WHEN** the owner cancels the in-app confirmation
- **THEN** no message is sent

#### Scenario: Login, device or request checks fail

- **WHEN** login has expired, the device is revoked, CSRF or origin is invalid,
  the message exceeds its limit, or the target is ineligible or unready
- **THEN** the Console refuses without sending a message

#### Scenario: A send is repeated or cannot be verified

- **WHEN** a request is repeated with the same idempotency key or delivery is
  unverified
- **THEN** the Console does not send a duplicate or retry the unverified send
- **AND** the audit contains no message text
- **AND** text is passed to the agent through standard input only

#### Scenario: Another privileged action requires step-up

- **WHEN** an owner uses a privileged action outside chat sending
- **THEN** its current step-up requirement remains in force
