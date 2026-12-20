## REMOVED Requirements

### Requirement: The Cockpit is the Console's start page

**Reason**: The Console has opened Chat at `#/` since the chat-first work, and the Cockpit name,
its submenu and its place first in the navigation are retired. "Chat is the start page and Wartet
auf dich is the attention page" replaces this requirement.

**Migration**: `#/cockpit` opens Wartet auf dich. `#/cockpit/delivery`, `#/cockpit/usage`,
`#/cockpit/release` and `#/cockpit/discoveries` redirect to their pages under Mehr. `#/overview`
keeps opening the Agents page.

## MODIFIED Requirements

### Requirement: The health panel shows the host, tests, loops, pause, sessions and sync

`nogg api health` SHALL report the sections of design Decision 4:

- host load and memory;
- test slots with holders, the queue and the last nightly run;
- loops with their next and last failed run;
- a global pause;
- sessions per role by the one session state (`running`, `idle`, `ended`);
- local `develop` against `origin/develop`, with the age of the last fetch.

The Zustand tab of Lieferung & Verbrauch SHALL show each section as a line with a level `ok`,
`watch`, `act` or `unknown`, and SHALL change nothing in the state it reads. Its session counts SHALL
equal those of the Agents page for the same read. Wartet auf dich SHALL show health only as one
summary row. That row reads "System ok" when every line is `ok`; otherwise it gives the number of
lines that are not `ok`. It links to the Zustand tab.

#### Scenario: A busy host is marked

- **WHEN** the 1-minute load is 6 on 4 cores
- **THEN** the host line is at level `watch`

#### Scenario: Slot holders are named by stage

- **WHEN** one heavy slot is held by a `bead` stage for 3 minutes and two runs wait
- **THEN** the tests line shows the holder's stage and age and a queue of 2

#### Scenario: A pause is shown with its end

- **WHEN** a global pause holds until 2026-12-14T08:00
- **THEN** the pause line says so with that time

#### Scenario: Loops are only read

- **WHEN** the health panel is shown for a host with one paused loop
- **THEN** the loop's definition and host state are unchanged afterwards

#### Scenario: Session counts match the Agents page

- **WHEN** two Leads are running and one Lead is idle after signalling `done`
- **THEN** the sessions line says 2 running and 1 idle for Execution, as the Agents page does

#### Scenario: Wartet shows one health row

- **WHEN** the health read has one line at `watch` and one at `act`
- **THEN** Wartet auf dich shows one health row reading two notes, linking to the Zustand tab
- **AND** the full table is shown only on the Zustand tab

## ADDED Requirements

### Requirement: Chat is the start page and Wartet auf dich is the attention page

`#/` and `#/chat` SHALL open the orchestrator conversation with its composer. Wartet auf dich SHALL
open at `#/cockpit` under its own heading, with no sub-page menu and no block of deep links. The
Wartet entries SHALL show the number of visible waiting rows, and none at zero. `#/overview` SHALL
keep opening the Agents page.

#### Scenario: The start page is Chat

- **WHEN** a logged-in browser opens the Console at `#/`
- **THEN** it shows the orchestrator conversation with its composer and the navigation marks Chat
  as current

#### Scenario: The attention page

- **WHEN** a browser opens `#/cockpit`
- **THEN** the page heading reads "Wartet auf dich", and no sub-page menu and no deep-link block is
  shown
- **AND** the page shows the Pi search approvals, the waiting list, the In development, Next
  eligible and Results sections, and one health summary row, in this order
- **AND** the navigation marks Wartet as current

#### Scenario: The count equals the visible rows

- **WHEN** the waiting list shows three rows
- **THEN** the Wartet entries show the number 3

#### Scenario: An unknown sub-page is not found

- **WHEN** the browser opens `#/cockpit/unknown`
- **THEN** the Console shows its not-found page

### Requirement: Lieferung & Verbrauch gathers delivery, usage, release and health under Mehr

Mehr › Lieferung & Verbrauch SHALL be one page with the tabs Lieferung (`#/more/delivery`), Verbrauch
(`#/more/usage`), Release (`#/more/release`) and Zustand (`#/more/health`). Funde SHALL be at
`#/more/discoveries`. Lieferung and Verbrauch SHALL show the present above its history under
"Verlauf", with `range` and `group` in the address. The old Cockpit and Dashboard addresses SHALL
redirect and not stay in the browser history. The pages SHALL add no write.

#### Scenario: An old Dashboard address keeps its range

- **WHEN** a browser opens `#/dashboard/usage?range=90d&group=week`
- **THEN** the address becomes `#/more/usage?range=90d&group=week` and the usage history shows 90
  days by week
- **AND** Back does not return to the old address

#### Scenario: Every old address redirects

- **WHEN** a browser opens `#/cockpit/delivery`, `#/cockpit/usage`, `#/cockpit/release`,
  `#/cockpit/discoveries`, `#/dashboard` or `#/dashboard/usage`
- **THEN** the address becomes `#/more/delivery`, `#/more/usage`, `#/more/release`,
  `#/more/discoveries`, `#/more/delivery` or `#/more/usage` respectively, keeping `range` and
  `group`, and Mehr is marked current

#### Scenario: No circular links

- **WHEN** any tab of Lieferung & Verbrauch is open
- **THEN** it links to the other tabs only through the tab row, and to no former Cockpit or
  Dashboard address

### Requirement: Reihenfolge holds Queue, Roadmap and Automation with their actions unchanged

Mehr › Reihenfolge SHALL show Queue (`#/queue`), Roadmap (`#/roadmap`) and Automation
(`#/automation`) as three tabs of one page, plus a button that opens the Graph (`#/graph`). Mehr SHALL
be marked current on all four. Feature freeze: every control of the three pages SHALL keep its
behaviour, its confirmation and the exact request it sends (method, path and body bytes). The page
SHALL add no start, wake, loop or dispatch control.

#### Scenario: An owner moves between the tabs

- **WHEN** an owner opens Reihenfolge and selects Roadmap, then Automation
- **THEN** `#/roadmap` and then `#/automation` open in the same tab row, with Mehr current

#### Scenario: Frozen actions send the same bytes

- **WHEN** each Queue, Roadmap and Automation control is used on the same fixture before and after
  the move
- **THEN** each sends a byte-identical request, with the same confirmation

#### Scenario: No new control

- **WHEN** the Reihenfolge page is rendered
- **THEN** its controls are exactly those the three pages had before, plus the tab row and the Graph
  button
