## ADDED Requirements

### Requirement: A planner draft opens chat first

A private planner draft SHALL open on its chat with the composer. Plan and Quellen SHALL open as
sheets over the chat, and the guided interview's answers SHALL be offered as chips in the chat. The
chat's unsent text, a streaming answer and the plan's state SHALL survive opening and closing a
sheet. The draft's requests SHALL stay unchanged.

#### Scenario: Opening a draft

- **WHEN** an enrolled owner opens `#/planner/<id>`
- **THEN** the chat and its composer are shown, and Plan and Quellen are closed sheets

#### Scenario: A sheet keeps the chat

- **WHEN** the owner types a text, opens Plan, then closes it
- **THEN** the composer still holds the unsent text

### Requirement: A planner draft loses no control

Rename SHALL stay visible. Archive, lifetime, export, deletion preview and retention SHALL sit under
the draft's ⋯ menu. Every control of the former layout SHALL remain reachable.

#### Scenario: Nothing is lost

- **WHEN** the control count of a fixture draft is compared before and after the change
- **THEN** every former control is present, in the chat, a sheet or the ⋯ menu
