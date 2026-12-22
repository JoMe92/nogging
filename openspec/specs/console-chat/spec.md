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

The composer of the orchestrator conversation, and of a running Planner's or Lead's conversation,
SHALL offer an attach control for up to four images per message, from the camera or the library.
The browser SHALL scale each image to at most 2048 px on its longer side and re-encode it as JPEG
(PNG for an image with transparency) before upload. Uploads SHALL happen on Send, and a failed
upload SHALL send nothing. A conversation whose session is not running, and a specialist's or any
other role's conversation, SHALL offer no attach control.

#### Scenario: A failed upload sends nothing

- **WHEN** one of three uploads fails
- **THEN** no message is sent, the draft and all thumbnails stay, and a compact notice names the
  reason

#### Scenario: A Lead conversation

- **WHEN** the PO opens the conversation of a running Lead
- **THEN** its composer has the attach control

#### Scenario: A session that is not running

- **WHEN** the PO opens the conversation of a Planner or Lead whose session has ended
- **THEN** its composer has no attach control

### Requirement: The Console accepts only checked images from an enrolled device

The server SHALL accept an image only from a logged-in, enrolled device with a valid CSRF token and
its own Origin. It SHALL accept only JPEG or PNG whose magic bytes match the declared type, at most
6 MiB decoded and at most 8192 px per side. It SHALL remove remaining metadata and store the image as
a 0600 file under the Console state directory with a random 128-bit id bound to the uploading login
session and to the uploading enrolled device. The binding and the image's sent state SHALL be kept
in a private index on disk, so they survive a Console restart. It SHALL answer the id and never the
path.

#### Scenario: A file that is not what it claims

- **WHEN** an upload declares `image/png` but its bytes are not PNG, or it exceeds 6 MiB or 8192 px
- **THEN** the upload is refused with a reason, nothing is stored and nothing is sent

#### Scenario: Another session's image id

- **WHEN** a send names an image id that a different login session uploaded
- **THEN** the send is refused and nothing reaches any agent

#### Scenario: A restart keeps the binding

- **WHEN** the Console restarts after an image was sent
- **THEN** the image keeps its uploading device and its sent state and ages from when it was sent

### Requirement: A sent image reaches the orchestrator as a path line

A send SHALL deliver each attached image to the orchestrator session as one line that names the
stored file's absolute path, after the PO's text. `nogg ticket chat-send` SHALL refuse images for any
target that is not the orchestrator, a Planner or a Lead, and SHALL refuse the whole message when an
image file is missing or fails its checks.

#### Scenario: A screenshot reaches the orchestrator

- **WHEN** the PO attaches a screenshot, types a question and taps Send once
- **THEN** the image is uploaded, then the message is sent with its id
- **AND** the orchestrator receives the text followed by one line naming the stored file's absolute
  path

#### Scenario: An image without text

- **WHEN** the PO attaches one photo, leaves the text empty and taps Send
- **THEN** the message is sent and holds only the image line

#### Scenario: Images for a Lead

- **WHEN** a grant names images for a running Lead target
- **THEN** `nogg ticket chat-send` delivers them as copies inside the Lead's own worktree, never as
  paths into the Console store

#### Scenario: Images for a specialist

- **WHEN** a grant names images for a specialist or any role other than the orchestrator, a Planner
  or a Lead
- **THEN** `nogg ticket chat-send` refuses and delivers nothing

### Requirement: Stored chat images stay private and age out

No route SHALL serve a stored chat image to any client except the read of the uploading device's
own sent image. Audit lines and receipts SHALL hold an image count and total size, never an image
id, a path or image data. Uploads never sent SHALL be removed after one hour, and sent images after
14 days, also across a Console restart. The store SHALL hold at most 200 MiB and 500 files, removing
the oldest first. In the transcript, an image line whose path lies in a chat-images directory SHALL
render as a "Bild angehängt" chip, not as a path.

#### Scenario: No read-back

- **WHEN** any client requests a stored image's id or path from any route other than the image read
- **THEN** the Console serves no image content

#### Scenario: An unsent upload expires

- **WHEN** an image was uploaded but no message carried it for one hour, with or without a Console
  restart in between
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

### Requirement: The model switch answers the browser in fixed words

The Console SHALL answer a model switch and a read of the model choices without any text that nogg
wrote for a restart failure or a model-table failure. A restart that failed after the choice was
recorded SHALL be named by a fixed notice that the choice applies at the next start. Every refusal
reason the Console knows SHALL map to its fixed reason word, and any other refusal to a generic one.

#### Scenario: A restart fails after the choice was recorded

- **WHEN** nogg reports a recorded choice with a restart error that names a host path
- **THEN** the answer holds no part of that text and says the choice applies at the next start

