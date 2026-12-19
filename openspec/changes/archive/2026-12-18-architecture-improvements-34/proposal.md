## Why

The Console chat hub's waiting view surfaces sessions needing the owner's attention. `scripts/lib/console_api_attention.py` is 417 lines and combines six source readers, session classification and attention presentation. Separating its session reader makes the existing decision rules independently testable without changing what the owner sees.

## What Changes

Move session attention collection into a focused shipped helper while preserving the attention response, privacy and failure behavior. This is a behavior-preserving refactor, not a new feature.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None; existing contracts remain unchanged.

## Impact

Console attention reader, focused tests and package manifests. No changes to dispatch, loops, session wake or chat send.
