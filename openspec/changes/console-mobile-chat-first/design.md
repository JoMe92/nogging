# Design: mobile-first Console conversations

## Context

The read-only `console-chat` capability already reads authenticated Claude and
Codex orchestrator transcripts through bounded snapshots and resumable events.
The existing page is linked from session details and supports phone scrolling,
but it lives inside the general Console shell. This change is about making the
conversation itself the primary phone surface without changing the transcript
contract or making it a control channel.

## Decisions

### 1. Prioritize the conversation within the existing route

Keep `#/chat/<name>` and existing session links stable. On phone widths, give
the message history the available viewport, move low-frequency session context
into a compact conversation header, and keep a clear route back to the Console.
Do not change the default Console landing route or desktop navigation.

The header identifies the session and runtime, exposes the current loading,
unavailable, or stale state, and shows unread count when the reader is away from
the latest message. The message area remains the main scroll region. Unread
navigation returns the owner to the newest messages without discarding history
before it is requested.

### 2. Preserve reading position and safe-area behavior

New transcript data follows the latest message only when the owner is already
at the bottom. Otherwise the view preserves the visible message position and
offers a compact unread affordance. Use the available phone viewport and safe
areas so the header, message history, and navigation remain reachable at 360
CSS pixels; account for browser viewport changes when mobile browser controls
or the on-screen keyboard appear. Do not introduce a composer or focusable
control that sends transcript text.

### 3. Keep the existing security and data boundaries

The page continues to use the current authenticated read-only transcript API,
session scoping, bounds, cursor persistence, sanitization, and inert text
rendering. Do not add a new route, server behavior, transcript storage, or
runtime interaction. A missing or unsupported transcript remains visibly
unavailable and never falls back to terminal output.

## Risks

- Mobile browser viewport and safe-area behavior varies. Verify representative
  narrow viewport and scrolling behavior in the existing browser test harness.
- A compact header can hide useful context. Keep session identity, runtime,
  freshness/unavailable state, and unread navigation visible or directly
  reachable.

## Non-goals

No change to the Console landing page, navigation model outside the chat route,
transcript API, desktop layout, message sending, steering, session lifecycle,
microphone, speech services, dispatch, loops, session wake, or inbox.
