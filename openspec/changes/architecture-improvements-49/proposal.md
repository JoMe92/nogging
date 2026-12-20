## Why

The Console chat hub's server takes a text, a voice recording and an owner's consent as JSON bodies, and each of those parsers opens with the same lines: read the body as JSON, refuse anything that is not an object, and build the same 400 refusal. The same copy sits in the action body parser, so the one rule "a request body is one JSON object, or a plain refusal" is written four times and can drift, in code that guards chat send.

## What changes

Move that rule into one small shared server module and have the four parsers call it. Every body accepted, every refusal, status, code and message stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to which message, recording, consent or action a request may carry, to a limit, a code or a message text, to receipts, senders, authorization or tokens; no new feature; no dispatch, loop or session-wake changes.
