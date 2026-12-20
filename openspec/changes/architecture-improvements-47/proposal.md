## Why

`scripts/lib/console_api_chat.py` (386 lines) is the Console chat hub's transcript reader, and about 125 of those lines decide what a conversation shows when it opens or resumes: the tail window and its cut line, the older boundary, the redacted resume window, and the choice between a snapshot, a gap and a reset. These rules decide which messages the chat shows and whether the reader must page back before it trusts a cursor, yet they can only be read and tested through the whole reader, with its descriptor opening, source lookup, receipts and unread entry points.

## What changes

Move the snapshot and resume rules into their own small module and keep `console_api_chat.py` exposing every name it exposes today, so no importer or existing test changes. Every answer shape, bound, cursor, `older`, `gap` and `reset` value stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to which messages a conversation shows, to a cursor, a bound, a refusal code, redaction, chat send, receipts, senders, authorization or tokens; no new feature; no dispatch, loop or session-wake changes.
