# Proposal

## Why

`console/web/chat.js` is 665 lines and still combines transcript panel state with the separate session-status and unanswered-question presentation used by the chat view. A small seam keeps the phone-first chat hub easier to maintain.

## What Changes

- Separate the session-status and unanswered-question display from transcript panel orchestration without changing behavior.
- Preserve the existing imports, accessibility, links and installed assets.

## Capabilities

### New Capabilities

None. This is a behavior-preserving refactor.

### Modified Capabilities

None. No specification-level behavior changes.

## Impact

Console web chat and focused tests, including the installed Console asset path. No API, sending, authorization, receipts or product features change.
