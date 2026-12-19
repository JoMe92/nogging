## MODIFIED Requirements

### Requirement: Phone navigation puts owner work first

This requirement supersedes the version in the open change `console-chat-first-stage-1`, which gave
Arbeit the segment row Aufgaben, Ideen and Agenten; the Ideen list becomes the Idee stage of
Aufgaben. On phone widths, the Console SHALL show exactly four destinations in this order: Chat,
Wartet, Arbeit and Mehr. From 768 px the drawer and the rail SHALL show the same four destinations,
with Wartet named "Wartet auf dich". Chat is the root route.

Each route SHALL mark its parent destination current:

- **Chat:** every chat route.
- **Wartet:** the waiting list and the old Inbox and Reviews addresses.
- **Arbeit:** the Board (Aufgaben), tickets, plans, changes, the Ideen list, Planner drafts, the new-idea form, the Agents page and session routes.
- **Mehr:** the Mehr page and every page it lists, including Queue, Roadmap, Automation, Graph, Settings and Devices.

Arbeit SHALL show one segment row with two entries, Aufgaben and Agenten. The Board, tickets,
plans, changes, the Ideen list, Planner drafts and the new-idea form SHALL mark Aufgaben current; the
Agents page and session routes SHALL mark Agenten current. No navigation list SHALL repeat a
destination of the bottom bar, and Mehr SHALL open the Mehr page. The Design reference page SHALL
appear in no navigation and SHALL still open at its address. Inbox and Reviews SHALL NOT be separate
destinations; their addresses open the waiting list. Device management is not shown on the Planner
draft page. Existing server routes and authentication SHALL remain unchanged. Every address that
worked before SHALL still open the same content, directly or through a redirect.

#### Scenario: A phone owner follows the primary destinations

- **WHEN** an owner selects Chat, Wartet, Arbeit or Mehr
- **THEN** the matching Console destination opens
- **AND** the selected destination is marked current for the route
- **AND** the bar has exactly four entries, every interactive target is at least 44 px high, and
  there is no horizontal scroll at 320 px

#### Scenario: An owner opens a detail route

- **WHEN** an owner opens a chat, session, ticket, Planner draft, new-idea or device page
- **THEN** Chat, Arbeit or Mehr is marked current according to the route's parent destination
- **AND** existing deep links continue to open the same content

#### Scenario: An owner moves between Aufgaben and Agenten

- **WHEN** an owner opens Arbeit and selects Agenten, then Aufgaben, in the segment row
- **THEN** the Agents page and then the stage list open with Arbeit still marked current
- **AND** the segment row has exactly two entries

#### Scenario: The Ideen list keeps its address

- **WHEN** an owner opens `#/planner`, `#/planner?archived=1` or a Planner draft
- **THEN** the same list or draft opens as before
- **AND** Arbeit and its Aufgaben segment are marked current

#### Scenario: Every old address still resolves

- **WHEN** an owner opens any address the Console served before this change, including `#/`,
  `#/chat`, `#/overview`, `#/agents`, `#/planner`, `#/board?status=<status>`, `#/queue`,
  `#/roadmap`, `#/automation`, `#/graph`, `#/design`, `#/devices`, `#/dashboard` and the Cockpit
  sub-pages
- **THEN** it opens the same content or redirects to the page that now holds it
- **AND** `#/` and `#/chat` open the orchestrator conversation with its composer

#### Scenario: The drawer does not repeat the bar

- **WHEN** an owner at 800 px opens the navigation drawer
- **THEN** it lists Chat, Wartet auf dich, Arbeit and Mehr once each, and no Design entry

#### Scenario: An old Inbox or Reviews address is opened

- **WHEN** an owner opens `#/inbox`, `#/inbox/<kind>/<ref>` or `#/reviews`
- **THEN** the waiting list opens with the matching row expanded when it still exists
- **AND** Wartet is marked current

#### Scenario: Device management is opened from More

- **WHEN** an enrolled owner opens Geräte from Mehr
- **THEN** the existing device list, pairing and revocation behavior is shown
- **AND** its existing authentication and owner checks remain unchanged
- **AND** the Planner draft page contains no device-management panel

#### Scenario: A phone owner opens Chat or the waiting list

- **WHEN** an owner opens Chat or Wartet at 360 × 800 CSS pixels
- **THEN** the compact header leaves conversation content or the first waiting
  row visible above the fold
- **AND** helper explanations stay collapsed until requested
- **AND** the theme control is reachable from Mehr

## ADDED Requirements

### Requirement: Work stages are derived on the client by one pure rule

The Console SHALL derive the work stage of every ticket, execution task and private draft from data
it already reads, by one pure rule that reads nothing itself. The stages SHALL be Idee, Geplant,
Läuft, Prüfen and Fertig, in this order. The rule SHALL also give every session one of four state
words: arbeitet, braucht dich, Fehler and fertig. An unknown or malformed value SHALL fall into a
defined stage or state word and SHALL never throw. The rule SHALL add no server read and no write.

