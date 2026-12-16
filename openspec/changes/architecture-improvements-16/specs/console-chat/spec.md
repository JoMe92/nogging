## ADDED Requirements

### Requirement: The chat sender classifier stays linear in a row's length

`nogg api chat` SHALL decide whether a user-role row is shown as the owner
or as a system row in time that grows in step with the row's length, for
any row up to the transcript line bound. A row that is nothing but closed
harness tags and blanks SHALL stay a system row, and every other row SHALL
keep the sender it gets today. A Claude user row that holds only a tool
result SHALL NOT be shown as an owner message.

#### Scenario: A long row of unclosed harness tags

- **WHEN** a transcript holds a 256 KiB user row of repeated `<system-reminder>` openers without a closing tag
- **THEN** the row is classified as the owner within a few seconds
- **AND** the chat read answers within its deadline

#### Scenario: A row of closed harness tags

- **WHEN** a user row holds only closed `<system-reminder>` and `<task-notification>` tags and blanks
- **THEN** the row is a system row for the Claude, Codex and Pi transcripts

#### Scenario: A tool result row

- **WHEN** a Claude user row's content is only a tool result
- **THEN** the chat read shows no owner message for it

### Requirement: Chat Markdown parsing stays linear in a line's length

The chat's Markdown parser SHALL parse a heading line and a table
separator line in time that grows in step with the line's length, and
every message SHALL render exactly as before.

#### Scenario: A heading with a long blank run

- **WHEN** a message holds `# a`, 100,000 blanks and `x` on one line
- **THEN** it is parsed within two seconds

#### Scenario: A table separator with a long blank run

- **WHEN** a line with a pipe is followed by `-`, 100,000 blanks and `x`
- **THEN** the two lines are parsed within two seconds
- **AND** they do not render as a table
