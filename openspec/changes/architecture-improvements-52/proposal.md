# Console session name rule in one module

## Why

The rule for what a session name may be is the identifier every Console chat read, send and answer carries, and it is written seven times as the same regex. On the server it sits in `console/server/action-body.js`, `console/server/pi-search.js` and, inside a path pattern each, in `console/server/routes/chat.js`, `routes/chat-send.js` and `routes/session.js`; in the page it sits in `console/web/router.js` and `console/web/question-card.js`. If one copy drifts, the page offers a conversation the server refuses, or the server accepts a name that the page would never build, in code that guards chat send.

## What changes

Move the rule into one small module that the server and the page both import, and have the seven sites use it. Every name accepted or refused, every route matched, every status, code and message stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to which names are valid, to the Python copies, to the other identifier rules (Bead id, change name, model name, the chat-send conversation target that also allows `:`), to authorization, grants, tokens or the audit; no new feature; no dispatch, loop or session-wake changes.