#### Scenario: Every refusal has a reason

- **WHEN** nogg refuses a switch for any reason the Console knows
- **THEN** the answer carries that reason's fixed word, and an unknown refusal carries the generic one

### Requirement: The own-image read tidies at a bounded pace and never serves an expired image

The Console SHALL tidy the image store on a read of the PO's own image at most once per minute, and on
every upload and send as before. It SHALL refuse an image past its life on read whether or not a tidy
ran. It SHALL remove leftover temporary index files at a tidy and SHALL log a failed index save without
an image id, a path or image data.

#### Scenario: Many reads in one minute

- **WHEN** the same sent image is read many times within one minute
- **THEN** the image folder is scanned at most once for those reads

#### Scenario: An image expires between tidies

- **WHEN** a sent image passes its 14 days and is read before the next tidy
- **THEN** the read answers "not found"

#### Scenario: A crash left a temporary index file

- **WHEN** a temporary index file older than one minute lies in the image folder at a tidy
- **THEN** it is removed and the index and the images are untouched

#### Scenario: The index cannot be saved

- **WHEN** a save of the index fails
- **THEN** one log line names the failure without an id, a path or image data, and sending and reading continue

### Requirement: Stopping a session removes its image copies

`nogg session stop` SHALL remove the stored-image copies in `.nogging/chat-images/` of the stopped
session's own recorded worktree, only when that directory is a worktree of this repository, without
following links and touching nothing else. A failure SHALL NOT fail or delay the stop.

#### Scenario: A Lead with images is stopped

- **WHEN** a Lead whose worktree holds image copies is stopped
- **THEN** the copies are gone, the folder's ignore file remains and the stop succeeds

#### Scenario: The folder is a link or not a worktree

- **WHEN** the recorded folder is a link, or its directory is not a worktree of this repository
- **THEN** nothing is removed and the stop still succeeds

### Requirement: Following a new message honours reduced motion

When the chat follows a new or sent message it SHALL scroll smoothly, and SHALL move at once when the
system asks for reduced motion.

#### Scenario: Reduced motion is requested

- **WHEN** a message arrives while the reader is at the latest message and the system asks for reduced motion
- **THEN** the transcript is at the latest message without an animated scroll

### Requirement: A session that has just started waits instead of failing

When the first read of a conversation fails because its transcript or its identity is not there yet,
and the session list shows the session open and started less than 10 minutes ago, the view SHALL show
one compact "Sitzung startet" line, keep the composer inactive with that reason, retry with capped
back-off and open the composer on the first good read. For any other session the existing notices
apply unchanged.

#### Scenario: A Claude session without a transcript yet

- **WHEN** the owner opens the conversation of a session started 20 seconds ago and the read answers
  that the transcript is missing
- **THEN** the view shows "Sitzung startet" and no error, and reads again on its own
- **AND** when the transcript appears the messages and a working composer are shown

#### Scenario: A session that never gets a transcript

- **WHEN** the same read still fails 10 minutes after the start
- **THEN** the view shows the existing "no recorded conversation" notice

#### Scenario: A Pi session with an unfinished header

- **WHEN** a Pi session started 30 seconds ago answers that its identity cannot be matched yet
- **THEN** the view shows "Sitzung startet", not a red error card

### Requirement: The conversation list and composer say what is true

The conversation switcher SHALL read the session list each time it opens, from a read at most 15
seconds old, so that a session started while Chat is open is listed. A failed list read SHALL say so
with a retry and SHALL NOT look like an empty list. When a conversation's read has failed, its
composer SHALL stay inactive with the state's reason and SHALL offer "Stattdessen den Orchestrator
fragen", which only prefills the orchestrator's composer.

#### Scenario: A Planner starts while Chat is open

- **WHEN** a Planner starts and the owner opens the conversation switcher afterwards
- **THEN** the Planner is listed

#### Scenario: The list cannot be read

- **WHEN** the session list read fails as the switcher opens
- **THEN** the sheet says the list could not be read and offers a retry, and it does not show an
  empty list

#### Scenario: A conversation that cannot be read

- **WHEN** the read of a Planner's conversation fails
- **THEN** the composer is inactive with a reason, and its fallback prefills the orchestrator
  composer without sending

### Requirement: The first message of a Console-started session is the owner's

In the conversation of a session that the Console's "+" sheet started, the row that carries the
first message SHALL show as the owner's own, because the start receipt holds its digest. No other
row SHALL change its sender, and an unreadable receipt store SHALL match nothing.

#### Scenario: The first message after a start

- **WHEN** the owner starts a session with a text and opens its conversation
- **THEN** the first user row of the transcript is labelled as the owner's

#### Scenario: Another session with the same text

