# Tasks

## 1. One gate, one snapshot route

- [x] TASK-ACN-001 [standard] [security] [~110 loc: below the range, standing order 50-200] Message send, session start/stop and model switch check CSRF, own origin and device through one shared gate, refusals unchanged; design Decision 1. Tests: small (order, per-route sentence and code, bad owner) in new owner-gate.test.js. Check: `owner-gate.test.js`, `chat-send.test.js`, `session-control.test.js`, `orchestrator-model.test.js`, `chat-images.test.js` in `console/test`.
- [x] TASK-ACN-002 [standard] [~140 loc: below the range, standing order 50-200] The twelve read routes (attention to usage) are built by one helper and answer exactly as before; design Decision 2. Tests: small (per route: own path, 503 sentence, HEAD without a fresh read, GET awaits, fallback sentence) in new snapshot-routes.test.js. Check: `console/test/snapshot-routes.test.js`, `console/test/cockpit-server.test.js`, `console/test/server.test.js`.

## 2. Dead code and the message table

- [x] TASK-ACN-003 [standard] [~50 loc: deletion of a dead module, below the range] The unused running strip module, its page tag, its only test and its six catalog entries are removed; design Decision 3. Tests: none new (deleted code and its own test; Test-Integrity trailer and a discovery note). Check: `console/test/chat.test.js`, `console/test/contract.test.js`, `console/test/messages.test.js`.
- [x] TASK-ACN-004 [standard] [~20 loc: bug fix, below the range] The Evidence tab names the usage events it knows (prints work.knownFrom now), the pending-requests table has its Bead header (prints settings.bead), and three hints stop naming a lost Refresh button; design Decision 4. Tests: small, red first, in messages.test.js. Check: `console/test/messages.test.js`, `console/test/ticket-view.test.js`, `console/test/settings-request.test.js`.
- [x] TASK-ACN-005 [standard] [~100 loc: deletion of unused catalog entries, below the range] About 100 catalog entries no source builds or reads leave both languages after the scan is repeated; old Inbox and Reviews entries stay; design Decision 5. Tests: none new (existing parity and no-stray-text tests). Check: `console/test/messages.test.js`, `console/test/quick-capture.test.js`, `console/test/chat.test.js`, `console/test/dashboard.test.js`.

## 3. Refusals and pages without a test

- [x] TASK-ACN-006 [standard] [security] [~0 loc: tests only, a fix only if the test finds a defect] When Funnel turns public after `tailscale serve` starts, `nogg console service tailscale enable` refuses, removes only its own mapping and restores the service record; design Decision 6. Tests: medium (stub flips to public after serve --bg) in service.test.js. Check: `console/test/service.test.js`, `console/test/tailscale-serve.test.js`.
- [x] TASK-ACN-007 [standard] [~0 loc: tests only] The Agents page shows an ended login, keeps the last list marked stale and the last loops when a read fails, and stops reading when left; design Decision 7. Tests: small (fake fetch and event source) in new agents-page.test.js. Check: `console/test/agents-page.test.js`, `console/test/loops.test.js`, `console/test/overview.test.js`.

## Dependencies

- TASK-ACN-004 depends on TASK-ACN-003 and TASK-ACN-005 depends on TASK-ACN-004: the three tasks edit `console/web/messages.js`, so they run one after another, in that order.
- TASK-ACN-001, TASK-ACN-002, TASK-ACN-006 and TASK-ACN-007 share no file with each other or with the chain and have no dependency.
