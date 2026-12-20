# Design: Console chat hub, stage 4

Checked against `develop` at d9710771. No new write path, no dispatch, loop or wake control, and no
change to how a message is sent.

## Decision 1: One message is read by its cursor, with a larger bound

A message's cursor is the byte offset after its transcript line. `nogg api chat <name> --message
<cursor>` finds the start of the line that ends at that offset (the existing line-start helper),
reads that one line, runs the same row adapter as the other chat reads (including the owner/input
sender rule for Planner and Lead conversations), the same redaction and secret scrub, and answers
`{identity, message}` with the text bounded at 128 KiB instead of 12 KiB. A cursor that is not the
end of a message line answers `message_missing`; other refusals reuse the read's codes
(`unknown_session`, `bad_cursor`, `transcript_missing`). The text is never written anywhere and the
answer is `Cache-Control: no-store`. The Console route `GET /api/v1/chat/<name>/message?cursor=<n>`
is authenticated like the other chat reads, shares their in-flight bound and in-flight de-duplication,
and adds no grant. 128 KiB stays under the 256 KiB line bound, so a line that the reader can parse at
all can be read in full up to that size; beyond it the row keeps its "shortened" note.

## Decision 2: The row asks, the page keeps the answer in memory

A message row with `cut: true` shows a small "Ganzen Text lesen" button next to the note. A tap
reads the route once. The full text replaces the row's text (rendered by the same Markdown renderer,
bounded at 128 KiB instead of 12 KiB for that row only) and the button goes away. The full text lives
in page memory for that row and survives repaints; leaving the conversation drops it. A failed read
keeps the shortened text and shows a fixed German line with a retry (no server text). The row's
cursor and the unread rules do not change: expanding is not reading and moves no cursor.

## Decision 3: The open conversation shows unread elsewhere on its title

The chat header's title button gets a small dot and the number of other conversations with unread
agent messages, from the shared `chatUnread` feed, excluding the open conversation. The accessible
name of the button says it ("… , 2 weitere ungelesen"). At zero nothing is shown. It is a mark on an
existing control, not a new control; the switcher sheet already lists which ones. It uses the 30 s
unread feed that exists; no new read.

## Decision 4: The resend wording

Docs only. The sentence says the resend is offered from 90 s after the unconfirmed answer until 8
minutes after the tap, inside the server's 10-minute in-memory repeat window, so within it a
delivered message is answered from the first result and not delivered again; a Console restart
inside that window forgets the key, and the owner then decides. The constants are unchanged.

## Test shape

TASK-HS4-002: small Python tests with transcript fixtures (the reader's own seams), one medium route
test with the stub `nogg`. TASK-HS4-003 and TASK-HS4-004: small tests with the fake DOM the
neighbouring chat tests use.
