# Tasks

## 1. The server owns the owner identity

- [ ] TASK-AKB-001 [standard] [security] [~110 loc: moved code and a new test, below the range, standing order 50-200] `console/server/owner-gate.js` and the routes import the secret source and the owner identity from one server module instead of from `routes/actions.js` and `routes/planner.js`; `chat-voice.js` and `pi-search.js` are not edited and keep working through re-exports; design Decision 1. Tests: small (one identity, two ports of one owner, two owners ambiguous, a non-opaque owner skipped, eight cookies at most, no header) in new owner-identity.test.js. Check: `console/test/owner-identity.test.js`, `owner-gate.test.js`, `chat-send.test.js`, `session-control.test.js`, `orchestrator-model.test.js`, `chat-images.test.js`, `planner-owner.test.js`, `planner-transfer.test.js`, `notifications.test.js`, `chat-voice.test.js`, `pi-search.test.js` in `console/test`.

## 2. One freshness line

- [ ] TASK-AKB-002 [standard] [~90 loc: below the range, standing order 50-200] The ten pages and models that build "Updated N ago · the last refresh failed" call one function in `console/web/format.js`; the Settings page now says "Updated 5 min ago" like the others; design Decision 2. Tests: small, red first for the Settings sentence, in new freshness.test.js. Check: `console/test/freshness.test.js`, `cockpit.test.js`, `agents-page.test.js`, `overview.test.js`, `ticket-view.test.js`, `messages.test.js`, `settings-request.test.js` in `console/test`.

## 3. Pages and browser modules without a test

- [ ] TASK-AKB-003 [standard] [~0 loc: tests only] The Plan, Changes, Settings (Routing and capabilities) and Queue pages show an unknown change, a failed read, a stale answer and a drag as specified, and stop painting after the page is left; design Decision 3. Tests: small (fake fetch, fake DOM, no timers waited for) in new plan-changes-pages.test.js and settings-queue-pages.test.js. Check: `console/test/plan-changes-pages.test.js`, `console/test/settings-queue-pages.test.js`, `console/test/moved-views.test.js`, `console/test/workspace-queue.test.js`.
- [ ] TASK-AKB-004 [standard] [security] [~0 loc: tests only, a fix only if a test finds a defect] The notification API reads the CSRF token before it posts and sends it in `X-Nogg-Csrf`, and the browser image tools decode, scale and re-encode a picked photo through a canvas and never pass the original file on; design Decision 4. Tests: small (fake fetch, fake scope with canvas) in new notification-api.test.js and chat-image-browser.test.js. Check: `console/test/notification-api.test.js`, `console/test/chat-image-browser.test.js`, `console/test/notifications.test.js`, `console/test/chat.test.js`.

## 4. The ticket page in three files

- [ ] TASK-AKB-005 [standard] [~205 loc: moved code, no new logic, above the range] The helper sections, the plan section and the results section of the ticket page move to `console/web/views/ticket-plan-results.js`; `views/ticket.js` re-exports their public names and the page is unchanged; design Decision 5. Tests: none new (moved code; the section suites and the two source-reading tests, repointed with a note in the commit). Check: `console/test/ticket-plan.test.js`, `ticket-results.test.js`, `ticket-view.test.js`, `ticket-review.test.js`, `messages.test.js`, `contract.test.js` in `console/test`.
- [ ] TASK-AKB-006 [standard] [~170 loc: moved code, no new logic] The release section, the comments key and the review section move to `console/web/views/ticket-release-review.js`; `views/ticket.js` re-exports their public names and the page is unchanged; design Decision 5. Tests: none new (moved code; the section suites and the two source-reading tests, repointed with a note in the commit). Check: `console/test/ticket-release.test.js`, `ticket-review.test.js`, `ticket-rework.test.js`, `diff-comments.test.js`, `workspace-review.test.js`, `messages.test.js`, `contract.test.js` in `console/test`.

## 5. The cloud bootstrap hook

- [ ] TASK-AKB-007 [standard] [security] [~20 loc: below the range, one installer fix] The cloud bootstrap hook fetches the `bd` installer from the pinned tag instead of `main` and warns on stderr when the installed `bd` or `dolt` is not the pinned version, without failing; design Decision 6. Tests: medium (stub curl, git, bd and dolt on a temporary PATH, no network) in `scripts/hooks/session-start-cloud-bootstrap.test.sh`. Check: `scripts/hooks/session-start-cloud-bootstrap.test.sh` and `scripts/docs-site.test.sh`.

## Dependencies

- TASK-AKB-003 depends on TASK-AKB-002: the Settings freshness sentence changes there and the page test pins the new one.
- TASK-AKB-006 depends on TASK-AKB-005: both edit `console/web/views/ticket.js`, `console/web/index.html`, `console/test/messages.test.js` and `console/test/workspace-review.test.js`.
- TASK-AKB-001 (`console/server` and its tests), TASK-AKB-002 (`console/web/format.js` and the page views listed in its design), TASK-AKB-004 (new test files), TASK-AKB-005 and TASK-AKB-007 (`scripts/hooks`, `docs/installation.md`) share no file with each other and have no dependency; the chain 002 → 003 and 005 → 006 is the only order.
