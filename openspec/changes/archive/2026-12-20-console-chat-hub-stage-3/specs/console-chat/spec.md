## ADDED Requirements

### Requirement: A session that has just started waits instead of failing

When the first read of a conversation fails because its transcript or its identity is not there yet,
and the session list shows the session open and started less than 10 minutes ago, the view SHALL show
one compact "Sitzung startet" line, keep the composer inactive with that reason, retry with capped
back-off and open the composer on the first good read. For any other session the existing notices
apply unchanged.

#### Scenario: A Claude session without a transcript yet

- **WHEN** the owner opens the conversation of a session started 20 seconds ago and the read answers
  that the transcript is missing
- **THEN** the view shows "Sitzung startet" and no error, and reads again on its own
- **AND** when the transcript appears the messages and a working composer are shown

#### Scenario: A session that never gets a transcript

- **WHEN** the same read still fails 10 minutes after the start
- **THEN** the view shows the existing "no recorded conversation" notice

#### Scenario: A Pi session with an unfinished header

- **WHEN** a Pi session started 30 seconds ago answers that its identity cannot be matched yet
- **THEN** the view shows "Sitzung startet", not a red error card

### Requirement: The conversation list and composer say what is true

The conversation switcher SHALL read the session list each time it opens, from a read at most 15
seconds old, so that a session started while Chat is open is listed. A failed list read SHALL say so
with a retry and SHALL NOT look like an empty list. When a conversation's read has failed, its
composer SHALL stay inactive with the state's reason and SHALL offer "Stattdessen den Orchestrator
fragen", which only prefills the orchestrator's composer.

#### Scenario: A Planner starts while Chat is open

- **WHEN** a Planner starts and the owner opens the conversation switcher afterwards
- **THEN** the Planner is listed

#### Scenario: The list cannot be read

- **WHEN** the session list read fails as the switcher opens
- **THEN** the sheet says the list could not be read and offers a retry, and it does not show an
  empty list

#### Scenario: A conversation that cannot be read

- **WHEN** the read of a Planner's conversation fails
- **THEN** the composer is inactive with a reason, and its fallback prefills the orchestrator
  composer without sending

### Requirement: The first message of a Console-started session is the owner's

In the conversation of a session that the Console's "+" sheet started, the row that carries the
first message SHALL show as the owner's own, because the start receipt holds its digest. No other
row SHALL change its sender, and an unreadable receipt store SHALL match nothing.

#### Scenario: The first message after a start

- **WHEN** the owner starts a session with a text and opens its conversation
- **THEN** the first user row of the transcript is labelled as the owner's

#### Scenario: Another session with the same text

- **WHEN** a different session's transcript holds a user row with the same text
- **THEN** that row keeps its sender from the existing send receipts

### Requirement: An open conversation survives a connection change

A loss of the network SHALL NOT remove an open conversation, its composer text or a send in flight.
While a composer holds text or a send or dictation is running, the Console SHALL show the compact
"Keine Verbindung" line above the page and leave the page in place; coming back online SHALL NOT
reload the page then. Otherwise the existing offline page and reload apply.

#### Scenario: The phone wakes with a changed network

- **WHEN** the owner has typed a reply, the phone fires an offline and then an online event
- **THEN** the typed text is still in the composer and the page did not reload

#### Scenario: Offline with nothing to lose

- **WHEN** no composer holds text and no send runs and the connection drops and returns
- **THEN** the offline page shows, and the page reloads when the connection returns

### Requirement: A refused planner turn keeps its draft

The private planner chat SHALL clear its stored draft text only when the Console accepted the turn.
A refusal or an error answer SHALL keep the text for the retry.

#### Scenario: The Console refuses a turn

- **WHEN** a turn is refused with a client error
- **THEN** the draft text is still stored and the retry sends it
