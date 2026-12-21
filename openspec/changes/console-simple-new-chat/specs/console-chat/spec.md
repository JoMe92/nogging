## ADDED Requirements

### Requirement: A new chat opens at once

When the owner taps Senden in the "Neuer Chat" sheet, the Console SHALL open that chat's conversation at
once, showing the owner's text as a sent message marked "Wird gesendet" and a status that the chat is
starting, with an inactive composer. When the start ends with a session, the address SHALL be replaced
by the real conversation so that Back does not return to the starting view, and the message SHALL settle
on the real first row.

#### Scenario: The chat appears before the start ends

- **WHEN** the owner taps Senden and the start has not yet returned
- **THEN** the conversation view shows the owner's bubble and "wird gestartet"

#### Scenario: The start ends

- **WHEN** the start returns a session
- **THEN** the real conversation replaces the starting view and Back leads to the page before the sheet

#### Scenario: The start is refused

- **WHEN** the start is refused
- **THEN** the starting view shows the German sentence for the code, and the text is back in a field with
  Senden and a Verwerfen button

### Requirement: A new chat is listed first at once

A pending start SHALL be the first entry of the conversation list and of the chat landing's list, named
by the first line of its text and marked "wird gestartet", or "nicht gestartet" after a refusal. When its
session is listed, the listed session SHALL replace the entry.

#### Scenario: Listed before the start ends

- **WHEN** the owner taps Senden and opens the conversation list
- **THEN** the new chat is the first entry, marked "wird gestartet"

#### Scenario: The session is listed

- **WHEN** the start has returned and the session list names the session
- **THEN** one entry shows it and the pending entry is gone

### Requirement: A pending start resumes with its key and keeps its text only briefly

The Console SHALL hold at most three pending starts per browser tab, each with its agent, tier, text and
idempotency key, in the tab's session storage only, so that a reload resumes the start with the same key
and starts no second session. A pending start SHALL be dropped when its session has been listed, when the
owner discards it, or after 30 minutes. Its text SHALL NOT be written to local storage, a log or the audit.

#### Scenario: A reload during a start

- **WHEN** the page is reloaded while a start is pending
- **THEN** the starting conversation returns and a resend uses the same idempotency key

#### Scenario: An old pending start

- **WHEN** a pending start is older than 30 minutes
- **THEN** it is dropped and its text is gone

### Requirement: The conversation list is one flat list

The conversation switcher SHALL list, after a "Neuer Chat" row that opens the sheet, one list of
conversations that have not ended (a pending start first, then the orchestrator, then the others by
newest start) and one collapsed line "Beendet (n)" that expands in place. A row SHALL show a title, the
role and agent, and the unread mark. The switcher SHALL keep its 15-second read rule, its failed-read
notice, and the owner's private planner drafts below the sessions on an enrolled device.

#### Scenario: Several roles

- **WHEN** an orchestrator, two Planners and a Lead are running
- **THEN** one list shows them without role group headings

#### Scenario: Ended chats

- **WHEN** ended sessions exist
- **THEN** one collapsed line "Beendet (n)" follows the list and expands in place

### Requirement: A conversation row is titled by its first line

A row's title SHALL be the first line, at most 60 characters, of the text of a session started in this
tab, otherwise the Bead, planning id or session name.

#### Scenario: A chat started here

- **WHEN** the owner started a session here with a text whose first line is "Plane die Suche"
- **THEN** its row is titled "Plane die Suche"

#### Scenario: A session started elsewhere

- **WHEN** a Lead that was not started in this tab is listed
- **THEN** its row is titled by its Bead, planning id or name
