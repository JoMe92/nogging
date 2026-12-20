# console-chat Specification

## Purpose
Defines the authenticated, read-only Console view of supervised agent
conversations, using a generic message contract and Console-side unread state.

## Requirements

### Requirement: The Console reads a selected agent's transcript as bounded messages

The Console SHALL read transcript messages only for the selected recorded
session, using a runtime-specific adapter and a common per-agent message
contract. The initial sources SHALL include the Claude and Codex orchestrator
transcript formats. Reads SHALL be authenticated, bounded, and resumable after a
client reconnect. The reader SHALL NOT scrape terminal panes or access another
session's transcript.

#### Scenario: An authenticated owner opens a supported orchestrator chat

- **WHEN** the owner opens chat for a recorded Claude or Codex orchestrator
  session
- **THEN** the Console returns that session's ordered, bounded messages with
  sender identity and message cursor
- **AND** no transcript for another session is read

#### Scenario: A client reconnects after missing transcript events

- **WHEN** the chat client reconnects with its last cursor
- **THEN** it receives the bounded gap after that cursor or a fresh bounded
  snapshot when the cursor can no longer be resumed
- **AND** it does not duplicate messages already represented by the cursor

#### Scenario: An unauthenticated or unsupported read is requested

- **WHEN** the caller is unauthenticated, the session identity is not recorded,
  or the transcript adapter cannot safely parse its source
- **THEN** the read is refused or reported unavailable without returning raw
  transcript data

### Requirement: The generic chat view shows conversation boundaries and unread state

The Console SHALL present ordered messages in a reusable per-agent chat
component. It SHALL show each sender, the first and latest message, and unread
markers derived from a Console-side cursor scoped to the agent identity. It
SHALL render message content as text only, with bounded size and unsafe control
characters removed. Transcript content SHALL NOT be interpreted as markup or
trigger a session action.

#### Scenario: A reader opens a conversation with unread messages

- **WHEN** messages follow the Console-side cursor
- **THEN** the view shows an unread marker and the first and latest messages
- **AND** advancing the cursor changes only Console-side unread state

#### Scenario: A transcript contains markup or control characters

- **WHEN** a message contains HTML-looking text, Markdown, or unsafe control
  characters
- **THEN** the Console displays it as inert text after sanitization
- **AND** it does not create markup or an action

#### Scenario: New messages arrive while the owner is reading on a phone

- **WHEN** the reader is at the latest message and a new message arrives
- **THEN** the view follows it with smooth scrolling
- **WHEN** the reader is reviewing older messages
- **THEN** the view preserves the reading position and shows an unread count

### Requirement: The chat view is read-only

The transcript chat view SHALL expose no message composer or action that sends,
steers, wakes, stops or launches a session. It SHALL NOT change dispatch,
loops, session wake or inbox behavior.

#### Scenario: An owner views the orchestrator conversation

- **WHEN** the chat view is displayed
- **THEN** it provides transcript reading and unread navigation only
- **AND** it sends no text or control operation to the orchestrator

### Requirement: The selected conversation is the primary full-height chat surface

The Console SHALL present the selected conversation as the primary, expanding
surface between a compact header and the existing composer dock. The header
SHALL keep the conversation switcher and concise read status. The transcript
SHALL retain an inline unread divider and jump-to-start and jump-to-latest
controls. Existing cursor recovery, inert text rendering and composer
protections SHALL remain unchanged.

#### Scenario: An owner opens a conversation on desktop or phone

- **WHEN** the owner opens a recorded conversation
- **THEN** the compact header shows the selected conversation and concise read
  status
- **AND** the transcript is the dominant expanding surface above the existing
  composer dock
- **AND** the unread divider and jump controls remain available in the
  transcript
- **AND** the newest loaded message is visible without the former summary
  stack preceding the transcript

### Requirement: Phone chat follows only when the reader is at the latest message

When a new message arrives on a phone, the Console SHALL follow it smoothly
only if the reader is already at the latest message. Otherwise, it SHALL
preserve the reading position and leave unread navigation available.

#### Scenario: A new message arrives while the owner is reading on a phone

