# Execution log

<!-- nogg:SPEC-0sndy:2026-12-16T09:42:09Z -->
- 2026-12-20T10:36:17+00:00 — SPEC-0sndy closed for TASK-AIC-005 (Bead closed at 2026-12-16T09:42:09Z).
  - implementation commits: e0aadf19b7b1, 37628711b403, 0c325efb9e0d, 425bf9d9, 51af4f84
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-12 (planning-id archreview12, planning commits 425bf9d9 and 51af4f84). Read only the mapped tasks.md line, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies: no new dispatch, loops, session wake or Antigravity feature. No dependency on another Bead; can start at once. Answers SPEC-l5zyq (English confirmation and move reasons, duplicate catalog keys).
    Orchestrator: tier routine per task row; routing=pi. AIC-001 serialized after AIC-002 and AIC-006 (shared nogg-client.js and CLI bootstrap).
    Evidence: commits 0c325efb (one copy of each of the 8 duplicated keys per catalog; catalog values unchanged, verified by before/after comparison; source test) and 37628711 (action.confirmAsk and order.refused.* keys in EN/DE; confirmationText/targetCheck/rejectThenSendBack take a locale defaulting to the page's German; tests in messages, roadmap-order, ticket-rework, web-actions, ticket-plan). nogg test commit and nogg test bead pass; full console node suite 1339 pass.

<!-- nogg:SPEC-6wptw:2026-12-16T09:37:57Z -->
- 2026-12-20T10:36:17+00:00 — SPEC-6wptw closed for TASK-AIC-004 (Bead closed at 2026-12-16T09:37:57Z).
  - implementation commits: 50c18284b410, 9b6591186d32, d071348b16f9, 425bf9d9, 51af4f84
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-12 (planning-id archreview12, planning commits 425bf9d9 and 51af4f84). Read only the mapped tasks.md line, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies: no new dispatch, loops, session wake or Antigravity feature. No dependency on another Bead; can start at once. [security]: the pull request needs a security review before merge (a dismissal starts no read, no stored-format change). Answers SPEC-opvwf.
    Orchestrator: tier standard per task row; routing=pi. AIC-001 serialized after AIC-002 and AIC-006 (shared nogg-client.js and CLI bootstrap).
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-6wptw on branch fix/task-aic-004 from origin/develop. Task not started; session restart needed in the worktree, then implement waiting.js eviction order + strict return time.
    Commits d071348b (waiting.js eviction order: expired, then keys not in held live rows, then oldest; strict zoned ISO return time; tests) and 9b659118 (routes/planner.js heldLiveKeys from snapshots only, no read started; docs/console.md). Evidence: nogg test commit ok, nogg test bead ok, planner-waiting.test.js all pass. [security] PR needs security review.
    Orchestrator: security review of PR #905 approved. Nits: in routes/planner.js heldLiveKeys sits between the sweepUploads doc comment and its function; heldLiveKeys builds rowsOf on every dismissal even when the record is not full; ISO_ZONED does not range-check fields (bounded by the 7-day window).

<!-- nogg:SPEC-herf7:2026-12-16T09:46:40Z -->
- 2026-12-20T10:36:17+00:00 — SPEC-herf7 closed for TASK-AIC-006 (Bead closed at 2026-12-16T09:46:40Z).
  - implementation commits: b6d8deddd9c3, 857778c6b5f3, 425bf9d9, 51af4f84
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-12 (planning-id archreview12, planning commits 425bf9d9 and 51af4f84). Read only the mapped tasks.md line, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies: no new dispatch, loops, session wake or Antigravity feature. No dependency on another Bead; can start at once. No output may change. Shares the CLI bootstrap with TASK-AIC-001 (SPEC-h84kh); rebase onto develop before the PR.
    Orchestrator: tier routine per task row; routing=pi. AIC-001 serialized after AIC-002 and AIC-006 (shared nogg-client.js and CLI bootstrap).
    progress: Claimed; worktree ~/src/nogging-spec-herf7 on branch fix/task-aic-006 allocated from origin/develop. Task not started. Signalled blocked: session restart needed in the worktree before implementation.
    Evidence: commit 857778c6 (scripts/nogg _lib_import replaces 30 path setups/15 bytecode switches; duplicate CLAUDE_EFFORTS removed; LazyImportTests in scripts/lib/nogg_launch_test.py, fails on pre-change nogg). Passed: nogg_launch_test.py, nogg-cli-bootstrap.test.sh (39.9s), cli.test.sh (158s), nogg test changed/commit/bead.

<!-- nogg:SPEC-j2p4v:2026-12-16T09:39:32Z -->
- 2026-12-20T10:36:17+00:00 — SPEC-j2p4v closed for TASK-AIC-003 (Bead closed at 2026-12-16T09:39:32Z).
  - implementation commits: 4e1b85049960, 5f2e347189f8, 9abc083f73cf, 425bf9d9, 51af4f84
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-12 (planning-id archreview12, planning commits 425bf9d9 and 51af4f84). Read only the mapped tasks.md line, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies: no new dispatch, loops, session wake or Antigravity feature. No dependency on another Bead; can start at once. Answers the SPEC-h5zus review follow-up (stale card after a live update, out-of-order Board extras).
    Orchestrator: tier standard per task row; routing=pi. AIC-001 serialized after AIC-002 and AIC-006 (shared nogg-client.js and CLI bootstrap).
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-j2p4v on branch fix/task-aic-003 from origin/develop. Task not started. Next: restart the session in that worktree, then implement the ticket.js live redraw and the board.js read ordering.
    Commits 9abc083f (Board extra reads sequenced; test reverse-order + failed newer read), 5f2e3471 (ticket live redraw of Nächster Schritt card, disabled while acting; 3 view tests). Evidence: new tests fail without fix, pass with; nogg test commit and nogg test bead green.

<!-- nogg:SPEC-nlks0:2026-12-16T09:33:43Z -->
- 2026-12-20T10:36:18+00:00 — SPEC-nlks0 closed for TASK-AIC-002 (Bead closed at 2026-12-16T09:33:43Z).
  - implementation commits: c030cfda5e67, 8b1a25c70ce1, 05bb0fefdb45, 425bf9d9, 51af4f84
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-12 (planning-id archreview12, planning commits 425bf9d9 and 51af4f84). Read only the mapped tasks.md line, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies: no new dispatch, loops, session wake or Antigravity feature. No dependency on another Bead; can start at once. [security]: the pull request needs a security review before merge (nothing refused becomes accepted; line-feed and tab choices per field). Shares console/server/nogg-client.js with TASK-AIC-001 (SPEC-h84kh); rebase onto develop before the PR. Answers SPEC-hsd78.
    Orchestrator: tier standard per task row; routing=pi. AIC-001 serialized after AIC-002 and AIC-006 (shared nogg-client.js and CLI bootstrap).
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-nlks0 on branch fix/task-aic-002 from origin/develop. Task not started. Next: restart the session in that worktree and implement TASK-AIC-002.
    Commits 05bb0fef (create/move fields use the one rule; title no LF/tab, description and reason keep LF/tab), 8b1a25c7 (planner path hasHidden; fixture loop gains chat send, voice draft, Pi search; U+2065 cases; behaviour test replaces source match). Evidence: nogg test commit and test bead green; node --test 54/54. docs/console-api.md lists no per-field characters, unchanged. Security review needed before merge.

<!-- nogg:SPEC-h84kh:2026-12-16T10:12:31Z -->
- 2026-12-20T10:36:18+00:00 — SPEC-h84kh closed for TASK-AIC-001 (Bead closed at 2026-12-16T10:12:31Z).
  - implementation commits: 19b906dbf74c, 482c732f3d5c, 4f830f48bfe6, 24e711ddbeae, b6b230c558e5, 425bf9d9, 51af4f84, ddfa4613
  - Bead note:
    Planned 2026-12-16 in architecture-improvements-12 (planning-id archreview12, planning commits 425bf9d9 and 51af4f84). Read only the mapped tasks.md line, the design Evidence and Decision it names, and the matching requirements in the change's specs. Feature freeze in AGENTS.md applies: no new dispatch, loops, session wake or Antigravity feature. No dependency on another Bead; can start at once. [security]: the pull request needs a security review before merge (channel only the Console holds, verb list checked in the reader, nothing compiled on disk, fresh module state per read, no reader in a restricted environment). Speed target is a host measurement in the Bead note, never a CI timing assertion. Shares console/server/nogg-client.js with TASK-AIC-002 (SPEC-nlks0) and the CLI bootstrap with TASK-AIC-006 (SPEC-herf7); rebase onto develop before the PR. Answers SPEC-15roo.
    Orchestrator: tier complex per task row (~480 loc, new reader process); routing=pi
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-h84kh on branch fix/task-aic-001 from origin/develop. Task not started. Signalled blocked: a session restart in the worktree is needed. Next: start the implementation from that worktree.
    progress: started implementation: scripts/lib/nogg_reader.py + launcher --reader, then nogg-client.js reader path, docs
    Evidence: commits b6b230c5 (reader module + launcher --reader, Python tests), 24e711dd (nogg-client reader path, fallback, pause, switch, Node tests), 4f830f48 (console-api.test.sh real reader byte-identical + config edit seen), 482c732f (docs console/architecture/security-model), ddfa4613 (review fixes: deadline from receipt, children ended with stopped reader). nogg test bead ok (nogg-client.test.js, console-api.test.sh, nogg_launch_test.py); nogg-cli-bootstrap.test.sh ok. Timing on this aarch64 host: api version via reader median 0.210 s (direct 0.984 s), api chat median 0.395 s (direct 1.238 s), target &lt;=0.5 s met. Security review needed before merge.
    Last commit amended with task tick: 19b906db (replaces ddfa4613). PR #909.
    Orchestrator: security review of PR #909 approved. Minor follow-ups: nogg_reader.py does not catch OSError from os.fork() (reader dies, the Node fallback covers the read); end_group can run after the child is reaped (theoretical PID reuse); child stderr goes to devnull, where the old path piped it, so diagnostics are lost; the compile identity misses a same-size in-place edit within one mtime tick.
