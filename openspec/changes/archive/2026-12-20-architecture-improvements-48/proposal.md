## Why

`console/web/views/chat.js` (543 lines) is the Console chat hub's conversation view, and about 55 lines of it decide where the chat lands when no conversation is named: the newest readable orchestrator conversation opens, else the other conversations are listed, else the five-step guide appears, and a refused login sends the owner to the login page without guessing further names. These rules decide which conversation the owner is shown first, yet they can only be read and tested by loading the whole view with its router, live client and every panel.

## What changes

Move the landing rules into their own small browser module and keep `views/chat.js` rendering the same page for the same routes. Every request, address, message, list and guide stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to which conversation opens, to an address, a message text, a login redirect, chat send, receipts, senders, authorization or tokens; no new feature; no dispatch, loop or session-wake changes.
