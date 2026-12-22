# console-mobile-experience Specification

## Purpose
TBD - created by archiving change console-mobile-chat-first. Update Purpose after archive.

## Requirements

### Requirement: Phone navigation puts owner work first

On phone widths, the Console SHALL show Chat, Wartet auf dich, Arbeit, and Mehr
in that order. Chat is the root route; each route SHALL mark its parent
destination current. Arbeit opens Features and owns session and work detail
routes. Mehr contains Planner, Design, Settings, Devices and secondary views.
Device management is not shown on the Planner draft page. Existing server
routes and authentication SHALL remain unchanged.

#### Scenario: A phone owner follows the primary destinations

- **WHEN** an owner selects Chat, Wartet auf dich, Arbeit, or Mehr
- **THEN** the matching Console destination opens
- **AND** the selected destination is marked current for the route
- **AND** the page keeps all interactive targets at least 44 px high

#### Scenario: An owner opens a detail route

- **WHEN** an owner opens a chat, session, ticket, Planner draft or device page
- **THEN** Chat, Arbeit, or Mehr is marked current according to the route's parent destination
- **AND** existing deep links continue to open the same content

#### Scenario: Device management is opened from More

- **WHEN** an enrolled owner opens Devices from More
- **THEN** the existing device list, pairing and revocation behavior is shown
- **AND** its existing authentication and owner checks remain unchanged
- **AND** the Planner draft page contains no device-management panel

#### Scenario: A phone owner opens Chat or the waiting list

- **WHEN** an owner opens Chat or Wartet auf dich at 360 × 800 CSS pixels
- **THEN** the compact header leaves conversation content or the first waiting
  row visible above the fold
- **AND** helper explanations stay collapsed until requested
- **AND** the theme control is reachable from Mehr

### Requirement: Phone pages prioritize useful content

At 360 × 800 CSS pixels, primary phone pages SHALL use a compact header and
keep useful content above the fold. Secondary helper copy SHALL be collapsible
and the theme control SHALL be reachable from Mehr. Interactive targets SHALL
remain at least 44 px high.

#### Scenario: An owner opens the phone shell

- **WHEN** an owner opens Chat, Wartet auf dich, or session details at 360 ×
  800 CSS pixels
- **THEN** conversation content, the first waiting row, or session status is
  visible without first scrolling past a tall header or helper block
- **AND** collapsing helper copy does not hide a required action or status
- **AND** each control remains at least 44 px high

### Requirement: The waiting list shows only current Product Owner actions

Wartet auf dich SHALL show only current owner decisions, pull requests needing
review, and unresolved failures. It SHALL omit internal launch steps, resolved
work, and stale or superseded stopped-session signals. It SHALL collapse
repeated records to one row per Bead, use short role or purpose labels, and
keep dismissed rows hidden locally until the source record changes. Its count
SHALL equal visible rows; dismissal SHALL not write to a server or source.

#### Scenario: Repeated, stale and internal records are read

- **WHEN** the existing attention read contains repeated Beads, old stopped
  session signals, resolved items and internal restart steps
- **THEN** the waiting list shows one concise row per Bead only for current
  decisions, reviewable pull requests, or unresolved failures
- **AND** it shows no “restart needed in worktree” item or full session ID
- **AND** the count matches the rows shown
- **AND** the source records and signal production remain unchanged

#### Scenario: An owner dismisses a waiting row

- **WHEN** an owner dismisses a row and the page refreshes
- **THEN** that source record remains hidden in this browser until its source
  revision changes
- **AND** the waiting count updates without sending a write request

### Requirement: Session details omit an unavailable intervention panel

The session page SHALL omit its intervention panel when no supported action is
available. When an existing authorized action is available, the Console SHALL
retain the same owner verification, authentication, grant, audit, confirmation
and refusal behavior. It SHALL use a short session label on phone widths,
compact the header, and keep secondary explanatory copy collapsible so the
primary status and content fit above the fold at 360 × 800 CSS pixels.

#### Scenario: No session action is available

- **WHEN** the Console cannot offer an authorized session action
- **THEN** the intervention panel is absent
- **AND** no new route or control can send, steer, wake, stop or launch a
  session

