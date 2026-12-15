# Design: copyable code in Console chat

## Context

Chat transcripts contain untrusted text from supervised agents. The Console
currently displays messages as plain text and offers a separate protected
Reply flow. Owners need to copy shell commands on desktop and phone without
turning transcript content into markup, links, messages, or session controls.

## Goals and non-goals

**Goals:** show Markdown inline code and fenced blocks clearly, make each
command easy to copy, preserve exact displayed code text, and keep copying
usable when the page is not in a secure context.

**Non-goals:** execute or submit commands; add message, authentication,
clipboard-permission, transcript API, unread-cursor or session behavior; render
Markdown links, HTML, images or other formatting; add speech output or a
Researcher role; change dispatch, loops or session wake.

## Decisions

### 1. Parse only inline code and fenced code

Recognize standard single-backtick inline spans and triple-backtick fenced
blocks. Render the code in distinct monospace elements with horizontal
overflow, preserved whitespace and no wrapping. Do not interpret other
Markdown. In particular, link syntax and HTML-looking text stay ordinary
transcript text. Use text nodes for every message part; never use an HTML sink.

Give every fenced block a **Kopieren** button. Give inline spans a button when
their trimmed text starts with `!`, `$`, `./`, `../` or `/`, or has a command
word followed by whitespace and arguments. Other inline code remains formatted
but has no copy control.

### 2. Keep the rendered and copied code identical

Apply the existing transcript text bounds and unsafe-control sanitization
before displaying code. Copy exactly the displayed body, excluding Markdown
delimiters and any fence language label. Preserve spaces and line breaks. Put
the button outside the code element so selecting or copying the element's text
never includes the button label.

### 3. Use clipboard access, then a selection fallback

On a deliberate button activation, use `navigator.clipboard.writeText` when
available. If the page is insecure, the API is absent, or the write fails,
select only that code element's contents so the owner can copy it with the
browser or phone's normal selection action. Show the short **Kopiert** status
and keep focus and transcript position stable. Do not request new permissions,
copy automatically, execute, submit, log or persist the code.

### 4. Keep code usable on a phone

Code elements scroll horizontally and never wrap mid-token. Copy controls
remain reachable next to their code and have a minimum 44 px touch target at
desktop and 360 × 760 phone sizes. A short rendered-browser acceptance checks
both viewports and confirms that horizontal code scrolling does not move the
transcript or its existing unread cursor.

### 5. Preserve every existing chat boundary

This is a display-only action. Do not change transcript selection, bounded
reads, the CCU-004 read cursor, authentication, enrolled-device checks, step-up,
send confirmation, send delivery, or session authority. A copied command is
never sent to an agent by Chat.

## Risks and trade-offs

- An agent can include a dangerous shell command → keep it visibly inert and
  require a separate owner action; Chat never runs it.
- Command-like inline text is ambiguous → use the explicit prefixes and
  command-with-arguments rule above, and leave other inline code without a
  copy button.
- Clipboard access can fail on plain HTTP → select only the code body and
  leave it ready for the browser's manual copy action.
- Adding controls beside inline code can crowd a narrow message → keep them
  compact, meet the 44 px target and verify the phone viewport.

## Migration

No persisted data or API change. Existing transcript messages continue to
render; supported code spans and blocks gain formatting and copy controls.
