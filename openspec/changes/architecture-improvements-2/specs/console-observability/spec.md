## ADDED Requirements

### Requirement: Usage reads load only their window

`nogg api usage` and `nogg token-usage report` SHALL load only the usage facts
inside the requested window, together with every revision of those facts and
the segment, lifecycle and attribution facts they join to. Their results SHALL
equal those of a full store scan. A read that exceeds its bound SHALL still
degrade only the tokens section.

#### Scenario: Facts outside the window are not loaded

- **WHEN** the store holds usage facts from before the 7-day window and from inside it
- **THEN** `nogg api usage` loads none of the older usage facts
- **AND** its day and 7-day totals equal those computed from a full scan

#### Scenario: Revisions inside the window

- **WHEN** a usage fact inside the window has two revisions
- **THEN** the report counts only the latest revision, as a full scan does

#### Scenario: The bound still degrades one section

- **WHEN** the store read exceeds its bound
- **THEN** the Usage verb answers with the quota section and marks the tokens section unavailable

### Requirement: Ticket and roadmap reads keep their output while their model is reorganized

The `tickets`, `ticket` and `roadmap` API verbs SHALL produce byte-identical
JSON for the same Beads, changes and clock after their read model is split
into modules. The Roadmap read SHALL determine each open change's last
planning time from one history pass over `openspec/changes`, with the same
value per change as a separate history query would give. Within one call it
SHALL reuse an answer it has already computed for whether a change is on
develop and for its plan commit.

#### Scenario: Golden output survives the split

- **WHEN** the ticket detail moves into its own module
- **THEN** the golden output of `tickets`, `roadmap` and `ticket` for every fixture Bead is unchanged

#### Scenario: One history pass for all changes

- **WHEN** the repository has several open changes
- **THEN** one Roadmap call starts a single history process for their planning times
- **AND** each change's planning time equals the time of the newest commit that touched its folder

#### Scenario: A change without history

- **WHEN** an open change's folder has no commit yet
- **THEN** its planning time is empty, as before
