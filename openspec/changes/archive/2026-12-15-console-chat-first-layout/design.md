# Design: Console chat-first layout

## Context and evidence

The unsigned screenshot review in
`docs/acceptance/2026-12-15-console-chat-ux.md` used synthetic conversation
data at 1366 × 860 desktop and 360 × 760 phone viewports. It records that the
session-details link, title, selector, displayed-session line, read-only
explanation, status and first/latest/unread summary precede the transcript.
The review notes that the transcript begins below most of the desktop window
and below the fold on the phone. The images `desktop-01-chat-default.png` and
`phone-01-chat-default.png` show this stack. The existing docked composer is
already reachable and protected; this change adjusts its surrounding layout
only.

A discovery on the completed composer task also records that its keyboard and
sticky positioning behavior is best proven in a live phone viewport, rather
than by assertions about CSS source. This plan uses rendered UI tests for
observable chat states and screenshot re-acceptance for the visual viewport.

## Goals and non-goals

**Goals:**

- Make the current transcript the main, full-height content on desktop and
  phone.
- Keep conversation selection, current status, unread navigation and the
  protected composer reachable without stacking large summary panels above
  the messages.
- Open at the newest message and smoothly follow it on a phone when the reader
  is already at the latest message.
- Preserve the reader's position when older messages are being reviewed.

**Non-goals:**

- No changes to transcript APIs, bounded history, reconnect gap recovery,
  cursor advancement, unread storage or message sanitization.
- No changes to sending, authentication, enrolled-device checks, step-up,
  confirmation, CSRF, same-origin, idempotency, target checks, readiness,
  audit or delivery behavior.
- No new session role, speech output, dispatch, loops, session wake or Inbox
  behavior; no external service or device changes.

## Decisions

### 1. Keep only the conversation controls in the compact header

Put the existing conversation switcher and a concise current read status in
one compact header. Remove the large standalone conversation summary and the
repeated explanatory lines from the area above the messages. Keep any
session-details navigation as a compact secondary link that does not take over
the chat heading. Loading, empty, stale and error states remain distinct and
readable without restoring the tall stack.

### 2. Make the transcript the expanding viewport region

Use the available page height for a scrollable transcript between the compact
header and the existing composer dock. On desktop, the transcript should
receive the remaining main content height. On phone, it should remain the
dominant surface above the dock and phone navigation, including when a new
message arrives. The composer remains below the transcript and retains its
current layout and gated states.

### 3. Put boundary and unread navigation inside the transcript

Remove the first/latest summary card. Keep the existing unread divider before
the first unread message. Provide compact Jump to start and Jump to latest
controls adjacent to or within the transcript. Keep their existing cursor
semantics; jumping does not mark messages read except through the existing
read-cursor behavior. Do not drop or reorder history when the transcript is
paged or reconnects.

### 4. Open at the newest message and preserve deliberate reading

When a conversation opens, position the transcript at its newest loaded
message. On a phone, follow a newly arrived message smoothly only if the reader
was already at the latest message. If the reader has moved into older history,
preserve the reading anchor and leave the unread divider and jump-to-latest
affordance available. Keep CCU-004 recovery of missing pages and cursor gaps
unchanged.

### 5. Keep the existing protected composer intact

Keep the composer dock below the transcript. Moving the dock or changing its
available space does not change its authorization or delivery path. Preserve
the existing step-up, explicit confirmation, enrolled-device and every other
send check as implemented. Tests and screenshots cover rendered gated states;
this change does not add a send/auth flow test or alter the mechanism.

**Open Product Owner proposal only:** the way a phone confirms a message is
still an open decision. The Product Owner may consider that separately; this
change makes no proposal choice and plans no confirmation change.

### 6. Verify rendered UI and use synthetic screenshot evidence

Use rendered UI assertions for the compact header, transcript placement,
unread divider, jump controls, initial latest-message view, phone follow versus
preserved reading position, and docked composer states. Do not assert CSS
source text or internal function names. Re-capture desktop and phone layouts
with synthetic or redacted messages; leave the report unsigned and do not
include private transcript text, login codes, device identifiers or network
addresses.

## Task sequence and ownership

- `TASK-CCL-001` implements the compact full-height chat surface, rendered UI
  coverage and the guide update.
- `TASK-CCL-002` records screenshot re-acceptance after the layout slice.

`TASK-CCL-002` depends explicitly on `TASK-CCL-001`. This is the only planned
dependency.

## Risks and trade-offs

- Short phone viewports can leave too little message height if the header or
  composer grows → keep both compact and verify the 360 × 760 viewport.
- Automatically following a new message can interrupt someone reading history
  → follow only when already at the latest message and preserve the anchor
  otherwise.
- Hiding the large summary could make boundaries harder to find → retain
  first/latest jump controls and the inline unread divider.

## Migration

No persisted data or API migration is needed. Existing transcript pages,
cursors and unread state continue to work with the new rendered layout.
