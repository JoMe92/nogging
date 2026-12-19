## ADDED Requirements

### Requirement: An agent strip sits above the composer

Every conversation SHALL show one agent strip directly above its composer, also when nothing runs.
It SHALL read "<n> arbeiten · <m> brauchen dich" from the session list, or say that no agent works
now, and a tap SHALL open the agent sheet. The strip SHALL be hidden while the on-screen keyboard is
open.

#### Scenario: Nothing runs

- **WHEN** no Planner or Lead runs
- **THEN** the strip says so in words and still opens the sheet

#### Scenario: Two agents work and one waits

- **WHEN** two Leads work and a Planner needs input
- **THEN** the strip reads "2 arbeiten · 1 braucht dich"

#### Scenario: The keyboard is open

- **WHEN** the composer's field has focus and the visual viewport shrinks for the keyboard
- **THEN** the strip is hidden and returns when the keyboard closes

### Requirement: The agent sheet lists running agents without controls

The agent sheet SHALL list one row per running Planner and Lead with role, title, state word, last
event and age. A row SHALL open that agent's conversation, and its "Details" link the session page.
The strip and the sheet SHALL carry no start, wake, stop or other session control.

#### Scenario: The sheet's rows

- **WHEN** two Leads work and a Planner needs input and the owner opens the sheet
- **THEN** it lists the three agents with their state words

#### Scenario: No control

- **WHEN** the strip and its sheet are rendered for any fixture
- **THEN** they contain links only, and no button that posts

### Requirement: The conversation title switches by role

The conversation title SHALL open a switcher sheet that groups conversations as Orchestrator,
Planer, Leads, Meine Planer-Chats (the owner's private drafts, only on an enrolled device) and
Beendet. Choosing an entry SHALL only change the route. The switcher SHALL start, send to or control
nothing. The former selector's choices SHALL all remain reachable.

#### Scenario: Grouped choices

- **WHEN** the owner taps the title with an orchestrator, a running Planner, a running Lead and an
  ended Lead recorded
- **THEN** the sheet shows them under Orchestrator, Planer, Leads and Beendet

#### Scenario: A private draft

- **WHEN** an enrolled owner picks an entry under Meine Planer-Chats
- **THEN** the draft opens at `#/planner/<id>`

### Requirement: The composer names its send target

The composer SHALL always name its target's role and title beside the send control, for example
"an Lead · <ticket>". The name SHALL be rendered as text.

#### Scenario: The target is named

- **WHEN** a Lead's conversation is open
- **THEN** the send control's visible label names the Lead and its ticket

### Requirement: A not-running target sends nothing

When the session list shows the conversation's session as not running, the composer SHALL be
disabled with the reason "Agent läuft nicht" and SHALL send nothing. It SHALL offer one explicit
"Stattdessen den Orchestrator fragen" control, which opens the orchestrator conversation with a
reference to the agent and its ticket as a prefill that never sends. Nothing SHALL be woken and no
message SHALL be rerouted without that tap. The chat-send request and all its checks SHALL stay
unchanged.

#### Scenario: An ended Lead

- **WHEN** the owner opens the conversation of an ended Lead and types a text
- **THEN** the send control is disabled, the reason is shown, and no chat-send request is made

#### Scenario: The explicit fallback

- **WHEN** the owner taps "Stattdessen den Orchestrator fragen"
- **THEN** the orchestrator conversation opens with the reference as the composer's value
- **AND** no chat-send request is made until the owner taps send

#### Scenario: A running target

- **WHEN** the conversation's session is running
- **THEN** the send request equals the former request byte for byte
