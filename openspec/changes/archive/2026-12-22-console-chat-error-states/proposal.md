## Why

A transient Console restart can strand a conversation in a prominent error, and an already-open phone can keep running an older chat shell after a release.

## What Changes

- Preserve an open transcript and composer during transient read errors; retry and recover automatically, including first load and cursor recovery.
- Detect a new running Console build in an open page and offer a safe one-tap update; prevent stale shell assets being served after a restart.
- Preserve one-tap send, the mobile full-screen chat layout, and existing security checks. No dispatch, loop, session-wake, or voice-route features are added.

## Capabilities

### New Capabilities
- `console-chat-error-recovery`: Recover conversation reads without obscuring usable chat.
- `console-live-build-refresh`: Keep an open Console page and its shell current without losing a draft.

### Modified Capabilities

## Impact

Console web chat and its service worker, build status read, user-facing notices, and focused regression tests. CVD-001 (PR #977) already removes the dictation code and renders no microphone when neither recognizer is available; no duplicate voice task is planned. Its integration must precede release of this change.
