# Console chat question parsing boundary

## Why

The Console chat hub depends on a 993-line `scripts/lib/console_api_chat.py` that combines transcript access, pagination, runtime adapters and question/answer parsing. The question parsing and pairing block is a cohesive bounded responsibility within this large module. Isolating it makes future chat maintenance easier without changing what the owner sees.

## What Changes

- Separate the existing runtime question and answer parsing and pairing logic from transcript reading, while keeping existing callers and installed distributions working.
- Preserve all current behavior, bounds, identifiers, sender classification, paging and security checks; add targeted regression coverage.

## Capabilities

### New Capabilities

None: this is a behavior-preserving internal refactor.

### Modified Capabilities

None.

## Impact

Console chat read implementation and tests, package payload manifests and packed-install checks. No change to chat send, authorization, receipts, the Console UI, or the public API. The question IDs are security-sensitive; review the refactor before merge.
