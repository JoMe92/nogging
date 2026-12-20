## Why

`scripts/lib/console_api_chat.py` (463 lines) is the Console chat hub's transcript reader, and about 100 of those lines decide which file is a session's transcript: the exact recorded Pi file with its confinement and header checks, the bounded Codex session search, and the choice of reader for each runtime. These rules decide which file the hub may read for a conversation, yet they can only be read and tested through the whole reader, with its paging, receipts and unread scan.

## What changes

Move those lookup rules into their own small module and keep `console_api_chat.py` exposing every name it exposes today, so no importer or existing test changes. Every refusal code, bound and check stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to which transcript a session resolves to, to a refusal code, to chat send, receipts, senders, authorization or tokens; no new feature; no dispatch, loop or session-wake changes.
