## Why

The Console chat hub depends on reliable API reads. `console/server/nogg-client.js` is 693 lines and mixes process execution with reusable reader lifecycle and fallback management, making that failure-sensitive path harder to review.

## What Changes

Isolate the persistent reader lifecycle behind a small injected interface without changing the Console's behavior, security boundary, or API contract.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None; existing contracts remain unchanged.

## Impact

Console server reader management, focused tests and package manifests. No changes to dispatch, loops, session wake, chat send or authorization.
