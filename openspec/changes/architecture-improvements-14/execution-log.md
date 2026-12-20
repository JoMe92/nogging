# Execution log

<!-- nogg:SPEC-0w4de:2026-12-16T12:04:16Z -->
- 2026-12-20T10:36:18+00:00 — SPEC-0w4de closed for TASK-AIG-003 (Bead closed at 2026-12-16T12:04:16Z).
  - implementation commits: 2561d0c27aaf, 45d4f6198d3b, 8ce723b31aa1, c0e786e1
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-14 (planning-id archreview14, planning commit c0e786e1). Read only the mapped tasks.md line with its Scope, Evidence and Tests, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies. Speed targets are host measurements in the Bead note, never a CI timing assertion. No prerequisite. Shares console/web/messages.js and console/test/chat.test.js with TASK-AIG-001 and TASK-AIG-004; rebase onto develop before the PR.
    Orchestrator: tier standard per task row; routing=pi
    progress: Claimed; worktree ~/src/nogging-spec-0w4de on branch fix/task-aig-003 allocated from origin/develop. Task not started. Next: restart the session in that worktree and implement TASK-AIG-003.
    Evidence: commits 8ce723b3 (fix: token step outside unverified handling, Nothing was sent + login notice, composer drawn at once with one status read and double-open guard) and 45d4f619 (tests in chat.test.js and messages.test.js, docs/console.md Reply). nogg test commit and nogg test bead green; chat/chat-voice/messages suites pass.

<!-- nogg:SPEC-inen0:2026-12-16T12:24:20Z -->
- 2026-12-20T10:36:18+00:00 — SPEC-inen0 closed for TASK-AIG-004 (Bead closed at 2026-12-16T12:24:20Z).
  - implementation commits: 30a39c74290b, b3c5a1d9e7b0, 9be259636eac, c0e786e1
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-14 (planning-id archreview14, planning commit c0e786e1). Read only the mapped tasks.md line with its Scope, Evidence and Tests, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies. Speed targets are host measurements in the Bead note, never a CI timing assertion. No prerequisite. Shares console/web/views/chat.js and console/web/messages.js with TASK-AIG-001 and TASK-AIG-003; rebase onto develop before the PR.
    Orchestrator: tier standard per task row; routing=pi
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-inen0 on branch fix/task-aig-004 from origin/develop; signalled blocked so the session can restart in the worktree. Task not started; next: implement TASK-AIG-004 there.
    Commits 9be25963, b3c5a1d9. Evidence: nogg test commit + test bead green; chat.test.js new root-landing test (lead link, no chat read, hash stays), messages catalog test.

