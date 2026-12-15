# Design: copyable commands in Console chat

## Context

Chat transcripts contain untrusted text from supervised agents. The Console
currently displays that text inertly and sends messages only through its
separate protected Reply flow. A copy affordance should help with deliberate
manual terminal use without turning transcript content into a control path.

## Goals and non-goals

**Goals:** make an explicitly marked shell block easy to copy, preserve its
visible text and line breaks, provide clear success and failure feedback, and
keep keyboard and screen-reader access.

**Non-goals:** execute commands, send copied text to an agent, copy arbitrary
message selections through a new action, parse general Markdown, add clipboard
permissions or browser storage, or change transcript, reply, session or phone
access behavior.

## Decisions

### 1. Only explicit shell fences receive a copy action

Recognize fenced blocks labeled `bash`, `sh` or `shell`, case-insensitively.
Other fenced blocks, inline command text, and unmatched fences remain ordinary
inert transcript text. Do not infer a command from a message prefix or from
unlabeled code. Each recognized block gets its own **Copy command** control;
messages with no recognized blocks keep their current text presentation.

### 2. Render both message text and commands as inert text

Split only the supported fence delimiters and language label from the message.
Render the surrounding text and command body through text nodes; never parse
HTML or render general Markdown. The command body shown to the owner is the
body offered to the clipboard, after the existing unsafe-control sanitization.
Preserve internal spaces and line breaks and exclude the fence delimiters.
The command remains selectable if copying is unavailable or refused.

### 3. Copy only on a deliberate button action

Use the browser clipboard API only after the owner activates that block's
button. Do not execute, submit, log, persist, or automatically copy the text.
Announce success or failure through a nearby polite live status, keep focus on
the button, and leave the visible command unchanged when access fails. Do not
add a fallback that changes browser permissions or hides the command.

### 4. Keep current chat protections

Copy controls do not change transcript bounds, unread cursors, phone scrolling,
authentication, enrolled-device checks, step-up, confirmation or message
delivery. Copying a shell block is not a Console send action and does not
change the existing refusal for messages beginning with command prefixes.

## Risks and trade-offs

- A malicious or mistaken command can still be copied → require a separate
  owner action, keep the full command visible, and never run it from Chat.
- Clipboard access can be unavailable outside a secure context or denied by
  the browser → leave the text selectable and announce the failure.
- Fence parsing can mistake malformed content for a command → recognize only
  closed, explicitly labeled shell fences and leave unmatched text untouched.

## Migration

No persisted data or API changes. Existing transcripts remain readable; only
messages containing supported shell fences gain copy controls.