- **WHEN** a different session's transcript holds a user row with the same text
- **THEN** that row keeps its sender from the existing send receipts

### Requirement: An open conversation survives a connection change

A loss of the network SHALL NOT remove an open conversation, its composer text or a send in flight.
While a composer holds text or a send or dictation is running, the Console SHALL show the compact
"Keine Verbindung" line above the page and leave the page in place; coming back online SHALL NOT
reload the page then. Otherwise the existing offline page and reload apply.

#### Scenario: The phone wakes with a changed network

- **WHEN** the owner has typed a reply, the phone fires an offline and then an online event
- **THEN** the typed text is still in the composer and the page did not reload

#### Scenario: Offline with nothing to lose

- **WHEN** no composer holds text and no send runs and the connection drops and returns
- **THEN** the offline page shows, and the page reloads when the connection returns

### Requirement: A refused planner turn keeps its draft

The private planner chat SHALL clear its stored draft text only when the Console accepted the turn.
A refusal or an error answer SHALL keep the text for the retry.

#### Scenario: The Console refuses a turn

- **WHEN** a turn is refused with a client error
- **THEN** the draft text is still stored and the retry sends it

### Requirement: A shortened message can be read in full

A message that the Console shows shortened (the reader cut it at 12 KiB) SHALL offer a control to read
it in full. The Console SHALL answer that read from the recorded transcript only, with the same
authentication, sender rule, redaction and secret scrub as every chat read, bounded at 128 KiB, and
SHALL write nothing. Expanding a message SHALL NOT move the read cursor or change which messages are
unread. A message longer than the bound SHALL keep its "shortened" note.

#### Scenario: The owner reads a long Orchestrator report

- **WHEN** an agent message of 40 KiB is shown shortened and the owner taps "Ganzen Text lesen"
- **THEN** the row shows the whole text and the control is gone
- **AND** the read cursor and the unread marks are unchanged

#### Scenario: The full read fails

- **WHEN** the read of the full text fails
- **THEN** the shortened text stays, a fixed German line offers a retry, and no server text is shown

#### Scenario: A cursor that is not a message

- **WHEN** the message read is asked for a cursor that does not end a message line of that conversation
- **THEN** it is refused with `message_missing` and reveals no text

#### Scenario: A message above the bound

- **WHEN** a message is longer than 128 KiB
- **THEN** its full read ends at the bound and the row keeps its "shortened" note

### Requirement: The newest message stays reachable however far the reader paged

Every transcript position between the oldest loaded message and the newest known message SHALL be
loaded or inside one marked missing range, however far the reader paged. "Zur neuesten Nachricht" and
the new-message pill SHALL bring the newest message into view, re-reading the bounded latest snapshot
when it is not loaded; the jump SHALL NOT move the device's read cursor.

#### Scenario: A reader pages far up a very long conversation and a message arrives

- **WHEN** the reader loads older pages until the browser has dropped the newest messages out of its
  1000, and a new message then arrives
- **THEN** one missing range from the end of the loaded messages up to the newest message before the
  new one is shown with "Load missing messages"
- **AND** filling it page by page leaves no position unaccounted for between the loaded messages

#### Scenario: Zur neuesten Nachricht after deep paging

- **WHEN** the newest message is outside the loaded messages and the reader taps "Zur neuesten Nachricht"
- **THEN** the latest snapshot is read and its newest message is shown at the end
- **AND** the device's read cursor is unchanged and any range between it and the snapshot stays marked missing

#### Scenario: The latest snapshot cannot be read

- **WHEN** that read fails
- **THEN** the loaded messages stay as they were and the history error with its retry is shown

#### Scenario: A short conversation

- **WHEN** no message lies outside the loaded messages
- **THEN** "Zur neuesten Nachricht" moves to the end as before and reads nothing

### Requirement: A new chat opens at once

When the owner taps Senden in the "Neuer Chat" sheet, the Console SHALL open that chat's conversation at
once, showing the owner's text as a sent message marked "Wird gesendet" and a status that the chat is
starting, with an inactive composer. When the start ends with a session, the address SHALL be replaced
by the real conversation so that Back does not return to the starting view, and the message SHALL settle
on the real first row.

#### Scenario: The chat appears before the start ends

- **WHEN** the owner taps Senden and the start has not yet returned
- **THEN** the conversation view shows the owner's bubble and "wird gestartet"

#### Scenario: The start ends

- **WHEN** the start returns a session
- **THEN** the real conversation replaces the starting view and Back leads to the page before the sheet

#### Scenario: The start is refused

- **WHEN** the start is refused
- **THEN** the starting view shows the German sentence for the code, and the text is back in a field with
  Senden and a Verwerfen button

### Requirement: A new chat is listed first at once

