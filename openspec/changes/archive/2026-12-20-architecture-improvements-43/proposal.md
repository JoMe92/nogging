## Why

`scripts/lib/console_api_chat.py` (525 lines) is the Console chat hub's transcript reader. About 90 of those lines are the backward reading rules: the line-start search, the lookback that decides whether an answer's question lies earlier in the transcript, and the page reader that walks backwards in chunks within a scan budget. They decide which older messages the chat shows and which an answer may show without its question, yet they can only be reviewed inside the file that also holds descriptor opening, source lookup, the snapshot and the unread entry points.

## What changes

Move the backward reading rules into their own module and keep the reader's private names, limits and callable seams working. Every limit, chunk, boundary, cursor and fail-closed rule stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to a limit, cursor, message, page boundary, source verification, receipt, sender rule or send path; no new feature; no dispatch, loop or session-wake changes.
