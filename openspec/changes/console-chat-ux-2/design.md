# Design: console-chat-ux-2

## Context

Product Owner feedback of 2026-12-16 on the Console chat with the
Orchestration Agent on the phone (quoted in `proposal.md`): full screen,
always at the newest message, older messages by scrolling up, a text field
that is always there with a send icon on its right, the keyboard closing
after a send, and almost nothing above the conversation.

console-chat-ux-1 (TASK-CPX-001..008) is merged and is the base. This
change builds on it and does not redo it: the composer row, the seen-based
read rule, the system rows, the one-row header, the Markdown blocks, the
day labels, the pending sent message and the append-only repaint stay.
architecture-improvements-17 is in flight on the same files:
TASK-AIK-001 (SPEC-p2v56, closed, not yet in develop) reuses date
formatters and freezes the history's ordered list in `console/web/chat.js`
and `console/web/chat-history.js`; TASK-AIK-005 (SPEC-2hwyq, open) splits
the chat view's landing and conversation into two functions, builds the
chat route's error answer once and names the panel's scroll end and list
lookup once. Every task here therefore starts after TASK-AIK-005, and its
line references below (develop `91d58358`) move with that refactor.

The chat view is `console/web/views/chat.js` (header, dock, poll), the
panel `console/web/chat.js` (transcript, scroll, unread), the Reply flow
`console/web/chat-reply.js` (composer, confirmation, send), the styles
`console/web/views/chat.css`, and the shell `console/web/shell.js` with
`console/web/css/shell.css`.

## Evidence

Read on develop `91d58358`.

### E1: the composer

