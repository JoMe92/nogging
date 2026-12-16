## ADDED Requirements

### Requirement: The live session stream reads liveness once per rebuild

`nogg api watch` SHALL read the liveness of all sessions once at the start
of each rebuild of its sessions data (the first snapshot, a full rebuild
and a rebuild after a record or events file changed) and SHALL classify
every session of that rebuild against that one set. Its snapshot and change
events SHALL equal, for the same session records and the same backend
answers, those it emitted before this change.

#### Scenario: One liveness read per rebuild

- **WHEN** the stream builds its first snapshot over a store whose listed sessions are several open and several recently ended sessions
- **THEN** the session records and the session backends are read for liveness once for that snapshot, not once per listed session

#### Scenario: A rebuild after a change reads liveness once

- **WHEN** the events files of two running sessions change and the stream rebuilds
- **THEN** liveness is read once for that rebuild and only those two sessions are classified again

#### Scenario: Same events as before

- **WHEN** the stream runs over a fixed store and fixed tmux and herdr answers
- **THEN** its snapshot and change events equal those of the stream before this change

#### Scenario: A session that ends between rebuilds

- **WHEN** a running session ends after a rebuild has read liveness
- **THEN** the next rebuild shows it as ended

### Requirement: Owner-facing text is cleaned by one hidden-character rule

Every place that cleans or refuses hidden characters in text the Console
shows the Product Owner, or sends to an agent, SHALL take them from one
rule: every character of Unicode category `Cc`, `Cf`, `Zl` or `Zp`, held in
one Python module and one Console module. Each place SHALL keep its own
line-feed, tab, replace-or-refuse and length choices, and the `nogg` side
SHALL clean again what a Console script cleaned.

#### Scenario: Format characters the old sets missed

- **WHEN** a Bead title, a Bead note, a session excerpt, a plan document, a diff line or a chat transcript holds U+00AD, U+180E, U+2060, U+FEFF, U+FFF9 or the tag character U+E0041
- **THEN** none of them appears in the text the `nogg api` verbs answer

#### Scenario: Line feeds are kept where they were kept

- **WHEN** a multi-line passage is quoted into a "Neue Idee" prefill or a chat message keeps its lines today
- **THEN** its line feeds survive, carriage returns are normalised as today, and every other hidden character is removed

#### Scenario: A refusing path still refuses

- **WHEN** a chat message sent from the Console holds a format character
- **THEN** the send is refused as before

#### Scenario: Ordinary text is unchanged

- **WHEN** the read verbs answer over the fixtures of their existing golden tests
- **THEN** the answers equal the golden files

#### Scenario: One definition

- **WHEN** the Python modules and Console scripts that clean owner-facing text are inspected
- **THEN** none of them defines its own set of hidden characters; each uses the shared rule
