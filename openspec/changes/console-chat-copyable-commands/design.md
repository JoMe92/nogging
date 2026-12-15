# Design: calm, copyable Console chat

## Context

The 2026-12-15 phone review at 432 CSS px over HTTPS found four presentation
problems: Markdown is shown literally, jump controls cover or displace chat
content, both senders use heavy bordered cards, and the step-up code field
looks like the message composer. Transcript messages are untrusted agent text;
the existing Reply flow and its authentication and delivery checks are
separate from transcript display.

## Goals and non-goals

**Goals:** make the transcript read like a calm chat on desktop and phone,
render useful Markdown safely, make commands easy to copy, keep navigation out
of message text, and make code entry unmistakably different from message
composition.

**Non-goals:** execute or send a copied command; change transcript reads,
unread state, the read cursor, authentication, step-up, confirmation or
delivery; add Markdown links, images or HTML; add speech output or a Researcher
role; change dispatch, loops or session wake.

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

### 5. Make the step-up entry compact and unmistakable

Keep the existing step-up mechanism exactly as it is. Use a short input sized
for the current one-time code or pasted link, with a clear label identifying
it as the Console confirmation code. Do not style it like a multiline chat
composer. Keep a separate, visible message-composer area in the chat dock; it
remains locked until the current step-up succeeds. Keep the current cancel,
submit, verification and confirmation outcomes unchanged.

### 6. Verify screenshots with synthetic conversation data

Recheck desktop and phone renderings at 432 × 900 and 360 × 760. Include long
inline and fenced commands, bold and italic text, lists, multiple senders,
unread messages and the open step-up state. Use synthetic text only; do not
capture a real transcript, login code, device identifier or network address.
Keep the acceptance report unsigned.

## Task sequence and explicit dependencies

- `TASK-CCC-001` adds the safe Markdown and copyable-code rendering.
- `TASK-CCC-002` relocates the jump controls after the renderer is stable.
- `TASK-CCC-003` restyles the message bubbles after the transcript layout is
  settled.
- `TASK-CCC-004` makes the step-up presentation clear without changing its
  mechanism.
- `TASK-CCC-005` records screenshot re-acceptance after all four UI slices.

Each UI task shares the chat rendering or style surface with its predecessor,
so the implementation tasks are explicitly serialized. Screenshot acceptance
depends on each of them.

## Open Product Proposal

The Product Owner may consider whether a phone can confirm a message without
opening a terminal. This is only a proposal for a separate decision; this
change keeps the current step-up mechanism and requires no new phone-confirm
path.

## Risks and trade-offs

- Markdown parsing can expose hostile content if treated as HTML → create only
  allow-listed elements and text nodes; hostile tags and link syntax stay
  literal.
- A copied command can be unsafe → keep it visible and inert, and require a
  separate owner action; Chat never runs it.
- Inline copy buttons add controls to narrow lines → keep buttons compact and
  confirm their target size and reachability in both phone screenshots.
- A visible but locked composer could be mistaken as ready → label its gated
  state clearly and keep it separate from the code field.

## Migration

No persisted data or API change. Existing transcripts retain their order,
message bounds, sender, source time and read state.