#### Scenario: An existing authorized session action is available

- **WHEN** the Console can offer an existing action under its current grant
- **THEN** its current confirmation, audit and refusal behavior is unchanged
- **AND** it does not gain any new action or authority

#### Scenario: A phone owner opens session details

- **WHEN** session details open at 360 × 800 CSS pixels
- **THEN** the heading uses a short purpose label instead of the full session
  identifier
- **AND** status and useful content are reachable without scrolling past a
  tall header or uncollapsed explanation

### Requirement: Console interface text comes from one German-first message table

Every Console-owned label, heading, status, helper, empty state, error and
accessible name SHALL use one shared message table. German SHALL be the default
catalog and missing German entries SHALL fall back to their English value.
Runtime, Bead, transcript and other source-provided content SHALL remain data
and SHALL NOT be translated as interface copy.

#### Scenario: A German-speaking owner opens a primary Console route

- **WHEN** Chat, Wartet auf dich, Arbeit, or a detail route is rendered
- **THEN** its Console-owned labels and status wording come from the German
  message table
- **AND** source-provided conversation and work text remain unchanged

#### Scenario: A message is not yet translated

- **WHEN** the German table has no entry for a message key
- **THEN** the Console displays that key's English fallback
- **AND** it does not display a raw key or an empty label

#### Scenario: The owner reads session status wording

- **WHEN** a session is blocked or display updates are paused
- **THEN** the Console uses short plain German wording
- **AND** it uses “Blockiert” instead of a technical signal phrase
- **AND** pausing explains that only this page stops reading

### Requirement: A chosen option in a sheet or toggle looks chosen

Every Console sheet, picker and toggle that marks one option as the current or chosen one SHALL show
it with a fill and a border, not only a bold weight or a tint close to its surface, so a phone reader
can tell which option is chosen.

#### Scenario: The conversation switcher

- **WHEN** the switcher sheet opens on a phone
- **THEN** the current conversation's entry is visibly filled and bordered

#### Scenario: The map and list toggle

- **WHEN** the phone graph view shows the map
- **THEN** the map button is visibly filled and the list button is not

### Requirement: One "+" opens one new-chat sheet with one Senden

A "+" control SHALL sit in the shell header and in the chat header and open one sheet titled "Neuer
Chat": the text field focused, dictation where offered, one chip that names the default target and
expands in place to the agent and tier choices, and one Senden. The sheet SHALL require no choice before
Senden, have no outcome list and no Weiter, and add no wake, loop or dispatch control.

#### Scenario: The "+" in a full-screen conversation

- **WHEN** a phone shows a conversation full screen
- **THEN** the chat header offers the "+" and it opens the same sheet

#### Scenario: Nothing acts before Senden

- **WHEN** the owner types a text, or opens the target chip and changes the agent, without tapping Senden
- **THEN** no request is made

#### Scenario: Typing and one tap

- **WHEN** the owner opens the sheet, types a text and taps Senden once
- **THEN** exactly one start request is made, with no further dialog or choice in between

### Requirement: Senden starts one Planner session and writes nothing else

Senden SHALL post one audited `session.start` whose text is the first message of one Planner session,
never started with `--full-access`. The tap SHALL be the owner's confirmation: the request SHALL carry
`confirmed: true`, the form token and one idempotency key that stays the same while agent, tier and text
are unchanged, with no browser confirmation. The sheet SHALL create no draft, post no `ticket.create`
and prefill no composer.

#### Scenario: A double tap starts one chat

- **WHEN** the owner taps Senden twice quickly
- **THEN** both posts carry the same idempotency key and one session starts

#### Scenario: The cap is reached

- **WHEN** two Console-started sessions are live and `console.max_chat_sessions` is 2
- **THEN** the start is refused with a reason, the text stays and nothing is launched

#### Scenario: A device that is not enrolled

- **WHEN** the sheet is opened on a device that is not enrolled
- **THEN** Senden is disabled and a link to Geräte says why

### Requirement: The default target is the host's first ready planning runtime

