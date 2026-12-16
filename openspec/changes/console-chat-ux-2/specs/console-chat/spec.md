## ADDED Requirements

### Requirement: The chat composer is always at the bottom and sends after one confirming tap

An open conversation SHALL show its composer at the bottom from the first
paint: a text field with a send icon on its right. The send icon SHALL be
disabled while the field is blank, and Enter SHALL add a new line without
sending. Every send SHALL pass a one-tap in-place confirmation that shows
the recipient and the exact text. After a started or queued send the field
SHALL be empty and lose the focus. The send route and its checks SHALL stay
unchanged.

#### Scenario: The owner opens a conversation on a phone

- **WHEN** the owner opens a conversation that can be answered
- **THEN** the text field and the send icon are shown at the bottom before the first transcript read has answered
- **AND** no "Antworten" control has to be tapped before typing

#### Scenario: The field is blank

- **WHEN** the field is empty or holds only blanks
- **THEN** the send icon is disabled
- **AND** pressing Enter in the field adds a new line and sends nothing

#### Scenario: The owner sends a message

- **WHEN** the owner taps the send icon with a valid text
- **THEN** a confirmation shows the recipient and the exact text and nothing is sent yet
- **AND** one tap on its send control sends the text once with the confirmation recorded
- **AND** "Zurück" returns to the field with the same text and sends nothing

#### Scenario: The keyboard closes after a send

- **WHEN** a confirmed send is answered started or queued
- **THEN** the field is empty and no longer has the focus, so the phone keyboard closes
- **AND** the transcript shows the sent message at its newest end

#### Scenario: A send is refused

- **WHEN** the server refuses the send, or the text is oversized or starts with a command prefix
- **THEN** the text stays in the field and the reason is shown
- **AND** nothing is sent

### Requirement: The conversation stays pinned to the newest message

On every width, opening, switching to or returning to a conversation SHALL
land at its newest message. While the reader is there, new messages and
size changes SHALL keep it in view. Once the reader scrolls above it,
nothing SHALL move the view, and a control naming the new messages below
SHALL lead back. Only shown messages SHALL count as read.

#### Scenario: A conversation with unread messages opens

- **WHEN** a phone opens a conversation whose stored read cursor lies eleven messages before the latest
- **THEN** the newest message is in view after the open
- **AND** the stored read cursor has not moved past an unread message that was not shown

#### Scenario: A message arrives while the reader is at the newest message

- **WHEN** a new message arrives at a phone or a desktop width while the reader is at the newest message
- **THEN** the view follows it and the new message is in view

#### Scenario: The keyboard opens while the reader is at the newest message

- **WHEN** the transcript becomes shorter because the keyboard opens or the composer grows
- **THEN** the newest message stays in view

#### Scenario: The reader has scrolled up

- **WHEN** two messages arrive, the transcript repaints or its size changes while the reader is above the newest message
- **THEN** the reading position does not change
- **AND** a control reads "2 neue Nachrichten ↓" and selecting it moves to the newest message

#### Scenario: The Console returns to the foreground

- **WHEN** the Console page becomes visible again
- **THEN** a reader who was at the newest message is at the newest message, including messages that arrived while it was hidden
- **AND** a reader who was above it keeps their position

### Requirement: A phone conversation uses the whole screen with a slim header

Below 768 CSS pixels an open conversation SHALL fill the visible viewport
without the Console's app header, bottom bar and running strip, within the
safe-area insets and directly above an open on-screen keyboard. On every
width its header SHALL be one row with a back control, the agent's name and
one status dot, and the rest SHALL be reachable from its overflow menu.

#### Scenario: The owner opens a conversation on a phone

- **WHEN** a conversation opens at a 390x844 viewport
- **THEN** no app header and no bottom bar are shown
- **AND** the header row holds the back control, the agent's name and one status dot

#### Scenario: The keyboard opens on a phone

- **WHEN** the field has the focus and the visible viewport shrinks to 508 CSS pixels
- **THEN** the view is as tall as the visible viewport and the composer lies inside it, directly above the keyboard

#### Scenario: The owner leaves the conversation

- **WHEN** the owner selects the back control
- **THEN** the previous Console page opens, or "Wartet auf dich" when there is none
- **AND** the Console's navigation is shown again

#### Scenario: The owner needs more than the conversation

- **WHEN** the owner opens the overflow menu
- **THEN** it offers the conversation switcher, the jump to the start, the session details and the running sessions

#### Scenario: A conversation opens on a desktop

- **WHEN** a conversation opens at a 1366x860 viewport
- **THEN** the Console's navigation stays and the conversation header is the same slim row

### Requirement: Older messages load when the reader scrolls up

When the reader's own upward scroll brings the top of the loaded transcript
within one pane height, the Console SHALL read the next older page, one
read at a time, and SHALL keep the message in view at the same place on
screen. An open, a repaint or a short transcript SHALL NOT start such a
read. A failed read SHALL show its error and a control to load older
messages, and SHALL NOT be retried without the reader.

#### Scenario: The reader scrolls up to older messages

- **WHEN** the reader scrolls up near the top and older messages exist
- **THEN** one older page is read and drawn above
- **AND** the message the reader was looking at stays at the same place on screen

#### Scenario: The transcript is opened

- **WHEN** a conversation opens at its newest message
- **THEN** no older page is read until the reader scrolls up

#### Scenario: An older read fails

- **WHEN** the older page read fails
- **THEN** its error and the "Ältere Nachrichten laden" control are shown
- **AND** no further older read starts until the reader selects the control

## MODIFIED Requirements

### Requirement: The selected conversation is the primary full-height chat surface

The Console SHALL present the selected conversation as the primary, expanding
surface between a slim header and the composer dock. The header SHALL be one
row with a back control, the agent's name and one status dot, and SHALL make
the conversation switcher and the full read status reachable from its
overflow menu and live region. The transcript SHALL retain an inline unread
divider and jump-to-start and jump-to-latest controls. Existing cursor
recovery, inert text rendering and composer protections SHALL remain
unchanged.

#### Scenario: An owner opens a conversation on desktop or phone

- **WHEN** the owner opens a recorded conversation
- **THEN** the slim header shows a back control, the selected agent's name
  and one status dot
- **AND** the transcript is the dominant expanding surface above the
  composer dock
- **AND** the unread divider and jump controls remain available in the
  transcript or the overflow menu
- **AND** the newest loaded message is visible without a summary stack
  preceding the transcript

### Requirement: An unread message stays unread until it has been seen

On a phone the Console-side read cursor SHALL advance only to the last
message that has been fully shown in the transcript pane (or filled it),
never past an unseen message or an open gap. An open with unread messages
SHALL land at the newest message and keep the unread divider in the
transcript above it. The latest-message control SHALL show how many unread
messages lie below the visible area. Every unread control SHALL be at
least 44 by 44 CSS pixels.

#### Scenario: A phone opens a conversation with more unread messages than fit

- **WHEN** a phone opens a conversation whose stored read cursor lies eleven messages before the latest
- **THEN** the newest message is inside the transcript pane after the open and the unread divider is in the transcript above it
- **AND** the stored read cursor has not moved past the last message shown in the pane

#### Scenario: The owner scrolls through unread messages

- **WHEN** the owner scrolls so that some unread messages have been fully shown
- **THEN** the read cursor advances to the last message shown and not further

#### Scenario: New messages arrive while the owner reads above

- **WHEN** two messages arrive while the reader is above the latest message
- **THEN** the latest-message control shows the count 2 and its accessible name says two new messages
- **AND** selecting it moves to the latest message and clears the count once they are shown
