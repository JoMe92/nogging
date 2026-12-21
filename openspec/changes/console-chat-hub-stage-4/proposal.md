# Console chat hub, stage 4: close the three gaps a code walk still finds

## Why

The Product Owner (PO) goal: the orchestrator is fully usable from the Console on the phone (chat,
inputs, every message received, none missed), with smooth scrolling, the first and last message and
the sender clearly visible, and unread messages marked. Stages 1 to 3 and the follow-ups are
archived. This change walks that goal once more through `console/web`, `console/server`,
`scripts/lib/console_api_chat*.py` and their tests, and plans only what the code shows is still
missing. It is small on purpose: most of the goal is already built and tested.

## What was walked and found fine

- **Received, none missed.** Cursor polling at 3 s (15 s when quiet), a read on every return to the
  page, gap and reset recovery with up to 10 recovery pages, the stored read cursor, "Zum Anfang",
  the folded first message above unloaded history, and a push for new Orchestrator replies
  (`notifier.js`, owed until the 5-minute device gap passes).
- **Inputs.** Text, voice, images, runtime questions with choices, prefill, the not-confirmed resend
  (stage 3).
- **Scrolling.** The pane keeps its own scroll (`overscroll-behavior: contain`), the view follows the
  visual viewport, a pinned reader follows new messages, a reader above the end gets the "N neue
  Nachrichten ↓" pill, older pages load on the reader's own upward scroll, with the reading anchor.
- **Sender and unread.** A frozen sender table (Du, Eingabe, agent, system), a byline on every
  message except same-sender follow-ups within 5 minutes, a day label, an unread divider and per-row
  marks, conversation marks in the switcher, a count on the Chat destination.

## What was found (the gaps)

1. **A long message cannot be read in full.** An agent message above 12 KiB is cut by the reader
   (`console_chat_display.safe_text_cut`) and again in the page (`safeChatText`); the row ends with
   the word "shortened" (`chat.cut`) and offers nothing more. No route returns the rest. A plan or
   report from the orchestrator over 12 KiB is therefore received only in part.
2. **On a phone the open conversation hides that another one has unread messages.** Below 768 px the
   open chat is full screen: `shell.css` hides the header and the bottom bar, where the Chat count
   lives. The conversation's own header carries no mark; `chatUnread` feeds only the switcher sheet.
   A Lead's or Planner's reply is invisible until the PO opens the sheet. The existing scenario "A
   Lead writes while the owner reads the Orchestrator" holds only inside the sheet.
3. **The resend sentence is too strong.** `docs/security-model.md` and `docs/console.md` say the
   resend "never delivers it twice". The code (`chat-pending.js`) offers it 90 s after the answer and
   only until 8 minutes after the tap, inside the server's 10-minute in-memory window; a Console
   restart inside that window forgets the key (discovery on SPEC-m36gh).

## What changes

- **Wording** (TASK-HS4-001): the two docs state the window and the restart caveat exactly.
- **A shortened message can be read in full** (TASK-HS4-002 [security], TASK-HS4-003): a new
  read-only route returns one message's text, up to 128 KiB; the row gets "Ganzen Text lesen".
- **The open conversation shows unread elsewhere** (TASK-HS4-004): a dot and count on the title.

## Seen, not planned

- **Older pages rebuild every shown row.** `readPage` repaints with `rebuild: true` (a deliberate
  choice of `console-chat-ux-1`, Decision 8). No test or measurement shows a visible stall on a
  phone, so nothing is planned; if the PO sees stutter when reaching the top of a long chat, that is
  the first place to look.
- **A transcript line over 256 KiB is skipped** by `parse_lines` with no placeholder. In practice
  these lines are tool results, not messages; no case of a lost message is shown. Not planned.
- **The unread read is bounded** (1 MiB scan, 12 conversations); an out-of-reach position is
  "unknown" and neither marked nor pushed. Decided in `console-chat-hub-stage-3`; unchanged.

## Not in this change (PO decisions)

- A terminal confirmation ("waits for a confirmation at the terminal") cannot be answered from the
  Console; answering it would be keystroke injection, a security decision for the PO.
- Opening a conversation at its first unread message instead of the newest (decided otherwise by
  TASK-CPY-002).
- Pushes for Planner and Lead replies; the Researcher role, speech output, a local recognizer and
  routing for Codex or Pi. Dispatch, loops and session wake stay frozen.

## Impact

- Specs: `console-chat` (one ADDED), `console-chat-unread-reach` (one ADDED).
- Code: `scripts/lib/console_api_chat.py`, `console_chat_display.py`, `console_chat_snapshot.py`
  (or a small sibling module), `scripts/nogg` (one `--message` flag), `console/server/routes/chat.js`,
  `console/web/chat-rows.js`, `chat.js`, `chat-routes.js`, `views/chat.js`, `messages.js`,
  `views/chat.css`.
- Docs: `docs/security-model.md`, `docs/console.md`, `docs/console-api.md`.
