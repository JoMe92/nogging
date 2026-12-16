## Why

On 2026-12-16 the Product Owner reported that the chat microphone asks for a terminal login code. This contradicts the 2026-12-15 decision that an enrolled, logged-in phone should use chat directly. Sending already follows that decision; dictation does not.

## What Changes

- Allow local dictation in the chat composer without a terminal step-up, while retaining the same logged-in owner and enrolled-device identity checks as chat send.
- Apply the same identity rule to opt-in cloud dictation, retaining explicit per-utterance in-app consent and the default-off setting.
- Remove the dictation-only code prompt and update the applicable Console and security guidance; preserve other users of step-up.
- Cover server and browser behaviour and require security review before merge.

## Capabilities

### New Capabilities
- `console-chat-voice-direct`: direct, protected dictation into the chat draft.

### Modified Capabilities

None.

## Impact

Console chat voice routes, request validation, composer and voice controls, server and web tests, Console and security documentation. No TTS, dispatch, loops, session wake or device enrollment redesign.
