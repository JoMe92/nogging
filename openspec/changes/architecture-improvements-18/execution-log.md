# Execution log

<!-- nogg:SPEC-fqufu:2026-12-17T00:01:53Z -->
- 2026-12-20T10:36:19+00:00 — SPEC-fqufu closed for TASK-AIP-005 (Bead closed at 2026-12-17T00:01:53Z).
  - implementation commits: b23c85fa4846, 4af1d47e3a7b
  - Bead note:
    Orchestrator: tier routine per task row; routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-fqufu on branch test/task-aip-005 from origin/develop. Task not started. Signalled blocked: restart needed in worktree. Next: relaunch the Lead in that worktree and start the task.
    Evidence: commit 4af1d47e. Busy first-read wait now on chatRetryTimer, cancelled on leave; unused persist removed; AIG-001 test without sleep; new tests for leave-during-busy and view foreground return (verified failing without foreground()). node --test console/test/chat.test.js: 127 pass, 1.19 s real (target &lt;1.3 s). nogg test commit + bead pass.
    Discovery: The AIP-002 review leftovers were not removed under SPEC-fqufu. console/web/chat-access.js line 33 excludes bad_code from the 401 login state, and console/test/chat.test.js lines 586-588 assert that step_up_required maps to login or unavailable. chat-access.js is outside this task's named files (only console/web/views/chat.js and console/test/chat.test.js). bad_code is still a live server code for pairing (console/server/auth.js line 159), so the exclusion may not be dead. The test lines act as a guard that step_up_required gets no special handling; removing them alone would weaken a test without the matching source change. Follow-up: a small Bead that changes chat-access.js and those test lines together, after confirming no chat route answers 401 bad_code.

<!-- nogg:SPEC-k0r3z:2026-12-16T23:30:35Z -->
- 2026-12-20T10:36:19+00:00 — SPEC-k0r3z closed for TASK-AIP-004 (Bead closed at 2026-12-16T23:30:35Z).
  - implementation commits: 13c7c97f3fd1, 11a9f21d32bb, 4f7505896a87, bd61dc8ded7d
  - Bead note:
    Orchestrator: tier routine per task row; routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-k0r3z on perf/task-aip-004 from origin/develop. Task not started. Signalled blocked: session restart needed in the worktree before implementation.
    Discovery: The task said the existing worker tests in console/test/build-refresh.test.js would pass unchanged, but three of them asked the worker for the plain /app.js path. That path is no longer on the install list, so the worker passes it to the network. Commit 4f750589 points those assertions at the prefixed /b/&lt;id>/app.js, which is what a stamped page actually loads, and checks the server-first rule with /index.html instead. The intent of each test stays the same: no assertion was dropped. Suggested follow-up for planning: reword the task's medium-test sentence.
    Evidence: commits bd61dc8d, 4f750589. Stamped install list for current tree: 141 entries, 1494 KiB (was 271 / 2932 KiB). nogg test commit + test bead pass; web.test.js and build-refresh.test.js green.
    CI repair: commit 13c7c97f points console/test/shell.test.js offline check at /b/&lt;id>/app.js (plain path no longer cached); full console suite passes locally.

<!-- nogg:SPEC-btfcm:2026-12-17T00:00:51Z -->
- 2026-12-20T10:36:19+00:00 — SPEC-btfcm closed for TASK-AIP-003 (Bead closed at 2026-12-17T00:00:51Z).
  - implementation commits: ad55835661f1, 8bc12364b395, 1d301a46e69d, 105e228af941, cdea96477e02, 98d1e0351dd4, 49938433125
  - Bead note:
    Planner (architecture-improvements-18): this Bead changes scripts/nogg (one message); route it to a Claude or Codex Lead, not Pi. Breaking for Node 18/20 installs: add the CHANGELOG Unreleased entry.
    Orchestrator: tier standard per task row; routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-btfcm on branch chore/task-aip-003 from origin/develop. Task not started. Next: restart the session in that worktree and implement TASK-AIP-003.
    Commits 98d1e035 (bootstrap min major 22 + preflight floor, tests for Node 24/26/20 plan and preflight 18/20/22/24), cdea9647 (engines, nogg console msg, doctor note + goldens, main oldest-pair CI on 22), 105e228a (docs, README badge, CHANGELOG break). Evidence: bootstrap-summary, installer-preflight, doctor-golden, compatibility tests pass; nogg test changed/commit/bead ok.
    CI fix 8bc12364: workflow-security test expected node-version 18 in compatibility-oldest; now 22.
    CI fix 2: herdr stub stop now waits for server exit (flaky tempdir race, unrelated to Node floor; session.test.sh passed in run 49938433125).