The default agent SHALL be the first entry of the host's planning routing whose runtime the capabilities
read shows ready, and the default tier SHALL be standard when that entry allows it, otherwise the
entry's first listed tier. The sheet SHALL offer an agent only when its capabilities read has no error
and the routing lists it for the planning role at the chosen tier, and the route SHALL refuse any other
agent before it issues a grant.

#### Scenario: The default target

- **WHEN** the routing lists Codex then Claude for planning, both are ready, and the owner opens the sheet
- **THEN** the chip names Codex and Standard and the owner can send without opening it

#### Scenario: The tier the first entry does not allow

- **WHEN** the first ready routed entry lists only the complex tier
- **THEN** the default tier is complex

#### Scenario: A runtime the host does not list for planning

- **WHEN** the routing file lists only Claude for the planning role and the capabilities read shows
  Codex and Pi ready
- **THEN** the sheet offers Claude only
- **AND** a hand-posted `session.start` for Codex is refused with `agent_not_listed` and no grant is
  issued

#### Scenario: No planning routing at all

- **WHEN** the routing file is absent, invalid or lists no planning entry, or no listed runtime is ready
- **THEN** the sheet has no default, Senden is disabled, and it says that no runtime is released for
  planning on the host

### Requirement: A new chat's start is reported in the owner's words

The sheet SHALL close when Senden is tapped and the start SHALL continue without it. Every refusal SHALL
be shown, in the starting conversation, as a German sentence chosen by the refusal's code, never the
server's own text, with a generic sentence for an unknown code. A start whose first message was not
delivered SHALL say so, link the new conversation and keep the text, and nothing SHALL be sent again.

#### Scenario: A refusal

- **WHEN** the start is refused with the code `agent_not_ready` or `cap_reached`
- **THEN** the starting conversation shows the German sentence for that code and no server text
- **AND** the text is back in its field with Senden

#### Scenario: The first message was not delivered

- **WHEN** the session started and the result says its first message failed
- **THEN** the conversation says that the session runs and the text was not delivered
- **AND** it keeps the text, and nothing is sent again

### Requirement: A ticket can still be made from the new-chat text

The "+" sheet SHALL offer one quiet link, "Stattdessen als Ticket", that opens the Board's New ticket
form with the text as title and description. The link SHALL post nothing itself.

#### Scenario: Handing the text to a ticket

- **WHEN** the owner types a text and taps "Stattdessen als Ticket"
- **THEN** the Board's New ticket form opens with the title and description filled in and no request
  was made

### Requirement: The Planer page's New chat is not called "Neuer Chat"

The private planner draft list's create button SHALL carry a name that differs from the "+" sheet's
"Neuer Chat", so that the two never share a label.

#### Scenario: Two places that start something

- **WHEN** the owner views the Planer page
- **THEN** its create button does not read "Neuer Chat"

### Requirement: Answering a worker question is one tap or one send

On the Wartet question card, an option SHALL be a button labelled with the exact text it sends, and one
tap SHALL send it. The free-text field SHALL be shown without a reveal step and send with one Senden. No
native confirmation SHALL be asked. The request SHALL still carry the observation and instance that make
a stale answer refuse, and one idempotency key per answer.

#### Scenario: Choosing an option

- **WHEN** the owner taps an option on a current question card
- **THEN** one answer with that exact text is sent and no dialog opens

#### Scenario: A stale answer

- **WHEN** the question was already answered elsewhere
- **THEN** the server refuses and the card says so in the existing words

### Requirement: A Wartet row defers with one control

A Wartet row SHALL offer one "Später" that defers it for one day, and "Erledigt für mich". The row title
SHALL open its details. The row SHALL carry no duration select and no separate Details control.

#### Scenario: Deferring

- **WHEN** the owner taps Später
- **THEN** the row is deferred for one day without a further choice and returns when due or when its
  source revision changes

### Requirement: Giving a review back takes one step after the note

On the review card, "Zurückgeben" SHALL show its note field inline with one button; the note SHALL stay
required and no native confirmation SHALL follow. Accepting SHALL keep its one confirmation, which says
that it signs nothing.

#### Scenario: Returning a result

