# Design: calm, copyable Console chat

## Context

The 2026-12-15 phone review at 432 CSS px over HTTPS found presentation
problems: Markdown is shown literally, jump controls cover or displace chat
content, and both senders use heavy bordered cards. The owner also wants to
reply from an enrolled, logged-in phone without opening a terminal for each
message. Transcript messages remain untrusted agent text; chat display,
message confirmation and delivery checks must stay distinct.

## Goals and non-goals

**Goals:** let an enrolled owner reply from a valid Console login after an
in-app confirmation, make the transcript read like a calm chat on desktop and
phone, render useful Markdown safely, make commands easy to copy, and keep
navigation out of message text.

**Non-goals:** execute or send a copied command; change Console-login expiry,
device enrolment or revocation; change step-up for privileged actions other
than chat sending; change transcript reads, unread state, the read cursor or
chat target eligibility; add Markdown links, images or HTML; add speech output
or a Researcher role; change dispatch, loops or session wake.

## Decisions

### 1. Render a small Markdown subset as safe DOM

Render paragraphs, explicit line breaks, inline code, fenced code blocks, bold
and italic emphasis, and ordered or unordered lists. Build elements and text
nodes from parsed source; use `textContent` for all transcript text. Never use
`innerHTML`, render HTML passthrough, create links or images, or turn transcript
text into controls. Unsupported Markdown syntax, including link syntax, stays
visible as inert text. Apply the existing transcript bounds and unsafe-control
sanitization before rendering.

Render code in visually distinct monospace elements with preserved spaces,
horizontal scrolling and no wrapping. Every fenced block gets a **Kopieren**
button. Inline code gets one if its trimmed text starts with `!`, `$`, `./`,
`../` or `/`, or has a command word followed by arguments. Other inline code
remains formatted without a copy action. Buttons stay outside code text.

### 2. Copy by clipboard or exact text selection

After a deliberate button action, use `navigator.clipboard.writeText` when it
is available. On plain HTTP, when the API is unavailable, or when writing is
denied, select only that code element's contents so the owner can use the
browser or phone's normal copy action. Copy only the displayed code text,
excluding Markdown delimiters and fence labels; preserve its spaces and line
breaks. Both paths show a short **Kopiert** confirmation, keep focus stable,
and do not move the transcript. Do not request new permissions, copy
automatically, execute, submit, log or persist the code.

### 3. Put jump controls outside the reading surface

Remove the separate row that pushes the transcript down. Keep **Zum Anfang**
in the compact conversation header. Place **Zur neuesten Nachricht** in a
reserved lower corner of the transcript as a small round floating button. Show
it only when the reader is not at the bottom. The reserved corner and adequate
inset keep it clear of every bubble. Preserve the existing cursor behavior.

### 4. Give agent and owner messages different weight

Agent messages use the full available message width without heavy borders or a
side bar. Owner messages use a compact, right-aligned bubble. Sender and time
remain visible in small subdued text. Use comfortable line length and spacing
that work at desktop and 360 CSS px phone widths. Preserve the existing
content order, source times, unread marker and selection behavior.

### 5. Send chat messages from the enrolled, logged-in device

A valid Console login on an enrolled device is sufficient to prepare a chat
send. Remove the terminal-code step-up from the chat-send path only; the owner
still reviews the recipient and exact message in a Console confirmation and
must explicitly confirm each send. Keep the message composer and confirmation
separate. A cancelled confirmation sends nothing.

Keep the existing login expiry and device-revocation behavior. Immediately
before delivery, retain the CSRF and same-origin checks, bounded message size,
recorded-target eligibility and readiness checks, idempotency, and audit
record. Pass message text through standard input only, never command-line
arguments, environment variables, files or logs. Do not retain message text in
the audit. An unverified delivery is not retried. Other privileged actions
continue to require their existing step-up.

This supersedes only the per-message terminal-code step-up in the prior chat
send plan; it does not weaken the user's Console login or enrolled-device
checks.

### 6. Treat a stolen unlocked phone as able to send

A stolen phone that is unlocked and still has a valid enrolled-device login
can send messages after the in-app confirmation. The existing login expiry,
device-revocation path and send audit are the mitigations. The design does not
add a per-message terminal-code gate or claim that confirmation prevents a
person holding the unlocked phone from sending.

### 7. Verify screenshots with synthetic conversation data

Recheck desktop and phone renderings at 432 × 900 and 360 × 760. Include long
inline and fenced commands, bold and italic text, lists, multiple senders,
unread messages and the in-app send-confirmation state. Use synthetic text only; do not
capture a real transcript, login code, device identifier or network address.
Show the in-app message confirmation, not a terminal-code prompt. Keep the
acceptance report unsigned.

## Task sequence and explicit dependencies

- `TASK-CCC-004` changes chat sending to enrolled-device login plus in-app
  confirmation and precedes the presentation tasks.
- `TASK-CCC-001` adds the safe Markdown and copyable-code rendering.
- `TASK-CCC-002` relocates the jump controls after the renderer is stable.
- `TASK-CCC-003` restyles the message bubbles after the transcript layout is
  settled.
- `TASK-CCC-005` records screenshot re-acceptance after all four UI slices.

The send task blocks the Markdown and layout tasks so the owner can use the
phone workflow first. The presentation tasks are serialized where they share
the chat surface. Screenshot acceptance depends on the send and all three
presentation tasks.

## Risks and trade-offs

- Markdown parsing can expose hostile content if treated as HTML → create only
  allow-listed elements and text nodes; hostile tags and link syntax stay
  literal.
- A copied command can be unsafe → keep it visible and inert, and require a
  separate owner action; Chat never runs it.
- Inline copy buttons add controls to narrow lines → keep buttons compact and
  confirm their target size and reachability in both phone screenshots.
- An unlocked enrolled phone can be stolen and used to send → retain login
  expiry, device revocation and an auditable send record; confirmation is not
  treated as protection from a person holding the unlocked phone.

## Migration

No persisted data or transcript-read API change. Existing transcripts retain
their order, message bounds, sender, source time and read state. Chat sends
rely on the existing Console login and enrolled-device records.
