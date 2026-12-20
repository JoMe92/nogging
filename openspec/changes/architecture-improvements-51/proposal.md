# Console chat message limits in one module

## Why

The Console chat hub's rules for what a message may be are written in three places. The size limit of 4096 bytes is a literal in `console/server/chat-send.js`, again in `console/server/chat-voice.js` and a third time as the reply dock's own constant in `console/web/chat-reply.js`; the refusal of a message that starts with `!` or `/` is a regex in the sender and a second, inline copy in the dock; the byte count is `Buffer.byteLength` on the server and a `TextEncoder` count in the page. If one copy drifts, the dock lets a message through that the server refuses, or the other way round, in code that guards chat send.

## What changes

Move the limit, the command-prefix rule and the byte count into one small shared module that the sender, the dictation draft and the reply dock call. Every limit, refusal, code, status and message text stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to a limit's value, to which text is refused, to receipts, senders, authorization, tokens or the audit; no new feature; no dispatch, loop or session-wake changes.
