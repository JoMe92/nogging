# Tasks

## 1. The cloud bootstrap installers

- [ ] TASK-AIU-001 [standard] [security] [~20 loc: below the range, one installer fix] The cloud bootstrap hook downloads the Dolt and `bd` installers to a temporary file and runs one only after `curl` succeeded; a failed or cut download runs nothing, names the tool on stderr and stops the hook; design Decision 1. Tests: medium (stub curl, a download cut half way, no network), red first, in `scripts/hooks/session-start-cloud-bootstrap.test.sh`. Check: that file.

## 2. A write needs a token

- [ ] TASK-AIU-002 [standard] [security] [~25 loc: below the range, one CSRF fix, two files] The notification control and the "Wartet auf dich" dismissals post only with a CSRF token string; an error reply or a reply without a token sends no POST; design Decision 2. Tests: small (fake fetch: 503, no token, empty token), red first, in `notification-api.test.js` and new `waiting-dismiss.test.js`. Check: those two and `notifications`, `cockpit`, `workspace-inbox` tests.

## 3. The photo re-encode refusals

- [x] TASK-AIU-003 [standard] [security] [~0 loc: tests only, a fix only if a test finds a defect] A photo the browser cannot decode, and a re-encode that answers another format, are refused and never pass the original on; design Decision 3. Tests: small (decode that rejects, canvas answering the wrong type) in `console/test/chat-image-browser.test.js`. Check: that file and `chat-images.test.js`.

## 4. The freshness parts

- [ ] TASK-AIU-004 [standard] [~20 loc: below the range, no behaviour change] `formatFreshness` returns the parts of its line and the Settings and usage pages use them instead of splitting the text on a separator; every line reads as before; design Decision 4. Tests: small, red first, in `console/test/freshness.test.js`. Check: that file, `settings-queue-pages.test.js`, `cockpit.test.js`, `agents-page.test.js`, `overview.test.js`, `messages.test.js`.

## Dependencies

No task depends on another: TASK-AIU-001 edits `scripts/hooks` only; TASK-AIU-002 edits `console/web/notifications.js`, `console/web/waiting-dismiss.js` and two test files; TASK-AIU-003 edits `console/test/chat-image-browser.test.js`; TASK-AIU-004 edits `console/web/format.js`, `console/web/views/settings.js`, `console/web/views/cockpit.js`, `console/web/overview-model.js` and `console/test/freshness.test.js`. No file is shared, so the four can run in parallel.
