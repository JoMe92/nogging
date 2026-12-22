# Make the phone chat a full-screen chat pinned to the newest message

## Why

Product Owner feedback on the Console chat with the Orchestration Agent on
the phone, 2026-12-16 (verbatim, German):

> Der Chat mit dem Orchestrierer soll im Vollbildmodus sein. Außerdem soll
> er immer bei der neuesten Nachricht sein, also quasi unten angeheftet.
> Und wenn man eine ältere sehen will, muss man hochscrollen.

> Aktuell muss man auch erst auf Antworten klicken, damit man überhaupt,
> Text schreiben kann. Der Textfeld, das soll immer da sein und es soll
> rechts einfach sein Sendesymbol haben.

> Sobald man gesendet hat, soll automatisch die Tastatur vom Handy zu
> Genauso wie bei Claude Code oder beziehungsweise bei der Claude App.
> Sobald man ins Feld drückt, geht die Tastatur hoch, man kann tippen.
> Sobald man sendet, geht die Tastatur runter. Man sieht, was gesendet
> wurde und was der Agent antwortet. Außerdem oben weniger Sachen, also
> dass das meiste wirklich nur Chatfenster ist und nicht oben zu viele
> Infos.

console-chat-ux-1 (TASK-CPX-001..008, all merged) already gave the chat a
compact composer row, a seen-based read rule, true senders, a one-row
header, readable Markdown, chat-like times, the sent message at once and
an append-only repaint. What is still missing, read on develop `91d58358`
(design *Evidence*):

- **The Console is still around the chat.** On a phone the app header,
  the bottom bar, the conversation selector, a status word and the
  running strip frame the conversation. Keyboard handling relies on the
  `interactive-widget=resizes-content` viewport hint, which iOS Safari
  ignores, and on a focus guess; nothing reads the visual viewport.
- **The view is not pinned to the newest message.** A phone opens a long
  unread run at the unread divider, not at the newest message; a new
  message is followed only on a phone; a composer that grows or a
  keyboard that opens does not keep the newest message in view; the
  latest control is a bare arrow with a count badge.
- **Older history needs a button.** Older messages load only through
  "Ältere Nachrichten laden" at the top of the transcript.
- **The composer still has friction.** Develop has had no "Antworten"
  step since v3.35.0, but the composer appears only after the first
  transcript read succeeds; an empty send is refused with a message
  instead of a disabled send icon; the confirmation replaces the row with
  a heading, a hint, the text, a reason and two buttons; and after a send
  the field takes the focus again, so the phone keyboard opens once more.

## What Changes

- **The composer is always at the bottom (TASK-CPY-001, [security]).** It
  is drawn with the conversation, before the first read answers: a text
  field with a round send icon on its right, the icon disabled while the
  field is blank. Enter adds a line; only the icon sends. The
  confirmation becomes one in-place, one-tap step that still shows the
  recipient and the exact text. After a started or queued send the field
  is empty and loses the focus, so the keyboard closes, and the
  transcript shows the sent message at its newest end. The send route,
  its checks and the server are unchanged.
- **The view is pinned to the newest message (TASK-CPY-002).** A
  conversation opens, and a return to it lands, at its newest message on
  every width. While the reader is there, new messages, the sent message,
  a growing composer and the keyboard keep it in view. Once the reader
  scrolls up nothing moves them; a "N neue Nachrichten ↓" control leads
  back.
- **A phone conversation is full screen with a slim header
  (TASK-CPY-003).** Below 768 px the Console's chrome is hidden while a
  conversation is open. The view fills the visible viewport with
  safe-area insets, follows the on-screen keyboard through the visual
  viewport, and the header is one row: back, the agent's name and one
  status dot, with everything else in its overflow menu. Desktop and
  tablet keep the Console shell and get the same slim header.
- **Older messages load on scroll up (TASK-CPY-004).** Scrolling up near
  the top loads the next older page by itself without moving what the
  reader sees; the button stays for keyboard use and after a failed read.

## Non-goals

- No change to the send route, the form token, the idempotency key, the
  enrolled-device and login checks, the byte, blank and command-prefix
  checks, or dictation and its step-up. No text-to-speech, no Researcher
  role.
- No dispatch, loop or session-wake feature (feature freeze in
  `AGENTS.md`); no server or API change; no change to the poll pace,
  the history bounds, the read cursor storage or the gap rules.
- No change to the chat landing (`#/chat` without a name), the Markdown
  renderer or the planning chat.

## Capabilities

### Modified Capabilities

- `console-chat`: the composer is always at the bottom and confirms in
  one tap; the conversation stays pinned to the newest message; a phone
  conversation is full screen with a slim header; older messages load on
  scroll up. Modified: the primary full-height chat surface (slim
  header) and TASK-CPX-002's unread requirement (an open lands at the
  newest message, the divider stays above it).

## Impact

- Code: `console/web/chat-reply.js`, `console/web/chat.js`,
  `console/web/views/chat.js`, `console/web/views/chat.css`,
  `console/web/css/shell.css`, `console/web/chat-switcher.js`,
  `console/web/messages.js`, and one small visible-viewport helper for the
  chat view.
- Tests: `console/test/chat.test.js`, `console/test/chat-send.test.js`,
  `console/test/chat-voice.test.js`, `console/test/shell.test.js`,
  `console/test/messages.test.js` (fake-dom, small), and the rendered
  layout check in `scripts/console-chat.test.sh`.
- Docs: `docs/console.md` (*Chat*, *Replying to the orchestrator, a
  Planner or a Lead*, *Chat-first layout*), `docs/security-model.md` (the
  confirmation's form).
- Order: every task follows TASK-AIK-005 (SPEC-2hwyq) of
  architecture-improvements-17, which follows TASK-AIK-001 (SPEC-p2v56);
  both rework `console/web/chat.js` and `console/web/views/chat.js`.
