# Console chat transcript line processing boundary

## Why

`scripts/lib/console_api_chat.py` is 780 lines and combines secure transcript access, runtime adapters, pagination, and line processing. Isolating the bounded line decoding and queued-row deduplication makes the chat hub's read behavior easier to maintain and review.

## What changes

Move the existing line processing and queued-row deduplication into a small server-side module, preserving all externally observable behavior and existing reader seams. Include it in the installed payload. No spec-level behavior changes are intended.

## Non-goals

No change to chat sending, authorization, receipts, transcript path validation, sender classification, image stripping, question parsing, timestamps, pagination policy, UI, dispatch, loops, or session wake.

## Impact

The chat reader, its tests, and package payload are affected. A security review before merge is required: row cursors and sender attribution influence transcript presentation.
