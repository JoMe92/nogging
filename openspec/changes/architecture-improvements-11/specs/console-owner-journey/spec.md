## ADDED Requirements

### Requirement: Diff comments reach the reject note without hidden characters

A diff comment's text SHALL lose hidden characters by the Console's one
hidden-character rule when it is saved, read back from the browser and
quoted, keeping line feeds and tabs; a line or paragraph separator SHALL
become a line feed. A comment's path SHALL be shown as one line without
hidden characters.

#### Scenario: A pasted comment holds hidden characters

- **WHEN** an owner saves a comment holding a zero-width space and a line separator and then opens "Ergebnis zurückweisen"
- **THEN** the prefilled note holds the comment without the zero-width space, with the separator as a new quoted line
- **AND** the note passes the reject note check

### Requirement: The changes page says when comments are unavailable

When the changes page cannot key comments, because the ticket has no plan
commit or its read failed, the page SHALL say that comments are unavailable
and why, and SHALL NOT offer its lines as commentable.

#### Scenario: No plan commit

- **WHEN** an owner opens the changes of a ticket that has no plan commit
- **THEN** the page shows the diff and a line saying comments are unavailable for this ticket, and no line takes a comment

### Requirement: The guide names the pages the phone bar shows

Each link of the first-run guide SHALL name its page as the phone bar or
the More drawer names it and SHALL open the address that entry opens. The
acceptance step SHALL lead to "Wartet auf dich".

#### Scenario: A new owner follows the last step

- **WHEN** a new owner presses the guide's acceptance link
- **THEN** the link reads "Wartet auf dich öffnen" and the waiting list opens with its phone bar entry marked current

### Requirement: The plan read stops reading at its bound

The plan read SHALL read each Git answer only up to the bound it keeps and
SHALL then end that Git process, so the memory a plan read uses does not
grow with the size of a file on `develop`. The file list SHALL keep its
refusal of an over-long list, and the answer, its cuts and its marks SHALL
NOT change.

#### Scenario: A very large file in a change

- **WHEN** `develop` holds a 190 MB `design.md` in a change and the owner opens its plan
- **THEN** the plan read answers with the design cut and marked as today
- **AND** the reading process holds at most a few MiB of that file at any time
