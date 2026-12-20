# Tasks

## 1. Start a new chat from "+" that the host will run

- [x] TASK-HS3-001 [standard] [~90 loc: PO-sized slice below the range] The "+" sheet offers an agent only when its capabilities read is clean and the planning routing lists it at the chosen tier; with none it says so. Tests: small (all ready but routing lists Claude only; tiers; absent, invalid and empty routing; routing read fails). Check: `console/test/quick-capture.test.js`.
- [x] TASK-HS3-002 [standard] [security] [~70 loc: PO-sized slice below the range] `session.start` for an agent the planning routing does not list is refused with `agent_not_listed` before any grant, failing closed. Tests: small (listed, unlisted, absent file, unreadable routing; no grant on refusal). Check: `console/test/session-control.test.js`, `console/test/routing.test.js`.

## 2. The new chat lands and reports

- [x] TASK-HS3-003 [standard] [~150 loc: PO-sized slice below the range] A session open and under 10 minutes old whose first read finds no transcript or identity shows "Sitzung startet", retries by itself and opens its composer on the first good read. Tests: small (Claude missing then present; Pi unfinished header; at 10 minutes the old notice). Check: `console/test/chat.test.js`, `console/test/chat-landing.test.js`.
- [x] TASK-HS3-004 [standard] [~140 loc: PO-sized slice below the range] The sheet's start shows progress, a German sentence per refusal code, an undelivered first message with a link, and opens the chat only while still open. Tests: small (each code and the generic one; first_message failed; sheet closed mid-start; disabled Weiter names its gap). Check: `console/test/quick-capture.test.js`.
- [x] TASK-HS3-005 [standard] [security] [~110 loc: PO-sized slice below the range] The first message of a Console-started session shows as the owner's, by the start receipt's digest for that session only. Tests: small (match, other session, unreadable store); medium (temporary receipt folder and a transcript fixture). Check: `scripts/lib/console_api_chat_test.py`, `scripts/lib/console_session_start_test.py`.

## 3. Chat list, composer and unread

- [x] TASK-HS3-006 [standard] [~120 loc: PO-sized slice below the range] The conversation switcher re-reads the session list at each open (at most 15 s old) and says when the list cannot be read. Tests: small (new Planner listed on reopen; failed read shows retry, not empty). Check: `console/test/chat.test.js`.
- [x] TASK-HS3-007 [standard] [~100 loc: PO-sized slice below the range] A conversation whose read failed keeps an inactive composer with the state's reason and the prefill-only fallback to the orchestrator. Tests: small (none, unavailable, offline; the fallback prefills and sends nothing). Check: `console/test/chat.test.js`.
- [ ] TASK-HS3-008 [standard] [~90 loc: PO-sized slice below the range] A session started from this device counts as never read, so its first reply is marked unread. Tests: small (reply before first poll; foreign session unchanged; storage off; cap of 20 names). Check: `console/test/chat.test.js`, `console/test/quick-capture.test.js`.

## 4. No message lost

- [ ] TASK-HS3-009 [standard] [~100 loc: PO-sized slice below the range] An offline event keeps the page, shows the compact offline line and does not reload while a composer holds text or a send runs. Tests: small (draft kept through offline and online; nothing to lose still reloads). Check: `console/test/shell.test.js`, `console/test/build-refresh.test.js`.
- [ ] TASK-HS3-010 [standard] [security] [~150 loc: PO-sized slice below the range] An unconfirmed send offers a resend button after 90 s that posts once with the first attempt's idempotency key. Tests: small (button timing; same key; no automatic post); medium (real send route, one delivery for a repeated key). Check: `console/test/chat-pending.test.js`, `console/test/chat-send.test.js`, `console/test/chat.test.js`.
- [ ] TASK-HS3-011 [routine] [~50 loc: PO-sized slice at the range] A refused planner-draft turn keeps the stored draft text; only an accepted turn clears it. Tests: small (refusal 4xx keeps, accepted clears, repeat clears). Check: `console/test/planner-recovery.test.js`.

## 5. Docs and the whole path

- [ ] TASK-HS3-012 [standard] [~90 loc: PO-sized slice below the range] `docs/console.md`, `docs/console-api.md` and `docs/security-model.md` state the new rules, and one test walks sheet request, route, stub nogg and the new session's first reads. Tests: medium (start, `transcript_missing`, then present, with the first message as the owner's). Check: `console/test/session-control.test.js`.

## Dependencies

- TASK-HS3-002 follows TASK-HS3-001 (the route reuses the routing read the sheet adopts; both change docs/console.md).
- TASK-HS3-003 follows TASK-HS3-002 (shares console/web/messages.js and docs/console.md).
- TASK-HS3-004 follows TASK-HS3-003 (shares console/web/messages.js and docs/console.md).
- TASK-HS3-005 follows TASK-HS3-004 (shares docs/console.md and the sheet text it labels).
- TASK-HS3-006 follows TASK-HS3-005 (shares console/web/messages.js and docs/console.md).
- TASK-HS3-007 follows TASK-HS3-006 (same view file console/web/views/chat.js and its test file).
- TASK-HS3-008 follows TASK-HS3-007 (shares console/web/messages.js and console/web/quick-capture.js).
- TASK-HS3-009 follows TASK-HS3-008 (shares console/web/messages.js and docs/console.md).
- TASK-HS3-010 follows TASK-HS3-009 (shares console/web/messages.js and the chat test file).
- TASK-HS3-011 follows TASK-HS3-010 (shares docs/console.md).
- TASK-HS3-012 follows TASK-HS3-011 (last: documents and walks every earlier task).
- TASK-HS3-012 also follows TASK-HS3-002, TASK-HS3-005 and TASK-HS3-010 (its test walks their behaviour).
- Each [security] task (002, 005, 010) needs a read-only security review before merge.
- Nothing here changes dispatch, loops or session wake, and nothing adds a start control beyond the sheet's existing one.
