## RENAMED Requirements

- FROM: `### Requirement: The overview shows every agent grouped by role`
- TO: `### Requirement: The Agents page shows every session grouped by role`

## MODIFIED Requirements

### Requirement: The Agents page shows every session grouped by role

The Console SHALL have an Agents page at `#/agents`, also served at `#/overview`. It is the only page
that lists sessions. It SHALL show the sessions of `nogg api sessions` in the groups Orchestrator,
Planning, Execution and Loops, plus "Not managed by Nogging" for unmanaged herdr agents, with
specialists under their Lead when it is listed. Each card SHALL show the session name, a harness
badge, model and tier, the session state (`running`, `idle` or `ended`) followed by its note, the
Bead or planning id, the backend and the age. Open sessions SHALL come first. Sessions ended within 24
hours SHALL be collapsed below them. Each group's count SHALL give its running and idle sessions by
those words, and SHALL count ended sessions apart.

#### Scenario: Roles are grouped

- **WHEN** an orchestrator on tmux, a Codex planner on herdr and a Pi Lead on herdr are running
- **THEN** the Agents page shows each in its group with the badges Claude Code, Codex and Pi

#### Scenario: An empty system says so

- **WHEN** no session is listed
- **THEN** the Agents page says that no agent is running and how to start one

#### Scenario: A finished Lead that is still up reads the same everywhere

- **WHEN** a Lead has signalled `done` and its session is still up
- **THEN** its card reads "idle" with the note "signalled done" and its age, and the Execution group
  counts it as idle

#### Scenario: Both addresses open Agents

- **WHEN** the browser opens `#/overview` or `#/agents`
- **THEN** it shows the Agents page and the navigation marks Agents as current

### Requirement: The Settings area shows models, routing and defaults

The Console SHALL have a Settings entry in its navigation with three sub-pages, each reachable by its
own address and linked from a submenu: "Models per tier" (per harness and tier, the model and effort
with their source, from `nogg api routing`), "Routing" (the routing order per role, or that no
routing file exists) and "Defaults" (the default harness and backend, the Lead cap and the Lead
access level, each with where it is set). The Settings area SHALL show configuration only and SHALL
list no session. A sub-page with nothing to show SHALL say in words what is in force and where it is
set. The only editing control in the Settings area SHALL be the settings request form.

#### Scenario: Routing is visible

- **WHEN** the routing file lists Pi, then Codex, then Claude for the Lead role
- **THEN** the Routing sub-page shows that order for Leads

#### Scenario: An invalid routing file is shown

- **WHEN** the routing file is invalid
- **THEN** the Routing sub-page shows the validation error instead of an order

#### Scenario: Settings lists no session

- **WHEN** seven sessions are running and the Routing sub-page is open
- **THEN** it shows no session table and no session count

#### Scenario: A project override is marked

- **WHEN** `tier_overrides` sets the Claude model of tier `standard`
- **THEN** "Models per tier" shows that model marked "project" with the table's model beside it

#### Scenario: No override is said in words

- **WHEN** the project has no `tier_overrides`
- **THEN** "Models per tier" says that every tier uses the shipped table

## ADDED Requirements

### Requirement: The Graph page maps the whole Beads graph in 2D

The Console SHALL have a Graph entry in its navigation and a page at `#/graph`, drawn from `nogg api
graph` as SVG built with no third-party library, at the positions of the answer's layout. By default
every change SHALL be one cluster with its open and closed counts. Opening a cluster SHALL show its
Beads and their edges and offer a way back to all changes. The page SHALL change no state.

#### Scenario: The map opens on the changes

- **WHEN** the Product Owner opens `#/graph` while the graph has 30 changes and 800 Beads
- **THEN** the map shows 30 change clusters with their counts and the edges between them

#### Scenario: A change opens into its Beads

- **WHEN** the Product Owner activates the cluster of `console-flow-and-graph`
- **THEN** its Beads are shown in their layered positions with their `blocks` edges

#### Scenario: No library is loaded

- **WHEN** the contract test scans the Graph page's files and the served assets
- **THEN** it finds no third-party script, no remote address and no inline style

### Requirement: The Graph map works by pointer, touch and keyboard

The map SHALL pan by drag and zoom by wheel, pinch and the "+", "−" and "Fit" buttons. Every node
SHALL be focusable and named by its id and title. Selecting a node SHALL show its fields, its edges
as links and a link to its ticket page, in a side panel on a wide screen and a sheet on a phone.

#### Scenario: A node leads to its ticket

- **WHEN** the Product Owner selects a Bead and follows its link
- **THEN** the ticket page of that Bead opens

#### Scenario: A node is reached by keyboard

- **WHEN** the Product Owner tabs to a node and presses Enter
- **THEN** the node's panel opens with its id, title, status and edges

### Requirement: The Graph page replays history

The Graph page SHALL have a timeline from the day of the first Bead to today, with "a week back", "a
week forward" and "Today". At a time `t` it SHALL show the nodes created at or before `t`, mark closed
those closed at or before `t`, and keep every position fixed while the timeline moves. It SHALL say in
words that a node is shown as open between its creation and its closing.

#### Scenario: The past is shown

- **WHEN** the Product Owner moves the timeline to 2026-10-01
- **THEN** Beads created later are hidden, and Beads closed by then are marked closed

#### Scenario: The map does not jump

- **WHEN** the timeline moves from one week to the next
- **THEN** every node still shown keeps its position

### Requirement: The Graph page filters and has a text alternative

Filters SHALL choose "Open only", "All" or one change, with "Open only" the default at a phone's
width. A list view SHALL show the same nodes with the same filters and the same timeline as text.

#### Scenario: The list matches the map

- **WHEN** the filter is one change and the timeline is today
- **THEN** the list view lists exactly the nodes the map shows

#### Scenario: A phone opens on open work

- **WHEN** the Graph page is opened at 360 CSS pixels
- **THEN** the filter is "Open only"
