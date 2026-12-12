## MODIFIED Requirements

### Requirement: The Cockpit is the Console's start page

The Console SHALL have a Cockpit entry first in its navigation, followed by Agents, Board, Roadmap,
Graph and Settings. The Cockpit SHALL have the sub-pages "Today" (`#/cockpit`), "Usage", "Delivery",
"Discoveries" and "Release" (`#/cockpit/<name>` in lower case), linked from a submenu. `#/` SHALL open
"Today". The Agents page SHALL be served at `#/agents` and at `#/overview`. The Cockpit entry SHALL
show the number of `act` items of the "Needs you" list, and none at zero.

#### Scenario: The start page is the Cockpit

- **WHEN** a logged-in browser opens the Console at `#/`
- **THEN** it shows the "Today" page of the Cockpit and the navigation marks Cockpit as current

#### Scenario: The Overview keeps its content

- **WHEN** the browser opens `#/overview`
- **THEN** it shows the Agents page, with the agents grouped by role exactly as the Overview did,
  and the navigation marks Agents as current

#### Scenario: The navigation counts what needs the Product Owner

- **WHEN** the "Needs you" list holds three `act` items and two `watch` items
- **THEN** the Cockpit entry shows the number 3

#### Scenario: An unknown sub-page is not found

- **WHEN** the browser opens `#/cockpit/unknown`
- **THEN** the Console shows its not-found page

### Requirement: The health panel shows the host, tests, loops, pause, sessions and sync

`nogg api health` SHALL report the sections of design Decision 4: host load and memory, test slots
with holders, queue and the last nightly run, loops with next and last failed run, a global pause,
sessions per role by the one session state (`running`, `idle`, `ended`), and local `develop` against
`origin/develop` with the age of the last fetch. "Today" SHALL show each section as a line with a level
`ok`, `watch`, `act` or `unknown`, and SHALL change nothing in the state it reads. Its session counts
SHALL equal those of the Agents page for the same read.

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
