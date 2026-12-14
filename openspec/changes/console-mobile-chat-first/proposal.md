# Mobile-first Console conversations

## Why

The Console can already show a bounded, read-only orchestrator transcript on a
phone, but the conversation shares the general Console shell and is not yet a
focused reading surface. When an owner opens a conversation from a phone, the
messages should take priority while session context and safe navigation remain
available.

## What Changes

- Make the existing transcript conversation a focused, mobile-first reading
  surface while preserving its desktop layout and deep links.
- Keep session identity, runtime, unread state, and the read-only boundary
  clear without spending most of the phone viewport on global navigation.
- Preserve the current bounded transcript and scroll behavior, including
  readable recovery when a conversation is unavailable.

## Capabilities

### Modified Capabilities

- `console-chat` — define the phone-first conversation reading experience.

## Impact

Console chat view and responsive shell styling, its browser tests, and
`docs/console.md`. No transcript format or API changes are expected. This work
adds no send or session-control path and does not change dispatch, loops,
session wake, or inbox behavior.
