# Copy commands from Console chat

## Why

Commands from agents are difficult to select and copy on a phone. In particular,
long shell commands can wrap across lines, and selecting a command can include
nearby explanation or omit part of the command.

## What Changes

- Render Markdown inline code and fenced code blocks as visually distinct,
  monospace, horizontally scrollable text that does not wrap mid-command.
- Add one-tap **Kopieren** controls to every fenced code block and to inline
  code that looks like a shell command.
- Use the clipboard API when it works; otherwise select only the code text so
  it can be copied manually, including over plain HTTP. Show a short **Kopiert**
  confirmation.
- Keep all transcript content inert. Render with text nodes only; do not make
  Markdown links, HTML, or runnable controls from transcript text.
- Keep command copying separate from message sending and every session action.

## Capabilities

### Modified Capabilities

- `console-chat` — format code in chat and make commands easy to copy without
  interpreting transcript content.

## Impact

Console chat rendering and styles, rendered UI tests, and `docs/console.md`.
No transcript API, authentication, send, session, dispatch, loop, session-wake,
voice-output, or Researcher changes.