- **WHEN** the owner writes a note and taps the button
- **THEN** one `ticket.reject` is posted with the note and no dialog opens

#### Scenario: Accepting

- **WHEN** the owner taps Annehmen
- **THEN** the existing confirmation is still asked before `ticket.accept` is posted

### Requirement: Dropping a Board card is one deliberate step

Drop on a Board card SHALL be one inline step: a required reason field and one button. No prompt and no
native confirmation SHALL be asked, and the reason SHALL still be written with the move to closed.

#### Scenario: Dropping with a reason

- **WHEN** the owner writes a reason and taps the button
- **THEN** one `ticket.move` to closed with the reason is posted and no dialog opens

#### Scenario: No reason

- **WHEN** the reason field is empty
- **THEN** the button is disabled and nothing is posted

### Requirement: Rejecting a ticket asks no destination

The ticket's reject form SHALL hold the note and one button and SHALL offer no destination choice. After
the reject, the page SHALL offer "Zurück an den Planer" and "Zurück an die Leads", each with its own
confirmation, because each starts agents.

#### Scenario: A rejected ticket

- **WHEN** the owner rejects a ticket with a note
- **THEN** the reject is posted first and the next-step buttons offer the two send-backs

### Requirement: Mehr is one flat list

The Mehr page SHALL list its destinations in one flat list without a group title for a group of one
link, SHALL show the five-step guide behind a "Hilfe" row rather than always, and SHALL show the theme
switch as a visible row. Every destination Mehr links today SHALL stay linked.

#### Scenario: Opening Mehr

- **WHEN** the owner opens Mehr
- **THEN** every earlier destination is one tap away, the guide is not open, and the theme row is visible

### Requirement: A live page has no manual Refresh

Agenten, Sitzung and Einstellungen SHALL show no Refresh button beside a live or polled read. A failed
read SHALL keep its retry control. Pause on the session page SHALL stay.

#### Scenario: A failed read

- **WHEN** the agents read fails
- **THEN** the page says so and offers "Erneut versuchen"

### Requirement: A waiting-list dismissal never hides what the host did not store

For an enrolled owner, a row the owner dismisses or defers SHALL stay
hidden only while the host holds that entry. When the save fails and no
later read of the owner's entries succeeds, the list SHALL show the entries
it showed before the click and SHALL say that the change could not be
saved.

#### Scenario: The save and the read-back fail

- **WHEN** an enrolled owner dismisses a row, the save answers 500 and the following read of the owner's entries answers 503
- **THEN** the row is shown again with the warning that the change could not be saved
- **AND** the count includes the row

#### Scenario: The save fails and the read-back succeeds

- **WHEN** a save answers 500 and the following read of the owner's entries answers 200
- **THEN** the list shows the host's entries

### Requirement: The host bounds a waiting record's return times

The host SHALL refuse a return time that is not after the time of the
request or is more than seven days after it, with the existing
`400 bad_request` refusal and nothing stored. When the owner's record
passes its bound of 500 entries or 64 KiB, the host SHALL drop deferrals
whose time has passed before it drops the oldest other entries. A single
entry beyond its own key, revision or size bound SHALL be refused as today.

#### Scenario: A deferral far in the future or in the past

- **WHEN** a dismissal request names a return time eight days ahead, or one minute ago
- **THEN** it is refused with `400 bad_request` and the owner's record is unchanged

#### Scenario: A full record

- **WHEN** an owner's record holds 500 entries, some of them deferrals whose time has passed, and a new dismissal arrives
- **THEN** the expired deferrals are dropped first and the live dismissals stay

### Requirement: A notification tap always reaches the waiting list

A notification tap SHALL open the waiting list also when the open Console
window is not controlled by the service worker, by focusing that window or
else opening a new one at the waiting list.

#### Scenario: A notification is tapped beside an uncontrolled window

- **WHEN** the Console is open in a window the service worker does not control and the owner taps a notification
- **THEN** the Console's waiting list is shown in a focused window

### Requirement: A live ticket page and the Board stay current

