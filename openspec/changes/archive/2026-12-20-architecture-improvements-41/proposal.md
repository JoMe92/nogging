## Why

`console/web/chat.js` holds the Console chat hub's transcript panel in one 500-line `createChatPanel` closure. About 70 of those lines are the display-only entries for texts the owner just sent: the list of pending entries, the settle, answer, drop and fade rules, and the node that draws one. The rules decide what the owner sees after a send, yet they can only be reviewed inside the scroll, paint and unread code around them.

## What changes

Move the pending-sent-text rules into their own module and keep the panel's public surface and the `PENDING_MARK_MS` export working. The panel keeps painting, scrolling and focus. Every state, mark, timer and identifier stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to what is sent, to receipts, to sender classification or to any text, mark or timer; no new feature; no dispatch, loop or session-wake changes.