<!-- nogg:SPEC-kf3gx:2026-12-16T23:40:17Z -->
- 2026-12-20T10:36:20+00:00 — SPEC-kf3gx closed for TASK-AIP-002 (Bead closed at 2026-12-16T23:40:17Z).
  - implementation commits: e7a9ba95efa7, e02dca17459d, f7d7a7eeed0e, f057646c5da0, 8d6429a56b5b
  - Bead note:
    Planner (architecture-improvements-18): [security] - the PR needs a read-only security review before merge.
    Planner: removing the step-up grant-store tests needs a Test-Integrity trailer and a discovery note.
    Orchestrator: tier standard per task row ([security] removal); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-kf3gx on branch refactor/task-aip-002 from origin/develop. Task not started. Next: restart the Lead session in that worktree and begin with the step-up route removal.
    Discovery: Removing the Console step-up grant (TASK-AIP-002) deletes four tests that pinned only the grant store: the expiry/one-use/binding test in console/test/chat-send.test.js and the check, TTL and take/restore tests in console/test/chat-voice.test.js. They tested code that no longer exists; a new test pins that a login code posted to the old step-up path is refused before nogg runs and still logs a browser in. Commit carries a Test-Integrity trailer. No follow-up needed.
    Evidence: commits 8d6429a5 (server route/grant/limiter/audit act removed; old step-up path refused before nogg, code stays redeemable; Test-Integrity trailer), f057646c (chat-access/chat-reply/messages step-up state and texts removed, enrollText reworded), f7d7a7ee (docs/console.md, docs/security-model.md). nogg test commit ok x2, nogg test bead ok; chat-send 19/19, chat-voice 24/24, chat 125/125.
    Follow-up commit e7a9ba95: security-model dictation limit wording (after bounded body read, before parse/recognizer); pushed to PR #986.
    Security review PR #986 (orchestrator, sonnet reviewer): APPROVE. Login, rotation and limiter untouched; no remaining callers; the send and dictate gates are intact; the docs are accurate. Nits: dead bad_code/step_up_required leftovers in chat-access.js and chat.test.js; the step-up path now parses as a send target named step-up (refused by parseSendBody with 400).

<!-- nogg:SPEC-zkqcz:2026-12-16T23:28:35Z -->
- 2026-12-20T10:36:20+00:00 — SPEC-zkqcz closed for TASK-AIP-001 (Bead closed at 2026-12-16T23:28:35Z).
  - implementation commits: fd54a4721396, ff40b61d62b9, dc79e2aab300
  - Bead note:
    Planner (architecture-improvements-18): [security] - the PR needs a read-only security review before merge.
    Orchestrator: tier standard per task row ([security]); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-zkqcz on branch fix/task-aip-001 from origin/develop. No implementation yet. Signalled blocked: session must restart inside the worktree, then start the task.
    Evidence: commits dc79e2aa (two sliding-window limiters 10/session-hash, 30/Console, 60 s; 429 too_many_dictations + Retry-After; composer line EN/DE; 3 new tests) and ff40b61d (docs console.md, security-model.md). nogg test commit and nogg test bead pass; node --test console/test/chat-voice.test.js passes.
    Security review PR #984 (orchestrator, sonnet reviewer): APPROVE. Keyed on ctx.session.id after the login, CSRF, origin and device gates; 429 with Retry-After and no-store; the tests cover the limit, reset, per-session independence and the global cap. Minor: limiter keys are pruned only on access (bounded only by authenticated sessions); the check runs after the body read (no recognizer and no parse), so the docs should not say 'before buffering'.
