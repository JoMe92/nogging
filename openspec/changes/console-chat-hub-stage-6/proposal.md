# Console chat hub, stage 6: every runtime readable, every message kept, a stalled read never freezes the chat

## Why

The Product Owner (PO) goal: the orchestrator is fully usable from the Console on a phone (chat,
inputs and answers, every message received and none missed), it feels like a phone chat app, and
Planner and Lead conversations work the same. Stages 1 to 5 are archived. This stage walked that
goal once more with three independent read-only reviews (server delivery, client reading, phone
presentation), each required to reproduce a failing case or cite file:line. Every item below was
re-run or re-read by the planner on `develop` (4e88d7c2); candidates that could not be reproduced
are not listed. The walk found real gaps; the largest is that **no Codex conversation is readable
on this host**.

## What was found (the gaps)

1. **Codex conversations are unreadable (severe).** `console_chat_source.py:86` parses the first
   16 KiB of a rollout as the `session_meta` header. The installed Codex writes a header line of
   about 19 KB, so the JSON is truncated and the file never matches: 60 of the newest 60 rollouts
   on this host answer `transcript_missing`; 1010 of 1014 headers exceed 16 KiB. The lookup also
   gives up after 2000 directory entries (`MAX_CODEX_FILES`, line 20); with 2100 sessions on disk
   it answers `transcript_missing` too, and this host is at about half of it after 3.5 months.
   Codex is the default runtime of new Leads (PO decision 2026-12-12), so this breaks "Planner and
   Lead work the same". Fixtures in tests use a tiny header, which is why nothing caught it.
2. **Messages of other senders are drawn as "Du".** A Claude `cross-session-message` queued
   command maps to `owner` (`console_chat_sender.py:18` has no such tag and the opener carries
   attributes); in Codex, 107 of 1014 real rollouts hold machine rows (`<recommended_plugins>`,
   `<codex_internal_context>`, `<hook_prompt>`, `<send_user_message_queue>`) classified owner.
   The PO sees an agent's or a hook's words under their own name.
3. **A long stretch without a message answers a correct resume with a reset and a backwards
   cursor.** `console_chat_snapshot.py:34,67-68`: when the last 2 MiB hold no message (tool
   results), `latest = first`, the answer is `reset: true`, empty, with cursor 94 for a client at
   296. The client lowers its cursor and drops the loaded messages until "load missing". 4 of 83
   large Claude and 7 of 319 Codex transcripts on this host have such stretches.
4. **A Console send to a Planner or Lead may stay "Eingabe" and show twice.** The send receipt is
   `pending` until the delivery is verified (about 0.5 s); a 3 s poll in that window reads the
   delivered row as `input`, because `pending` is not in the sender rule
   (`console_chat_send.py:74`). The history never replaces a known cursor and `settlePending`
   runs only on live reads, so the row stays "Eingabe", unread, and the "Wird gesendet" bubble
   stays beside it. The same stale bubble remains when the row arrives through a gap or older
   page read (`chat.js:455`; reproduced: one real owner row, one pending bubble).
5. **A read that never answers freezes polling and sending for good.** `getJson` has no timeout
   (`views/chat.js:101`); the `reading` and `sending` locks (`views/chat.js:357-395`,
   `chat-reply.js:254`) are never released. Reproduced: 1 events call after 20 ticks and a
   `visibilitychange`; a hung send POST leaves the bubble on "Wird gesendet" and the tap dead. The
   other views end a read after 25 s. A Planner or Lead chat also starts its poll only after the
   sessions list answers (`views/chat.js:513,549-551`): with that read hanging, 0 polls and a
   disabled composer, while the orchestrator polls.
6. **A recovery larger than 1000 messages marks unseen messages read.** `trim('newer')`
   (`chat-history.js:96-99`) drops the oldest fetched pages and erases the gap with them; reproduced:
   a 22000-unit gap, recovery reports done with `gaps=[]`, the read cursor goes to the newest and
   1300 never-loaded unread messages are marked read.
7. **The reading position jumps.** Gap pages loaded under a reader who scrolled up (50 messages
   shift), a live message arriving while a page loads (one message), and every older page past
   1000 held messages (50 messages up) restore the position from the bottom distance
   (`chat.js:482-509`); reproduced for all three.
8. **"neu" in the switcher, nothing marked after opening.** A conversation this device never opened
   is marked from its first-seen baseline, but opening it stores the newest cursor as read and draws no
   divider (`views/chat.js:474`; reproduced: baseline 30, newest 80, 0 unread rows). The switcher
   also reads the sessions list once per page view (`views/chat.js:165-169`), so a new Planner never
   appears and "Erneut versuchen" re-reads nothing, against the 15 s rule in `docs/console.md`.
9. **Presentation.** Plain inline code that is not command-like is `white-space: pre` without a
   scroll box (`views/chat.css:35`): a 50-character path overflows a 390 px pane by 92 px and pans
   the transcript; a table with sentence cells is 1266 px wide (`white-space: nowrap`); the
   per-row unread dot hangs on the byline, which grouped follow-up rows omit
   (`chat-rows.js:104`), and has no accessible name. Markdown: a table after a paragraph line, a
   nested list, a 4-space fence in a list item and an underscore inside a word (`my_var`) render
   wrongly (`chat-markdown.js:9,10,100,125,212`).

## What changes

Ten tasks, one per capability, 40 to 140 production lines each, serialised where they share
files (see Dependencies in `tasks.md`).

## Seen, not planned

- **A reply draft is lost when the PO switches conversation** (`chat-reply.js:105`): a product
  decision (docs only promise "in the page's memory"); not planned until the PO says so.
- **ZWJ and bidi marks are stripped from messages** (`hidden-chars.js`), so a family emoji shows as
  three people: a deliberate smuggling defence of `architecture-improvements-9` Decision 4, mirrored
  in Python. Changing it needs a security decision of the PO; recorded for the next review.
- **Runtime question choices of a Planner or Lead are unnumbered bullets**
  (`console_chat_questions.py:48`) and are answered at the terminal by design.
- **Older pages rebuild every shown row**, the **1 MiB unread scan bound** and the **256 KiB line
  skip**: unchanged since stages 3 to 5; still no measurement.

## Not in this change (PO decisions)

- Pushes for Planner and Lead replies, the Researcher role, speech output, a local recognizer and
  routing for Codex or Pi. Dispatch, loops and session wake stay frozen (feature freeze); nothing
  here adds a feature to them: Codex support here is the read of an already recorded transcript.

## Impact

- Specs: `console-chat` (ADDED requirements).
- Code: `scripts/lib/console_chat_source.py`, `console_chat_sender.py`, `console_chat_snapshot.py`,
  `console_chat_send.py`, `console_api_chat.py`; `console/web/chat.js`, `chat-history.js`,
  `chat-reply.js`, `chat-markdown.js`, `chat-rows.js`, `views/chat.js`, `views/chat.css`.
- Docs: `docs/console.md`.
