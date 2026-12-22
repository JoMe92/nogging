## Evidence and scope

`scripts/nogg task-sizing` reports 400-1000 production lines per Bead; the Product Owner's standing order asks for 50-200. Each task below is a slice of that size or a tagged small fix. Tier tags follow the work, security tags the three tasks that touch an authorisation gate or a public-exposure refusal. Every task keeps behaviour as it is except the one that names a proven fix (ACN-004). No dispatch, loop, session-wake, Researcher, TTS, local-recognizer or routing feature is planned, and none of the five open stage-2 decisions is touched. `./scripts/nogg test changed` and `test commit` are the local stages; the suites in each `Check:` are the ones the task changes.

## Decision 1 (TASK-ACN-001): one owner gate

`ownerOf(ctx, refuse, noun)` in `console/server/routes/chat-images.js:35` already checks, in this order, the session's CSRF token (`403 csrf_required`), the request's own origin (`403 wrong_origin`), and an enrolled, unambiguous device (`403 owner_required`; an unreadable owner store `503`). `routes/chat-send.js:58-73`, `routes/session-control.js:54-69` and `routes/orchestrator-model.js:71-86` repeat the same steps by hand with their own sentences and unavailable codes (`send_unavailable`, `actions_unavailable`, `model_unavailable`).

Move the function to `console/server/owner-gate.js`, export `ownerOf(ctx, refuse, {need, only, unavailable})` where `need` is the noun phrase in the CSRF and origin sentences ("a message", "an action", "a model switch", "an image"), `only` the whole `owner_required` sentence and `unavailable` the code for an unreadable store, and call it from the four routes. Each route keeps the checks that come before it (the state directory, the method) and everything after it. The sentences and codes the routes answer today are the contract: the existing suites `chat-send.test.js`, `session-control.test.js`, `orchestrator-model.test.js` and `chat-images.test.js` must pass unchanged. `chat-voice.js` and `pi-search.js` keep their copy (see the proposal).

Test, small, new `console/test/owner-gate.test.js`: a fake context over a temporary state directory with no mocks of our own modules. A missing or wrong token is refused before the origin is looked at; a wrong origin (also `http` against a `secureCookie` login) before the device; no cookie, an unknown device and an ambiguous identity answer `owner_required` with the route's own sentence; a store that cannot be read answers `503` with the route's code and a `PlannerUnavailable` keeps its own code; an enrolled device returns its identity and nothing is answered.

## Decision 2 (TASK-ACN-002): one snapshot route

Twelve route files hold the same `handle` (503 when the source is missing, `HEAD` answers `snapshotBody(source.snapshot(), ...)` and `GET` answers `snapshotBody(await source.current(), ...)`, `sourcesOf`/`snapshotBody` at `console/server/tickets-source.js:193`, `:244`): `attention`, `capabilities`, `delivery`, `discoveries`, `graph`, `health`, `insights`, `loops`, `release`, `roadmap`, `tickets`, `usage`. Each differs in its name (which is also its path `/api/v1/<name>` and its source key) and in two sentences: the unavailable sentence and the read-failure fallback.

Add `console/server/routes/snapshot-route.js` with one function that takes the name and the two sentences and returns the route object (`name`, `auth: true`, `methods: ['GET', 'HEAD']`, `match`, `handle`), and reduce each of the twelve files to its import, a three-line call and a short header comment. `routes/index.js` keeps its order and imports.

Test, small, new `console/test/snapshot-routes.test.js`: for each of the twelve routes the path matches only `/api/v1/<name>`, a missing source answers 503 `unavailable` with that route's sentence, `HEAD` reads `snapshot()` and never calls `current()`, `GET` awaits `current()`, and a source that gives nothing yields the route's fallback sentence. The table of twelve names and sentences is the pin that the move changed none of them; `cockpit-server.test.js` and `server.test.js` keep passing.

## Decision 3 (TASK-ACN-003): remove the running strip

`console/web/running-strip.js` (`runningStrip`, `runningAgents`) is loaded by `console/web/index.html:62` and used by nothing but `console/test/chat.test.js:1786-1805`; the chat shows its agents from `agent-sheet.js` and `chat-desk-panel.js` (their own `runningAgents`, `agent-sheet.js:53`). Delete the module, its `<script>` line, that one test, and the six entries `strip.title`, `strip.count`, `strip.none`, `strip.lead`, `strip.planner`, `strip.aria` in both catalogs (not the `agents.strip.*` entries, which are live). The test goes with the code it pins: the commit carries a `Test-Integrity:` trailer saying so and the Bead a discovery note. The neighbouring test `chat.test.js:1833` ("the old menu strip is gone") stays.

Test: none added; `chat.test.js`, `contract.test.js` (`index.html` lists every script and nothing else) and `messages.test.js` (equal key sets in both catalogs) are the checks.

## Decision 4 (TASK-ACN-004): the raw keys and the stale hints

(a) `ticket-work-record.js:121` asks for `work.knownFromOne` / `work.knownFrom`; the catalogs hold `record.knownFromOne` / `record.knownFrom`. `message()` returns the key for an unknown key, so the Evidence tab prints it (run `tokensBlock({state:'known', usage:'known', events:3, tokens:{input:10}, unknown:false})` against develop: the text holds `work.knownFrom`). Ask for the `record.` keys.

(b) `views/settings.js:77` asks for `settings.bead`, which neither catalog has. Add `settings.bead` ("Bead" in English and German) next to `settings.harnessHeader`.

