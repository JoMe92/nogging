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

### Requirement: The orchestrator composer attaches images

The orchestrator conversation's composer SHALL offer an attach control for up to four images per
message, from the camera or the library. The browser SHALL scale each image to at most 2048 px on its
longer side and re-encode it as JPEG (PNG for an image with transparency) before upload. Uploads
SHALL happen on Send, and a failed upload SHALL send nothing. Planner and Lead conversations SHALL
offer no attach control.

#### Scenario: A failed upload sends nothing

- **WHEN** one of three uploads fails
- **THEN** no message is sent, the draft and all thumbnails stay, and a compact notice names the
  reason

#### Scenario: A Lead conversation

- **WHEN** the PO opens a Lead's conversation
- **THEN** its composer has no attach control

### Requirement: The Console accepts only checked images from an enrolled device

The server SHALL accept an image only from a logged-in, enrolled device with a valid CSRF token and
its own Origin. It SHALL accept only JPEG or PNG whose magic bytes match the declared type, at most
6 MiB decoded and at most 8192 px per side. It SHALL remove remaining metadata and store the image as
a 0600 file under the Console state directory with a random 128-bit id bound to the uploading login
session. It SHALL answer the id and never the path.

#### Scenario: A file that is not what it claims

- **WHEN** an upload declares `image/png` but its bytes are not PNG, or it exceeds 6 MiB or 8192 px
- **THEN** the upload is refused with a reason, nothing is stored and nothing is sent

#### Scenario: Another session's image id

- **WHEN** a send names an image id that a different login session uploaded
- **THEN** the send is refused and nothing reaches the orchestrator

### Requirement: A sent image reaches the orchestrator as a path line

A send SHALL deliver each attached image to the orchestrator session as one line that names the
stored file's absolute path, after the PO's text. `nogg ticket chat-send` SHALL refuse images for any
target other than the orchestrator, and SHALL refuse the whole message when an image file is missing
or fails its checks.

#### Scenario: A screenshot reaches the orchestrator

- **WHEN** the PO attaches a screenshot, types a question and taps Send once
- **THEN** the image is uploaded, then the message is sent with its id
- **AND** the orchestrator receives the text followed by one line naming the stored file's absolute
  path

#### Scenario: An image without text

- **WHEN** the PO attaches one photo, leaves the text empty and taps Send
- **THEN** the message is sent and holds only the image line

#### Scenario: Images for a Lead

- **WHEN** a grant names images for a Lead target
- **THEN** `nogg ticket chat-send` refuses and delivers nothing

### Requirement: Stored chat images stay private and age out

No route SHALL serve a stored chat image to any client. Audit lines and receipts SHALL hold an
image count and total size, never an image id, a path or image data. Uploads never sent SHALL be
removed after one hour, and sent images after 14 days. The store SHALL hold at most 200 MiB and 500
files, removing the oldest first. In the transcript, an image line whose path lies in the
chat-images directory SHALL render as a "Bild angehängt" chip, not as a path.

#### Scenario: No read-back

- **WHEN** any client requests a stored image's id or path from the Console
- **THEN** the Console serves no image content

#### Scenario: An unsent upload expires

- **WHEN** an image was uploaded but no message carried it for one hour
- **THEN** its file is removed and a later send with its id is refused

#### Scenario: The transcript shows a chip

- **WHEN** the transcript holds a sent image line
- **THEN** the owner bubble shows "Bild angehängt" in place of the path

### Requirement: The Product Owner switches the orchestrator's model from the chat

The orchestrator conversation's ⋯ menu SHALL show the current orchestrator model and effort and SHALL
offer the allowed choices of `nogg orchestrator model`. A choice SHALL take one explicit confirmation
and SHALL post one audited `orchestrator.model` action from a logged-in, enrolled device with a valid
CSRF token and its own Origin. The tier SHALL reach nogg only inside the single-use grant. A refusal
SHALL be shown as a compact notice that names its reason.

#### Scenario: Switch to the complex tier

- **WHEN** the PO picks "Opus 5.5 · high" and confirms
- **THEN** one `orchestrator.model` action runs, one audit line records the old and the new choice,
  and the menu then shows the new model

#### Scenario: A busy orchestrator

- **WHEN** the PO confirms a switch while the orchestrator is in the middle of a turn
- **THEN** the switch is refused as busy, nothing restarts, and the notice says to try again when it
  is idle

### Requirement: A session the Console started can be stopped from its conversation

The ⋯ menu of a conversation whose session has a Console start receipt SHALL offer "Sitzung beenden".
After one confirmation it SHALL post one audited `session.stop` action bound to the live instance
that the PO saw. The stop SHALL keep the session's worktree. It SHALL be refused for a session
without a start receipt, for a changed instance, and for a session that holds the canonical planning
lock.

#### Scenario: Stop a Console-started Planner

- **WHEN** the PO stops a Console-started Planner that holds no planning lock
- **THEN** the session stops, its worktree stays, and the switcher lists it as ended

#### Scenario: A session the Console did not start

- **WHEN** the PO opens the orchestrator's or a released Lead's conversation
- **THEN** its ⋯ menu offers no "Sitzung beenden"

### Requirement: Chat messages never run past the screen edge

At every width from 320 px, no chat message, owner bubble, agent text, code block, table, link or
command SHALL extend past the right edge of the conversation pane. Long words and URLs SHALL wrap.
Only a code block or a table SHALL scroll sideways, inside its own box.

#### Scenario: The PO's screenshot case

- **WHEN** a 360 px wide conversation holds a long unbroken word, a long URL, a wide code block, a
  wide table and a long command in an owner bubble and in an agent message
- **THEN** every message's right edge lies within the pane
- **AND** the page itself does not scroll sideways

### Requirement: The conversation menu holds only two confirmed controls

The conversation's ⋯ menu SHALL hold no control that sends, steers, wakes, stops or launches a
session, except the confirmed orchestrator model switch and the confirmed stop of a session the
Console started. Neither SHALL change dispatch, loops, session wake or inbox behavior.

#### Scenario: A released Lead's conversation

- **WHEN** the PO opens the ⋯ menu of a Lead started by a release
- **THEN** it holds no model switch and no stop control