- **WHEN** the owner is already at the latest message
- **THEN** the transcript follows the new message smoothly
- **WHEN** the owner is reading older history
- **THEN** the transcript preserves the reading position and keeps unread
  navigation available

#### Scenario: A conversation contains unread messages

- **WHEN** the selected transcript has messages after the Console-side read
  cursor
- **THEN** the unread divider appears before the first unread message
- **AND** compact controls let the owner jump to the beginning or latest
  message without changing the existing cursor rules

### Requirement: The phone conversation prioritizes transcript reading

The Console SHALL make the recorded Orchestration Agent conversation its phone
landing surface and SHALL make the bounded transcript the primary reading
surface on phone widths. It SHALL retain session context, unread navigation,
and a route back to the Console. The existing named conversation route, desktop
layout, authenticated read-only transcript boundary, and message safety rules
SHALL remain in effect.

#### Scenario: An owner opens the Console on a phone with a recorded conversation

- **WHEN** an owner opens the root route or #/chat at a 360 CSS pixel viewport
- **THEN** the Console opens the currently recorded orchestrator conversation
- **AND** ordered messages use the available viewport without horizontal scrolling
- **AND** session identity, runtime, availability or freshness, unread state, and a way back remain visible or directly reachable
- **AND** the conversation has no message composer or session control

#### Scenario: No recorded orchestrator conversation is available

- **WHEN** the root route opens and no supported recorded orchestrator conversation can be read
- **THEN** the Console shows a plain empty or unavailable state
- **AND** it does not start a session, read a terminal pane, or expose another session's transcript

#### Scenario: A named conversation link is opened

- **WHEN** an owner opens an existing #/chat/<name> link
- **THEN** the named recorded conversation opens as before
- **AND** transcript access remains authenticated, bounded and read-only

#### Scenario: A new message arrives while the owner reads history on a phone

- **WHEN** the owner is reading older messages and the transcript updates
- **THEN** the visible reading position remains stable
- **AND** a compact unread affordance reports the new messages and returns to the latest message when selected

#### Scenario: The phone viewport changes while a conversation is open

- **WHEN** browser controls change the available viewport height
- **THEN** the message region adjusts without hiding the session header, unread navigation, or route back
- **AND** it does not create a second page-level scroll area

### Requirement: The start of a long conversation stays visible

While older messages of a conversation are not loaded, the chat view SHALL show the conversation's first message at the top, compact, with its sender and time, above the control that loads older messages. That row SHALL NOT count as unread or move the read cursor, and "Zum Anfang" SHALL reach it. Once paging reaches the start, the first message SHALL be shown only once, in its place.

#### Scenario: The owner opens the long Orchestrator conversation

- **WHEN** the loaded messages do not reach the conversation's start
- **THEN** the top shows the first message with its sender and time, followed by the control to load older messages
- **AND** "Zum Anfang" moves to it

#### Scenario: Paging reaches the start

- **WHEN** older pages have loaded the conversation's first message
- **THEN** it is shown once, followed by the later messages, and the start row says the conversation begins there

### Requirement: The conversation shows when the agent is working

While the selected session's status is working, the chat view SHALL show one compact line at the newest end of the conversation that names the agent and says it is working. The line SHALL NOT be a message, count as unread or be a send confirmation. It SHALL be announced once when it appears, SHALL disappear when the status leaves working, and SHALL NOT show for an unknown status. It SHALL NOT need an extra transcript read.

#### Scenario: The owner sends while the Orchestrator works

- **WHEN** the Orchestrator's session status is working
- **THEN** the conversation ends with one line saying the Orchestrator is working
- **AND** the line disappears when the status changes to idle or waiting for input

#### Scenario: The status is unknown

- **WHEN** the session list does not report a status for the session
- **THEN** no working line is shown

### Requirement: The conversation names why the agent cannot answer

The working line's place at the newest end of the conversation SHALL also name a usage limit, and a dialog waiting at the terminal while no question dialog is open, with a link to the session page. This line SHALL follow every rule of the working line, and an open question dialog SHALL keep its own line.

#### Scenario: The Orchestrator hit its usage limit

