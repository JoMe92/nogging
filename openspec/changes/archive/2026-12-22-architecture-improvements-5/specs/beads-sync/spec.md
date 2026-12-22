## ADDED Requirements

### Requirement: Discovery review reads the tracker once

`nogg discoveries` SHALL read every pending discovery, with its note, through
one tracker list call. A list entry without a note field SHALL count as an
empty note. It SHALL read each Bead again only when no entry of the list
result carries a note field. The note SHALL NOT be parsed for meaning.

#### Scenario: One tracker call for many discoveries

- **WHEN** 50 discoveries are pending and `nogg discoveries` runs with a stub tracker that counts its calls
- **THEN** the tracker is called once, for the default output, for `--full` and for `--change` alike

#### Scenario: An empty note costs no extra call

- **WHEN** one listed discovery has no note field and the others have notes
- **THEN** the tracker is still called once and `--full` prints that discovery as having no note

#### Scenario: An older tracker without notes in its list

- **WHEN** no entry of the tracker's list result carries a note field
- **THEN** `nogg discoveries --full` reads each listed Bead once and still prints its note

### Requirement: Discovery review prints a bounded index

The default output of `nogg discoveries` SHALL keep the existing count lines
and then print one line per pending discovery, in the existing order, with the
status, the Bead ID, the title cut to at most 100 characters, the closed
marker and the note's line count. It SHALL print no note text.

#### Scenario: The index stays bounded

- **WHEN** a pending discovery has a 500-character title and a 200-line note
- **THEN** its index line holds at most 100 characters of the title and the note's line count, and none of the note

#### Scenario: The count lines are unchanged

- **WHEN** `nogg discoveries` and `nogg api discoveries` read the same tracker state
- **THEN** the count line of `nogg discoveries` is the same as before this change and agrees with `nogg api discoveries`

### Requirement: Discovery notes are shown on request

`nogg discoveries --show <id>...` SHALL print the full block of each named
discovery, acknowledged or not, in the given order. `--full` SHALL print the
complete previous output. `--change <name>` SHALL keep only the discoveries
labelled with that change.

#### Scenario: Notes on request

- **WHEN** `nogg discoveries --show A B` names two discovery-labelled Beads
- **THEN** it prints the full block of A and then of B, each with its whole note

#### Scenario: An ID that is not a discovery

- **WHEN** `nogg discoveries --show` names a Bead without the `discovery` label next to one with it
- **THEN** it names the first on standard error, prints the block of the second and exits 1

#### Scenario: The previous output on request

- **WHEN** `nogg discoveries --full` runs
- **THEN** it prints exactly what `nogg discoveries` printed before this change for the same tracker state

#### Scenario: One change's discoveries

- **WHEN** `nogg discoveries --change <name>` runs
- **THEN** it lists only discoveries labelled `openspec:change:<name>` and its count line names the change
