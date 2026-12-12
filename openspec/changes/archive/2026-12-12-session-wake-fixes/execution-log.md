# Execution log

<!-- nogg:SPEC-ivl9:2026-10-31T13:10:42Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-ivl9 closed for TASK-SWF-002 (Bead closed at 2026-10-31T13:10:42Z).
  - implementation commits: 7fecc9277c2f
  - Bead note:
    Planned 2026-10-31 in session-wake-fixes (planning id session-wake-fixes); source: discoveries on SPEC-qzau. Read only the mapped tasks.md line, the design.md Decisions it names, and the matching spec requirement. Branch: feat/session-wake-fixes. Tier standard.
    tier standard: planned standard slice of session-wake-fixes with a verified root cause
    commits 7fecc92; EMIT_TIMEOUT_MS 3000->20000 in .pi/extensions/nogging-lifecycle.ts; new slow-child scenario in scripts/pi-lifecycle.test.sh failed before, passes after; pi-lifecycle, pi-extensions, pi-extensions-lint, pi-guard, pi-ext suites green; PR #359; CHANGELOG under [Unreleased]

<!-- nogg:SPEC-jhjh:2026-10-31T13:10:52Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-jhjh closed for TASK-SWF-003 (Bead closed at 2026-10-31T13:10:52Z).
  - implementation commits: 09830f5c4904, 210ae19
  - Bead note:
    Planned 2026-10-31 in session-wake-fixes (planning id session-wake-fixes); source: discoveries on SPEC-qzau. Read only the mapped tasks.md line, the design.md Decisions it names, and the matching spec requirement. Branch: refactor/session-wake-fixes. Tier standard.
    tier standard: planned standard slice of session-wake-fixes with a verified root cause
    commits 210ae19; PR #360. Added _latest_check_entries (scripts/nogg), used in _observe_checks and _pr_state_for_branch. Evidence: session-sweep-checks fixtures test red without the reducer, green with it; session-dispatch, session-sweep-scope, docs-site, session-delivery-docs, changelog-format suites green.
    Rebase onto develop after PR #359 refused: './scripts/nogg worktree rebase' -> 'nogg: requester session does not own this checkout'. Branch unchanged (still 210ae19, pushed). Not routed around (no plain git rebase, no --allow-live-session). Operator must rebase or confirm; CHANGELOG entry must stay under [Unreleased] beside #359's.
    tier standard (kept): relaunch after a permission refusal of worktree rebase; orchestrator started the rebase, CHANGELOG conflict paused for the Lead

<!-- nogg:SPEC-jqc9:2026-10-31T13:15:06Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-jqc9 closed for TASK-SWF-001 (Bead closed at 2026-10-31T13:15:06Z).
  - implementation commits: abc4070ec791, 0861f8201327, 2afa246, 1f03ba9
  - Bead note:
    Planned 2026-10-31 in session-wake-fixes (planning id session-wake-fixes); source: discoveries on SPEC-qzau. Read only the mapped tasks.md line, the design.md Decisions it names, and the matching spec requirement. Branch: fix/session-wake-fixes. Tier standard.
    tier standard: planned standard slice of session-wake-fixes with a verified root cause
    commits 2afa246, 1f03ba9 (PR #361); evidence: python unit tests (codex_delivery, signals, dispatch) green; session-signals, session-observability, session-dispatch, session-codex-startup-turn/queue-busy/receipt, docs-site, changelog-format, session-delivery-docs suites green. Note: stuck item for unreadable reset applies to event, rollout and Codex-pane limits; other panes keep waiting for the pane to leave limit.
    tier standard (kept): relaunch for a CHANGELOG rebase conflict after #359/#360/#353 merged; orchestrator started the rebase and pushes
