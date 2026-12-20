# Execution log

<!-- nogg:SPEC-h73i:2026-12-12T18:43:56Z -->
- 2026-12-20T10:36:28+00:00 — SPEC-h73i closed for TASK-HCP-001 (Bead closed at 2026-12-12T18:43:56Z).
  - implementation commits: 4d1f5e0d44c6, e191e48fa44e, 010e81be
  - Bead note:
    Planning review 2026-12-12. Coordinate doctor edits with ORF-003 and HCP-002. Schedule overlapping edits separately. Check the planning commit on the actual worker base before starting.
    tier standard: plan-tagged
    Commits e191e48f (detection logic + unit tests), 010e81be (doctor wiring + fixture test). Evidence: nogg test changed and nogg test commit green (scripts/doctor-test-storage.test.sh, scripts/lib/testing_stages_test.py). nogg test bead left to CI per policy.
    Correction: last commit SHA after folding in the task-done tick is 4d1f5e0d (replaces 010e81be).

<!-- nogg:SPEC-jjmn:2026-12-12T19:35:41Z -->
- 2026-12-20T10:36:28+00:00 — SPEC-jjmn closed for TASK-HCP-002 (Bead closed at 2026-12-12T19:35:41Z).
  - implementation commits: 99aefc46b18b, 2a16d4d49b9f, 274c3de91658, bfd509c63483, 2da8a154
  - Bead note:
    Planning review 2026-12-12. Coordinate doctor, config and manifest edits with ORF-003 and CCW. Schedule overlapping edits separately. Check the planning commit on the actual worker base before starting.
    tier standard: plan-tagged
    commits: bfd509c6 (reader + unit tests), 274c3de9 (wiring in doctor/stages/nightly/run-quiet + test-host-config.test.sh + nightly case), 2da8a154 (docs). Evidence: nogg test commit and nogg test bead passed (testing_stages_test.py, nogg-test-nightly.test.sh, test-host-config.test.sh); test integrity clean; no tracked files changed by the override.
    SHA correction: the docs commit (carrying the task-done tick) is 2a16d4d4, amended from 2da8a154; the others are unchanged.
    CI repair: installed-diagnostics rejected the relative configuration.md link in test-control.md; replaced by the site URL, commit 99aefc46.

<!-- nogg:SPEC-wl68:2026-12-12T20:31:18Z -->
- 2026-12-20T10:36:28+00:00 — SPEC-wl68 closed for TASK-HCP-003 (Bead closed at 2026-12-12T20:31:18Z).
  - implementation commits: dbe17c1337a0, 45f35c816bac, bacd85e62c61, dd15e38d, 7471e283, d4618ea1, 6b37170f, 0f179a65
  - Bead note:
    Planning review 2026-12-12. Coordinate session list formatting with ORF-005 and keep the launch gate independent. Schedule overlapping edits separately. Check the planning commit on the actual worker base before starting.
    tier complex: concurrency limits
    progress: module+unit tests committed; next: wire admission into _session_launch, doctor, session list, docs, medium tests
    Discovery: On a host whose dedicated tmux server runs fenced, nogg calls tmux with a leading -N flag. The tmux stubs in scripts/usage-gate.test.sh and scripts/session.test.sh only skipped -L, so every generated session name looked taken and their launch scenarios failed on unmodified develop on this host (usage-gate: concurrent launches 75:1; session: first launch 'could not generate a collision-free session name'). Fixed in both stubs in dd15e38d because both files are in this task's Check list. Other suites with a copied tmux stub may have the same gap and need a follow-up sweep. Separately, scripts/session.test.sh pi-wrap and pi-nolife fail when run from inside a supervised session, because NOGG_SESSION_NAME leaks into the direct session-launch call; it passes with env -u NOGG_SESSION_NAME. That is a test isolation follow-up, not changed here.
    evidence: commits 7471e283 (session_capacity module: schema, role scope, counting, ledger + 19 unit tests), d4618ea1 (launch admission after routing and before spawn under canonical lock, bind/release lifecycle, doctor NOTE/FAIL, session list line, OWNED_STATE entry; scripts/session-capacity.test.sh with 25 medium scenarios: parallel starts, failed launch, crashed launcher, exact resume, lowered cap, unknown tmux liveness, --ignore-usage-gate no bypass, other agent / excluded role, test slots and usage ledger untouched), dd15e38d (docs/configuration.md session_limits block, running-work-in-sessions Session ceilings, CHANGELOG; usage-gate.test.sh quota independence: ceiling refusal exits 1 and returns its usage reservation; session.test.sh unlimited default; -N tmux stub fix). Checks: nogg test commit before each commit, nogg test changed, nogg test bead ok (73.7 s), plus package-manifest, doctor-state-hygiene and manifest-store suites ok. session.test.sh and the commit/bead stages were run with env -u NOGG_SESSION_NAME because this supervised session's variable leaks into session.test.sh pi-wrap (see discovery). Loop runs go through session_launch, so a configured ceiling also refuses a loop start (non-transient); no loop code was changed (feature freeze).
    evidence correction: the tick from nogg task-done was amended into the last commit, so dd15e38d is now 6b37170f. The final commits are 7471e283, d4618ea1 and 6b37170f, pushed as chore/hcp-003-session-limits-v2 because the amended commit cannot fast-forward the first push of chore/hcp-003-session-limits.
    Discovery: CI on PR #651 failed only in scripts/console-tickets.test.sh, in console_ticket_compare_test.py History.test_first_release_and_unusable_inputs. The last case's 'different commit' is self.released.replace(self.released[0], '0'). When the fixture's commit SHA already starts with 0 (this run: 0f179a65…), the string is unchanged and the result is 'identical' instead of 'unavailable/missing_object'. That flakes about 1 run in 16 for every PR. Fix in a follow-up for the Console owner: replace with a character that differs from released[0]. It is not changed here because it is outside TASK-HCP-003's files. The failed job was re-run.
    rebase: onto origin/develop after 3.11.0 with nogg worktree rebase. The only conflict was CHANGELOG.md, and the entry moved under a new [Unreleased] Added. The commits are now bacd85e6, 45f35c81 and dbe17c13 (were 7471e283, d4618ea1, 6b37170f). Pushed chore/hcp-003-session-limits-v3 and opened PR #658, which supersedes the now-closed #651. Afterwards session-capacity, usage-gate, session, package-manifest and doctor-state-hygiene suites passed (88 s, env -u NOGG_SESSION_NAME).

