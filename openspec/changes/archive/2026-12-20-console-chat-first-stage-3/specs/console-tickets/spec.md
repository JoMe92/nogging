## ADDED Requirements

### Requirement: The ticket page is segmented

The ticket page SHALL show a header with the ticket's title and work-stage word, then the segments
Überblick, Plan, Änderungen and Nachweise, and a collapsed "Details". Überblick SHALL hold the next
step and the result. Every section the page showed before SHALL be in exactly one segment or in
Details, and SHALL be reachable with one tap. The next step SHALL stay above the fold at 360 × 800 CSS
pixels. The old addresses of the plan reader and the changes reader SHALL keep opening.

#### Scenario: The next step on a phone

- **WHEN** an owner opens a ticket at `plan-review` at 360 × 800 CSS pixels
- **THEN** the next-step card with its primary action is visible without scrolling

#### Scenario: Nothing is lost

- **WHEN** a fixture ticket that has every section is opened
- **THEN** each former section is found in exactly one segment or in Details

### Requirement: Ticket actions keep their requests and confirmations

Every action the segmented ticket page offers SHALL send the same method, path and body bytes and
ask the same confirmation as before the change. An action that starts agents SHALL confirm first and
SHALL name what it starts (the planner, or how many Leads start and how many wait). The page SHALL add
no start, wake, loop or dispatch control.

#### Scenario: Releasing a plan

- **WHEN** the owner presses the release action on Überblick
- **THEN** the confirmation names how many Leads start and how many wait
- **AND** the posted request equals the former one byte for byte

### Requirement: A ticket links the conversation of the agent working it

The ticket page SHALL show "Mit dem Agenten sprechen ›" only when the session list holds a running
Planner or Lead session whose recorded Bead equals the ticket's id or one of its plan's Beads. The
link SHALL open that session's conversation. It SHALL use the existing session read and add no server
route.

#### Scenario: A running Lead

- **WHEN** a Lead session runs with the Bead of the ticket
- **THEN** the link is shown and opens `#/chat/<session>`

#### Scenario: No running session

- **WHEN** the matching session has ended or none matches
- **THEN** no link is shown
