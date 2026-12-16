## ADDED Requirements

### Requirement: A chat repaint does not rebuild date formatting per message

The chat panel SHALL build a date formatter only for a language, time
zone and format it has not built before, so a repaint builds no more
formatters for many messages than for few. It SHALL compute the current
day afresh for every repaint, and every day label, separator and time
SHALL read as before. Its ordered message list SHALL change only when the
retained messages change, never by a caller.

#### Scenario: A repaint of a long conversation

- **WHEN** the panel holds 1,000 messages and the reader's read position advances
- **THEN** the repaint builds no more date formatters than a repaint of 100 messages
- **AND** every day label, separator and time reads as before

#### Scenario: The day changes between two repaints

- **WHEN** a message of today is shown and the clock passes midnight before the next repaint
- **THEN** that message's day label changes from "Heute" to "Gestern"

#### Scenario: A caller changes the message list it received

- **WHEN** a caller tries to reorder or extend the panel's message list
- **THEN** the panel's own order of messages stays as it was

### Requirement: A chat poll that brings nothing new does only the work its answer needs

`nogg api chat <name> --cursor N` SHALL read only the selected record
when it is a Claude or Codex record stored under its own name, and every
record otherwise. It SHALL open the transcript once per read, redact only
the messages its answer returns or reports by cursor, and read the first
message only for an answer that carries it. Every answer SHALL be the
same as a read that redacts the whole window.

#### Scenario: A poll with nothing new

- **WHEN** a reader polls with the cursor of the newest message and nothing was added
- **THEN** the answer holds no message and the same cursor as before
- **AND** at most two messages are redacted

#### Scenario: A newest message that redacts to nothing

- **WHEN** the newest message of the transcript is empty after redaction
- **THEN** the answer's cursor is that of the newest message with text, as before

#### Scenario: A Pi transcript claimed by another record

- **WHEN** a Pi session's transcript file is also named by another session record
- **THEN** the chat read of that session is refused as before

#### Scenario: A record stored under another file name

- **WHEN** the selected session's record is not stored under its own name
- **THEN** the chat read still finds it
