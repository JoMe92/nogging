## ADDED Requirements

### Requirement: A Codex conversation can be read whatever its header size or the number of sessions

The Console SHALL find the rollout of a Codex orchestrator, Planner or Lead whatever the size of its
header line (up to 1 MiB) and however many sessions are recorded.

#### Scenario: A real-sized header

- **WHEN** the rollout's first line is 19 KB
- **THEN** the conversation opens and its messages are read

#### Scenario: A very large session directory

- **WHEN** more than 2000 sessions are on disk and the target lies in the day directory of its start
- **THEN** it is found; an ambiguous or missing match still answers `transcript_missing`

### Requirement: A row that is not the owner's is never drawn as the owner

A Claude cross-session message and a Codex row made by the runtime or a hook SHALL be System rows,
and a text the owner typed SHALL stay "Du".

#### Scenario: A cross-session message

- **WHEN** a Claude transcript holds a `cross-session-message` queued command
- **THEN** it is one System row and never "Du"

#### Scenario: Codex machine rows

- **WHEN** a Codex user row starts with `<recommended_plugins>`, `<codex_internal_context …>`, `<hook_prompt …>` or `<send_user_message_queue …>`, or is marked not client authored
- **THEN** it is a System row, and a human row stays "Du"

### Requirement: A quiet stretch never moves a cursor backwards

A resume whose cursor lies inside the transcript SHALL never answer `reset` or a lower cursor because
the newest bytes hold no message.

#### Scenario: Tool results only after the last message

- **WHEN** 2.4 MB of tool rows follow the newest message and the client resumes at that message
- **THEN** the answer has no reset, no message and a cursor not below the client's
- **AND** a message arriving afterwards is delivered

### Requirement: A Console send settles however its row arrives

In a Planner, Lead or specialist conversation, the Console's own send in flight SHALL be drawn as
"Du" from its first read, and its "Wird gesendet" bubble SHALL settle once on its row however the
row arrives.

#### Scenario: A poll inside the delivery window

- **WHEN** the row of a send whose receipt is still `pending` is read
- **THEN** it is "Du" and the bubble settles, not shown twice

#### Scenario: The row arrives by a gap read

- **WHEN** the row is loaded by a gap, older-page or latest read
- **THEN** the bubble settles and one row shows

### Requirement: A stalled read ends instead of freezing the chat

A chat read and a send SHALL end after 25 s and release their lock so the poll and the resend carry
on; a Planner or Lead chat SHALL poll and enable its composer without waiting for the session list.

#### Scenario: A read never answers

- **WHEN** an events read gets no answer
- **THEN** it ends at 25 s as a failed read and the next poll runs

#### Scenario: A send never answers

- **WHEN** the send POST gets no answer
- **THEN** it ends as unconfirmed, the text is not lost and the resend uses the same key

#### Scenario: The sessions list never answers

- **WHEN** a Lead conversation opens while that list hangs
- **THEN** its transcript polls and its composer works

### Requirement: A very long recovery never marks unseen messages read

When a recovery holds more than the retained messages, the range it dropped SHALL stay a marked
missing range and the read cursor SHALL never pass its start.

#### Scenario: A gap of more than 1000 messages

- **WHEN** a recovery fetches more than the bound
- **THEN** the dropped oldest range is shown with "Load missing messages" and no unloaded message is marked read

### Requirement: The reading position holds across loads

A gap, older or latest read SHALL keep the message at the top of a scrolled-up reader at the same offset.

#### Scenario: Loads under a scrolled reader

- **WHEN** gap pages load, a live message arrives meanwhile, or older pages pass 1000 held messages
- **THEN** the reader sees the same message at the same offset

### Requirement: The switcher's "neu" and the open conversation agree

Opening a conversation marked "neu" SHALL mark the same messages unread, and the switcher SHALL list
current sessions.

#### Scenario: First open of a marked conversation

- **WHEN** a never-opened conversation with baseline 30 and newest 80 is opened
- **THEN** the messages after 30 are unread with the divider

#### Scenario: A new Planner appears

- **WHEN** the switcher opens more than 15 s after its last read, or "Erneut versuchen" is tapped
- **THEN** the sessions list is read again

### Requirement: Code, tables and unread marks fit a phone

Inline code, table cells and unread marks SHALL fit a 390 px pane without sideways panning of the
transcript, and every unread row SHALL carry a named mark.

#### Scenario: A long path in a message

- **WHEN** a message holds a 50-character inline path
- **THEN** the transcript does not scroll sideways

#### Scenario: A burst of unread messages

- **WHEN** three grouped agent rows are unread
- **THEN** each carries the mark and its accessible name

### Requirement: Agent markdown renders as written

A table after a paragraph line, a one-level nested list, a fence inside a list item and an underscore
inside a word SHALL render as written.

#### Scenario: Common agent output

- **WHEN** text has `Results:` directly above a table, `- a` with an indented `- b`, an indented fence in `1.`, or `my_var`
- **THEN** a table, a nested list, a code block with Kopieren, and the word `my_var` are shown
