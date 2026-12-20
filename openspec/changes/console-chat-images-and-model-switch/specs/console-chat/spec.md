## ADDED Requirements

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
