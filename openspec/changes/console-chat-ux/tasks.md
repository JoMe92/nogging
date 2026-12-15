# Console chat privacy and chat-first UX

## 1. Keep confirmed text out of persisted send inputs

- [x] TASK-CCU-001 [standard] [security] [~300 loc: focused privacy fix] A confirmed chat message reaches the existing protected send command through standard input and is never persisted as plaintext.
  Keep the existing step-up, confirmation, same-origin, CSRF, size, idempotency, recorded-target, readiness and single-attempt checks. Do not put message text in a grant file, command arguments, environment variables, receipts, audit records, Console logs or session events. Keep only the existing non-text delivery facts in receipts and audits. Update docs/console.md and docs/security-model.md with the transport and retention boundary.
  Tests: small (in-process: bounded input parsing; missing, oversized and reused input is refused; receipts and audit records contain no text); medium (temporary Console and command stub: a confirmed Orchestrator, Planner or Lead send delivers the exact standard-input text once; a unique sentinel is absent from files, arguments, environment, logs, receipts, audit and session events; delivery failure is unverified and is not retried).
  Check: console/test/chat-send.test.js; console/test/chat.test.js; scripts/console-chat.test.sh.

## 2. Verify protected sending from an enrolled phone

- [ ] TASK-CCU-002 [complex] [security] [~180 loc: live phone acceptance report, deliberately small] An unsigned delivery-host acceptance records the updated phone chat send path and its message-retention boundary.
  Using the existing tailnet-only HTTPS endpoint and enrolled phone, complete step-up, confirm and send one recognizable message to a recorded supported Orchestrator, Planner or Lead conversation. Verify the message arrives once, refusal and unverified outcomes do not cause a retry, and the unique text is absent from Console state, logs, receipts, audit records and session events. Make no service, device, port or external-provider changes. Record unavailable or failed rows honestly and leave Signed-off-by blank.
  Tests: none (manual delivery-host and enrolled-phone acceptance recorded in the unsigned report).
  Check: scripts/docs-site.test.sh.

## 3. Make Chat visible on desktop

- [ ] TASK-CCU-008 [standard] [~90 loc: isolated navigation bug fix] Chat is visible as a desktop destination and the home address opens the Orchestrator chat on desktop and phone.
  Show Chat in the desktop rail without changing the existing phone bar. Keep the current home route and default Orchestrator selection. If no recorded Orchestrator transcript exists, show the existing safe empty state and start no session.
  Tests: small (rendered desktop rail shows Chat and marks it current on the Chat route; the phone bar still opens that same route; the home address selects Chat).
  Check: console/test/shell.test.js; console/test/chat.test.js; scripts/console-chat.test.sh.

## 4. Explain access and transcript states

- [ ] TASK-CCU-009 [standard] [security] [~240 loc: focused access-state fix] The Chat view identifies the reason the owner cannot read or reply and gives a safe next step.
  Keep the selected Chat route through login and return to it after authentication. Distinguish login-required, non-loopback HTTP that needs the operator's Tailscale HTTPS Serve setup, device enrollment and step-up requirements for Reply, no recorded conversation, a stale cursor, offline refresh and server read failure. Offer Retry or cursor recovery only where safe. Preserve local loopback use. Do not enable or change the service, cookies, login, step-up or any send authorization check.
  Tests: small (rendered login-required, HTTPS-required, enrollment-required, no-conversation, stale-cursor, unavailable and retry states remain distinct); medium (temporary Console server: unauthenticated chat returns to login and returns to the selected route after login; transcript failure is not shown as empty; local loopback behavior and existing send refusals remain intact).
  Check: console/test/login.test.js; console/test/chat.test.js; scripts/console-chat.test.sh.

## 5. Switch among existing recorded conversations

- [ ] TASK-CCU-003 [standard] [~600 loc] The Chat view lets the owner select a recorded Orchestrator, Planner or Lead conversation without leaving the chat-first workspace.
  Default to the latest available recorded Orchestrator conversation. Show only supported recorded Orchestrator, Planner and Lead sessions in the selector, identify the selected agent and role, preserve each conversation's separate unread cursor, and keep the selected chat in the route. Switching performs only the existing authenticated read; it never starts, resumes, sends to or controls a session. Update docs/console.md.
  Tests: small (rendered selector options, selected state, no-session state, and independent unread state); medium (authenticated switching among recorded Orchestrator, Planner and Lead transcripts uses the existing bounded read path and does not call a session action).
  Check: console/test/chat.test.js; console/test/session.test.js; scripts/console-chat.test.sh.

## 6. Retrieve older messages and recover reconnect gaps

