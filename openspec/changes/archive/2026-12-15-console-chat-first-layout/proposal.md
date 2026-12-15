# Console chat-first layout

## Why

The released `console-chat-ux` experience makes Chat available on desktop and
phone, but the 2026-12-15 screenshot review shows that the conversation is
still secondary. On desktop, navigation details, a full-width conversation
selector, explanatory copy, status and a large first/latest/unread summary
appear before the transcript. On a 360 × 760 phone viewport, that stack pushes
the messages below the fold. The owner wants the transcript to be the primary
full-height surface, like a phone chat app.

## What Changes

- Replace the tall pre-transcript stack with a compact header containing the
  conversation switcher and current read status.
- Fold first/latest/unread navigation into the transcript: keep the unread
  divider inline and provide compact jump-to-start and jump-to-latest controls.
- Let the transcript fill the available space between the compact header and
  the existing docked composer.
- Open at the newest message and smoothly follow new messages on a phone only
  while the reader is already at the latest message.
- Recheck the desktop and phone layouts with unsigned screenshots using
  synthetic or redacted conversation content.

## Capabilities

### Modified Capabilities

- `console-chat` — make the transcript the primary full-height chat surface
  while preserving bounded reads, cursor recovery, inert text rendering and
  the existing protected composer behavior.

## Impact

Console chat rendering and styles, rendered chat UI tests, `docs/console.md`,
and an unsigned screenshot re-acceptance report under `docs/acceptance/`.
Transcript APIs and stored unread cursors do not change.

## Constraints

Keep the existing CCU-004 gap recovery and read-cursor behavior, transcript
ordering and inert text rendering. Preserve every current send protection and
the existing step-up and confirmation mechanism without changing it. The
phone confirmation method remains an open Product Owner decision. Do not add a
Researcher role or speech output. Do not change dispatch, loops, session wake,
or Inbox behavior, and do not change external service or device settings.
