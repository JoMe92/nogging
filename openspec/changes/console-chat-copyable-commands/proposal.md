# Copy commands from Console chat

## Why

Agent conversations often include shell commands that the owner needs to run
manually. The transcript currently shows every message as plain text, so
copying a command means selecting it by hand and risks including surrounding
explanation or missing part of a multi-line command.

## What Changes

- Recognize shell commands only inside explicitly language-labeled `bash`,
  `sh`, or `shell` fenced blocks in transcript messages.
- Display those blocks as inert, selectable text with a separate copy action
  for each block.
- Report copy success or failure accessibly and keep the command visible when
  the browser denies clipboard access.
- Keep transcript reads, session authority and the existing chat send flow
  unchanged. Copying never runs or sends a command.

## Capabilities

### Modified Capabilities

- `console-chat` — show explicitly fenced shell command blocks with a manual
  clipboard action while retaining safe text rendering.

## Impact

Console chat rendering, its rendered UI tests and `docs/console.md`. No API,
session, clipboard-permission, authentication or send endpoint changes.
