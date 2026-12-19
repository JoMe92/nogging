## MODIFIED Requirements

### Requirement: Phone navigation puts owner work first

This requirement supersedes the version in the open change `console-agentic-ux`, which added an
Ideen entry; Ideen becomes part of Arbeit. On phone widths, the Console SHALL show exactly four
destinations in this order: Chat, Wartet, Arbeit and Mehr. From 768 px the drawer and the rail SHALL
show the same four destinations, with Wartet named "Wartet auf dich". Chat is the root route.

Each route SHALL mark its parent destination current:

- **Chat:** every chat route.
- **Wartet:** the waiting list and the old Inbox and Reviews addresses.
- **Arbeit:** the Board (Aufgaben), tickets, plans, changes, the Ideen list, Planner drafts, the new-idea form, the Agents page and session routes.
- **Mehr:** the Mehr page and every page it lists, including Queue, Roadmap, Automation, Graph, Settings and Devices.

The Board, the Ideen list and the Agents page SHALL share one segment row (Aufgaben, Ideen,
Agenten). No navigation list SHALL repeat a destination of the bottom bar, and Mehr SHALL open the
Mehr page. The Design reference page SHALL appear in no navigation and SHALL still open at its
address. Inbox and Reviews SHALL NOT be separate destinations; their addresses open the waiting
list. Device management is not shown on the Planner draft page. Existing server routes and
authentication SHALL remain unchanged. Every address that worked before SHALL still open the same
content, directly or through a redirect.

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

#### Scenario: An owner moves between Aufgaben, Ideen and Agenten

- **WHEN** an owner opens Arbeit and selects Ideen, then Agenten, in the segment row
- **THEN** the Ideen list and then the Agents page open with Arbeit still marked current

#### Scenario: Every old address still resolves

- **WHEN** an owner opens any address the Console served before this change, including `#/`,
  `#/chat`, `#/overview`, `#/planner`, `#/queue`, `#/roadmap`, `#/automation`, `#/graph`, `#/design`,
  `#/devices`, `#/dashboard` and the Cockpit sub-pages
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

### Requirement: Mehr gathers the rarely used pages

Mehr SHALL be a page (`#/more`) that lists every rarely used destination in groups, followed by
this device's theme, notification and install controls. Every destination the navigation offered
before this change, except the Design reference page, SHALL be one of the four destinations or one
tap from Mehr. Hilfe SHALL show the five-step guide at all times. The Mehr page SHALL start, wake or
send nothing.

#### Scenario: An owner looks for a former navigation entry

- **WHEN** an owner opens Mehr
- **THEN** Lieferung & Verbrauch, Reihenfolge, Funde, Einstellungen, Geräte and Hilfe are each one
  tap away
- **AND** the theme control, the notification opt-in and the install hint are on the page

#### Scenario: Help is always available

- **WHEN** an owner of a project that already has tickets opens Hilfe on Mehr
- **THEN** the five-step guide is shown

### Requirement: One name per concept

The Console SHALL use one label per concept at every width and in every heading and link. Cockpit,
Overview, Übersicht, Features, Funktionen, Dashboard and "Queue and Roadmap" SHALL NOT be navigation
labels or page headings. The German catalog SHALL have a value for every message that the four
destinations and the Mehr page show. The not-found page SHALL link to Chat with the text "Zum Chat".

#### Scenario: Each concept has its label

- **WHEN** the navigation and the page headings are rendered
- **THEN** the attention page reads "Wartet auf dich" ("Wartet" in the phone bar), the Board
  "Aufgaben", delivery and usage "Lieferung & Verbrauch", Queue, Roadmap and Automation
  "Reihenfolge", discoveries "Funde" and the Planner list "Ideen"
- **AND** no two entries share a label

#### Scenario: An unknown address

- **WHEN** an owner opens an address the Console has no page for
- **THEN** the not-found page links to `#/` with the text "Zum Chat"

### Requirement: Visible text names no command

No German interface text outside the collapsed "Im Terminal" detail SHALL name a `nogg` command.

#### Scenario: Visible text names no command

- **WHEN** the German catalog is read
- **THEN** no message value contains `nogg ` except where it is rendered inside the collapsed
  "Im Terminal" detail

#### Scenario: An owner's login has ended

- **WHEN** a page shows that the login has ended
- **THEN** it says to fetch a new login link on the host, and the command appears only in the
  collapsed detail
