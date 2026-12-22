# Make the phone chat with an agent feel like a chat app

## Why

Product Owner goal (1), 2026-12-13: the Orchestration Agent is fully usable
from the Console chat on the phone, and it feels like the Claude or ChatGPT
app: well designed, smooth scrolling, the first and last message and each
message's sender clearly visible, unread messages marked, and no message
missed. On 2026-12-16 the Product Owner called the phone chat "currently
barely usable" (v3.33.0 live).

A UX audit of the chat view at a 390x844 phone viewport (real Console server
and web assets, synthetic conversation, headless Chromium 131; method and
every number in `design.md`) found:

- **Writing hides the conversation.** After "Antworten" the dock is 425 px of
  844 and the transcript 162 px; with the on-screen keyboard open
  (390x508) the transcript is 26 px and "Senden" sits below the visible
  area (`console/web/chat-reply.js:169`, `:205-206`,
  `console/web/views/chat.css:87`).
- **Unread messages are marked read before anyone sees them.** A phone
  that opens a conversation with 11 unread messages lands at the bottom,
  and within 100 ms the stored read cursor jumps from 52 to 63; the unread
  divider never appears (`console/web/chat.js:217`, `:394`). The round
  "latest" control shows only an arrow, never how many messages are new,
  although the spec asks for a count.
- **"Du" is often not the owner.** Every user-role transcript row is shown
  as the owner: `[nogg wake]` and `[nogg keepwarm]` deliveries, Claude
  `<system-reminder>` and `<task-notification>` rows, compaction summaries
  and Codex's injected `# AGENTS.md instructions`
  (`scripts/lib/console_api_chat.py:155-198`). In this host's largest
  Claude orchestrator transcript, 1,326 system reminders, 999 task
  notifications, 351 meta rows and 232 `[nogg …]` deliveries would read as
  "Du".
- **The transcript gets less than half the screen.** App header, a 92 px
  conversation header whose status wraps to three lines, a 48 px "Gerade
  läuft nichts." strip, a 131 px dock and the phone bar leave the
  transcript 404 px (48 %); inside it a framed pane reserves a 52 px
  gutter, so agent text is 292 px wide on a 390 px phone.
- **Long and code messages are hard to read.** Headings and tables arrive
  as literal `## …` and `| … |` lines; a code block shows 189 of 970 px
  because its "Kopieren" button sits beside it.
- **Every message repeats a full date and the sender**, in the browser's
  locale rather than the Console's language, with no day separators.
- **A sent message is invisible until the agent's transcript records it**,
  and a reader scrolled up is not taken to it.
- **Any change rebuilds the whole list** (up to 1,000 messages), and the
  "smooth" follow is overwritten by an instant jump.

## What Changes

Eight small slices of the existing generic chat view, sorted by value:

1. The composer is always at hand as one compact row and stays usable
   above the on-screen keyboard; every send check and the in-app
   confirmation stay as they are.
2. Unread messages stay unread until they have been on screen: a phone
   opens at the first unread message, the read cursor follows what was
   seen, and the latest control shows how many messages are new.
3. Each message names its true sender: rows Nogging or the agent's harness
   injected are labelled as such and folded, never shown as the owner
   (`[security]`: the sender shown to the owner is a trust signal).
4. The conversation takes most of the phone screen: a one-line header, the
   running strip only when something runs, no framed pane or reserved
   gutter, and a loading and empty state inside the transcript.
5. Long and structured messages read well: headings, tables, quotes and
   rules render as safe inert elements, and code spans the full width with
   its copy control above it (`[security]`: renders untrusted text).
6. Times read like a chat: day separators, a short time in the Console's
   language, and one byline for a run of messages from one sender.
7. The owner's sent message shows at once as pending at the bottom and is
   replaced by the recorded one.
8. A new message is appended without rebuilding the list, and following
   the latest message scrolls smoothly.

Everything stays generic per agent (goal 3): sender classification lives in
the per-runtime adapters and reaches the view as one generic sender value.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: requirements for the compact composer, unread kept until
  seen, the true sender of each row, the phone space for the transcript,
  structured message rendering, chat-style times, the pending sent message
  and incremental updates.

## Impact

- `console/web/chat.js`, `console/web/chat-history.js`,
  `console/web/chat-markdown.js`, `console/web/chat-reply.js`,
  `console/web/views/chat.js`, `console/web/views/chat.css`,
  `console/web/running-strip.js`, `console/web/messages.js`.
- `scripts/lib/console_api_chat.py` (sender classification in the Claude,
  Codex and Pi adapters).
- `docs/console.md` (*Chat*, *Replying…*, *Chat-first layout*).
- Tests: `console/test/chat.test.js`, `console/test/chat-markdown.test.js`,
  `console/test/chat-send.test.js`, `console/test/messages.test.js`,
  `scripts/lib/console_api_chat_test.py`, the rendered checks in
  `scripts/lib/console-chat-layout.mjs` (`scripts/console-chat.test.sh`).
- No change to the chat read API's bounds, cursors, authentication, the
  send route, step-up, idempotency, the confirmation step, dispatch, loops,
  session wake or any terminal code.
