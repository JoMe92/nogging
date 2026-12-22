# Execution log

<!-- nogg:SPEC-t4x4:2026-12-13T03:30:51Z -->
- 2026-12-20T10:36:31+00:00 — SPEC-t4x4 closed for TASK-PEH-003 (Bead closed at 2026-12-13T03:30:51Z).
  - implementation commits: a27fbafbd0fc, f896d1d10e2f, d8a8c1f323a6
  - Bead note:
    Orchestrator: held behind NCW-015 (SPEC-p9n5, PR #686), which also edits nogg-client.js and context-route.js. Serialized.
    Orchestrator: now held behind PEH-002 (SPEC-xdle), which shares context-route.js. Serialized.
    tier standard: small [security] concurrency cap for the freshness checks; runtime pi. PEH-002 (#690) is merged.
    progress: Allocated worktree ~/src/nogging-spec-t4x4 on branch chore/peh-003-freshness-cap; task not started. Next: restart the Lead in that worktree and implement the bounded freshness checks.
    Commits: d8a8c1f3. Evidence: freshness() now maps attachments via mapBounded with FRESHNESS_CONCURRENCY=4; new small test (24 attachments, peak&lt;=cap, every source current/changed/missing/unknown in order) passes; nogg test commit and nogg test bead green.
    Orchestrator, review of #691: CHANGES NEEDED. The cap is per call, not shared: context-route.js:204 freshness and mapBounded (~218) give each call its own pool of 4, so N simultaneous GET .../context requests (route ~160) run 4xN plannerSource subprocesses. Source search/read in choices (~66) goes through source() (~47) with no limit at all. Fix: one module-level semaphore with a bounded queue inside source(), released in finally, covering freshness and source checks; refuse work over the queue limit. Add a test with concurrent requests (planner-context.test.js:790 only checks one call).
    Review fix a27fbafb: module-level sourceGate (4 slots, queue 32, refuse 503 busy, release in finally) inside source(), covering freshness and chooser reads; concurrent-request and gate tests added; test changed + commit green.

<!-- nogg:SPEC-xdle:2026-12-13T03:02:47Z -->
- 2026-12-20T10:36:31+00:00 — SPEC-xdle closed for TASK-PEH-002 (Bead closed at 2026-12-13T03:02:47Z).
  - implementation commits: 179d44546aae, 6aae84e3b23c, 9a2173038818, 8adb8d3b635b
  - Bead note:
    Orchestrator: held behind NCW-015 (SPEC-p9n5, PR #686), which also edits nogg-client.js and context-route.js. Serialized.
    tier standard: small [security] fix in source search and claim display; runtime pi. NCW-015 is merged. PEH-003 (SPEC-t4x4) waits for this, since both touch the context route.
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-xdle on branch chore/peh-002-source-search from origin/develop. Task not started; the session must restart inside the worktree before implementation.
    Commits 8adb8d3b, 9a217303. Evidence: nogg test commit + test bead green; planner_source_test (8 ok), node tests nogg-client/planner-context/planner-sources green, console-planner-context.test.sh ok.
    Orchestrator, review of #690: CHANGES NEEDED. Point 1 is incomplete: scripts/lib/planner_source.py:19-23 still does not deny .envrc (the .env pattern (\.|$) does not match it), .pypirc or .htpasswd. Add all three to DENIED and to the test list in planner_source_test.py:89-92. Points 2-4 are fine.
    Review fix commit 179d4454: deny .envrc/.pypirc/.htpasswd; test changed+commit green.

<!-- nogg:SPEC-b88l:2026-12-13T02:09:15Z -->
- 2026-12-20T10:36:31+00:00 — SPEC-b88l closed for TASK-PEH-001 (Bead closed at 2026-12-13T02:09:15Z).
  - implementation commits: 0b819680c253, b8695b483460, 6de713543f69
  - Bead note:
    tier standard: small [security] fix in console/server/planner/extract.js with a clear spec; runtime pi (runtime distribution, no scripts/nogg change).
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-b88l on branch chore/peh-001-pdf-scan from origin/develop. Task not started; the session needs a restart inside that worktree.
    Evidence: commit 6de71354 (extract.js: object-header dict lookup, filter-chain decode Flate/AHx/A85 with active-name check, unknown filters skipped and bounded; 3 new small tests). nogg test commit + test bead pass.
    Orchestrator, review of #688: CHANGES NEEDED. Major: in extract.js, matchAll(/\d+\s+\d+\s+obj\b/g) over 'between' is quadratic on long digit runs (100k digits took 21 s, 200k took 84 s). Use a linear scan, for example lastIndexOf('obj') and then a bounded backward check of about 32 bytes, and add a timing test with a long digit run.
    Review fix: commit 0b819680 linear object-header scan + digit-run timing test; test changed + commit pass.
    Discovery: CI on PR 688 failed once in scripts/startup-progress.test.sh (doctor names its first slow phase before the tracker responds), a timing test unrelated to the PDF change; it passed locally and on a CI rerun. Suggest a planning follow-up to make that timing assertion robust.
