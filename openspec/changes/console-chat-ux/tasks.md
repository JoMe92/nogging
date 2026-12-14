# Console chat UX

## 1. Make Chat visible on desktop

- [ ] TASK-CCU-001 [standard] [~90 loc: isolated navigation bug fix] Chat is visible as a desktop destination and the home address opens the Orchestrator chat on desktop and phone.
  Show Chat in the desktop rail without changing the existing phone bar. Keep the current home route and default Orchestrator selection. If no recorded Orchestrator transcript exists, show the existing safe empty state and start no session.
  Tests: small (rendered desktop rail shows Chat and marks it current on the Chat route; the phone bar still opens that same route; the home address selects Chat).
  Check: console/test/shell.test.js; console/test/chat.test.js; scripts/console-chat.test.sh.

## 2. Explain login, phone access and transcript states

- [ ] TASK-CCU-002 [standard] [security] [~240 loc: focused access-state fix] The Chat view distinguishes login, phone-transport, enrollment, empty and transcript-error states and gives the owner a usable next step.
  Preserve a selected Chat route through login and return to it after authentication. On non-loopback HTTP, explain that phone access needs the operator's Tailscale HTTPS Serve setup; do not enable or change the service. Keep local loopback use. Distinguish no recorded conversation from login-required, missing source, unsupported source, offline refresh and server read failure, and offer Retry where safe. Explain device enrollment when a protected Reply is requested; transcript reading remains subject to existing login rules. Do not change cookies, login, step-up or any send authorization check.
  Tests: small (rendered login-required, HTTPS-required, no-conversation, unavailable and retry states remain distinct); medium (temporary Console server: unauthenticated chat returns to login and returns to the selected route after login; no transcript failure is shown as an empty successful conversation; local loopback behavior and existing send refusals remain intact).
  Check: console/test/login.test.js; console/test/chat.test.js; scripts/console-chat.test.sh.

## 3. Switch among existing recorded conversations

- [ ] TASK-CCU-003 [standard] [~600 loc] The Chat view lets the owner select a recorded Orchestrator, Planner or Lead conversation without leaving the chat-first workspace.
  Default to the latest available recorded Orchestrator conversation. Show only supported recorded Orchestrator, Planner and Lead sessions in the selector, identify the selected agent and role, preserve each conversation's separate unread cursor, and keep the selected chat in the route. Switching performs only the existing authenticated read; it never starts, resumes, sends to or controls a session. Update docs/console.md.
  Tests: small (rendered selector options, selected state, no-session state, and independent unread state); medium (authenticated switching among recorded Orchestrator, Planner and Lead transcripts uses the existing bounded read path and does not call a session action).
  Check: console/test/chat.test.js; console/test/session.test.js; scripts/console-chat.test.sh.

## 4. Retrieve older messages and recover reconnect gaps

- [ ] TASK-CCU-004 [complex] [~800 loc] Every message in a supported recorded transcript remains reachable in order, even when the browser reconnects or the initial snapshot exceeds the visible page.
  Add bounded cursor-based history pages toward older messages while retaining resumable reads for new messages. Merge pages and live updates by cursor without duplicates. When a cursor reset or gap is reported, recover the missing range before advancing the browser's unread cursor. Keep memory and response sizes bounded, and show an explicit source error if recovery cannot complete; never silently skip the gap.
  Tests: small (cursor page boundaries, ordering, duplicate suppression and refusal of invalid cursors); medium (temporary transcript with more than one page: read the history, reconnect across a gap and a reset, receive concurrent newer messages once, and verify no cursor advances past an unread missing page).
  Check: scripts/lib/console_api_chat_test.py; console/test/chat.test.js; scripts/console-chat.test.sh.

## 5. Present a timestamped, navigable transcript

- [ ] TASK-CCU-005 [complex] [~800 loc] The transcript presents sender and source time in readable message bubbles with clear conversation and unread navigation.
  Extend the supported transcript adapters and common message response with each message's source timestamp when available. Render owner and agent bubbles as inert text with sender and localized time; label missing source time as unavailable. Keep first/latest message and sender clearly visible, place an unread divider before the first unread message, and provide sticky Jump to start and Jump to latest controls. Preserve the reader's anchor when pages arrive; smoothly follow only when already at the latest message. Meet accessible contrast, visible focus, keyboard and screen-reader status requirements on desktop and phone. Update docs/console.md.
  Tests: small (rendered message sender/time, missing-time label, first/latest summary, unread divider, jump controls, inert content and keyboard/focus behavior); medium (each supported transcript adapter preserves source times through parsing and API responses; paging updates keep the selected reading anchor and unread boundary).
  Check: scripts/lib/console_api_chat_test.py; console/test/chat.test.js; scripts/console-chat.test.sh.

## 6. Keep the protected composer reachable

- [ ] TASK-CCU-006 [complex] [security] [~550 loc] The Reply area stays reachable at the edge of the chat view while the transcript scrolls, and the composer remains gated by the existing step-up and confirmation flow.
  Keep the Reply action visible in the chat dock. Before step-up, show the existing step-up entry and no active text composer. After a successful enrolled-device step-up, keep the composer reachable above the phone keyboard and safe area. Preserve the current draft behavior, explicit per-message confirmation, role and target checks, same-origin and CSRF validation, idempotency, audit, message bounds and single-attempt result. After sending, require a fresh one-use step-up as today. Update docs/console.md.
  Tests: small (rendered gated/ready/consumed composer states and keyboard-accessible controls); medium (desktop and narrow phone viewport: composer remains reachable with the keyboard open; typed and dictated drafts still use the existing confirmed send route; no request is sent before step-up and confirmation, and existing refusal cases remain unchanged).
  Check: console/test/chat.test.js; console/test/chat-send.test.js; console/test/chat-voice.test.js; scripts/console-chat.test.sh.

## 7. Record screenshot-based acceptance

- [ ] TASK-CCU-007 [complex] [security] [~180 loc: screenshot acceptance report, deliberately small] An unsigned screenshot-based review records the chat-first experience on desktop and phone-sized layouts.
  Capture and review desktop and narrow phone layouts using synthetic or redacted conversation content. Show the desktop Chat destination, selected Orchestrator and session switcher, sender/time bubbles, first/latest boundaries, unread divider, jump controls, loading/empty/error states and the step-up-gated composer. Record whether the actual delivery-host phone path was reachable; if Tailscale Serve or enrolled-device access is unavailable, name that prerequisite and leave its row unverified. Do not change service or device settings. Store the report in docs/acceptance/<date>-console-chat-ux.md, keep Signed-off-by blank and include no real conversation text, login code, device identifier or network address.
  Tests: none (manual screenshot review and unsigned acceptance report).
  Check: scripts/docs-site.test.sh.

## Dependency contract

Explicit Beads edges (A <- B means A depends on B):

- TASK-CCU-002 <- TASK-CCU-001.
- TASK-CCU-003 <- TASK-CCU-001, TASK-CCU-002.
- TASK-CCU-004 <- TASK-CCU-003.
- TASK-CCU-005 <- TASK-CCU-004.
- TASK-CCU-006 <- TASK-CCU-005.
- TASK-CCU-007 <- TASK-CCU-001, TASK-CCU-002, TASK-CCU-003, TASK-CCU-004, TASK-CCU-005, TASK-CCU-006.

The visible desktop destination and access states come first. Session selection precedes history paging; paging precedes the rich transcript presentation; the protected composer follows that shared chat view. Screenshot acceptance follows all implementation slices. These are explicit dependencies for file ownership and acceptance, not blockers inferred from list order.
