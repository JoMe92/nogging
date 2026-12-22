# Four proven gaps in refusals: a cut installer, a missing CSRF token, two untested image refusals, a parsed freshness line

## Why

The architecture review of 2026-12-22 (planning id arch67, standing order of 2026-12-15) archived `architecture-improvement-web`, read its review discoveries and the four candidates of the order against develop `d118882e`, and checked the 458 pending discoveries (10 blocking) for any that touch these areas. Four gaps are proven with file and line evidence:

- **The cloud bootstrap runs a half-downloaded installer.** `scripts/hooks/session-start-cloud-bootstrap:30,35` pipe `curl -fsSL <url> | bash` for the Dolt and `bd` installers. `pipefail` reports a dropped connection only after `bash` has already run what arrived, so a cut script runs to its last complete line. The review of PR #1348 recorded it as a follow-up on `SPEC-j7xg3`; the test (`session-start-cloud-bootstrap.test.sh`, curl stub that prints the script) never cuts a download.
- **Two browser writes send the CSRF header `undefined` when the token reply has no token.** `console/web/notifications.js:31-32` and `console/web/waiting-dismiss.js:37-38` read `/api/v1/csrf` and destructure `token` without checking the status or the type, then post `X-Nogg-Csrf: undefined`. A 401 or 503 reply (`{error: …}`) therefore costs one POST that cannot succeed and reports the server's 403 instead of the real cause. The other nine sites check first (`planner-client.js:57,81,112`, `quick-capture.js:305`, `pi-search-approvals.js:43`, `actions.js:76`, `chat-reply.js:135-136`, `orchestrator-model.js:75-76`, `chat-image-view.js:46-48`). The existing tests cover a thrown fetch and a body that is not JSON only (`notification-api.test.js:41-63`).
- **Two refusals of the photo re-encode never run.** `console/web/chat-image-prepare.js:36-37` (a photo the browser cannot decode) is uncovered, and the second half of `:43` (`blob.type !== type`, the browser answered with another format, so the original is not sent) is a branch no test takes: the fake canvas in `chat-image-browser.test.js:37-38` always returns the type it was asked for. Measured with `node --test --experimental-test-coverage`: 97.75 % lines, 80 % branches. This is the module that drops EXIF and location data.
- **Two views parse a line another function just joined.** `formatFreshness` joins the read text and the stale note with `' · '` (`console/web/format.js:151`); `views/settings.js:285` and `views/cockpit.js:311` split the result on the same literal to feed `statusRow`. A catalog text that holds the separator (the German "Aktualisiert: …" could) silently becomes an extra status item. No current message does, so no output changes today.

## What changes

1. The two installers are downloaded to a temporary file and run only after `curl` succeeded; a failed or cut download stops the hook with a named error.
2. `notifications.js` and `waiting-dismiss.js` post only with a token string and otherwise report the token reply's failure.
3. Two tests show the undecodable and the wrong-format refusals of the photo re-encode.
4. `formatFreshness` also returns its parts, and the two views use them instead of splitting.

## Not planned

- `scripts/hooks/session-start-cloud-bootstrap` still runs the upstream installer scripts; checking a release checksum instead is the Product Owner decision already named in `architecture-improvement-web` and stays open.
- The other nine CSRF sites check the status; `chat-reply.js` and `orchestrator-model.js` also check the type. A shared token helper for eleven sites is a larger refactor than any proven defect justifies.
- `waiting-dismiss.js` belongs to the Console's "Wartet auf dich" list, not to dispatch, loops or session wake.
- Of the 458 pending discoveries those on this code were read: the only ones on these files are the follow-up on `SPEC-j7xg3` (item 1) and the two source-reading notes on `SPEC-qy7ug` and `SPEC-s8vbz` (resolved in their commits). The rest are live acceptances, the loop send bug `SPEC-jlj1`, and Pi/Researcher or stage-2 work under the freeze. None was acknowledged here.
- The five open stage-2 Product Owner decisions, dispatch, loops, session wake, Researcher, speech and routing are not touched.
