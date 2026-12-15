# Console chat-first layout

## 1. Make the conversation the full-height chat surface

- [ ] TASK-CCL-001 [complex] [security] [~760 loc] Make the selected conversation the primary full-height Chat surface on desktop and phone.
  Replace the tall pre-transcript stack with a compact conversation header that shows the existing switcher and concise read status. Remove the large first/latest/unread summary card; keep the unread divider inline and provide compact Jump to start and Jump to latest controls in the transcript. Let the transcript fill the available space above the existing docked composer. Open at the newest loaded message; on a phone, follow new messages smoothly only when already at the latest message, and preserve the reading anchor otherwise. Keep CCU-004 paging, reconnect recovery, cursor advancement, inert text rendering, the composer and every existing send/auth protection unchanged. Update `docs/console.md` to describe the layout. Add rendered UI coverage only; do not assert source text or change the step-up or confirmation mechanism.
  Tests: small (rendered desktop and phone chat: compact switcher/status header; transcript is the dominant region without the summary stack; unread divider and jump controls appear with their existing cursor behavior; opening selects the latest message; phone follow occurs only when already at latest and older-history position is preserved; composer remains docked with its existing gated and ready states).
  Check: console/test/chat.test.js; scripts/docs-site.test.sh.

## 2. Recheck the chat-first layout in screenshots

- [ ] TASK-CCL-002 [complex] [security] [~160 loc: screenshot re-acceptance report, deliberately small] Record unsigned desktop and phone screenshot re-acceptance of the full-height Chat surface.
  Capture the selected conversation at 1366 × 860 desktop and 360 × 760 phone sizes using synthetic or redacted messages. Show the compact switcher/status header, transcript as the dominant surface, newest message on open, inline unread divider and jump controls, and the existing docked, step-up-gated composer. Record that new messages smoothly follow only when already at the latest message and that older-history reading position stays put. Record loading, empty and error states where visible. Do not enter a code, send a message, change service/device settings, or include private transcript text, login codes, device identifiers or network addresses. Leave `Signed-off-by:` blank.
  Tests: none (manual screenshot re-acceptance report).
  Check: scripts/docs-site.test.sh.

## Dependency contract

- `TASK-CCL-002` depends on `TASK-CCL-001`.
