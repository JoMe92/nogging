## ADDED Requirements

### Requirement: A wrapped task summary becomes the whole Bead title

`nogg materialize` SHALL take a Bead's title from the task's whole summary. When the summary
continues on the indented lines after the task line, it SHALL join those lines with single spaces
until the summary's sentence ends (`.`, `!` or `?` at a line end), a blank line, a line that starts
a `Tests:` or `Check:` field, or the next task. A summary on one line SHALL give the same title as
before. The text in `tasks.md` SHALL stay unchanged, and an already materialized Bead SHALL keep
its title.

#### Scenario: A summary wrapped over two lines

- **WHEN** a task line reads `- [ ] TASK-GRT-001 [standard] [~40 loc] Add the` and the next indented line reads `greeting command to the CLI.`
- **THEN** the Bead's title is `TASK-GRT-001: [standard] [~40 loc] Add the greeting command to the CLI.`

#### Scenario: A one-line summary is unchanged

- **WHEN** a task's summary ends on its first line and the next indented line starts `Follow`
- **THEN** the Bead's title holds only the first line, as before

## MODIFIED Requirements

### Requirement: Discovery review prints a bounded index

The default output of `nogg discoveries` SHALL keep the existing count lines
and then print one line per pending discovery, in the existing order, with the
status, the Bead ID, the title cut to at most 100 characters, the closed
marker and the note's line count. It SHALL print no note text.

#### Scenario: The index stays bounded

- **WHEN** a pending discovery has a 500-character title and a 200-line note
- **THEN** its index line holds at most 100 characters of the title and the note's line count, and none of the note

#### Scenario: The count lines are unchanged

- **WHEN** `nogg discoveries` reads a tracker state with pending, blocking and closed discoveries
- **THEN** its count lines are the same as before this change
