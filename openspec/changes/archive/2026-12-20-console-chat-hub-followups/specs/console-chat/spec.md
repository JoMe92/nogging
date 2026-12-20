## ADDED Requirements

### Requirement: The model switch answers the browser in fixed words

The Console SHALL answer a model switch and a read of the model choices without any text that nogg
wrote for a restart failure or a model-table failure. A restart that failed after the choice was
recorded SHALL be named by a fixed notice that the choice applies at the next start. Every refusal
reason the Console knows SHALL map to its fixed reason word, and any other refusal to a generic one.

#### Scenario: A restart fails after the choice was recorded

- **WHEN** nogg reports a recorded choice with a restart error that names a host path
- **THEN** the answer holds no part of that text and says the choice applies at the next start

#### Scenario: Every refusal has a reason

- **WHEN** nogg refuses a switch for any reason the Console knows
- **THEN** the answer carries that reason's fixed word, and an unknown refusal carries the generic one

### Requirement: The own-image read tidies at a bounded pace and never serves an expired image

The Console SHALL tidy the image store on a read of the PO's own image at most once per minute, and on
every upload and send as before. It SHALL refuse an image past its life on read whether or not a tidy
ran. It SHALL remove leftover temporary index files at a tidy and SHALL log a failed index save without
an image id, a path or image data.

#### Scenario: Many reads in one minute

- **WHEN** the same sent image is read many times within one minute
- **THEN** the image folder is scanned at most once for those reads

#### Scenario: An image expires between tidies

- **WHEN** a sent image passes its 14 days and is read before the next tidy
- **THEN** the read answers "not found"

#### Scenario: A crash left a temporary index file

- **WHEN** a temporary index file older than one minute lies in the image folder at a tidy
- **THEN** it is removed and the index and the images are untouched

#### Scenario: The index cannot be saved

- **WHEN** a save of the index fails
- **THEN** one log line names the failure without an id, a path or image data, and sending and reading continue

### Requirement: Stopping a session removes its image copies

`nogg session stop` SHALL remove the stored-image copies in `.nogging/chat-images/` of the stopped
session's own recorded worktree, only when that directory is a worktree of this repository, without
following links and touching nothing else. A failure SHALL NOT fail or delay the stop.

#### Scenario: A Lead with images is stopped

- **WHEN** a Lead whose worktree holds image copies is stopped
- **THEN** the copies are gone, the folder's ignore file remains and the stop succeeds

#### Scenario: The folder is a link or not a worktree

- **WHEN** the recorded folder is a link, or its directory is not a worktree of this repository
- **THEN** nothing is removed and the stop still succeeds

### Requirement: Following a new message honours reduced motion

When the chat follows a new or sent message it SHALL scroll smoothly, and SHALL move at once when the
system asks for reduced motion.

#### Scenario: Reduced motion is requested

- **WHEN** a message arrives while the reader is at the latest message and the system asks for reduced motion
- **THEN** the transcript is at the latest message without an animated scroll
