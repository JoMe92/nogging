# Execution log

<!-- nogg:SPEC-l5zyq:2026-12-16T03:46:47Z -->
- 2026-12-20T10:36:22+00:00 — SPEC-l5zyq closed for TASK-CAX-009 (Bead closed at 2026-12-16T03:46:47Z).
  - implementation commits: 90fe718a40b0, ced53b76994e, fba7b5e35439, bbb9fcef25d3, 8c36f62384bb, 60acc516c518, e48395d76c25, 88c12db7f8b1, b0f9071ed879, 6a27fcb341b7
  - Bead note:
    Orchestrator: tier standard per task row; routing=pi
    progress: Committed 6a27fcb3 (lang=de, create/sendback German) and b0f9071e (overview/automation/planner-context/stage German). Next: five-step guide + starter ideas on Chat/Ideen, empty states with action + collapsed "Im Terminal", overview-model strings, tests, docs/console.md.
    progress: Committed 88c12db7 (guide, starters, empty-state actions, tests). Next: sweep remaining English in planner-client, worker-answer, session-intervention, ticket-work-record, ticket-release, build-model, ticket-review, workspace-inbox, overview-model, login, activity-model, ticket-read etc. via frontend-engineer; then the fixtures test, docs/console.md, test bead, PR.
    Discovery: The German sweep left a few English texts on purpose: the move-check reasons in console/web/roadmap-order.js repeat nogg's own refusal wording and views/roadmap.js translates the order marks with regexes keyed on the English, and actions.js keeps the default confirm question "Start it now?". messages.js also already carried duplicate keys in both catalogs (review.criteria.*, roadmap.tasksClosed, settings.harnessHint, settings.refreshNote). Suggested follow-up: a small cleanup Bead to key the roadmap reasons and confirm question and drop the duplicate catalog keys.
    Evidence: commits 6a27fcb3 b0f9071e 88c12db7 e48395d7 60acc516 8c36f623 bbb9fcef fba7b5e3 (+ task-done tick). nogg test commit ok before each commit; nogg test bead ok (8.5 s); full console node suite green. Tests added: page declares German, fixture text check (messages.test.js), Agents empty state Neue Idee + Im Terminal (overview.test.js), guide visibility/hide (chat.test.js), starter fills field and creates nothing (moved-views.test.js).
    Follow-up commit 90fe718a: EN catalog German copy fixed, plan-reader tab labels and sw.js push texts tied to messages.js (test in messages.test.js), starter pick uses cleanPrefill (shared hidden-char rule). nogg test changed + commit ok; pushed to PR #890.

<!-- nogg:SPEC-6cr8m:2026-12-16T00:28:21Z -->
- 2026-12-20T10:36:22+00:00 — SPEC-6cr8m closed for TASK-CAX-005 (Bead closed at 2026-12-16T00:28:21Z).
  - implementation commits: 7c9cd7a46d98, 10ba8cef9ac4, 21049ae5adb9, 836f0eb3d58e, f55f439aa261, 2f0442bb11a5, 6fe2c9d6, 0553849c, 80ae9c3a, edd371c2, 0d025e47
  - Bead note:
    Orchestrator: tier complex per task row ([security] diff review; security review before merge); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-6cr8m on branch feat/task-cax-005 from origin/develop. Task not started. Next: restart the Lead in that worktree and begin the task.
    progress: Backend committed (nogg api diff verb, schema, python+shell tests). Next: Console route /api/v1/diffs/&lt;bead>, allow-list, #/ticket/&lt;id>/changes/&lt;bead> page, links from results and waiting review row, docs.
    Commits: 6fe2c9d6 0553849c 80ae9c3a edd371c2 0d025e47 . Evidence: scripts/lib/console_api_diff_test.py 10 tests pass; scripts/console-api.test.sh diff block passes; console tests (contract, nogg-client, routing, ticket-results, workspace-review, ticket-view) 98 pass; nogg test commit and nogg test bead green. Code-reviewer findings 1-4,7 fixed in 6fe2c9d6; HEAD-200 and streaming read left as in the plan route.
    Orchestrator, security review of PR #878: approved. Minor follow-ups: the CONTROL regex in console_api_diff.py misses U+2060-2064, U+FEFF, U+180E, U+00AD and U+FFF9-FFFB; console_diff_data reads whole git stdout before cutting and has no total request deadline; the 'sensitive' list lacks credentials.json, *.p12 and .npmrc.

