## Why

`console/web/chat.js` is the Console chat hub's panel module, and its first 60 lines decide which conversations exist and may be talked to: which recorded sessions are offered as conversations, how the selector orders them, the route that opens one, and whether the reply composer is offered. Four other files (`chat-switcher.js`, `agent-sheet.js`, `views/session.js`, `views/chat.js`) import these rules and so load the whole panel module for them, and `views/ticket.js` keeps its own copy of the conversation route because of that. The rules can only be reviewed inside the file that also holds the panel closure.

## What changes

Move the conversation-choice rules into their own small module and keep `chat.js` re-exporting every name, so no importer changes. `views/ticket.js` stops carrying a private copy of the conversation route and uses the shared one. Every runtime, role, order, route and reply rule stays exactly as it is. Ship the module in the installed payload and page and cover it with focused tests.

## Non-goals

No change to which sessions are offered, their order, the route text, the reply check or the server's own recheck before delivery; no change to chat send, receipts or authorization; no new feature; no dispatch, loop or session-wake changes.
