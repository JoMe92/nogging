# Tasks

## 1. The server owns the owner identity

- [ ] TASK-AKB-001 [standard] [security] [~110 loc: moved code, below the range] `owner-gate.js` and the routes take the secret source and owner identity from one server module, not from `routes/actions.js` and `routes/planner.js`; `chat-voice.js` and `pi-search.js` stay unedited (re-exports); design Decision 1. Tests: small (cookies: one, two ports, ambiguous, cut at eight) in new owner-identity.test.js. Check: `owner-identity.test.js`, `owner-gate.test.js`, `chat-send.test.js`, `planner-owner.test.js` in `console/test`.

## 2. One freshness line

- [ ] TASK-AKB-002 [standard] [~90 loc: below the range] Ten pages and models build "Updated N ago · the last refresh failed" with one function in `console/web/format.js`; Settings now says "Updated 5 min ago" like the rest; design Decision 2. Tests: small, red first for Settings, in new freshness.test.js. Check: `freshness.test.js`, `cockpit.test.js`, `agents-page.test.js`, `overview.test.js`, `messages.test.js` in `console/test`.

## 3. Pages and browser modules without a test

- [ ] TASK-AKB-003 [standard] [~0 loc: tests only] The Plan, Changes, Settings (Routing, capabilities) and Queue pages show an unknown change, a failed read, a stale answer and a drag as specified, and stop painting after leave; design Decision 3. Tests: small (fake fetch and DOM) in new plan-changes-pages.test.js and settings-queue-pages.test.js. Check: those two files and `moved-views.test.js`, `workspace-queue.test.js` in `console/test`.
- [ ] TASK-AKB-004 [standard] [security] [~0 loc: tests only, a fix only if a test finds a defect] The notification API reads the CSRF token before it posts and sends it in `X-Nogg-Csrf`; the image tools re-encode a photo through a canvas and never pass the original on; design Decision 4. Tests: small (fake fetch, fake canvas) in new notification-api.test.js and chat-image-browser.test.js. Check: those two files and `notifications.test.js` in `console/test`.

## 4. The ticket page in three files

- [ ] TASK-AKB-005 [standard] [~205 loc: moved code, no new logic, above the range] The helper, plan and results sections of the ticket page move to `console/web/views/ticket-plan-results.js`; `views/ticket.js` re-exports their names and the page is unchanged; design Decision 5. Tests: none new (moved code; two source-reading tests repointed). Check: `ticket-plan.test.js`, `ticket-results.test.js`, `ticket-view.test.js`, `messages.test.js`, `contract.test.js` in `console/test`.
- [ ] TASK-AKB-006 [standard] [~170 loc: moved code, no new logic] The release section, comments key and review section move to `console/web/views/ticket-release-review.js`; `views/ticket.js` re-exports their names and the page is unchanged; design Decision 5. Tests: none new (moved code; two source-reading tests repointed). Check: `ticket-release.test.js`, `ticket-review.test.js`, `diff-comments.test.js`, `workspace-review.test.js`, `contract.test.js` in `console/test`.

## 5. The cloud bootstrap hook

- [ ] TASK-AKB-007 [standard] [security] [~20 loc: below the range, one installer fix] The cloud bootstrap hook fetches the `bd` installer from the pinned tag, not `main`, and warns on stderr, without failing, when the installed `bd` or `dolt` is not the pinned version; design Decision 6. Tests: medium (stub curl, git, bd, dolt on a temporary PATH, no network) in `scripts/hooks/session-start-cloud-bootstrap.test.sh`. Check: that file.

## Dependencies

- TASK-AKB-003 depends on TASK-AKB-002: the Settings freshness sentence changes there and the page test pins the new one.
- TASK-AKB-006 depends on TASK-AKB-005: both edit `console/web/views/ticket.js`, `console/web/index.html`, `console/test/messages.test.js` and `console/test/workspace-review.test.js`.
- TASK-AKB-001 (`console/server` and its tests), TASK-AKB-002 (`console/web/format.js` and the page views listed in its design), TASK-AKB-004 (new test files), TASK-AKB-005 and TASK-AKB-007 (`scripts/hooks`, `docs/installation.md`) share no file with each other and have no dependency; the chain 002 → 003 and 005 → 006 is the only order.
