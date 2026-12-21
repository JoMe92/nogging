# Console chat hub, stage 5: the newest message stays reachable in a very long conversation

## Why

The Product Owner (PO) goal: the orchestrator is fully usable from the Console on a phone (chat,
inputs and answers, every message received and none missed), it feels like a phone chat app (smooth
scrolling, the first and the last message reachable, the sender clear, unread marked), and Planner
and Lead conversations work the same. Stages 1 to 4 are archived. This change walks that goal once
more through `console/web`, `console/server`, `scripts/lib/console_api_chat*.py`, `docs/console.md`
and the tests, and plans only what a failing case proves. The walk found one gap; the rest holds.

## What was walked and found fine

- **Received, none missed.** Cursor polling (3 s, 15 s when quiet), a read on every return to the
  page, gap and reset answers, up to 10 recovery pages and a retry, the stored read cursor,
  a bounded snapshot with the folded first message, older pages of 50 on the reader's own upward scroll.
- **Inputs and answers.** Text, images, runtime questions with choices, prefill, the unconfirmed
  resend; voice waits for the PO.
- **Sender, unread, scrolling.** One frozen sender table, a byline per sender change, day labels,
  an unread divider and per-row marks, switcher marks, the title mark of stage 4, a pinned reader,
  the "N neue Nachrichten ↓" pill, a long message read in full.
- **Planner and Lead.** The same panel, history, gap and unread code serve every role; the sender
  rule differs only by the receipt match (`console_api_chat.sent_only`).

## What was found (the gap)

**A reader who pages far up loses the range to the newest message without a mark.** The browser
keeps at most 1000 messages (`MAX_RETAINED_MESSAGES`, `console/web/chat-history.js`). Paging older
beyond that pushes the newest ones out and records them as a loadable gap, so `docs/console.md`
("older or newer ones that leave it stay loadable from the same controls") promises them back. But
`trim('older')` records the gap only from the kept end to the newest message *still held*, and
every further page moves that end down: the range above the first dropped batch is forgotten.

Reproduced with a fake transcript of 3000 messages (one every 10 cursor units): snapshot of 100,
then 20 older pages, then a live message at 30010. Result: the retained messages end at 29000, the
one gap is `{after: 29000, before: 29500}`, and after that gap is filled the list reads
`…29490, 29500, 30010` with no gap: the messages 29510 to 30000 are neither shown nor marked
missing, and nothing offers them. The newest retained message is far from the newest message, yet
"Zur neuesten Nachricht" goes to the retained end and says it arrived (`chat.jumpedLatest`), and
the ↓ pill is hidden at the end of the loaded list. Only leaving and reopening the conversation
repairs it. Even with the gap recorded correctly, the way back is up to 20 taps on "Load missing
messages", one page each.

## What changes

- **TASK-HS5-001** [standard]: the history keeps one missing range from the kept end up to the newest
  message however far the reader paged; "Zur neuesten Nachricht" and the ↓ pill re-read the bounded
  latest snapshot when the newest message is outside the loaded messages, and show it. Reading
  position state and unread marks do not move by the jump. `docs/console.md` says so.

## Seen, not planned

- **Older pages rebuild every shown row** (`readPage` repaints with `rebuild: true`). Still no
  measurement shows a stall on a phone; no change.
- **The unread read is bounded** (1 MiB scan, 12 conversations; out of reach is "unknown" and not
  marked): decided in `console-chat-hub-stage-3`, unchanged.
- **A transcript line over 256 KiB is skipped**; only tool results reach that size. Unchanged.

## Not in this change (PO decisions)

- Pushes for Planner and Lead replies, a terminal confirmation answered from the Console, the
  Researcher role, speech output, a local recognizer and routing for Codex or Pi. Dispatch, loops and
  session wake stay frozen.

## Impact

- Specs: `console-chat` (one ADDED requirement).
- Code: `console/web/chat-history.js`, `console/web/chat.js`, `console/web/views/chat.js`,
  `console/web/messages.js` (only if a line is needed).
- Docs: `docs/console.md`.
