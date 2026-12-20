## Why

`console/web/views/chat.js` is the Console chat hub's conversation view, and 592 lines hold one 360-line conversation closure plus three exported helpers that do not need it: `pinnedCards` (the Pi search requests and the question card pinned above the composer), `notRunning` (whether the reply composer is replaced by the fallback) and `askReference` (the fallback's prefill text). They can only be read and tested by loading the whole view, with its router, live client and every panel.

## What changes

Move those three helpers into their own small module and keep `views/chat.js` re-exporting each name, so no importer or existing test changes. Every card, check and text stays exactly as it is. Ship the module in the installed payload and page and cover it with focused tests.

## Non-goals

No change to the pinned cards, the question card, the reply check, the fallback text, chat send, receipts or authorization; no new feature; no dispatch, loop or session-wake changes.