<!-- nogg:SPEC-l86s:2026-12-12T20:11:42Z -->
- 2026-12-20T10:36:28+00:00 — SPEC-l86s closed for TASK-HCP-004 (Bead closed at 2026-12-12T20:11:42Z).
  - implementation commits: 5410d62674bb, 872e34981cc4, 3949860f0d9a
  - Bead note:
    Planning review 2026-12-12. Coordinate report edits with HCP-005. Comparable timing cannot replace required validation. Schedule overlapping edits separately. Check the planning commit on the actual worker base before starting.
    orchestrator: Pi Lead (standard test tooling, PO prefers Pi)
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-l86s on branch chore/hcp-004-timing-records from origin/develop. Task not started. Next: restart the session in that worktree and implement TASK-HCP-004.
    Evidence: commits 3949860f (provenance on run records: opaque host id, commit, clean, config digest; legacy records read as None) and 872e3498 (comparable_full in test report, 7-day window, historical/unavailable reasons, advice-only note with --allow-full route, docs/testing-policy.md). nogg test commit and nogg test bead passed; nogg-test-report.test.sh medium two-host case green.

<!-- nogg:SPEC-z7dx:2026-12-12T20:14:39Z -->
- 2026-12-20T10:36:28+00:00 — SPEC-z7dx closed for TASK-HCP-005 (Bead closed at 2026-12-12T20:14:39Z).
  - implementation commits: 3f146824f394, f7154a41bfbf, eadc1ef5596e, 595ac5d440cf, 3b43ac1f, b50395cd, 0ceee1f9
  - Bead note:
    Planning review 2026-12-12. Coordinate report edits with HCP-004. The deferred mutation work stays in SPEC-y6la. Schedule overlapping edits separately. Check the planning commit on the actual worker base before starting.
    orchestrator: Pi Lead (standard test tooling, PO prefers Pi)
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-z7dx on branch chore/hcp-005-costly-tests from origin/develop. Task not started; session needs a restart in the worktree before implementation.
    Commits: 3b43ac1f b50395cd 0ceee1f9 . Evidence: testing_report_test.py 33 ok, nogg-test-report.test.sh all checks passed (fixture history, bounded output, absent data, unmodified files, unchanged integrity verdict), check-test-integrity.test.sh ok, nogg test commit and nogg test bead passed.
    Rebased onto develop; new SHAs 595ac5d4 eadc1ef5 f7154a41 3f146824 on chore/hcp-005-costly-tests-v2, PR #653 supersedes #650 (closed). CI green.