<!-- nogg:SPEC-rmto0:2026-12-16T12:02:00Z -->
- 2026-12-20T10:36:18+00:00 — SPEC-rmto0 closed for TASK-AIG-005 (Bead closed at 2026-12-16T12:02:00Z).
  - implementation commits: daa90e521240, 90b59a5c3de6, c8abf409eef7, cb913cce85cb, c0e786e1
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-14 (planning-id archreview14, planning commit c0e786e1). Read only the mapped tasks.md line with its Scope, Evidence and Tests, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies. Speed targets are host measurements in the Bead note, never a CI timing assertion. Start only from a develop that holds TASK-AID-003 (SPEC-stawe, PR #918): both rewrite scripts/nogg and docs/architecture.md. Its Bead is closed, so no Beads dependency can hold this; a Roadmap conflict between architecture-improvements-13 and -14 is recorded instead. Confirm the moved set with an AST reach check. Advances SPEC-15roo.
    Orchestrator: tier standard per task row; routing=pi
    progress: Claimed SPEC-rmto0 and allocated worktree ~/src/nogging-spec-rmto0 on branch refactor/task-aig-005 (from origin/develop). Implementation has not started. Next: restart the session inside that worktree and begin the task.
    evidence: commits cb913cce (lazy concurrent.futures/urllib.parse), c8abf409 (scripts/lib/ticket_cli.py: board and plan verbs, delegates, manifest), 90b59a5c (release/rework/settings, one live_lead_names/lead_is_live/lead_start_effects rule, docs/architecture.md). AST reach check: 21 functions reached only from nogg ticket moved (answer/intervene/chat-send and everything api/evidence/roadmap share stay). scripts/nogg 19113 -> 18477 lines (-636). Compile of scripts/nogg ~0.70 -> ~0.67 s on this host (about 0.03 s). New scripts/lib/ticket_cli_test.py (5 tests: task-sizing loads neither ticket_cli nor concurrent.futures nor urllib.parse; missing module named and task-sizing still answers; replaced nogg helper reaches moved verb through host; unknown liveness counts live; the three verbs share the rule). Passing: console-tickets, console-queue, console-decision, console-roadmap, planner-release, planning-lock-root, package-manifest, cli.test.sh, console_ticket_settings_test.py; nogg test commit/bead ok.

<!-- nogg:SPEC-vzlh5:2026-12-16T11:52:20Z -->
- 2026-12-20T10:36:18+00:00 — SPEC-vzlh5 closed for TASK-AIG-002 (Bead closed at 2026-12-16T11:52:20Z).
  - implementation commits: 6924b14d9eea, 7a7af0805497, 1c4c1b7c1b1d, c0e786e1
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-14 (planning-id archreview14, planning commit c0e786e1). Read only the mapped tasks.md line with its Scope, Evidence and Tests, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies. Speed targets are host measurements in the Bead note, never a CI timing assertion. No prerequisite. [security]: the pull request needs a security review before merge (code only from the running copy's scripts/lib, nothing on disk, a changed module always compiled again, no signal to a released process ID, no reader in a restricted environment). Answers SPEC-h84kh.
    Orchestrator: tier standard per task row; routing=pi
    evidence: commits 1c4c1b7c (reader inherits compiled scripts/lib code, identity with ctime, guarded pipe/fork, non-reaping wait so group ended before reap and at drain end; launcher finder and scripts/nogg loader take inherited code; tests) and 7a7af080 (docs/architecture.md, docs/security-model.md). nogg test changed/commit/bead pass; scripts/console-api.test.sh, scripts/nogg-cli-bootstrap.test.sh, nogg_launch_test pass. New tests verified failing on the old code. Timing through the reader on this repo (min of 5, before -> after): api version 0.176->0.132 s, api chat 0.375->0.313 s, api attention 0.812->0.697 s, api tickets 0.911->0.954 s (dominated by bd calls, noisy); reader RSS 77.2 MB -> 77.3 MB.
    Security review of PR #924 (orchestrator, read-only subagent): approved. Minor follow-ups: the ReaderUnitTests class in scripts/lib/nogg_launch_test.py sits after the __main__ guard, so running the file directly skips it (discovery still runs it); nogg_reader.py fork() calls library() outside a try that catches only OSError, SyntaxError and ValueError, so a RecursionError or MemoryError from compile would still end the reader; finish() can block on exited(block=True) when the pipe reached EOF while the child still runs (this predates the PR). Untested: a symlinked lib directory.

<!-- nogg:SPEC-7g911:2026-12-16T11:47:05Z -->
- 2026-12-20T10:36:18+00:00 — SPEC-7g911 closed for TASK-AIG-001 (Bead closed at 2026-12-16T11:47:05Z).
  - implementation commits: e50df573cc24, f935163558e2, 13a5a0737596, c0e786e1
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-14 (planning-id archreview14, planning commit c0e786e1). Read only the mapped tasks.md line with its Scope, Evidence and Tests, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies. Speed targets are host measurements in the Bead note, never a CI timing assertion. No prerequisite. Shares console/web/views/chat.js and console/test/chat.test.js with TASK-AIG-003 (SPEC-0w4de) and TASK-AIG-004 (SPEC-inen0); rebase onto develop before the PR.
    Orchestrator: tier standard per task row; routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-7g911 on branch fix/task-aig-001 from origin/develop. Task not started. Signalled blocked: restart needed in worktree. Next: relaunch the Lead in that worktree and implement TASK-AIG-001.
    Evidence: commits 13a5a073 (panel repaints only when messages/older/gaps/cursor change), f9351635 (retry clears failed card, one card per failure, busy poll silent, busy first read retried after Retry-After). nogg test changed/commit/bead green; console/test/chat.test.js 75/75.
