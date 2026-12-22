## Evidence and scope

All line numbers are develop `d118882e`. `scripts/nogg task-sizing` reports 400-1000 production lines per Bead; the standing order asks for small slices, so every task carries a stated reason. Behaviour stays as it is except the two named fixes (Decisions 1 and 2). Tiers: `[security]` marks the installer, the CSRF header and the image re-encode. No new feature for dispatch, loops or session wake; no Researcher, speech or routing work.

## Decision 1 (TASK-AIU-001): an installer runs only once it is whole

`session-start-cloud-bootstrap:30` and `:35` run `curl -fsSL URL | bash`. Replace both by one small function: create a private temporary directory once (`mktemp -d`, removed by an `EXIT` trap), download with `curl -fsSL URL -o <dir>/<tool>-install.sh`, and run `bash <file>` only when `curl` exited 0. When it did not, print `nogging: could not download the <tool> installer` on stderr and exit non-zero without running anything. `curl -f` already fails on an HTTP error and exits 18 on a transfer cut short of the announced length, which is the case this closes. URLs, pinned versions, the version warning and `bd bootstrap` stay as they are.

Test, medium, in `scripts/hooks/session-start-cloud-bootstrap.test.sh`: the curl stub writes the install command to the `-o` path (the URL stays its last argument, so the existing URL checks hold), and a second mode writes a half script that would create a marker file and exits 18. Expected: the existing checks still pass; with the cut mode the marker does not exist, the hook exits non-zero, stderr names the tool, and no temporary file is left behind. Red first (fails on develop, where the half script runs). No network.

## Decision 2 (TASK-AIU-002): a write needs a token

`notifications.js:31-32` (`notificationApi().post`) and `waiting-dismiss.js:37-38` (`ownerRequest`) send `'X-Nogg-Csrf': csrf` with `csrf` undefined when the token reply is an error body. Fix both the same way, with `response.ok` (the fakes in `workspace-inbox.test.js:368` have `ok` but no `status`, so a `status !== 200` check would break them):

- `notificationApi().post`: when the token reply is not ok, answer that reply as `{status, body}` like a failed write, and send nothing; when it is ok but `token` is not a non-empty string, answer `null` (the same "no answer" the status read gives for an unreachable Console). Both read as failure to `change` (`notifications.js:69,75`, `?.status === 200`). A token reply whose body is not JSON still rejects as today (`notification-api.test.js:55-63`).
- `ownerRequest`: when the token reply is not ok, or `token` is not a non-empty string, throw `Error('status <n>')` or `Error('no CSRF token')` before any POST, the same kind of error the response path throws at `:42`.

Tests, small, red first: `notification-api.test.js` gets a 503 `{error}` token reply (answered as 503, one call), a 200 `{}` and a 200 `{token: ''}` (answered `null`, one call); a new `waiting-dismiss.test.js` drives `createDismissals` with a fake fetch for the same three replies and asserts that no POST is made and the dismissal reports its failure as it does for a refused POST. The existing `notifications`, `cockpit` and `workspace-inbox` suites pin the happy path.

## Decision 3 (TASK-AIU-003): the two image refusals are pinned

`prepareImage` answers `{ok: false, code: 'undecodable'}` when `tools.decode` throws (`chat-image-prepare.js:35-37`) and `{ok: false, code: 'unencodable'}` when `tools.encode` returns a blob of another type (`:43`), so the original photo, with its metadata, is never passed on. Tests only, small, in `chat-image-browser.test.js`: a decode that rejects (a `createImageBitmap` that throws) answers `undecodable` and no canvas is made; an encode whose blob type differs from the asked one (PNG for JPEG, the browser fallback) answers `unencodable`, `decoded.source.close()` still ran, and the answer carries no blob. The fake canvas gets one option for the answered type; its existing cases stay. If a test finds the code wrong, the Lead fixes that line and says so in the note.

## Decision 4 (TASK-AIU-004): the freshness parts are returned, not parsed

`formatFreshness` (`format.js:147-152`) returns `{text, stale, parts}` with `parts = [read]` or `[read, failureNote]` and `text = parts.join(' · ')` (byte for byte as today). `settings.js:285` and `cockpit.js:311` spread `parts`, not `text.split(' · ')`. The other callers use `text` and stay as they are; `freshnessLine` (`overview-model.js:23`) returns the whole object and gains `parts` unused.

The existing `freshness.test.js:21,29` compare the whole result with `deepEqual`; extend their expected objects with `parts` (strengthening, no `Test-Integrity` needed). Tests, small, in `freshness.test.js`, red first (`parts` is missing on develop): `parts` for a fresh, an unread, a stale and a failed read; and a Settings status row built from a reply whose stale note contains `' · '` stays one item (the test passes a catalog key through `settingsNodes`' own keys, or sets the stale text with the locale helper). `settingsNodes` and the usage page keep the same row items for every case in the existing `settings-queue-pages` and `cockpit` suites.