<!-- nogg:SPEC-84vgo:2026-12-16T01:07:21Z -->
- 2026-12-20T10:36:22+00:00 — SPEC-84vgo closed for TASK-CAX-006 (Bead closed at 2026-12-16T01:07:21Z).
  - implementation commits: 0ee28f814164, f9b2f768971f, 1e95586b6570, 3e0b98fc2033, c9dad0fc414d, e30789040382
  - Bead note:
    Orchestrator: tier standard per task row ([security] diff comments into send-back; security review before merge); routing=pi
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-84vgo on branch feat/task-cax-006 from origin/develop. Task not started; the session must be restarted inside that worktree to begin TASK-CAX-006.
    Evidence: commits e3078904 (diff comments module, changes-page comment panel, review quote button, clear after done reject, 4 KiB bytes-to-remove; tests console/test/diff-comments.test.js + ticket-review.test.js) and c9dad0fc (docs/console.md). nogg test commit and nogg test bead pass.
    Follow-up commit 1e95586b: strip U+2060-2064, U+FEFF, U+180E, U+00AD, U+FFF9-FFFB from diff lines/names (console_api_diff.py CONTROL + diff-reader.js) with tests; nogg test changed/commit pass. Pushed to PR #879.
    CI repair f9b2f768: index.html lists diff-comments.js; review section appends no null control. console.test.sh and console-chat.test.sh pass locally.
    Review fixes 0ee28f81: path line breaks -> '?' (server _label, diff-reader, commentRef/commentOf), anchored final quote block, key null without plan commit, byte/bytes wording; tests added; test changed/commit pass.
    Orchestrator: security re-review of PR #879 approved (head 0ee28f81). Minor follow-ups: no test pins comment text with CR or U+2028; a stored path gets oneLine but not stripInvisible; the one-key test checks only null cases; the comments panel is silently absent when there is no plan commit.

<!-- nogg:SPEC-an9e0:2026-12-15T23:38:30Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-an9e0 closed for TASK-CAX-007 (Bead closed at 2026-12-15T23:38:30Z).
  - implementation commits: 80004f4231bd, 9de57133f92e, 2c58e45752e5, 7378a4043309, 560b3da4e4fc, c76e4fcdc824
  - Bead note:
    Orchestrator: tier standard per task row ([security] Console; security review before merge); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-an9e0 on feat/task-cax-007 from origin/develop. Task not started. Next: restart the Lead session in that worktree and implement TASK-CAX-007.
    Evidence: commits c76e4fcd, 560b3da4, 7378a404, 2c58e457 (+ task-done tick). Tests: web.test.js (cache list shell-only; new build drops old cache; stamped worker; manifest), policy.test.js (exactly manifest-src/worker-src added), server.test.js (manifest+worker types, policy), shell.test.js (offline start shows unreachable message, no earlier answer, via real sw.js in vm). Full console suite 1262 pass 0 fail; nogg test changed/commit/bead green.
    CI repair: 80004f42 — scripts/cli.test.sh compared served sw.js byte-for-byte; now checks it is stamped and serves the manifest. cli.test.sh passes locally.

<!-- nogg:SPEC-kspti:2026-12-16T00:16:40Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-kspti closed for TASK-CAX-008 (Bead closed at 2026-12-16T00:16:40Z).
  - implementation commits: dc41a862f30e, 88e367f8c1e2, 2b4bee2dccc9, 3c9bc1ec2028, de042e35fe2e, 85c425fdee19, 1e2a284bfb98, 8fa4a1944539, 61f4c7c5, 50bed0ca, e722cc3d, 256b4e3b, fd82e2a9, aaf3dc7d
  - Bead note:
    Orchestrator: tier complex per task row ([security] notifications; security review before merge); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-kspti on feat/task-cax-008 from origin/develop. Task not started. Next: restart the Lead session in that worktree and begin with the console.notifications off-switch.
    progress: Started in worktree feat/task-cax-008. Plan: server/notifications/{endpoint,vapid,subscriptions,notifier}.js + routes/notifications.js (under /api/v1/planner/owner/notifications), config read from &lt;root>/.nogging/config.json console.notifications, revoke hook, sw.js push handler, Mehr opt-in, docs, tests.
    Evidence: commits 61f4c7c5, 50bed0ca, e722cc3d, 256b4e3b, fd82e2a9, aaf3dc7d. console/test/notifications.test.js 13/13 pass (all 8 named tests plus worker and Mehr control); contract, shell, web, server, policy and planner-owner tests pass; scripts/console-planner-owner.test.sh passes with a new off-switch case; console_api_test.py 41 OK; nogg test commit and nogg test bead are green. Code-reviewer pass: no blockers, and its minor findings are fixed in aaf3dc7d.
    Discovery: The Console has no direct way to read .nogging/config.json (a contract test forbids it), so console.notifications now reaches the Console as a new boolean field `notifications` in `nogg api version` (scripts/lib/console_api.py, the version schema, example and docs/console-api.md updated). The contract test also gained a second named exception: server/notifications/push.js may import only `request` from node:https. Not blocking. Follow-up for planning: record both in the console-api and console specs. The setting is also read only at Console start, so changing it needs a restart. With the setting off, a request without a login still gets 401 before the 503, because the login check runs first; the reviewer flagged this as a spec reading the planner should confirm.
    Rebased onto develop: commits 8fa4a194 1e2a284b 85c425fd de042e35 3c9bc1ec 2b4bee2d 88e367f8 dc41a862 on feat/task-cax-008-v2; nogg test bead green; superseding PR replaces #873.
    Orchestrator, security review of PR #874: approved. The push payload is empty, the relay allow-list blocks SSRF, the VAPID key is 0600, and a tap opens only /#/inbox. Push goes through the browser relays (Google, Mozilla, Apple), which learn timing only. Minor follow-ups: no explicit per-owner subscription cap; the sw.js German strings are hard-coded; VAPID_SUBJECT is not configurable.

