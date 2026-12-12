## ADDED Requirements

### Requirement: An owner's free answer never appears on a command line

The Console's answer to a worker question SHALL NOT place the owner's free text
in the argument list of any process. A free answer to a Codex Lead SHALL use a
verified path that carries the text outside the argument list, and where there is
none the control SHALL be read-only with the reason. A typed option chosen from
the question MAY use the queue path.

#### Scenario: A free answer to a Codex Lead

- **WHEN** the owner sends a free answer to a Codex Lead that has a verified pane path
- **THEN** no process list entry during the send holds the answer text

#### Scenario: No verified path exists

- **WHEN** the Codex Lead has no verified pane path
- **THEN** the answer control for free text is read-only and names the reason, and the typed options still work

### Requirement: The latest answer receipt is the newest, and the sweep spares a held lock

The receipt shown for a session SHALL be the one with the latest attempt time among
all of that launch's receipts, however many exist, with the read bounded. The
options offered SHALL be parsed from the same text the question shows. The
30-day sweep SHALL NOT delete a lock file that is held.

#### Scenario: More answers than the read limit

- **WHEN** a launch has more receipts than one read scans
- **THEN** the newest receipt by attempt time is shown

#### Scenario: The sweep meets a held lock

- **WHEN** the sweep finds an old lock file that another process holds
- **THEN** the file is kept

### Requirement: The release comparison reads a bounded tree and shows only its own commits

The release comparison SHALL stop reading a tree listing once it passes its file
limit, without holding the whole listing in memory. The release dialog SHALL show
the comparison only when it was computed for the plan commit and the released
commit the dialog displays, and otherwise SHALL say it is unavailable.

#### Scenario: A very large tree

- **WHEN** a change tree holds far more files than the limit
- **THEN** the comparison reports unavailable and reads no more than the cap plus one record

#### Scenario: The commits differ from the comparison

- **WHEN** the comparison names other commits than the dialog displays
- **THEN** the dialog says the comparison is unavailable and shows no change summary