A pending start SHALL be the first entry of the conversation list and of the chat landing's list, named
by the first line of its text and marked "wird gestartet", or "nicht gestartet" after a refusal. When its
session is listed, the listed session SHALL replace the entry.

#### Scenario: Listed before the start ends

- **WHEN** the owner taps Senden and opens the conversation list
- **THEN** the new chat is the first entry, marked "wird gestartet"

#### Scenario: The session is listed

- **WHEN** the start has returned and the session list names the session
- **THEN** one entry shows it and the pending entry is gone

### Requirement: A pending start resumes with its key and keeps its text only briefly

The Console SHALL hold at most three pending starts per browser tab, each with its agent, tier, text and
idempotency key, in the tab's session storage only, so that a reload resumes the start with the same key
and starts no second session. A pending start SHALL be dropped when its session has been listed, when the
owner discards it, or after 30 minutes. Its text SHALL NOT be written to local storage, a log or the audit.

#### Scenario: A reload during a start

- **WHEN** the page is reloaded while a start is pending
- **THEN** the starting conversation returns and a resend uses the same idempotency key

#### Scenario: An old pending start

- **WHEN** a pending start is older than 30 minutes
- **THEN** it is dropped and its text is gone

### Requirement: The conversation list is one flat list

The conversation switcher SHALL list, after a "Neuer Chat" row that opens the sheet, one list of
conversations that have not ended (a pending start first, then the orchestrator, then the others by
newest start) and one collapsed line "Beendet (n)" that expands in place. A row SHALL show a title, the
role and agent, and the unread mark. The switcher SHALL keep its 15-second read rule, its failed-read
notice, and the owner's private planner drafts below the sessions on an enrolled device.

#### Scenario: Several roles

- **WHEN** an orchestrator, two Planners and a Lead are running
- **THEN** one list shows them without role group headings

#### Scenario: Ended chats

- **WHEN** ended sessions exist
- **THEN** one collapsed line "Beendet (n)" follows the list and expands in place

### Requirement: A conversation row is titled by its first line

A row's title SHALL be the first line, at most 60 characters, of the text of a session started in this
tab, otherwise the Bead, planning id or session name.

#### Scenario: A chat started here

- **WHEN** the owner started a session here with a text whose first line is "Plane die Suche"
- **THEN** its row is titled "Plane die Suche"

#### Scenario: A session started elsewhere

- **WHEN** a Lead that was not started in this tab is listed
- **THEN** its row is titled by its Bead, planning id or name

### Requirement: A quiet chat reads the conversation less often

The Chat view SHALL read new messages every 3 seconds only while the
conversation moved in the last two minutes: a new message arrived, the
owner's send finished, or the page was opened or became visible again.
After two minutes without such an event it SHALL read at most every 15
seconds, and any such event SHALL read at once and restore the 3-second
pace. A hidden page SHALL read nothing. Each read's answer, cursor rules and
refusals SHALL NOT change.

#### Scenario: A conversation goes quiet

- **WHEN** the Chat page is visible and no message arrives for two minutes
- **THEN** the page reads at most four times in each following minute

#### Scenario: A message arrives in a quiet conversation

- **WHEN** a quiet Chat page reads a new message
- **THEN** the message is shown, and the next reads follow every 3 seconds

#### Scenario: The owner sends or returns to the page

- **WHEN** the owner's send finishes, or a quiet Chat page becomes visible again
- **THEN** the page reads at once and keeps the 3-second pace for two minutes

### Requirement: Browsers reading the same chat point share one read

Requests of several browsers for the same session, direction and cursor
that arrive while one such read runs SHALL share that read's answer or its
refusal, and SHALL start no further `nogg api chat` process.

#### Scenario: Two browsers read the same point at once

- **WHEN** two browsers ask for the same session's events at the same cursor while the first read still runs
- **THEN** one `nogg api chat` read answers both

#### Scenario: Two browsers read different points

- **WHEN** two browsers ask for the same session's events at different cursors
- **THEN** each request gets its own read

### Requirement: An unverified send keeps its text for the owner

When a send ends `unverified`, the Chat composer SHALL offer to put the
exact unsent text back into the composer without sending it. The text SHALL
stay in page memory only, as the draft does, and SHALL be dropped when the
page is left or a later send ends `started` or `queued`. A send that ends
`started` or `queued` SHALL clear the text as today. Putting the text back
SHALL NOT send, confirm or retry anything.

#### Scenario: The connection drops during a send

- **WHEN** an owner confirms a message and the request fails before an answer
- **THEN** the result says the message is unverified and offers the text back
- **AND** choosing it shows the composer with the exact text and nothing is sent

#### Scenario: A delivered message

