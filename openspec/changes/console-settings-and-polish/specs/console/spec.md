## RENAMED Requirements

- FROM: `### Requirement: The Agents page shows routing read-only`
- TO: `### Requirement: The Settings area shows models, routing and defaults`

## MODIFIED Requirements

### Requirement: The Settings area shows models, routing and defaults

The Console SHALL have a Settings entry in its navigation with three sub-pages, each reachable by its
own address and linked from a submenu: "Models per tier" (per harness and tier, the model and effort
with their source, from `nogg api routing`), "Routing" (the routing order per role or that no routing
file exists, and the harness, model, tier and profile of each running session) and "Defaults" (the
default harness and backend, the Lead cap and the Lead access level, each with where it is set). The
old Agents address SHALL lead to the Routing sub-page. A sub-page with nothing to show SHALL say in
words what is in force and where it is set. The Overview SHALL show no settings. The only editing
control in the Settings area SHALL be the settings request form.

#### Scenario: Routing is visible

- **WHEN** the routing file lists Pi, then Codex, then Claude for the Lead role
- **THEN** the Routing sub-page shows that order for Leads

#### Scenario: An invalid routing file is shown

- **WHEN** the routing file is invalid
- **THEN** the Routing sub-page shows the validation error instead of an order

#### Scenario: The old address still works

- **WHEN** the Product Owner opens `#/agents`
- **THEN** the Routing sub-page is shown and Settings is marked as the current navigation entry

#### Scenario: A project override is marked

- **WHEN** `tier_overrides` sets the Claude model of tier `standard`
- **THEN** "Models per tier" shows that model marked "project" with the table's model beside it

#### Scenario: No override is said in words

- **WHEN** the project has no `tier_overrides`
- **THEN** "Models per tier" says that every tier uses the shipped table

### Requirement: A session detail view shows recent output as text

Selecting a session SHALL open a detail view with its fields, compact lifecycle history, latest signal
and recent output from `nogg api output`, shown as plain monospace text in a fixed-height pane that
scrolls on its own. The pane SHALL start at the bottom, stay at the bottom on a later read when the
reader was there, and otherwise keep the reader's place. Every time SHALL be shown as local time and
age, with the full value available on hover. The headline SHALL show the live status first; the latest
signal SHALL be shown as history with its time, marked when it is older than the current state. While
the session is active and the page is visible, the view SHALL read again on its own at a fixed
interval with at most one read in flight, and SHALL offer Pause and Refresh. The view SHALL be
reachable by its own address and offer no way to send input to the session.

#### Scenario: The detail shows output

- **WHEN** the operator opens a running Lead's detail view
- **THEN** it shows the Lead's last lines of output as plain text in a pane scrolled to the bottom

#### Scenario: The reader keeps their place

- **WHEN** the reader has scrolled the output pane up and the view reads again
- **THEN** the pane keeps the reader's position

#### Scenario: A running session refreshes itself

- **WHEN** a running session's view is open and visible for longer than the refresh interval
- **THEN** it has read the session again without a button press, and stops doing so once paused or
  once the session has ended

#### Scenario: Times are readable

- **WHEN** the lifecycle lists a state change from earlier today
- **THEN** it shows the local time and the age, and the full timestamp on hover

#### Scenario: An old signal does not head the page

- **WHEN** a Lead signalled `blocked` and has since resumed working
- **THEN** the headline shows `Working`, and the `blocked` signal is shown as history marked as older
  than the current state

#### Scenario: No input control

- **WHEN** the detail view is open
- **THEN** it has no control that sends text or keys to the session

## ADDED Requirements

### Requirement: A settings change is requested from the Settings area

"Models per tier" SHALL offer a form to request a model or effort change for one tier and harness
(Claude or Codex), with the table default as a choice and an option to start a Lead now. The form
SHALL run the named action `ticket.settings` only after a confirmation naming the exact key and value,
SHALL list the pending requests with their Bead and live Lead, and SHALL NOT write any file itself.

#### Scenario: A request is confirmed first

- **WHEN** the Product Owner picks a new Codex model for tier `complex` and presses "Request change"
- **THEN** a confirmation names `tier_overrides.complex.codex` and the value, and nothing is sent until
  it is confirmed

#### Scenario: A pending request is listed

- **WHEN** a settings request Bead is open with a Lead working on it
- **THEN** "Models per tier" lists it with the Bead id, the requested value and the Lead's name

### Requirement: Every Console page is styled from shared design tokens

The Console SHALL take every colour, spacing, type size, radius, elevation, focus ring and motion
duration from one tokens file, with the same token names in the light and the dark theme. Only the
tokens file SHALL hold a raw colour; a view stylesheet SHALL hold layout only. Text SHALL reach a
contrast of 4.5:1, and control borders and the focus ring 3:1, against their background in both
themes.

#### Scenario: The stylesheet scan passes

- **WHEN** the contract test scans the Console's stylesheets
- **THEN** only the tokens file holds a raw colour, no view stylesheet holds a raw font size, spacing
  or radius, and no view stylesheet remains on the not-yet-moved list

#### Scenario: Both themes are readable

- **WHEN** the contrast of each text, control border and focus token against its background is
  computed for the light and the dark theme
- **THEN** every text pair reaches 4.5:1 and every control pair 3:1

#### Scenario: Reduced motion is respected

- **WHEN** the browser prefers reduced motion
- **THEN** every transition duration token is zero

### Requirement: Every Console page uses shared components and states

The Console SHALL build its controls and states from shared components (button, form field, chip,
card, table, tabs, notice, page heading, time, and the empty, loading and error states). Every
interactive component SHALL define hover, focus-visible, active, disabled and busy in both themes.
Moving a page onto the components SHALL NOT change what it reads, says or does.

#### Scenario: A busy control says so

- **WHEN** a named action is running from a button
- **THEN** the button is disabled, carries `aria-busy="true"` and its label says what runs, in the
  same way on every page

#### Scenario: A field explains its problem

- **WHEN** a form field built from the shared component has a hint and a refused value
- **THEN** the hint and the problem are text linked to the control through `aria-describedby`, and
  the problem uses the danger role

#### Scenario: Empty, loading and failed read the same everywhere

- **WHEN** any view has nothing to show, is waiting for its first answer, or its read failed
- **THEN** it shows the shared empty, loading or error state with a heading and a line of text

#### Scenario: The reference page shows every component

- **WHEN** a logged-in browser opens `#/design`
- **THEN** every component appears in each of its states with invented text, the page reads nothing
  from `nogg api`, and it is not listed in the navigation
