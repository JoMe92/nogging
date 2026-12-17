# Console chat source-time boundary

## Why

The Console chat hub's `scripts/lib/console_api_chat.py` is 924 lines, combining transcript access, pagination, runtime adapters and source-time normalization. Isolating the small, pure normalization responsibility makes that reader easier to maintain without changing what the owner sees. This is server-side normalization, not the client-side presentation extracted in architecture-improvements-19.

## What Changes

- Separate the existing recorded source-time normalization into a focused Python module, keeping existing callers and installed packages working.
- Preserve all current behavior and cover the boundary with targeted tests.

## Capabilities

### New Capabilities

None: this is a behavior-preserving internal refactor.

### Modified Capabilities

None.

## Impact

Console chat read implementation and tests, package payload manifests and packed-install checks. No change to chat send, authorization, receipts, identifiers, transcript access or the public API.
