## ADDED Requirements

### Requirement: Chat code is distinct, scrollable and easy to copy

The Console SHALL render inline code and fenced code blocks as visually
distinct monospace text with preserved whitespace, horizontal scrolling and no
wrapping. Every fenced block SHALL have a copy control. An inline span SHALL
have a copy control when its trimmed text starts with `!`, `$`, `./`, `../` or
`/`, or has a command word followed by arguments.

#### Scenario: An owner reads and copies shell commands

- **WHEN** a message contains fenced commands and command-like inline code
- **THEN** each command has a one-tap **Kopieren** control
- **AND** activating it copies exactly the displayed code text without
  Markdown delimiters
- **AND** long code scrolls horizontally without wrapping on desktop and a
  360 × 760 phone
- **AND** each copy control has a 44 px or larger touch target

#### Scenario: An inline code span is not command-like

- **WHEN** inline code has no shell prefix, executable path or command with
  arguments
- **THEN** it remains visually distinct code and has no copy control

### Requirement: Chat copying works without clipboard permission

After an owner activates a copy control, the Console SHALL use
`navigator.clipboard` when available. If the page is insecure, the API is
unavailable or the write fails, it SHALL select only the matching code text so
the owner can copy it manually. Both paths SHALL show a brief **Kopiert**
confirmation and SHALL keep the transcript position stable.

#### Scenario: Clipboard is unavailable over plain HTTP

- **WHEN** an owner copies code from a plain-HTTP Console page
- **THEN** the matching code text is selected without selecting its button or
  neighboring message text
- **AND** the Console shows **Kopiert**

#### Scenario: Clipboard writing is available

- **WHEN** an owner activates a copy control in a secure context
- **THEN** only that code element's displayed text is written to the clipboard
- **AND** the Console shows **Kopiert**

### Requirement: Transcript code stays inert

The Console SHALL build transcript text and code from text nodes only. It SHALL
NOT interpret Markdown links or HTML, execute copied commands, send copied
commands to an agent, or log or persist copied text. Existing transcript
sanitization and the CCU-004 read cursor SHALL remain in effect.

#### Scenario: A transcript contains hostile markup or link syntax

- **WHEN** a message includes HTML-looking text, a script-looking element or
  Markdown link syntax beside inline or fenced code
- **THEN** all source text remains inert and no image, link or executable
  element is created
- **AND** any copied code matches its displayed sanitized text

#### Scenario: A command is copied while chat protections are active

- **WHEN** an owner copies a command while using Chat
- **THEN** no message is sent and no session action occurs
- **AND** existing send authorization and unread-cursor behavior are unchanged