- **WHEN** the Orchestrator's session status is a usage limit
- **THEN** the conversation ends with one line saying the Orchestrator has reached a usage limit
- **AND** the line disappears when the status changes to working or idle

#### Scenario: A dialog waits at the terminal

- **WHEN** the session status is waiting for input and no question dialog is open in the conversation
- **THEN** the conversation ends with one line saying the agent waits for a confirmation at the terminal, with a link to the session page

#### Scenario: A question dialog is open

- **WHEN** the session status is waiting for input and the newest question dialog is unanswered
- **THEN** only the existing open-question line is shown

#### Scenario: The status repeats or is unknown

- **WHEN** later refreshes report the same usage limit, or no status
- **THEN** the line is not announced again, is not counted as unread and adds no transcript read
- **AND** for no status no line is shown

### Requirement: The chat view treats each sender by one rule

The chat view SHALL take each sender's label, hint, folding, unread counting, byline sharing, allowed message kinds and pending-send settling from one rule per sender, for the senders owner, input, agent and system. A message with any other sender SHALL be dropped. The view SHALL show every message as it did before this rule was shared.

#### Scenario: An input is never labelled as the owner

- **WHEN** a Lead conversation holds a message with the sender input
- **THEN** the view labels it Eingabe with its hint, never "Du"

#### Scenario: A system row stays folded and read

- **WHEN** a conversation holds a system row after the read cursor
- **THEN** the view shows it folded, never shares its byline and does not count it as unread

#### Scenario: An unknown sender

- **WHEN** a read answer holds a message with a sender other than owner, input, agent or system
- **THEN** the view does not show it

### Requirement: An open ask is pinned above the conversation's composer

The conversation of a Lead whose question can be answered from the Console SHALL show the same
question card as Wartet auf dich, pinned above the composer until it is answered or gone. The
conversation of a Pi planner with a waiting public-search request SHALL show that request's card the
same way. A question that waits for a terminal dialog SHALL keep its existing question line.

#### Scenario: A blocked Lead's conversation

- **WHEN** the owner opens the conversation of a Lead whose question is answerable
- **THEN** the question card is shown above the composer
- **AND** once the answer's receipt arrives the controls give way to the receipt

#### Scenario: The requesting Pi planner

- **WHEN** a Pi planner session has a waiting search request and its conversation is open
- **THEN** the search card is shown above the composer with Freigeben and Ablehnen…

### Requirement: A pinned card shares its Wartet card's draft and requests

A pinned card and the Wartet card for the same ask SHALL share one unsent draft and SHALL post the
same requests. A pinned card SHALL never send through the chat composer.

#### Scenario: One draft in two places

- **WHEN** the owner types part of an answer on the pinned card and then opens Wartet auf dich
- **THEN** the Wartet card for that Lead shows the same unsent text

#### Scenario: The composer stays separate

- **WHEN** the owner answers on a pinned card
- **THEN** no chat-send request is made and the composer's own draft is unchanged

### Requirement: A composer prefill never sends

The Console SHALL hand a text to the orchestrator composer, or to a new planner draft's composer,
only as the field's value. A prefill SHALL be cleaned of control and format characters, keep line
breaks, be at most 2000 characters, be taken once and be dropped after two minutes. It SHALL never be
rendered as markup, never post, and never replace typed text. The composer's send rules SHALL stay
unchanged.

#### Scenario: A prefilled orchestrator composer

- **WHEN** a card or the "+" sheet prefills the orchestrator composer and opens `#/chat`
- **THEN** the composer shows the text as its value and no chat-send request is made
- **AND** only the owner's tap on send posts it, with the unchanged send checks

#### Scenario: Markup in a prefill

- **WHEN** a prefill contains `<img src=x onerror=alert(1)>`
- **THEN** the composer shows those characters as text and no element is created

#### Scenario: The owner is already typing

- **WHEN** the composer already holds text and a prefill arrives
- **THEN** the text stays, and the prefill is offered behind one explicit tap

#### Scenario: A stale prefill

- **WHEN** a prefill is older than two minutes when the composer mounts
- **THEN** it is dropped and the composer stays empty