<!-- nogg:SPEC-95wiz:2026-12-15T23:44:14Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-95wiz closed for TASK-CAX-004 (Bead closed at 2026-12-15T23:44:14Z).
  - implementation commits: 3dcd5967d1e6, 0cb8819699c0, 235fb612b508, e0462b1cfd0c, 076d716004d9, 73458137c1e3
  - Bead note:
    Orchestrator: tier standard per task row ([security] Console; security review before merge); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-95wiz on branch feat/task-cax-004 from origin/develop. Task not started. Signalled blocked 'restart needed in worktree' — next: restart the Lead session in that worktree and begin with the nogg api plan read verb.
    progress: Commit 73458137: nogg api plan verb, schema, tests, docs. Next: Console server route /api/v1/plans/&lt;change> + allow-list, then web #/plan view and links.
    evidence: commits 73458137 (nogg api plan verb, schema, py+shell tests, docs), 076d7160 (Console route /api/v1/plans/&lt;change>, allow-list, contract/nogg-client tests), e0462b1c (#/plan/&lt;change> page, four tabs, commit, Kommentar an Planner prefill, links from ticket plan section/next-step card/Roadmap, docs/console.md), 235fb612 (review fixes: scrub before cut, git timeout, source_error). nogg test changed/commit/bead pass; scripts/console-api.test.sh pass; code-reviewer findings addressed.
    CI fix: 3dcd5967 adds console_api_plan.py to package.json files and bin/lib/manifest.js; package-manifest and cli tests pass.
    Orchestrator, security review of PR #871: approved. Minor follow-ups: console_plan_data git() reads a whole blob before it truncates (use cat-file -s or a bounded pipe); the plan-reader.js tab labels and comment prefix are hard-coded German, so move them into messages.js.

<!-- nogg:SPEC-99iww:2026-12-15T22:58:43Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-99iww closed for TASK-CAX-002 (Bead closed at 2026-12-15T22:58:43Z).
  - implementation commits: bddb8d40d578, e98f0732ff28, a6d60c8db1dc, d0160abd1e32, cc751e60d395
  - Bead note:
    Orchestrator: tier standard per task row ([security] Console nav; security review before merge); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-99iww on feat/task-cax-002 from origin/develop. Task not started. Next: restart the Lead session in that worktree and begin TASK-CAX-002.
    Discovery: The prefill rule says control characters are stripped from #/planner/new?q=, but a quoted passage from TASK-CAX-004 (Kommentar an Planner) is multi-line, so the implementation keeps the line feed (CR/CRLF normalised to LF) and strips every other Cc and Cf character plus U+2028/U+2029. Evidence: console/web/new-idea.js cleanPrefill and the test "a prefill is cut at 2,000 characters and loses control and format characters". Follow-up: the next planning session should confirm or tighten this wording in the console-owner-journey spec.
    Evidence: commits cc751e60 (phone bar Ideen, #/planner/new prefill route, prefill tests), d0160abd (Neue Idee form: draft with request id and composer hand-over, New ticket prefill, inline enrol; view tests), a6d60c8d (docs/console.md Navigation and Neue Idee; 320 px target test). nogg test changed/commit/bead green; planner-chat, ds-board-ticket and scripts/console-planner-owner.test.sh pass.
    Orchestrator, security review of PR #868: approved. Minor follow-ups: the EN catalog holds German strings for idea.* (confirm intent); the planner.js plan handler leaves state.busy true if api.create throws (wrap it in try/finally).

<!-- nogg:SPEC-h5zus:2026-12-15T22:00:10Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-h5zus closed for TASK-CAX-003 (Bead closed at 2026-12-15T22:00:10Z).
  - implementation commits: 2b55a6ce9ac4, aa89fcb32171, dbbd136a5d52, 6bf553c9d02e, 6aae978ac9f4
  - Bead note:
    Orchestrator: tier standard per task row ([security] Console; security review before merge); routing=pi
    progress: Claimed and allocated worktree ~/src/nogging-spec-h5zus on branch feat/task-cax-003 (from origin/develop). Task not started; session signalled blocked "restart needed in worktree" — restart the Lead inside the worktree to implement.
    Discovery: The Console has no browser harness, so the medium scenario "a phone ticket at plan review shows the card above the fold at 360 x 800" is checked structurally in console/test/ticket-view.test.js: only the title precedes the card, every other section starts collapsed, and ticket.css never hides or positions the card out of flow. A real viewport check would need a headless browser in the test kit; a planning session could decide whether that is worth adding. Also: the ticket view's live redraw of the release section (redrawRelease) swaps the collapsed release disclosure for a plain section, a pre-existing quirk now more visible since sections collapse; a follow-up could keep the disclosure on redraw.
    Evidence: commits 6aae978a (Nächster Schritt card, collapsed sections), 6bf553c9 (Board progress badges), dbbd136a (Chat Läuft gerade strip + docs/console.md), aa89fcb3 (one shared sessions read). nogg test commit and nogg test bead pass; full console node suite 1232/1232 pass; scripts/console-tickets.test.sh pass.
    Orchestrator, security review of PR #866: approved. UX follow-up: redrawRelease (console/web/views/ticket.js ~608-613) redraws only [data-release], so the Nächster-Schritt card's release button keeps a stale enabled state after a live change; the server still refuses. board.js readExtras can apply out-of-order responses, giving stale badges. Fold into a later CAX task.

<!-- nogg:SPEC-ncitn:2026-12-15T22:10:14Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-ncitn closed for TASK-CAX-001 (Bead closed at 2026-12-15T22:10:14Z).
  - implementation commits: ef7c9a653eda, 76401aa09293, 09eea586214c, a0885c038771, f5a686cbb3ad, 0fd370d8413f
  - Bead note:
    Orchestrator: tier standard per task row ([security] Console; security review before merge); routing=pi
    Discovery: The owner-held waiting record drops its oldest entries once it passes 500 entries or 64 KiB (design Decision 1 says "oldest dropped first"), while the spec scenario says a request "beyond the entry or size bound" is refused. The implementation refuses only a single entry that is too large on its own (413 too_large, revision over 4096 characters) or malformed (400), and trims old entries otherwise. A planning session should reconcile the spec scenario wording with the design. Also noted: the Inbox page's old localStorage notes (nogging-console-inbox) are no longer read, and views/inbox.js and views/reviews.js keep exports (inboxNodes, reportNodes, reviewsNodes) only their existing tests use; a later cleanup can remove them with a Test-Integrity trailer.
    evidence: commits 0fd370d8 (owner waiting routes + store, tests), f5a686cb (one waiting list absorbing Inbox and Reviews, routing, docs, tests), a0885c03 (enrolment-race and stale-reply fix, test). nogg test commit and nogg test bead pass; check files workspace-inbox, workspace-inbox-view, workspace-review, cockpit, routing, shell, planner-owner, planner-waiting all pass locally; code-reviewer found no blocker.
    evidence: CI fix 76401aa0 updates console/test/web.test.js navigation expectations (Inbox/Reviews no longer sections; old addresses select overview). All 1238 console tests pass locally.
    evidence: CI fix ef7c9a65 updates scripts/cli.test.sh packed-Console navigation expectation (8 desktop sections, no Inbox/Reviews); cli.test.sh passes locally.
    Orchestrator, security review of PR #867: approved. Minor follow-ups: waiting.js put accepts keys for non-existent rows, so a paired device can fill the 500 slots and evict real dismissals (consider a per-owner rate limit); untilOf accepts any future date (cap at 1 year); waiting-dismiss.js sync falls back to local mode silently after a 5xx (show the failure).
