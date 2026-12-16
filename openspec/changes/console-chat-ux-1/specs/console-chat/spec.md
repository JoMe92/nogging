## ADDED Requirements

### Requirement: The chat composer stays at hand above the keyboard

For a conversation that can be answered, the chat view SHALL show the
composer as one compact row whose text field and send control are usable
without a further step, and the field SHALL grow to a bounded height. With
the keyboard open, send SHALL stay visible and the transcript readable.
The send checks and the confirmation of each message SHALL stay unchanged.

#### Scenario: An owner opens a conversation that can be answered on a phone

- **WHEN** the owner opens such a conversation at a 390x844 viewport
- **THEN** the text field and the send control are shown at the bottom without another tap
- **AND** the composer row is at most 72 CSS pixels tall while the field holds one line

#### Scenario: The owner types with the keyboard open

- **WHEN** the text field has the focus and the visible viewport is 390x508
- **THEN** the send control lies fully inside the visible viewport
- **AND** the transcript keeps at least 200 CSS pixels of height

#### Scenario: The owner sends a message

- **WHEN** the owner presses send
- **THEN** the existing confirmation of this one message is shown before anything is sent
- **AND** an empty, oversized or command-prefixed draft is refused as before

### Requirement: An unread message stays unread until it has been seen

On a phone the Console-side read cursor SHALL advance only to the last
message that has been fully shown in the transcript pane (or filled it),
never past an unseen message or an open gap. An open with unread messages
SHALL show the unread divider in the pane. The latest-message control
SHALL show how many unread messages lie below the visible area. Every
unread control SHALL be at least 44 by 44 CSS pixels.

#### Scenario: A phone opens a conversation with more unread messages than fit

- **WHEN** a phone opens a conversation whose stored read cursor lies eleven messages before the latest
- **THEN** the unread divider is inside the transcript pane after the open
- **AND** the stored read cursor has not moved past the last message shown in the pane

#### Scenario: The owner scrolls through unread messages

- **WHEN** the owner scrolls so that some unread messages have been fully shown
- **THEN** the read cursor advances to the last message shown and not further

#### Scenario: New messages arrive while the owner reads above

- **WHEN** two messages arrive while the reader is above the latest message
- **THEN** the latest-message control shows the count 2 and its accessible name says two new messages
- **AND** selecting it moves to the latest message and clears the count once they are shown

### Requirement: Each chat message names its true sender

The transcript adapters SHALL mark a user-role row that Nogging or the
agent's runtime made as a system row, and the read SHALL carry the sender
as owner, agent or system for every supported runtime. An assistant row
SHALL never be reclassified. The view SHALL show a system row as one
folded line that expands on request, never as the owner, and SHALL NOT
count it as unread.

#### Scenario: A Nogging delivery is in the transcript

- **WHEN** a user-role row's text starts with `[nogg `
- **THEN** the read returns it with the system sender
- **AND** the view shows it folded, not as an owner bubble

#### Scenario: A runtime injected a row

- **WHEN** a Claude row is marked meta or holds only a system reminder or task notification, or a Codex user row is an injected instruction block
- **THEN** the read returns it with the system sender

#### Scenario: The owner wrote a message

- **WHEN** a user-role row holds the owner's own text
- **THEN** the read returns it with the owner sender and the view labels it as the owner

### Requirement: The conversation takes most of the phone screen

On a phone the chat view SHALL keep its conversation header to one row,
SHALL show the running strip only while something runs, and SHALL draw the
transcript without a frame or reserved gutter, so that at 390x844 it takes
at least 60 % of the height and agent text at least 90 % of its width. A
first read that has not answered SHALL show a loading placeholder.

#### Scenario: A phone opens a conversation

- **WHEN** a conversation with messages opens at 390x844 and nothing runs
- **THEN** the conversation header is one row and no running strip is shown
- **AND** the transcript is at least 506 CSS pixels tall

#### Scenario: A read is slow

- **WHEN** the first transcript read has not answered
- **THEN** the transcript area shows a loading placeholder instead of an empty page

#### Scenario: A conversation has no message yet

- **WHEN** the read answers with no message
- **THEN** the transcript says that nothing was written yet

### Requirement: Structured chat messages render as safe readable elements

The chat view SHALL render headings, pipe tables, block quotes and
horizontal rules in transcript text as allow-listed elements built from
text nodes, with a table scrolling inside its own box. A code block SHALL
span the message width with its copy control above it. Links, images and
HTML SHALL stay inert text.

#### Scenario: An agent answer holds a heading, a table and code

- **WHEN** a message holds `## Title`, a pipe table and a fenced code block
- **THEN** the view shows a heading, a table and a full-width code block with its copy control above it
- **AND** no literal `##` or `|` row is shown

#### Scenario: A message holds HTML or a link

- **WHEN** a message holds an HTML tag, an image or a link in Markdown form
- **THEN** it is shown as inert text and creates no element for it

### Requirement: Chat times read like a chat

The chat view SHALL separate messages of different local days with a day
label, SHALL show each message's source time as a short time in the
Console's language, and SHALL let a message from the same sender within
five minutes of the previous one share its byline. The full date and time
SHALL stay available to assistive technology. When the transcript's first
message is loaded, the view SHALL mark the beginning of the conversation.

#### Scenario: Messages span two days

- **WHEN** a conversation holds messages from yesterday and today
- **THEN** a "Gestern" and a "Heute" label precede each day's first message
- **AND** each message shows a short time in the Console's language

#### Scenario: An agent writes two messages in a row

- **WHEN** two agent messages follow each other within five minutes
- **THEN** only the first shows the sender and time byline

### Requirement: A sent message appears at once

After a send answered started or queued, the chat view SHALL show the sent
text at the end of the transcript as a pending owner message and SHALL
move to it. The recorded message SHALL replace the pending one when a read
brings it. An unverified send SHALL mark the pending message unconfirmed.
The pending text SHALL live only in page memory.

#### Scenario: The owner sends while reading older messages

- **WHEN** a confirmed send is answered started while the reader is above the latest message
- **THEN** the transcript shows the text as pending at its end and scrolls to it
- **AND** the next read that brings the recorded message replaces the pending one

### Requirement: A new chat message is appended without a rebuild

A read that adds messages at the end SHALL add their elements and keep
every element already shown, so a selection, the focus and the reading
position survive it. Following the latest message SHALL scroll smoothly.

#### Scenario: A message arrives while the owner selects text

- **WHEN** one new message arrives while the owner has selected text in an older message
- **THEN** the older message's element is the same element and the selection remains
