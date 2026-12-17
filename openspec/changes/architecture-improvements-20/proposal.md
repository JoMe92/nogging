# Proposal

## Why

`console/web/chat.js` is 752 lines and combines panel state, scroll and read handling with the markup for several transcript row types. A small presentation seam makes the phone-first chat easier to maintain without changing its behavior.

## What Changes

- Separate the existing transcript row presentation from panel orchestration, preserving its DOM, accessibility and interaction contracts.
- Keep the existing time presentation seam, read state, message classification, sending and API behavior unchanged.

## Capabilities

### New Capabilities

None. This is a behavior-preserving refactor; no spec delta is needed.

### Modified Capabilities

None.

## Impact

Console web chat and its focused tests; installed Console assets if the new module requires explicit packaging. No API, security policy, or product feature changes.