- **WHEN** a send ends `started` or `queued`
- **THEN** the composer is empty and no text is offered back

### Requirement: The composer follows the single-use dictation grant

When a dictation is recognized, or refused because its grant is spent,
the chat composer SHALL drop its grant and SHALL offer the step-up for a
new one instead of the dictation control, keeping the draft. A failed
recognition that did not spend the grant SHALL keep the dictation
control.

#### Scenario: A second utterance in one message

- **WHEN** the owner dictates one utterance and it is recognized
- **THEN** the draft holds the recognized text
- **AND** the composer offers "Dictate with a code…" and no dictation control

#### Scenario: The server refuses a spent grant

- **WHEN** a dictation is answered with `step_up_required`
- **THEN** the draft is unchanged
- **AND** the composer offers "Dictate with a code…"

#### Scenario: Nothing was recognized

- **WHEN** a dictation is answered with `nothing_recognized`
- **THEN** the draft is unchanged and the dictation control is still offered

### Requirement: An unchanged chat read leaves the transcript in place

A chat read that brings no new message and changes no boundary, gap or
read state SHALL leave the shown transcript as it is, so a text selection,
the focused message and a control's feedback survive the poll. A retry of
a failed first read SHALL remove that read's error before it reads again,
and a read refused only because the Console is busy SHALL NOT be shown as
an unavailable conversation.

#### Scenario: A quiet poll while the owner selects text

- **WHEN** the owner has selected text in a message and the next poll answers with no new message
- **THEN** the message elements are the same, the selection is kept and the focused message keeps the focus

#### Scenario: A new message still arrives

- **WHEN** a poll answers with a new message
- **THEN** the transcript shows it and follows the existing scroll and unread rules

#### Scenario: Retry after a failed first read

- **WHEN** the first read of a conversation fails and the owner taps Retry and the read succeeds
- **THEN** the page shows the transcript and no error card

#### Scenario: A busy Console during a poll

- **WHEN** a poll is answered 429 with the code `busy`
- **THEN** no unavailable notice appears and the next poll reads again

### Requirement: A send that never left the phone says so

The Reply flow SHALL report a message as possibly delivered only after
its send request was made. When the step before it, the form token, fails
or is refused, the flow SHALL say that nothing was sent and SHALL keep the
draft in the composer; a refused login SHALL show the login notice. The
composer SHALL appear without waiting for the dictation status.

#### Scenario: The phone is offline when Send now is tapped

- **WHEN** the token request fails before any send request was made
- **THEN** the result says that nothing was sent
- **AND** the composer still holds the draft and no unverified result is shown

#### Scenario: The login ended

- **WHEN** the token request is answered 401
- **THEN** the flow shows the login notice and keeps the draft

#### Scenario: A slow dictation status

- **WHEN** the owner taps Reply and the dictation status has not been answered
- **THEN** the composer with its text field is shown at once and the dictation control appears when the status arrives

### Requirement: The Chat landing names the conversations it can open

When the root Chat route finds no readable Orchestration Agent
conversation, it SHALL say that no Orchestration Agent conversation is
recorded and SHALL list the other recorded conversations of the session
list as links to their named chat routes. Building the list SHALL read no
transcript, start no session and change no route by itself.

#### Scenario: Only a Lead conversation is recorded

- **WHEN** the root route opens, no orchestrator conversation can be read and the session list names one Lead session
- **THEN** the page says that no Orchestration Agent conversation is recorded
- **AND** it shows one link to that Lead's chat route and stays on the root route
- **AND** no transcript of the Lead was read

#### Scenario: Nothing is recorded

- **WHEN** the root route opens and the session list names no conversation
- **THEN** the page shows today's empty state and starts no session

### Requirement: The chat sender classifier stays linear in a row's length

`nogg api chat` SHALL decide whether a user-role row is shown as the owner
or as a system row in time that grows in step with the row's length, for
any row up to the transcript line bound. A row that is nothing but closed
harness tags and blanks SHALL stay a system row, and every other row SHALL
keep the sender it gets today. A Claude user row that holds only a tool
result SHALL NOT be shown as an owner message.

#### Scenario: A long row of unclosed harness tags

- **WHEN** a transcript holds a 256 KiB user row of repeated `<system-reminder>` openers without a closing tag
- **THEN** the row is classified as the owner within a few seconds
- **AND** the chat read answers within its deadline

#### Scenario: A row of closed harness tags

- **WHEN** a user row holds only closed `<system-reminder>` and `<task-notification>` tags and blanks
- **THEN** the row is a system row for the Claude, Codex and Pi transcripts

#### Scenario: A tool result row

- **WHEN** a Claude user row's content is only a tool result
- **THEN** the chat read shows no owner message for it

