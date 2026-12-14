# Mobile-first Console conversations

- [ ] TASK-CMF-001 [standard] [~520 loc] Make Console conversations a focused, phone-first reading surface.
  Keep the existing route and session links. At phone widths prioritize message history, provide a compact header with session/runtime and availability context, retain a clear way back, and make unread navigation usable without losing the reader's place. Adapt the message region to safe areas and changing browser viewport height without nested page scrolling. Keep unavailable and stale states clear. Preserve the desktop experience, transcript API, session lifecycle, navigation outside this route, and read-only boundary. Update `docs/console.md` to describe the phone conversation experience.
  Tests: small (phone layout decisions, unread affordance state, unavailable and stale presentation); medium (360 CSS pixel conversation with no horizontal scrolling, viewport-height change and safe-area layout, stable history position during new messages, unread navigation to the latest message, return navigation, unchanged desktop behavior and deep link).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh.
