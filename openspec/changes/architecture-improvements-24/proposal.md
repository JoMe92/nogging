# Console chat image-data boundary

## Why

The Console chat hub's `scripts/lib/console_api_chat.py` is 897 lines and combines transcript access, pagination, runtime adapters and bounded inline-image data removal. Separating that last responsibility makes the chat reader easier to maintain. Unlike architecture improvements 19–23, this concerns server-side image payload handling, not time, row, status or question presentation.

## What Changes

- Isolate existing inline-image data removal in a focused server-side helper without changing behavior or bounds.
- Preserve the reader's existing entry point and ship the helper in installed distributions, with targeted regression coverage.

## Capabilities

### New Capabilities

None: this is a behavior-preserving internal refactor.

### Modified Capabilities

None.

## Impact

Console chat reader, targeted tests and package manifests. No change to chat send, authorization, receipts, identifiers, transcript access or public API.