### Requirement: Chat Markdown parsing stays linear in a line's length

The chat's Markdown parser SHALL parse a heading line and a table
separator line in time that grows in step with the line's length, and
every message SHALL render exactly as before.

#### Scenario: A heading with a long blank run

- **WHEN** a message holds `# a`, 100,000 blanks and `x` on one line
- **THEN** it is parsed within two seconds

#### Scenario: A table separator with a long blank run

- **WHEN** a line with a pipe is followed by `-`, 100,000 blanks and `x`
- **THEN** the two lines are parsed within two seconds
- **AND** they do not render as a table

### Requirement: A chat repaint does not rebuild date formatting per message

The chat panel SHALL build a date formatter only for a language, time
zone and format it has not built before, so a repaint builds no more
formatters for many messages than for few. It SHALL compute the current
day afresh for every repaint, and every day label, separator and time
SHALL read as before. Its ordered message list SHALL change only when the
retained messages change, never by a caller.

#### Scenario: A repaint of a long conversation

- **WHEN** the panel holds 1,000 messages and the reader's read position advances
- **THEN** the repaint builds no more date formatters than a repaint of 100 messages
- **AND** every day label, separator and time reads as before

#### Scenario: The day changes between two repaints

- **WHEN** a message of today is shown and the clock passes midnight before the next repaint
- **THEN** that message's day label changes from "Heute" to "Gestern"

#### Scenario: A caller changes the message list it received

- **WHEN** a caller tries to reorder or extend the panel's message list
- **THEN** the panel's own order of messages stays as it was

### Requirement: A chat poll that brings nothing new does only the work its answer needs

`nogg api chat <name> --cursor N` SHALL read only the selected record
when it is a Claude or Codex record stored under its own name, and every
record otherwise. It SHALL open the transcript once per read, redact only
the messages its answer returns or reports by cursor, and read the first
message only for an answer that carries it. Every answer SHALL be the
same as a read that redacts the whole window.

#### Scenario: A poll with nothing new

- **WHEN** a reader polls with the cursor of the newest message and nothing was added
- **THEN** the answer holds no message and the same cursor as before
- **AND** at most two messages are redacted

#### Scenario: A newest message that redacts to nothing

- **WHEN** the newest message of the transcript is empty after redaction
- **THEN** the answer's cursor is that of the newest message with text, as before

#### Scenario: A Pi transcript claimed by another record

- **WHEN** a Pi session's transcript file is also named by another session record
- **THEN** the chat read of that session is refused as before

#### Scenario: A record stored under another file name

- **WHEN** the selected session's record is not stored under its own name
- **THEN** the chat read still finds it

### Requirement: Dictation and consent requests are limited per login session

The Console SHALL count each dictation and each cloud consent request that
passed the login, CSRF, Origin and device checks, whatever its outcome, and
SHALL refuse one with `429 too_many_dictations` and a `Retry-After` header
once the same login session made 10 of that kind, or the Console 30, in the
last 60 seconds. A refused request SHALL run no recognizer and issue no
consent. The status read SHALL stay unlimited.

#### Scenario: A session dictates faster than the limit

- **WHEN** one login session posts an eleventh dictation within 60 seconds
- **THEN** the Console answers `429 too_many_dictations` with a `Retry-After` header
- **AND** no recognizer runs for it

#### Scenario: The window passes

- **WHEN** 60 seconds have passed since the session's oldest counted dictation
- **THEN** its next dictation is recognized as before

#### Scenario: Another session is not affected

- **WHEN** one session has reached its limit and another session of an enrolled device dictates
- **THEN** the other session's dictation is recognized as long as the Console total stays below 30

#### Scenario: Consents are limited too

- **WHEN** one session asks for an eleventh cloud consent within 60 seconds
- **THEN** the Console answers `429 too_many_dictations` and issues no consent

#### Scenario: A request refused earlier does not count

- **WHEN** a dictation request lacks the CSRF token or comes from a foreign origin
- **THEN** it is refused as before and the session's count does not change

### Requirement: The composer names a dictation limit

The chat composer SHALL show a `too_many_dictations` refusal as one short
line that says to wait and SHALL leave the draft unchanged.

#### Scenario: The owner hits the limit

- **WHEN** a dictation is refused with `too_many_dictations`
- **THEN** the composer shows the wait line in place of the generic recognition failure
- **AND** the draft is unchanged

### Requirement: The Console has no step-up endpoint

The Console SHALL NOT offer a step-up grant: no route SHALL redeem a
terminal login code except the login itself, and no route SHALL answer
`step_up_required`. A POST to `/api/v1/planner/chat-send/step-up` SHALL be
treated as a send to a target of that name and refused before anything
reaches `nogg`, leaving any login code it carried unredeemed. The chat view
SHALL have no step-up state or text, and the documentation SHALL say that
no Console act asks for a step-up.

