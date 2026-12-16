# Design: console-chat-ux-1

## Context

Goal (1) of the Product Owner, 2026-12-13: the Orchestration Agent is fully
usable from the Console chat on the phone and feels like the Claude or
ChatGPT app. On 2026-12-16, with v3.33.0 live, the Product Owner called the
phone chat "currently barely usable". Rounds 13 and 14 already stopped the
poll from redrawing an unchanged transcript (TASK-AIG-001), made a send
that never left honest and kept its draft (TASK-AIG-003), and added the
send-refusal enrol hint (SPEC-2owtx). TASK-AIG-004 (the root Chat landing
with no readable Orchestration Agent conversation) was in flight when the
audit ran and merged during this planning (PR #928, develop `9d6f10dd`);
this change is based on it and does not touch that landing.

This change is a UX pass over the one generic chat view
(`console/web/views/chat.js`, the panel `console/web/chat.js`, the Reply
flow `console/web/chat-reply.js`, `console/web/chat-markdown.js` and
`console/web/views/chat.css` on the design-system tokens in
`console/web/css/tokens.css`), plus the per-runtime transcript adapters in
`scripts/lib/console_api_chat.py`. It stays generic per agent (goal 3):
nothing is specific to the Orchestration Agent or to one runtime outside
the adapters.

## Audit method

Base: develop `08b87193`. A throwaway harness in `/tmp` (not committed)
started the real Console server (`console/server/server.js`) with the real
web assets and a stub only for the `/api/` answers: one Claude
Orchestration Agent conversation of 63 messages (snapshot from cursor 21,
`older` 20) mixing short owner lines, a long agent answer with a heading,
a list, a pipe table, a fenced code line of 125 characters and a long URL,
two `[nogg …]` deliveries and their replies, consecutive agent messages,
times 41 minutes apart over two days; an empty Lead conversation; a Lead
whose read never answers. A Chrome DevTools Protocol driver opened it in
`chromium_headless_shell-1148` (Chromium 131) at 390x844, mobile,
touch, device scale 2, with a stored read cursor of 52, took screenshots
and read geometry with `getBoundingClientRect`. The keyboard was simulated
by focusing the text field and shrinking the viewport to 390x508 (844 less
a 336 px keyboard). Real-transcript counts were taken read-only from this
host's own Claude and Codex transcripts, counting row kinds only, never
printing text.

## Evidence

### E1: writing hides the conversation

- Idle dock: y645-776, 131 px: a two-line reason ("Antworte von diesem
  registrierten, angemeldeten Gerät. …", `chat-reply.js:102`,
  `messages.js:1308`) and a full-width "Antworten" button; typing needs a
  tap first.
- After "Antworten": dock y403-828, **425 px**; transcript **162 px**. The
  composer is an `h2` "Nachricht an nogg-orchestrator-example", a label,
  a two-line hint, a 5-row text field, a byte counter "0 / 4096" and a row
  with "Senden …" and "Abbrechen" (`chat-reply.js:169`, `:205-210`,
  `views/chat.css:99`).
- Keyboard open (390x508): `data-keyboard="open"`, header still 92 px,
  dock 425 px from y241 inside a 508 px viewport, transcript **26 px**,
  "Senden …" below the visible area; the dock scrolls on its own
  (`views/chat.css:87` `max-height: 85dvh`). The round latest control
  floats over the running strip.

### E2: unread messages are read before they are seen

- Stored cursor 52, newest message 63. 100 ms after open the stored cursor
  is **63**, no `.chat-unread-marker` and no `.is-unread` message exist
  (measured at 100 ms and 2.5 s).
- Cause: the first apply aligns to the end (`chat.js:338`), the resulting
  scroll event on a phone at the bottom advances the cursor to the latest
  (`chat.js:394`, also `:342-345` for new messages). "At the bottom" is
  treated as "has seen everything", although the 11 unread messages are
  above the visible area.
- Two new messages arriving while the reader is above: the latest control
  shows `↓` only (`chat.js:159`), no count; status and page title unchanged.
  The spec already asks for "a compact unread affordance [that] reports the
  new messages" (`openspec/specs/console-chat/spec.md`, *The phone
  conversation prioritizes transcript reading*).
- The divider's "mark read" button is `min-height: 2rem`, 32 px
  (`views/chat.css:74`), below the 44 px target; it could not be measured
  rendered because the divider never shows on a phone.

### E3: "Du" is often not the owner

- `claude_message`, `codex_message` and `pi_message` map every user-role
  row with text to `sender: "owner"` (`scripts/lib/console_api_chat.py:155-198`);
  `chat-history.js:25` accepts only `owner` and `agent`.
