## MODIFIED Requirements

### Requirement: Phone navigation puts owner work first

On phone widths, the Console SHALL show Chat, Wartet auf dich, Arbeit, Ideen and Mehr in that
order. Chat is the root route; each route SHALL mark its parent destination current. Arbeit opens
Features and owns session and work detail routes. Ideen opens the Planner, named "Ideen" at every
width, and owns the Planner list, draft and new-idea routes. Mehr contains Settings, Devices,
Design and the secondary views. Inbox and Reviews SHALL NOT be separate
destinations; their addresses open the waiting list. Device management is not shown on the
Planner draft page. Existing server routes and authentication SHALL remain unchanged, and every
address that worked before SHALL still open the same content.

#### Scenario: A phone owner follows the primary destinations

- **WHEN** an owner selects Chat, Wartet auf dich, Arbeit, Ideen or Mehr
- **THEN** the matching Console destination opens
- **AND** the selected destination is marked current for the route
- **AND** the page keeps all interactive targets at least 44 px high and has no horizontal scroll
  at 320 px

#### Scenario: An owner opens a detail route

- **WHEN** an owner opens a chat, session, ticket, Planner draft, new-idea or device page
- **THEN** Chat, Arbeit, Ideen or Mehr is marked current according to the route's parent
  destination
- **AND** existing deep links continue to open the same content

#### Scenario: An old Inbox or Reviews address is opened

- **WHEN** an owner opens `#/inbox`, `#/inbox/<kind>/<ref>` or `#/reviews`
- **THEN** the waiting list opens with the matching row expanded when it still exists
- **AND** Wartet auf dich is marked current

#### Scenario: Device management is opened from More

- **WHEN** an enrolled owner opens Devices from Mehr
- **THEN** the existing device list, pairing and revocation behavior is shown
- **AND** its existing authentication and owner checks remain unchanged
- **AND** the Planner draft page contains no device-management panel

#### Scenario: A phone owner opens Chat or the waiting list

- **WHEN** an owner opens Chat or Wartet auf dich at 360 × 800 CSS pixels
- **THEN** the compact header leaves conversation content or the first waiting
  row visible above the fold
- **AND** helper explanations stay collapsed until requested
- **AND** the theme control is reachable from Mehr

### Requirement: The waiting list shows only current Product Owner actions

Wartet auf dich SHALL be the one list of what needs the Product Owner. It SHALL show current owner
decisions, results waiting for review, and unresolved failures, built from the existing attention
and delivery reads and the review-stage tickets. It SHALL omit internal launch steps, resolved
work, and stale or superseded stopped-session signals, collapse repeated records to one row per
Bead or ticket, and use short role or purpose labels. A row SHALL open its detail in place: the
report's age, source, impact, recommendation and one safe next step, the existing worker-answer
and Pi search approval panels, or the review evidence. Its count SHALL equal visible rows.

For an enrolled owner, a dismissal or deferral SHALL be stored in that owner's private Console
state and apply on every paired device; on a device that is not enrolled it SHALL stay in that
browser, and the list SHALL say so. A dismissed row SHALL return when its source revision changes,
and a deferred row when its time is reached. A dismissal or deferral SHALL NOT write to a Bead,
acknowledge a discovery, answer a question or change any attention, signal, dispatch, loop or
session-wake producer.

Security note: the dismissal routes sit below the owner routes and take their checks unchanged
(login, matching `Origin`, JSON body, CSRF token, the owner cookie as the only source of the owner,
refusal of a missing or ambiguous owner, the private store's version, mode and link checks). A
stored record holds row keys, revisions and return times only, never a title or text, and is
bounded to 500 entries and 64 KiB per owner.

#### Scenario: Repeated, stale and internal records are read

- **WHEN** the existing attention read contains repeated Beads, old stopped
  session signals, resolved items and internal restart steps
- **THEN** the waiting list shows one concise row per Bead only for current
  decisions, results to review, or unresolved failures
- **AND** it shows no “restart needed in worktree” item or full session ID
- **AND** the count matches the rows shown
- **AND** the source records and signal production remain unchanged

#### Scenario: A result waits for review and a worker asks a question

- **WHEN** a ticket is at stage review and a Lead of another Bead waits for an answer
- **THEN** both appear as rows of the one list
- **AND** opening the review row shows its evidence and a link to the ticket's actions
- **AND** opening the question row shows the existing answer panel with its unchanged checks

#### Scenario: An owner dismisses a waiting row

- **WHEN** an enrolled owner dismisses a row on the phone and the list refreshes there and on a
  paired laptop
- **THEN** the row is hidden on both devices until its source revision changes
- **AND** the waiting count updates on both
- **AND** no Bead, discovery, signal or session changes

#### Scenario: A device that is not enrolled dismisses a row

- **WHEN** an owner dismisses a row on a device that is not enrolled
- **THEN** the row stays hidden in this browser until its source revision changes
- **AND** the list says that the dismissal holds on this device only and offers enrolment

#### Scenario: A dismissal request is forged or oversized

- **WHEN** a dismissal request arrives without the owner cookie, with a foreign `Origin`, without
  the CSRF token, or beyond the entry or size bound
- **THEN** it is refused with the existing owner-route refusal and nothing is stored

### Requirement: Console interface text comes from one German-first message table

Every Console-owned label, heading, status, helper, empty state, error, button, confirmation and
accessible name on every route SHALL use one shared message table. German SHALL be the default
catalog and missing German entries SHALL fall back to their English value. The page SHALL declare
German as its document language. Runtime, Bead, transcript, plan, diff and other source-provided
content SHALL remain data and SHALL NOT be translated as interface copy.

#### Scenario: A German-speaking owner opens a primary Console route

- **WHEN** any Console route is rendered in its loaded, empty, stale or error state
- **THEN** its Console-owned text comes from the German message table
- **AND** source-provided conversation, plan, diff and work text remain unchanged
- **AND** the document language is German

#### Scenario: A message is not yet translated

- **WHEN** the German table has no entry for a message key
- **THEN** the Console displays that key's English fallback
- **AND** it does not display a raw key or an empty label

#### Scenario: The owner reads session status wording

- **WHEN** a session is blocked or display updates are paused
- **THEN** the Console uses short plain German wording
- **AND** it uses “Blockiert” instead of a technical signal phrase
- **AND** pausing explains that only this page stops reading
