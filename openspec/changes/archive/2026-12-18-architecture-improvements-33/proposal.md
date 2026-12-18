## Why

The Console chat hub relies on live session state. `scripts/lib/console_api_watch.py` is 430 lines and combines connection recovery, cache refresh, timing and event comparison. Isolating the comparison makes its existing behavior independently testable without changing the live protocol.

## What Changes

Move the watch snapshot comparison and event selection into a focused, shipped helper. Preserve every emitted event and the existing watcher lifecycle. No user-facing behavior or spec-level contract changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None; this is a behavior-preserving refactor.

## Impact

Console watch implementation, focused watch tests and package manifests. No dispatch, loop, session wake or chat feature changes.