- Synthetic window: 10 of 18 "Du" bubbles carried `[nogg wake …]` or
  `[nogg keepwarm] No action. Answer "ok" …` (the latter followed by a
  Claude "ok").
- This host's largest Claude transcript in the main checkout's project
  (the orchestrator's): user-role text rows led by `<system-reminder>`
  1,326, `<task-notification>` 999, `isMeta` 351, compaction summaries
  46, `[nogg …]` deliveries 232, against 567 rows of plain text.
  Nogging's own deliveries all start `[nogg <kind> …]`
  (`scripts/lib/session_wake.py:450`, `session_warm.py:41`,
  `loop_runner.py:506`, `console_decision.py:218`, `scripts/nogg:8272`).
- Codex: each of the six newest rollouts on this host carries a user-role
  row starting `# AGENTS.md instructions`; the launch prompt is a user row
  too.

### E4: the transcript gets less than half the phone

At 390x844: app header y0-69; chat header y85-177 (92 px; the status
"Verbunden. Suche alle drei Sekunden nach neuen Nachrichten." wraps to three
lines, `views/chat.js:216`, `messages.js:1289`); running strip y185-233
(48 px, "Läuft gerade: Gerade läuft nichts."); transcript y241-645 =
**404 px, 48 %**; dock 131 px; phone bar 68 px. The pane is a bordered,
tinted box (`views/chat.css:6-15`) with `padding-inline-end` of 52 px
reserved for the latest control (`:135`): client width 356, agent text
**292 px** wide, owner bubble 257 px. Loading (a read that has not
answered after 1.5 s): header, one status line and an empty page; empty:
one line "Keine Nachrichten aufgezeichnet." in the pane.

### E5: long and code messages

The safe Markdown subset (`chat-markdown.js:13-55`) knows paragraphs,
lists and fenced code only: "## Offene Reviews" and each pipe-table row
render as literal paragraphs (measured). The code block is a flex row of
the `pre` and a 95x44 "Kopieren" button (`chat-markdown.js:216`,
`views/chat.css:24`): **189 px of 970 px** of code visible. Links stay
inert by design (TASK-CCC-001) and stay so here.

### E6: bylines

Every message carries sender and `dateStyle: 'medium', timeStyle: 'short'`
("Dec 17, 2026, 4:03 AM", `chat.js:104-117`), also for the second of two
consecutive agent messages; the locale is the browser's, not the
Console's German-first language (`messages.js:2476`). No day separator.

### E7: a sent message

After a confirmed send the dock shows a result notice
(`chat-reply.js:208-215`) and wakes the poll (`views/chat.js` `onSent`);
the message appears only once the agent's transcript records it, and a
reader above the end is not moved to it (`chat.js:342`, phone and at the
bottom only).

### E8: updates rebuild everything

`paint` empties the list and rebuilds every kept message with Markdown on
any change (`chat.js:273-305`, up to 1,000 messages,
`chat-history.js:12`); TASK-AIG-001 only skips unchanged polls. The phone
follow calls a smooth `scrollTo` and then sets `scrollTop` at once
(`chat.js:343-344`), which cancels the smooth scroll.

### Passed

No touch target in the opened view is under 44x44 px (all `a`, `button`,
`select`, `summary`, `textarea` and `input` measured); no document-level
horizontal scroll; the newest message is visible on open.

## Goals and non-goals

Goals: a composer that is always at hand and survives the keyboard; no
unread message lost; the true sender on every row; most of the screen for
the conversation; readable structured and code messages; chat-like times;
an immediate own message; smooth updates. All per agent, generic.

Non-goals: dispatch, loops and session wake (feature freeze); a Researcher
role; speech output (TTS); per-message terminal code; changes to the chat
read API's bounds, cursors or authentication; the send route, step-up,
idempotency, the confirmation step or dictation; TASK-AIG-004's landing;
the live acceptances CAX-010, CCU-002 and CVS-004.

## Decisions

### 1. The composer is one row that grows

The dock shows the text field and the send control directly, without the
"Antworten" step: a one-line field that grows with its text to a bounded
height, a 44 px send control, the dictation control as an icon when
available, and the byte counter only near the limit. The gated reason
moves into the confirmation it describes. The confirmation step, the
byte, empty and command-prefix checks, the form token, the idempotency
key and the dictation grant are unchanged; only placement and the drawn
elements change. With the keyboard open the dock may not exceed its idle
height plus the field's growth, so the transcript keeps at least 200 px at
390x508 and send stays visible.

### 2. Read means seen

On a phone a message counts as read once it has been fully inside the
transcript pane (or the pane's height, for a message taller than it). The
cursor advances to the last such message, never past an unseen one or an
open gap. Opening with unread messages places the unread divider near the
top of the pane when the unread run is taller than the pane; otherwise the
end is shown. The latest control carries the number of messages below the
visible area that are unread, and its accessible name says so. Desktop
keeps its explicit "mark read".

### 3. The adapter names the sender; the view stays generic

Each runtime adapter classifies a user-role row as `system` when it is
machine-made: a Nogging delivery (text starting `[nogg `), a row the
runtime marks as meta or as a compaction summary, a row whose text is only
harness tags (`<system-reminder>`, `<task-notification>`,
`<command-…>`, `<local-command-…>`), or an injected instruction block
(`# AGENTS.md instructions`, `<environment_context>`,
`<user_instructions>`). The API's sender becomes `owner`, `agent` or
`system`; the view shows `system` rows as one folded line ("Nogging" or
"System" and a short first line) that expands on tap, never as an owner
bubble, and they never count as unread. An assistant row is never
reclassified, and only these exact shapes move a row out of `owner`.
Folding hides nothing permanently. `[security]`: the shown sender is a
trust signal, so the classifier's rules are pinned by tests on real row
shapes.

### 4. The transcript owns the phone screen

One header row: the conversation name as the selector, a small status dot
with a short status word, and one overflow control for "Zum Anfang" and
the session details. The long polling sentence is announced, not shown.
The running strip appears only while something runs. The pane loses its
border, tint and reserved gutter; the latest control floats over the
content's end corner. Loading shows placeholder rows in the pane; the
empty state says that nothing was written yet and points to the composer
when the conversation can be answered. Target at 390x844 with the idle
composer: transcript at least 60 % of the viewport height, agent text at
least 90 % of the pane width.

### 5. More safe Markdown, never HTML

Headings (levels 1-6 rendered as one bold heading style), pipe tables (in
their own horizontally scrolling box), block quotes and horizontal rules
join the subset, built from allow-listed elements and text nodes only.
Links, images and HTML stay inert text. A code block spans the full
message width with "Kopieren" in a small row above it. `[security]`: the
parser reads untrusted transcript text.

### 6. Chat-style time

A day separator ("Heute", "Gestern", or a short date) precedes the first
message of each local day; each message shows a short time in the
Console's language; a message from the same sender within five minutes of
the previous one shares its byline. The full date and time stays
available as the `time` element's accessible name. When the transcript's
first message is loaded, a "Beginn des Gesprächs" marker precedes it.

### 7. The own message shows at once

After a send answered `started` or `queued`, the transcript shows the text
at its end as a pending owner bubble ("wird zugestellt") and scrolls to
it, also when the reader was above. When the next read brings an owner
message with the same text, the recorded message replaces the pending
one; an `unverified` result shows the bubble as unconfirmed with the
existing restore action. The pending text lives in page memory only.

### 8. Append, do not rebuild

A read that adds messages at the end appends their nodes and keeps every
existing node; a change of the unread cursor updates only the affected
markers. A full rebuild stays for a snapshot reset, an older page and a
filled gap. Following the latest message uses one smooth scroll.

## Proposals (not executable in this round)

- **Send without a confirmation screen.** Chat apps send on one tap. The
  in-app confirmation of each message is a security decision of
  console-chat-send-and-voice; dropping it or replacing it with an undo
  window needs a Product Owner security decision first.
- **A notification for a new agent message** while the Console is in the
  background, building on `console/web/notifications.js`; needs a decision
  on what may appear on a lock screen.
- **An "agent is working" line** at the end of the transcript, derived
  from the recorded session state; read-only, but it needs a reliable
  activity signal per runtime.
- **Search in a conversation** and **swipe between conversations**.
- **Rendering links** as tappable, after a security review of transcript
  URLs (TASK-CCC-001 keeps them inert).

## Seen, not acted on

- The main spec's *The chat view is read-only* still forbids a composer;
  the unarchived change console-chat-send-and-voice modifies it. This
  change only adds requirements and does not touch that one.
- Desktop does not follow a new message at the end (`chat.js:342` is
  phone-only); out of scope for the phone goal.
- The rendered check (`scripts/lib/console-chat-layout.mjs`) runs at
  432x900 and 360x760 only; tasks here add 390x844 where they measure.

## Rollout and recovery

Each task is a front-end slice except TASK-CPX-003, which also changes the
chat read API's sender values; the view accepts the new value and an old
view ignores rows it does not know (`chat-history.js:25`), so a Console
and web assets of different ages degrade to today's behaviour. The tasks
are serialized because they share `console/web/views/chat.css` and
`console/web/messages.js`. Any task reverts on its own.
