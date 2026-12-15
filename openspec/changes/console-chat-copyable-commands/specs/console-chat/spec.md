## ADDED Requirements

### Requirement: Explicit shell blocks have individual copy controls

The Console SHALL identify only closed transcript code blocks labeled `bash`,
`sh` or `shell` (case-insensitive) as copyable shell commands. Each supported
block SHALL have its own explicit copy control. Unlabeled, unsupported-language,
unmatched or inline command text SHALL remain ordinary transcript text.

#### Scenario: An owner copies one of several shell blocks

- **WHEN** a transcript message contains two closed, supported shell blocks
- **THEN** each block has its own accessible copy action
- **AND** activating one copies only that block's displayed body, without its
  fence markers or language label
- **AND** its internal spaces and line breaks are preserved

#### Scenario: Transcript content is not a supported shell block

- **WHEN** a message contains inline commands, an unlabeled or unsupported
  fence, or an unmatched fence
- **THEN** the content remains ordinary transcript text with no copy action

### Requirement: Copying keeps transcript commands inert

Transcript text and command bodies SHALL be displayed as inert text with
unsafe controls removed. Copying SHALL require explicit activation, copy only
the displayed command body, and SHALL NOT execute, send, log or persist it.
Command text SHALL remain selectable if clipboard access is unavailable or
refused.

#### Scenario: Transcript markup and controls remain inert

- **WHEN** a message includes HTML-looking text or unsafe control characters
- **THEN** the Console displays it as sanitized text and creates no markup or
  action from that text
- **AND** copied content matches the displayed, sanitized command body

#### Scenario: Clipboard access is unavailable or denied

- **WHEN** an owner activates Copy command and the browser clipboard operation
  is unavailable or fails
- **THEN** the command remains visible and selectable
- **AND** an accessible status reports that copying failed