#### Scenario: A ticket's stage

- **WHEN** a human ticket is at `plan-review`
- **THEN** its stage is Geplant
- **AND** a ticket at `in-work` is Läuft, at `review` or `rejected` is Prüfen, and a closed ticket is
  Fertig

#### Scenario: A private draft

- **WHEN** an enrolled owner has a draft that is not archived
- **THEN** it is in the stage Idee

#### Scenario: A session's state word

- **WHEN** a session's status is `needs_input` or `blocked`
- **THEN** its state word is "braucht dich"
- **AND** a `working` session is "arbeitet", a `failed` one is "Fehler", and an ended session that
  signalled done is "fertig"

#### Scenario: An unknown value

- **WHEN** a ticket carries a stage the rule does not know
- **THEN** it gets the stage Idee and no error is raised

### Requirement: Arbeit › Aufgaben lists work by stage

Arbeit › Aufgaben (`#/board`) SHALL list tickets and the owner's private drafts grouped by the stages
Idee, Geplant, Läuft, Prüfen and Fertig, where Fertig shows only work closed in the last seven days.
Rows that wait on the owner (those of the Wartet list) SHALL be pinned above the stages under
"Braucht dich". Every row SHALL appear in exactly one group. A device that is not enrolled SHALL see
the tickets and a link to enrol, and no drafts.

#### Scenario: The groups add up

- **WHEN** the stage list shows its groups for a fixture of tickets and drafts
- **THEN** the number of rows equals the sum of the pinned group and the five stages

#### Scenario: A ticket that waits on the owner

- **WHEN** a ticket's result waits for review
- **THEN** its row is in "Braucht dich" and not under Prüfen

### Requirement: Aufgaben filters behind one chip and shows columns only on wide screens

The existing Board filters SHALL sit behind one "Filter" chip that shows the number of active
filters. `#/board?status=<status>` and `#/board?kind=<kind>` SHALL set that filter. Status columns
SHALL appear only from 1024 px; narrower screens SHALL show the stage list.

#### Scenario: An old filtered address

- **WHEN** an owner opens `#/board?status=deferred`
- **THEN** the stage list opens with that status filter set and the Filter chip shows one active filter

#### Scenario: A phone shows one list

- **WHEN** the stage list is shown at 360 px
- **THEN** no status columns are drawn and there is no horizontal scroll

### Requirement: Aufgaben keeps its ticket controls byte for byte

A ticket's reorder, priority, later, drop and reopen controls SHALL sit under the row's ⋯ menu and
SHALL send byte-identical requests with the same confirmations as before. No control SHALL be added.

#### Scenario: Reordering stays byte for byte

- **WHEN** an owner moves a ticket to the top from its ⋯ menu
- **THEN** the request's method, path, body bytes and confirmation equal those of the former card
  control

### Requirement: Arbeit › Agenten lists agents without controls

Arbeit › Agenten (`#/agents`, also `#/overview`) SHALL show one row per session with its role, its
title (ticket, planning id or name), its state word, its last event and that event's age. A row SHALL
link to the session's conversation when it has one, and to its session page. The page SHALL offer no
start, wake, stop, nudge or other control that changes a session. The capabilities overview SHALL move
to Mehr › Einstellungen › Fähigkeiten (`#/settings/capabilities`).

#### Scenario: Fixture sessions

- **WHEN** the page shows a working Lead, a Planner that needs input, a failed Lead and an ended Lead
- **THEN** their state words are arbeitet, braucht dich, Fehler and fertig

#### Scenario: No control

- **WHEN** the Agenten page is rendered for any fixture
- **THEN** it contains no button or form that posts to a session or action route

#### Scenario: The capabilities moved

- **WHEN** an owner opens `#/settings/capabilities`
- **THEN** the former capabilities overview is shown unchanged and Mehr is marked current

### Requirement: The Console widens at 1024 and 1440 px

From 1024 px the conversation SHALL keep its reading width and gain a right panel that lists the
Wartet rows and the agent rows as links. The panel SHALL hold no action. Arbeit › Aufgaben SHALL show
status columns, and the changes reader SHALL show its file list beside the diff. From 1440 px the
ticket page SHALL show its Plan segment beside Überblick. Below 1024 px none of this SHALL change the
layout. Motion added by this change SHALL be off under `prefers-reduced-motion`.

#### Scenario: A desktop conversation

- **WHEN** an owner opens `#/chat` at 1280 px
- **THEN** the right panel lists the Wartet rows and the agent rows
- **AND** the panel contains no button that posts

#### Scenario: A phone conversation

- **WHEN** an owner opens `#/chat` at 360 px
- **THEN** no right panel is drawn and the composer stays at the bottom edge

#### Scenario: A wide ticket

- **WHEN** an owner opens a ticket at 1440 px
- **THEN** Überblick and Plan are shown side by side