- [ ] TASK-CCU-004 [complex] [~800 loc] Every message in a supported recorded transcript remains reachable in order, even when the browser reconnects or the initial snapshot exceeds the visible page.
  Add bounded cursor-based history pages toward older messages while retaining resumable reads for new messages. Merge pages and live updates by cursor without duplicates. When a cursor reset or gap is reported, recover the missing range before advancing the browser's unread cursor. Keep memory and response sizes bounded, and show an explicit source error if recovery cannot complete; never silently skip the gap.
  Tests: small (cursor page boundaries, ordering, duplicate suppression and refusal of invalid cursors); medium (temporary transcript with more than one page: read the history, reconnect across a gap and a reset, receive concurrent newer messages once, and verify no cursor advances past an unread missing page).
  Check: scripts/lib/console_api_chat_test.py; console/test/chat.test.js; scripts/console-chat.test.sh.

## 7. Present a timestamped, navigable transcript

- [ ] TASK-CCU-005 [complex] [~800 loc] The transcript presents sender and source time in readable message bubbles with clear conversation and unread navigation.
  Extend the supported transcript adapters and common message response with each message's source timestamp when available. Render owner and agent bubbles as inert text with sender and localized time; label missing source time as unavailable. Keep first/latest message and sender clearly visible, place an unread divider before the first unread message, and provide sticky Jump to start and Jump to latest controls. Preserve the reader's anchor when pages arrive; smoothly follow only when already at the latest message. Meet accessible contrast, visible focus, keyboard and screen-reader status requirements on desktop and phone. Update docs/console.md.
  Tests: small (rendered message sender/time, missing-time label, first/latest summary, unread divider, jump controls, inert content and keyboard/focus behavior); medium (each supported transcript adapter preserves source times through parsing and API responses; paging updates keep the selected reading anchor and unread boundary).
  Check: scripts/lib/console_api_chat_test.py; console/test/chat.test.js; scripts/console-chat.test.sh.

## 8. Keep the protected composer reachable

- [ ] TASK-CCU-006 [complex] [security] [~550 loc] The Reply area stays reachable at the edge of the chat view while the transcript scrolls, and the composer remains gated by the existing step-up and confirmation flow.
  Keep the Reply action visible in the chat dock. Before step-up, show the existing step-up entry and no active text composer. After a successful enrolled-device step-up, keep the composer reachable above the phone keyboard and safe area. Preserve the current draft behavior, explicit per-message confirmation, role and target checks, same-origin and CSRF validation, idempotency, audit, message bounds and single-attempt result. After sending, require a fresh one-use step-up as today. Update docs/console.md.
  Tests: small (rendered gated/ready/consumed composer states and keyboard-accessible controls); medium (desktop and narrow phone viewport: composer remains reachable with the keyboard open; typed and dictated drafts still use the existing confirmed send route; no request is sent before step-up and confirmation, and existing refusal cases remain unchanged).
  Check: console/test/chat.test.js; console/test/chat-send.test.js; console/test/chat-voice.test.js; scripts/console-chat.test.sh.

## 9. Record screenshot-based acceptance

- [ ] TASK-CCU-007 [complex] [security] [~180 loc: screenshot acceptance report, deliberately small] An unsigned screenshot-based review records the chat-first experience on desktop and phone-sized layouts.
  Capture and review desktop and narrow phone layouts using synthetic or redacted conversation content. Show the desktop Chat destination, selected Orchestrator and session switcher, sender/time bubbles, first/latest boundaries, unread divider, jump controls, loading/empty/error states and the step-up-gated composer. Record whether the actual delivery-host phone path was reachable; if Tailscale Serve or enrolled-device access is unavailable, name that prerequisite and leave its row unverified. Do not change service or device settings. Store the report in docs/acceptance/<date>-console-chat-ux.md, keep Signed-off-by blank and include no real conversation text, login code, device identifier or network address.
  Tests: none (manual screenshot review and unsigned acceptance report).
  Check: scripts/docs-site.test.sh.

## Dependency contract

Explicit Beads edges (A <- B means A depends on B):

- TASK-CCU-002 <- TASK-CCU-001.
- TASK-CCU-009 <- TASK-CCU-008.
- TASK-CCU-003 <- TASK-CCU-008, TASK-CCU-009.
- TASK-CCU-004 <- TASK-CCU-003.
- TASK-CCU-005 <- TASK-CCU-004.
- TASK-CCU-006 <- TASK-CCU-001, TASK-CCU-005.
- TASK-CCU-007 <- TASK-CCU-001, TASK-CCU-003, TASK-CCU-004, TASK-CCU-005, TASK-CCU-006, TASK-CCU-008, TASK-CCU-009.

The earlier text-privacy task and its enrolled-phone acceptance remain intact. The small desktop and access fixes precede session selection; session selection precedes history paging; paging precedes transcript presentation; the protected composer follows that shared chat view. Screenshot acceptance follows the UX slices. These are explicit dependencies, not blockers inferred from list order or change association.