When a live update changes a ticket page's live state, the page SHALL
redraw the "Nächster Schritt" card together with the release section, so
the card's summary and primary control follow the live state; while an
action runs, the redrawn controls SHALL stay disabled until it ends. The
Board SHALL apply an answer of its roadmap, sessions or delivery reads only
when that read was started after the one whose answer it shows.

#### Scenario: The step changes while the page is open

- **WHEN** a ticket page shows "ready to release" and a live update reports the work as running
- **THEN** the card shows the running step and offers no enabled release control

#### Scenario: A live update during an action

- **WHEN** a live update arrives while the owner's release action runs
- **THEN** the card's and the release section's controls stay disabled until the action ends

#### Scenario: Board answers out of order

- **WHEN** two Board polls start their extra reads and the older reads answer after the newer ones
- **THEN** the Board keeps showing the newer answers

### Requirement: A full waiting record keeps dismissals of rows that still wait

When an owner's waiting record passes its bound of 500 entries or 64 KiB,
the host SHALL drop expired deferrals first, then entries whose key is no
row of the waiting list built from the reads the Console already holds,
then the oldest entries. A dismissal SHALL start no read; without a held
attention answer the host SHALL drop the oldest entries after the expired
deferrals.

#### Scenario: Junk keys in a full record

- **WHEN** an owner's full record holds dismissals of 300 rows that still wait and 200 keys that name no row, and a new dismissal arrives
- **THEN** every dismissal of a row that still waits stays in the record

#### Scenario: No held attention answer

- **WHEN** the record is full and the Console holds no attention answer
- **THEN** the expired deferrals and then the oldest entries leave, as before, and no read is started

### Requirement: A waiting return time names its zone

A return time SHALL be an ISO 8601 date and time with `Z` or a numeric
offset; any other value SHALL be refused with `400 bad_request` and
nothing stored.

#### Scenario: A return time with a zone

- **WHEN** a dismissal names the return time `2026-12-20T11:00:00+01:00` within the seven-day bound
- **THEN** it is stored as the same instant in UTC

#### Scenario: A return time without a zone

- **WHEN** a dismissal names the return time `2026-12-20T10:00` or `2026-12-20`
- **THEN** it is refused with `400 bad_request` and the owner's record is unchanged

### Requirement: A live update keeps the ticket's release disclosure

When a live update redraws a ticket page's release section, the section
SHALL stay inside its disclosure with the same summary, id and in-page
link target, and SHALL stay open or closed as the owner left it; only its
content SHALL follow the live state.

#### Scenario: A collapsed release section on the phone

- **WHEN** the release section is collapsed and a live update changes the live state
- **THEN** the section stays collapsed under its summary
- **AND** opening it shows the content for the new live state

#### Scenario: An open release section

- **WHEN** the owner opened the release section and a live update arrives
- **THEN** the section stays open and the in-page link still leads to it

### Requirement: A dismissal within the bound builds no waiting rows

A waiting dismissal that leaves the owner's record within its bound of 500
entries and 64 KiB SHALL NOT build the waiting rows from the Console's
held answers; a dismissal that passes the bound SHALL keep the eviction
order it has today.

#### Scenario: A record with room

- **WHEN** an owner with 10 stored entries dismisses a row
- **THEN** the entry is stored and no held answer is read to build rows

#### Scenario: A full record

- **WHEN** an owner's record holds 500 entries and a new dismissal arrives
- **THEN** dismissals of rows that still wait are kept before junk keys, as today

### Requirement: The offline shell holds only what the running build's page loads

When the Console's static files carry a build id, the service worker's
install list SHALL name `/`, the static files that are not scripts or
styles, and each script and style only under that build's prefix; it SHALL
NOT name a script or style under its plain path. Without a build id the list
SHALL stay as before. The list SHALL still name no path under `/api/`, no
login path and not the worker itself.

#### Scenario: A stamped build

- **WHEN** the Console starts with its files stamped with a build id
- **THEN** the worker's list names every script and style the stamped page references, under the build prefix
- **AND** names no script or style under its plain path

#### Scenario: Offline after an update

- **WHEN** the phone has installed the new worker and then loses the connection
- **THEN** the app opens its stamped shell from the cache and shows that the Console cannot be reached, as before
