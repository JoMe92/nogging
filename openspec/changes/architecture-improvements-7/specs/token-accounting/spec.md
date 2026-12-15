## ADDED Requirements

### Requirement: Collection reads only what a transcript appended

For each Claude or Codex transcript, usage collection SHALL keep a cursor
with the file's identity and the byte offset after the last complete line it
consumed, and SHALL read only the lines after that offset, one at a time,
without holding the whole file in memory. It SHALL read from the start when
the file was replaced or shortened, or the cursor is missing or unreadable.

#### Scenario: A pass after an append reads only the new lines

- **WHEN** a transcript was collected and then gained a few lines
- **THEN** the next pass parses only those lines

#### Scenario: A partial last line waits

- **WHEN** a transcript ends in a line without a newline
- **THEN** that line is not consumed and the next pass reads it once it is complete

#### Scenario: A replaced or shortened file is read again

- **WHEN** a transcript at the same path has a different identity or first bytes, or is shorter than the cursor
- **THEN** the pass reads it from the start and adds no duplicate facts

### Requirement: Incremental collection yields the facts of a full read

The cursor SHALL be saved only after the facts it covers are durably spooled
and acknowledged, together with whatever context the runtime's adapter
carries from line to line. After any sequence of passes the collected facts
SHALL equal those of one full read of the final file.

#### Scenario: Passes with appends between equal one full read

- **WHEN** a transcript is collected three times with lines appended between the passes
- **THEN** the collected facts equal those of one full read of the final file

#### Scenario: Context from before the cursor is kept

- **WHEN** a Codex rollout named its model and effort before the cursor and a usage line follows after it
- **THEN** the fact for that line carries the same model and effort as in a full read

#### Scenario: A crash before the cursor is saved

- **WHEN** collection stops after spooling facts and before saving the cursor
- **THEN** the next pass reads from the old cursor and spools nothing new