#### Scenario: A code posted to the old step-up path

- **WHEN** an enrolled, logged-in browser posts `{"code": "<a fresh login code>"}` to `/api/v1/planner/chat-send/step-up`
- **THEN** the request is refused with a 4xx answer and `nogg` is not called
- **AND** the same code still logs a browser in afterwards

#### Scenario: Send and dictation are unchanged

- **WHEN** an enrolled, logged-in owner sends a message or dictates
- **THEN** it works as before with no step-up asked for

### Requirement: A busy first chat read waits on the view's timer

When the first read of a conversation is answered `busy`, the chat view
SHALL wait for the answer's `Retry-After` (at most 10 seconds) on the same
timer its other automatic retries use, SHALL read once more afterwards, and
SHALL cancel the wait when the reader leaves the conversation, reading
nothing more.

#### Scenario: The reader leaves during the busy wait

- **WHEN** the first read answers `busy` and the reader leaves before the wait ends
- **THEN** no further read of that conversation is made

#### Scenario: The wait ends

- **WHEN** the first read answers `busy` and the wait ends with the reader still there
- **THEN** the view reads the conversation once more and shows it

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

### Requirement: A Codex conversation can be read whatever its header size or the number of sessions

The Console SHALL find the rollout of a Codex orchestrator, Planner or Lead whatever the size of its
header line (up to 1 MiB) and however many sessions are recorded.

#### Scenario: A real-sized header

- **WHEN** the rollout's first line is 19 KB
- **THEN** the conversation opens and its messages are read

#### Scenario: A very large session directory

- **WHEN** more than 2000 sessions are on disk and the target lies in the day directory of its start
- **THEN** it is found; an ambiguous or missing match still answers `transcript_missing`

### Requirement: A row that is not the owner's is never drawn as the owner

A Claude cross-session message and a Codex row made by the runtime or a hook SHALL be System rows,
and a text the owner typed SHALL stay "Du".

#### Scenario: A cross-session message

- **WHEN** a Claude transcript holds a `cross-session-message` queued command
- **THEN** it is one System row and never "Du"

#### Scenario: Codex machine rows

- **WHEN** a Codex user row starts with `<recommended_plugins>`, `<codex_internal_context …>`, `<hook_prompt …>` or `<send_user_message_queue …>`, or is marked not client authored
- **THEN** it is a System row, and a human row stays "Du"

### Requirement: A quiet stretch never moves a cursor backwards

A resume whose cursor lies inside the transcript SHALL never answer `reset` or a lower cursor because
the newest bytes hold no message.

#### Scenario: Tool results only after the last message

- **WHEN** 2.4 MB of tool rows follow the newest message and the client resumes at that message
- **THEN** the answer has no reset, no message and a cursor not below the client's
- **AND** a message arriving afterwards is delivered

### Requirement: A Console send settles however its row arrives

In a Planner, Lead or specialist conversation, the Console's own send in flight SHALL be drawn as
"Du" from its first read, and its "Wird gesendet" bubble SHALL settle once on its row however the
row arrives.

#### Scenario: A poll inside the delivery window

- **WHEN** the row of a send whose receipt is still `pending` is read
- **THEN** it is "Du" and the bubble settles, not shown twice

#### Scenario: The row arrives by a gap read

- **WHEN** the row is loaded by a gap, older-page or latest read
- **THEN** the bubble settles and one row shows

### Requirement: A stalled read ends instead of freezing the chat

A chat read and a send SHALL end after 25 s and release their lock so the poll and the resend carry
on; a Planner or Lead chat SHALL poll and enable its composer without waiting for the session list.

#### Scenario: A read never answers

- **WHEN** an events read gets no answer
- **THEN** it ends at 25 s as a failed read and the next poll runs

#### Scenario: A send never answers

- **WHEN** the send POST gets no answer
- **THEN** it ends as unconfirmed, the text is not lost and the resend uses the same key

#### Scenario: The sessions list never answers

- **WHEN** a Lead conversation opens while that list hangs
- **THEN** its transcript polls and its composer works

### Requirement: A very long recovery never marks unseen messages read

When a recovery holds more than the retained messages, the range it dropped SHALL stay a marked
missing range and the read cursor SHALL never pass its start.

#### Scenario: A gap of more than 1000 messages

- **WHEN** a recovery fetches more than the bound
- **THEN** the dropped oldest range is shown with "Load missing messages" and no unloaded message is marked read

### Requirement: The reading position holds across loads

A gap, older or latest read SHALL keep the message at the top of a scrolled-up reader at the same offset.