- TASK-CPX-001 (commit `3ae23b27`, released in v3.35.0) removed the
  "Antworten" step: a ready conversation shows the row at once. The
  Product Owner still saw that step on 2026-12-16, so their Console was
  probably serving an earlier build (a server that was not restarted, or
  the service worker's cached shell, `console/web/sw.js`). TASK-CPY-001
  records the running build on the phone before and after.
- The dock is created only inside the first read's success path and only
  when the conversation can be answered (`console/web/views/chat.js:281`).
  A slow, busy or failed first read shows no composer at all.
- A blank draft is refused with a text after the tap
  (`console/web/chat-reply.js:213`); the send icon is never disabled.
- The confirmation clears the row and shows an `h2`, the recipient line,
  the exact text, the two-line reason and two buttons
  (`console/web/chat-reply.js:277-279`).
- After every send the composer is redrawn with the focus in the field
  (`console/web/chat-reply.js:271`, `refocus: true`), so the keyboard
  opens again; a started or queued send also adds a notice above the row,
  although the pending message in the transcript already shows it
  (TASK-CPX-007).

### E2: pinning

- On a phone an unread run taller than the pane opens at the unread
  divider (`console/web/chat.js:586`), not at the newest message.
- A new message is followed only on a phone
  (`console/web/chat.js:591`, `wasAtBottom && isPhone()`).
- Nothing reacts to a change of the pane's height: a composer that grows
  or a keyboard that opens leaves a reader who was at the end above it.
- "At the end" is computed only just before a read is applied; there is
  no record of whether the reader left the end on purpose.
- The latest control is a 44 px round "↓" with a count badge
  (`console/web/views/chat.css:205`); the words "neue Nachrichten" exist
  only in its accessible name.

### E3: the Console around the chat

- The view's header holds a hidden heading, the conversation selector, a
  status dot with a word, an overflow menu and the live status sentence
  (`console/web/views/chat.js:121-144`); the running strip sits below it
  (`:317`). Above it the shell keeps its app header, and below 768 px its
  fixed bottom bar (`console/web/css/shell.css:56-72`).
- The phone keyboard is handled by the viewport hint
  `interactive-widget=resizes-content` (`console/web/index.html:5`) and a
  focus guess that hides the bottom bar (`console/web/shell.js:159-162`).
  iOS Safari ignores the hint: the keyboard overlays the layout viewport
  and only the visual viewport shrinks, so a bottom-anchored composer can
  sit under the keyboard. No code reads `visualViewport`.

### E4: older history

- Older messages load only through the "Ältere Nachrichten laden" button
  at the top of the list (`console/web/chat.js:473`). The page read
  already keeps the distance from the end (`console/web/chat.js:614`,
  `:628`).

## Decisions

### Decision 1: the composer is part of the view and confirms in one tap

The dock is drawn with the conversation view, before the first read
answers, so the field is there from the first paint. Until the first read
names the conversation the field and the icon are inactive; for a
conversation that cannot be answered (a Pi orchestrator, a specialist) the
dock shows one short line saying so instead of disappearing.

The send icon is disabled while the field is empty or blank, and enabled
as soon as it holds text; the existing checks still run on tap, because a
disabled control is a courtesy, not a check. Enter adds a new line on
every width and nothing sends from the keyboard, so a phone keyboard's
return key can never send by accident; desktop keeps the same rule as
today (no shortcut).

The in-app confirmation stays, because it is the control chosen in the
chat-hub decisions (enrolled, logged-in device plus an in-app confirm, no
per-message code). It becomes one in-place step: the field keeps the exact
text, read-only; one line above it names the recipient ("An Claude in
nogg-orchestrator-… senden?") with "Senden" and "Zurück". One tap on
"Senden" sends; "Zurück" returns to editing with the same text. The longer
reason becomes the confirmation's accessible description and stays in
the docs. Recipient and exact text remain shown as text, so
`docs/security-model.md` stays true; `confirmed: true` is still set only
by that tap.

After a started or queued send the field is emptied, blurred so the phone
keyboard closes, and the transcript goes to its newest end, where the
pending message (TASK-CPX-007) shows what was sent; no extra notice above
the row. An unverified send also empties and blurs the field and keeps its
notice and the restore action. A refusal keeps the text and shows its
reason; the field does not take the focus back on its own. The focus moves
into the field only when the owner taps it.

This touches the send handler and the confirmation, so TASK-CPY-001 is
`[security]` and needs a security review before merge.

### Decision 2: pinned is the reader's own state, the end is the default

The panel keeps one "pinned" state. It is true after an open, a return, a
jump to the latest and any scroll by the reader that ends at the newest
message (the existing at-the-end tolerance), and false after a scroll by
the reader that ends above it. Programmatic scrolls never change it.

- An open, a switch of conversation and a return to the conversation
  route land at the newest message on every width, also when unread
  messages lie above. This replaces TASK-CPX-002's phone exception that
  opened a long unread run at the divider. The read rule of TASK-CPX-002
  is unchanged: only what has been shown counts as seen, so unread
  messages above stay unread and the divider stays in the transcript where
  the reader finds it by scrolling up.
- While pinned, a new message, the pending sent message, a repaint and a
  change of the pane's size (keyboard, composer growth, rotation) keep
  the newest message in view. The size change is observed on the pane
  (`ResizeObserver` where present, the window's resize otherwise).
- While not pinned, nothing moves the view: no new message, read repaint,
  older page or size change. The latest control becomes a small pill above
  the composer that reads "N neue Nachrichten ↓" when unseen messages lie
  below and "↓" otherwise; its accessible name stays as in TASK-CPX-002.
  A tap lands at the newest message and pins again.
- The Console coming back to the foreground keeps the state: a pinned
  reader is brought to the newest message, including what arrived while
  the page was hidden; a reader who scrolled up stays where they were.
  This is our reading of "returning to it": a route return lands at the
  newest, a quick app switch does not yank a reader who was reading older
  messages.

Considered and rejected: a bottom-anchored layout with
`flex-direction: column-reverse`. It pins without code, but the sign and
origin of `scrollTop` in a reversed scroller differ between engines and
versions, it breaks the panel's geometry-based seen rule and the
reading order for assistive technology, and earlier iOS Safari releases
had scroll bugs with it. `overflow-anchor` is not used either: iOS Safari
support is not dependable, and Chrome's automatic anchoring would fight
the panel's own position keeping. The pane gets `overflow-anchor: none`
and keeps one explicit rule everywhere: keep the end when pinned, keep the
distance from the end when content is added above, keep the position
otherwise.

### Decision 3: full screen on phones, the same slim header everywhere

Below 768 px (the Console's existing phone width) an open conversation is
full screen: the shell's app header, its bottom bar and the running strip
are not shown, the view fills the visible viewport and pads the top and
bottom safe-area insets (`viewport-fit=cover` is already set). The shell
carries a full-screen mark while a conversation is shown; leaving the
route, or a render of another view, clears it, so the Console comes back
unchanged.

The view's height follows the visual viewport: on `visualViewport` resize
and scroll it takes the visual viewport's height and offset, so the
composer sits directly on the keyboard on iOS Safari as on Android
Chrome; without `visualViewport` it uses `100dvh` (`100vh` as the last
fallback). The document itself never scrolls in full screen.

Desktop and tablet (768 px and up) keep the shell with its rail or drawer:
the conversation already takes the full height there (TASK-CCL-001), and
the navigation is useful on a large screen. Hiding the chrome there would
add a second way back without a gain. The slim header is the same on every
width, so there is one header to build and test.

The header is one row: a back control, the agent's name (role and runtime,
for example "Orchestrator · Claude") and one small status dot whose state
is its accessible name; the live region still announces the full status
sentence. Everything else moves into the overflow menu (⋯): the
conversation switcher, "Zum Anfang", the session details and what is
running now. The status word and the running strip are no longer shown in
the header area. Notices that need the owner (login, offline, HTTPS) still
appear below the header while they apply.

Back returns to the previous Console page when there is one in this tab's
history, else to "Wartet auf dich" (`#/cockpit`), never to the chat landing,
which would open the orchestrator conversation again.

### Decision 4: older messages load on scroll up

When the reader's own upward scroll brings the top of the loaded
transcript within one pane height, the panel reads the next older page,
one read at a time. After the page is drawn, the distance from the end is
restored, so the message in view stays where it was (the existing rule of
the button read). An open, a repaint or a short transcript never triggers
it, only an upward scroll by the reader. A failed read shows its error and
the "Ältere Nachrichten laden" button and is not retried automatically;
the button also stays for keyboard users. Gaps, the read cursor and the
history bounds are unchanged.

## Risks

- **Pinning on real phones.** Momentum scrolling on iOS reports scroll
  events late; the pinned state is updated only from the reader's own
  scroll, and a resize while pinned scrolls to the end after layout. The
  rendered layout check cannot run on this host (no working Chromium,
  TASK-CPX-001's discovery), so each Lead records a check on a real phone
  or a working Chromium in its Bead note.
- **Full screen hides navigation.** The back control and the overflow menu
  are the way out on a phone; both are 44 px targets and keyboard
  reachable.
- **Security review.** TASK-CPY-001 changes the confirmation's form and the
  send handler's surroundings; the review checks that no path sends without
  the confirm tap of the exact shown text and that a disabled icon is never
  the only check.

## Dependencies

All four tasks edit `console/web/views/chat.css`, and all but TASK-CPY-004
edit `console/web/messages.js` and `console/web/views/chat.js`; TASK-CPY-002
and TASK-CPY-004 edit `console/web/chat.js`. They are serialized in value
order: TASK-CPY-001 → TASK-CPY-002 → TASK-CPY-003 → TASK-CPY-004. Every
task also depends on TASK-AIK-005 (SPEC-2hwyq), which follows TASK-AIK-001
(SPEC-p2v56).

The delta modifies two `console-chat` requirements. "The selected
conversation is the primary full-height chat surface" is in the main spec.
"An unread message stays unread until it has been seen" comes from
TASK-CPX-002 (console-chat-ux-1, complete but not yet archived) and says a
phone open shows the divider; Decision 2 replaces only that open position
and keeps the rest of the requirement word for word. Archive
console-chat-ux-1 before this change: until then `openspec validate`
reports that the archive would refuse this delta.
