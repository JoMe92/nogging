# console-usability Specification

## Purpose
Make the Console's existing workflows easier to understand and use across desktop and phone layouts, with clear feedback, consistent navigation and accessible controls.

## Requirements

### Requirement: Console actions show their progress and result

The Console SHALL show when an action is running and clearly report whether it succeeded or failed. The feedback SHALL remain associated with the action and SHALL not imply success when the action fails.

#### Scenario: Releasing a plan reports progress and success
- **WHEN** the operator releases a plan and the action succeeds
- **THEN** the control shows a busy state while it runs and a clear success result when it finishes

#### Scenario: Releasing a plan reports failure
- **WHEN** releasing a plan fails
- **THEN** the operator sees a clear failure result and the plan is not shown as released

#### Scenario: Deferring an Inbox item reports completion
- **WHEN** the operator defers an Inbox item and the action succeeds
- **THEN** the page clearly shows that the item was deferred

#### Scenario: Answering a session question reports completion
- **WHEN** the operator submits an answer and the action succeeds
- **THEN** the page clearly shows that the answer was sent

### Requirement: Console phone controls meet the touch target minimum

Interactive controls and links on the Cockpit, Inbox, Ticket, Roadmap and Graph SHALL provide a hit area at least 44 px high, including when their surrounding row or list is in compact density.

#### Scenario: Cockpit links are easy to tap
- **WHEN** the Cockpit is shown at a phone viewport
- **THEN** each interactive row target is at least 44 px high

#### Scenario: Inbox links and actions are easy to tap
- **WHEN** the Inbox is shown at a phone viewport
- **THEN** each interactive row target is at least 44 px high

#### Scenario: Ticket links and actions are easy to tap
- **WHEN** a Ticket is shown at a phone viewport
- **THEN** each interactive target is at least 44 px high

#### Scenario: Roadmap links and actions are easy to tap
- **WHEN** the Roadmap is shown at a phone viewport
- **THEN** each interactive row target is at least 44 px high

#### Scenario: Graph controls are easy to tap
- **WHEN** the Graph is shown at a phone viewport
- **THEN** each interactive control is at least 44 px high

### Requirement: The Board makes every column reachable on desktop

The Board SHALL keep every column reachable at desktop widths. If the columns do not fit, the page SHALL show a clear horizontal-scroll affordance.

#### Scenario: The final column is visible or scrolling is indicated
- **WHEN** the Board is shown at a desktop viewport narrower than its total column width
- **THEN** the final column remains visible or a clear horizontal-scroll affordance is visible

### Requirement: The Board error state is clear and singular

When the initial Board read fails, the page SHALL present one readable error message with retry guidance. It SHALL not duplicate the same failure as both a status line and an error message.

#### Scenario: A failed Board read presents one error
- **WHEN** the Board has no successful read and its data request fails
- **THEN** the failure is presented once with the retry guidance and the command needed to diagnose it

### Requirement: Board actions and form availability are apparent

Board card actions SHALL be visually recognizable and consistently arranged as controls. A disabled ticket-creation action SHALL explain what the operator must provide before it becomes available.

#### Scenario: Card actions look and behave like controls
- **WHEN** a human ticket card offers actions
- **THEN** each action is visibly button-like, consistently arranged, keyboard reachable and has a visible focus state

#### Scenario: The creation form explains why Create is disabled
- **WHEN** a required ticket-creation field is missing or invalid
- **THEN** Create is disabled and the form identifies the requirement that is preventing submission

#### Scenario: Create becomes available after valid input
- **WHEN** all required ticket-creation fields are valid
- **THEN** Create becomes available

### Requirement: Phone navigation uses consistent destinations

The phone navigation bar and its drawer SHALL use the same destination names and routes. Selecting a destination from either SHALL open the same page.

#### Scenario: The bar and drawer agree
- **WHEN** the phone navigation bar and drawer are shown
- **THEN** corresponding destinations use the same name and route

#### Scenario: A destination works from both navigation controls
- **WHEN** the operator selects a destination from either the bar or the drawer
- **THEN** the same page opens and its navigation destination is marked current

### Requirement: Settings sub-pages remain tab navigation on a phone

Settings SHALL keep its sub-pages navigable as tabs at phone widths, with the current tab distinguishable and every tab reachable without opening a separate page-length list.

#### Scenario: Phone users can move between Settings tabs
- **WHEN** Settings is shown at a phone viewport
- **THEN** the current tab is identified and each other tab can be reached directly by tapping its tab control

### Requirement: Long Ticket pages support section navigation

A Ticket page with multiple long sections SHALL offer section navigation and allow each section to be collapsed or expanded without losing its contents.

#### Scenario: A section can be collapsed and reopened
- **WHEN** the operator collapses a Ticket section and then expands it
- **THEN** its contents are hidden and restored while the section's expanded state is conveyed accessibly

#### Scenario: Section navigation reaches its destination
- **WHEN** the operator selects a Ticket section from the page navigation
- **THEN** the matching section is brought into view

### Requirement: The phone Graph offers a text-list view

At phone widths, the Graph SHALL provide an obvious way to switch from the diagram to a text-list view of the same nodes, while preserving the active filters and selected node.

#### Scenario: The operator switches the phone Graph to a list
- **WHEN** the Graph is shown at a phone viewport and the operator chooses its list view
- **THEN** the filtered graph nodes are shown as a text list and the selected node remains available