(c) `record.partial`, `record.tokenBusy` and `record.failedHint` tell the owner to press Refresh / tippe auf "Aktualisieren" (`messages.js:1156`, `:1163`, `:1169`, `:2494`, `:2501`, `:2507`). The ticket page has no such button since TASK-CS2-004 (`ticket-poll.js:1-6`), and every successful poll repaints the page and reads the Work record again (`views/ticket.js:940-948`). Reword them to say the page reads again by itself ("die Seite liest von selbst weiter / neu / noch einmal"), and fix the header comment `views/ticket.js:5` ("when Refresh is pressed") the same way.

Test, small, red first: extend `messages.test.js` "every route's loaded, empty, stale and error fixtures render no Console-owned text outside the message table" with a ticket Work record that has known token usage (commits `partial`, tokens `stale`) and a Settings page that has a pending request; against develop the first fails on `work.knownFrom` and the second on `settings.bead`. Another assertion in the same file shows that none of the three hints mentions a Refresh or Aktualisieren control, in German and English.

## Decision 5 (TASK-ACN-005): remove the unused catalog entries

A catalog key is unused when it appears in no literal of `console/web`, `console/server` or `console/bin`, no template or concatenated prefix there builds it (`` `capture.agent.${x}` ``, `` `outcome.${kind}.${state}` ``, `message(`${key}.one`)`), no `*.one` / `*.many` stem is named, and no test reads it. A scan run on develop `e9511f01` (3 062 keys per language) found 104 such keys, listed here; `inbox.*`, `review.*` and `answer.*` (the old Inbox and Reviews code, an open Product Owner decision) and the entries of Decisions 3 and 4 are left out of the list:

- `ws.`: more, draft
- `nav.`: item
- `common.`: refreshing
- `waiting.`: dismiss, deferFor, deferred, details
- `capture.`: outcomes, outcome.idea, outcome.ticket, outcome.plan, outcome.askOrchestrator, outcome.askPlanner, type, priority, next, researchPrefix, ideaKept, ideaAgain, pick, ideaKeptRest, openDraft, openTicket, noStorage, outcome.startSession, startTitle, startConfirm, startAsk, startDone, missing.agent
- `chat.`: placeholder, hint, selected, switcher.current, switcher.pending, switcher.orchestrator, switcher.planning, switcher.lead
- `reply.`: open, composeTitle
- `cockpit.`: menu, delivery, discoveries, usage, release, justNow
- `session.`: refresh, refreshing, ageAgo
- `settings.`: reading, modelHint, otherModelHint, lead, noPreview, capWhere, sourceProject, refreshing
- `work.`: inProgress, blocked, closed, ready, failed, noChanges, move, details, noAgentsText, readyNow, tasksClosed, ticketCount, notAllowed
- `board.`: none, creating, created, dropConfirmTitle, dropConfirmReason, dropConfirmClosed, dropConfirmAsk, actionFailed
- `roadmap.`: legend, noChanges
- `graph.`: textList, list, openCount, closedCount
- `dashboard.`: pages, work, usageHistory, currentLinks, currentTests, all, allHistoryLabel, chartNoMedian, chartP90, chartEmptyP90
- `sendBack.`: doneWith, done, refused, refusedDefault, failed, failedDefault, error, errorDefault
- `intervene.`: noDraft

The Lead repeats the scan before removing anything (the list is evidence, not a script), removes only keys that still pass it, from both catalogs in the same commit, and leaves a key alone when a doubt remains. Test, small: the existing `messages.test.js` (both catalogs hold the same keys, each key once, no Console-owned text outside the table in the route fixtures) and the suites of the touched screens stay green; a key removed by mistake shows as its raw name in a fixture there. No new test.

## Decision 6 (TASK-ACN-006): the second Funnel check after enabling

`tailscaleEnable` (`console/server/tailscale-serve.js:114-160`) starts Serve, reads the Serve status, reads the Funnel status again and refuses with "reported as public Funnel exposure" if it turned public (`:142-146`), then removes its own mapping with `serve ... off` when it created it (`:147-155`) and restores the record and restarts the service. The coverage run shows lines 144-145 and 152-153 never execute: the existing public-Funnel tests (`service.test.js:418-465`, `:544`) all refuse before `serve --bg`.

Test, medium, in `console/test/service.test.js` next to `:544`, with the existing Tailscale stub script extended so that `serve --bg` flips the Funnel status to public: `nogg console service tailscale enable` exits 1 with "public Funnel exposure", the stub saw `serve --https=<port> --set-path=/ ... off` once, the service record has no `serveHost` again, the unit was restarted, and a mapping that existed before enable is not removed (the case at `:575` stays). No production change is expected; if the test shows the rollback misses a case, fixing it is part of the task.

## Decision 7 (TASK-ACN-007): the Agents page reads as a page

`console/web/views/agents.js:119-198` (82 of its lines, the whole `render`) never runs in the suite; `agentsNodes` (the model) is tested in `loops.test.js` and `overview.test.js`. The page wires three readers: the sessions poller (`:140-157`: a `401` shows "Your login has ended", a failed read keeps the list and marks it stale, a first failed read shows "The Console did not answer"), the loops poller (`:158-165`: a failed read keeps the last loops) and the live stream (`:166-192`: the stream feeds the page and the poller skips while it flows). `leave()` stops all three.

Test, small, new `console/test/agents-page.test.js` using `helpers/fake-dom.js` and the render pattern of `moved-views.test.js` (a fake `fetch`, a fake `EventSource`, no timers waited for): a `401` answer shows the login-ended text; a failed read after a good one keeps the groups and marks them stale; a failed loops read keeps the loops of the first one; after `leave()` no reader reads again. No production change.

## Verification

`./scripts/nogg test commit` before each commit; no live session, no network, no `unshare`.