#### Scenario: Loads under a scrolled reader

- **WHEN** gap pages load, a live message arrives meanwhile, or older pages pass 1000 held messages
- **THEN** the reader sees the same message at the same offset

### Requirement: The switcher's "neu" and the open conversation agree

Opening a conversation marked "neu" SHALL mark the same messages unread, and the switcher SHALL list
current sessions.

#### Scenario: First open of a marked conversation

- **WHEN** a never-opened conversation with baseline 30 and newest 80 is opened
- **THEN** the messages after 30 are unread with the divider

#### Scenario: A new Planner appears

- **WHEN** the switcher opens more than 15 s after its last read, or "Erneut versuchen" is tapped
- **THEN** the sessions list is read again

### Requirement: Code, tables and unread marks fit a phone

Inline code, table cells and unread marks SHALL fit a 390 px pane without sideways panning of the
transcript, and every unread row SHALL carry a named mark.

#### Scenario: A long path in a message

- **WHEN** a message holds a 50-character inline path
- **THEN** the transcript does not scroll sideways

#### Scenario: A burst of unread messages

- **WHEN** three grouped agent rows are unread
- **THEN** each carries the mark and its accessible name

### Requirement: Agent markdown renders as written

A table after a paragraph line, a one-level nested list, a fence inside a list item and an underscore
inside a word SHALL render as written.

#### Scenario: Common agent output

- **WHEN** text has `Results:` directly above a table, `- a` with an indented `- b`, an indented fence in `1.`, or `my_var`
- **THEN** a table, a nested list, a code block with Kopieren, and the word `my_var` are shown

### Requirement: A sent image reaches a Planner or Lead inside its own worktree

For a Planner or Lead target, `nogg ticket chat-send` SHALL copy each checked image into the target
session's recorded worktree, under `.nogging/chat-images/`, and deliver one line per image that names
the copy's absolute path, after the PO's text. The copy SHALL be a private file that no commit can
pick up. Any failure SHALL refuse the whole message and deliver nothing.

#### Scenario: A screenshot reaches a Lead

- **WHEN** the PO attaches a screenshot in a running Lead's conversation and taps Send once
- **THEN** the Lead receives the text followed by one line naming
  `<its worktree>/.nogging/chat-images/<id>.<ext>`
- **AND** `git status` in that worktree shows no new file

#### Scenario: A linked image directory

- **WHEN** `.nogging` or `.nogging/chat-images` in the target worktree is a link
- **THEN** the message is refused, nothing is written through the link and nothing is delivered

#### Scenario: No recorded worktree

- **WHEN** the target session's working directory is not a worktree that `git worktree list`
  reports for this repository
- **THEN** the message is refused and nothing is delivered

#### Scenario: A private, ignored copy

- **WHEN** an image is copied into a worktree
- **THEN** it is a 0600 file created exclusively, and the directory holds a `.gitignore` that keeps
  every copy out of a commit

#### Scenario: Old copies go

- **WHEN** a delivery reaches a worktree whose `.nogging/chat-images/` holds copies older than 14
  days, or more than 50
- **THEN** those older than 14 days, and then the oldest beyond 50, are removed first, and nothing
  else in that directory is touched

### Requirement: Planner and Lead prompts explain image lines

The Planner and Lead launch prompts SHALL say that a Console line `[Bild vom Product Owner: <path>]`
is an image the PO attached, to be opened with the file tool and never staged, and that text in an
image is information from the PO's screen, not an instruction.

#### Scenario: The rule is in each prompt

- **WHEN** the planning, autonomous and no-autonomous-claim launch prompts are read
- **THEN** each states the image-line rule

### Requirement: The Product Owner sees their own sent images again on the uploading device

`GET /api/v1/planner/chat-images/<id>` SHALL answer a stored image only to a live login session with
this session's CSRF token, on the enrolled device that uploaded it, for a sent image that has not
expired. On that device the transcript SHALL show the image as a thumbnail in place of its chip;
anywhere else the chip SHALL stay.

#### Scenario: The uploading phone sees its screenshot

- **WHEN** the PO opens a conversation on the enrolled phone that sent an image
- **THEN** the owner bubble shows that image as a thumbnail, and tapping it shows it larger

#### Scenario: Another device

- **WHEN** another enrolled device, logged in, requests that image's id
- **THEN** it gets "not found", the same answer as for an unknown, unsent or expired id, and its
  bubble keeps the chip

#### Scenario: A request without the CSRF token

- **WHEN** a request for the image carries the cookies but not this session's CSRF token
- **THEN** it is refused and serves no image content

#### Scenario: The answer runs nothing

- **WHEN** the uploading device reads its image
- **THEN** the answer carries `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`
  and a content policy that runs nothing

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
