# Execution log

<!-- nogg:SPEC-4gmk:2026-10-30T23:45:11Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-4gmk closed for TASK-PXG-007 (Bead closed at 2026-10-30T23:45:11Z).
  - implementation commits: 71b0f6964ae9, 30a37fca9cdf, f7a289b7b2b3, 8ffad407974c, fd4bcee, c61ca97, c0d371f, 8173132
  - Bead note:
    tier standard; Claude per PO window
    commits ; PR #345 open. Docs only. Evidence: docs-site, runtime-guidance-docs, installation-docs, planning-docs, commands, changelog-format, security-docs, session-delivery-docs, loop-docs, pi-extensions suites pass. Not touched: bin/lib/manifest.js, package.json. compatibility.md still says validated with 0.85.0 (left as is, not re-validated).
    Correction: commit SHAs are fd4bcee, c61ca97, c0d371f (PR #345).
    PR #345 CI fix: commit 8173132 ships docs/pi-extensions.md (manifest.js, package.json) and links unshipped pages by site URL; installed-diagnostics, package-manifest, cli, installation-docs, docs-site suites pass.

<!-- nogg:SPEC-blyf:2026-10-30T23:40:17Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-blyf closed for TASK-PXG-005 (Bead closed at 2026-10-30T23:40:17Z).
  - implementation commits: 955227eec71f, 6b5f6c864ef2
  - Bead note:
    tier standard; Claude per PO window
    discovery: Pi writes local package paths relative to the settings dir (e.g. ../../../../../../home/...), so pi-ext list and doctor resolve them against PI_CODING_AGENT_DIR before comparing.
    commits 6b5f6c8, 955227e; PR #344. Evidence: scripts/pi-ext.test.sh red first then green (22 checks, stub pi, scratch PI_CODING_AGENT_DIR); pi-extensions-launch/pi-extensions/pi-extensions-lint/commands/docs-site/doctor-herdr/nogg suites green. CI not awaited per instruction.

<!-- nogg:SPEC-lddf:2026-10-30T23:56:54Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-lddf closed for TASK-PXG-006 (Bead closed at 2026-10-30T23:56:54Z).
  - implementation commits: b34022f6a983, a4a380e0c66e
  - Bead note:
    tier standard; Claude per PO window
    discovery: scripts/packed-session-launch.test.sh already fails on unmodified develop on the delivery host: the orchestrator launch step trips the stub's NOGG_OPENSPEC_FENCED assertion (orchestrator is unfenced by design) and 'session kickoff' times out. Not caused by PXG-006; the new Pi block was verified in a temp copy without those steps.
    commits a4a380e, b34022f; PR #347. Evidence: cli.test.sh, package-manifest, manifest-update/doctor/store, installer-file-mode, install-surface-consistency, installation-docs, package-publication, pi-ext, pi-extensions, pi-extensions-launch pass; packed Pi launch block passes in reduced temp copy of packed-session-launch (full file fails pre-existing, see discovery). Full scripts/test left to CI.

<!-- nogg:SPEC-0ty7:2026-10-30T21:41:33Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-0ty7 closed for TASK-PXG-003 (Bead closed at 2026-10-30T21:41:33Z).
  - implementation commits: 3a2bd2466188, 2077a3e22cf5
  - Bead note:
    tier standard: security-tagged nogg usage --agent pi adapter + key-safe probe; Claude per PO window
    discovery: spec says every Pi hint reaches doctor, but doctor never probes so it cannot know key/pi state; only the stale or missing snapshot hint (run nogg usage --agent pi) reaches doctor, as design Decision 7 words it. Also: design limits the probe to launch admission, so end-of-session, loop and orchestrator observations are cache-only (observe probe=False).
    commits 2077a3e, 3a2bd24 (PR #340); evidence: nogg_usage_zai_test.py 28 tests, pi-usage.test.sh, usage, usage-gate, usage-unknown-visibility, usage-hints, packed-usage-gate, antigravity-usage, packed-antigravity-usage, session-model-forwarding, usage-statusline, usage-reservations, usage-history, session-usage-collection, session-loop-role, loop-tick all green; in-process code-reviewer found no key-safety breach, findings fixed before commit.

<!-- nogg:SPEC-90l3:2026-10-30T22:37:21Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-90l3 closed for TASK-PXG-004 (Bead closed at 2026-10-30T22:37:21Z).
  - implementation commits: 08dd516d0811, 7cd53f72a2cf
  - Bead note:
    tier standard; Claude per PO window
    discovery: scripts/session.test.sh and scripts/session-model-forwarding.test.sh fail identically on unmodified develop in this environment (tmux backend now passes '-L nogging -N has-session', but their tmux stubs strip only '-L <sock>', so every session name looks in use: 'could not generate a collision-free session name'). Not caused by SPEC-90l3; new scripts/pi-extensions-launch.test.sh strips -N in its stub. Other suites with the same stub shape likely need the same one-line fix; a follow-up Bead is warranted.
    commits 7cd53f7, 08dd516; PR #343. Evidence: new scripts/pi-extensions-launch.test.sh (red first, now 14/14); pi-guard, pi-live-guard, pi-lifecycle, pi-planning-boundary, pi-usage, pi-extensions, docs-site, session-launch-agent-binary, model-selection-overrides, agent-routing, session-dispatch, nogg suites pass. session.test.sh and session-model-forwarding.test.sh fail identically on unmodified develop (tmux stub -N, see discovery note).

<!-- nogg:SPEC-rvmc:2026-10-30T21:12:15Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-rvmc closed for TASK-PXG-002 (Bead closed at 2026-10-30T21:12:15Z).
  - implementation commits: 5ea3735f7b32, c85eb615e732, 4e8f56dda690
  - Bead note:
    tier standard: glm-usage extension, clear spec; Claude per PO (use Claude until 2026-10-31 noon)
    commits 4e8f56d (quota.ts + quota.test.ts), c85eb61 (index.ts, index.test.ts, README index), 5ea3735 (hardening after credential review). Evidence: red-first tests; node --test glm-usage 45/45 pass; scripts/pi-extensions.test.sh and pi-extensions-lint.test.sh pass; in-process code-reviewer (credential focus) found no blockers, 4 minors fixed in 5ea3735 (forced command no longer joins an unforced refresh, redirect:error, plan level charset, timer ctx); left as is: throwing key lookup is treated as no-key (pinned by test). PR #338. Full scripts/test: all pass except scripts/packed-session-launch.test.sh ('runtime lacks filesystem fence', NOGG_OPENSPEC_FENCED unset in the orchestrator-launch stub) in this session environment; unrelated to .pi/nogging (my diff touches only that tree); I could not re-run it on develop (runner: Permission denied in the develop checkout), so CI should confirm.

<!-- nogg:SPEC-d58b:2026-10-30T19:10:44Z -->
- 2026-11-17T23:59:28+00:00 — SPEC-d58b closed for TASK-PXG-001 (Bead closed at 2026-10-30T19:10:44Z).
  - implementation commits: 1f36e635b3d3, 4748a0cec318
  - Bead note:
    tier standard: Pi extension home, lint, usage-cache helper, offline runner (~standard); Claude per PO (use Claude until 2026-10-31 noon)
    commits 4748a0c, 1f36e63; usage-cache.test.ts red first then 11/11; scripts/pi-extensions.test.sh, pi-extensions-lint.test.sh (16 self-tests), pi-guard.test.sh, pi-lifecycle.test.sh green; full scripts/test left to CI; PR #335

<!-- nogg:SPEC-wyhz:2026-12-11T21:28:25Z -->
- 2026-12-20T10:36:29+00:00 — SPEC-wyhz closed for TASK-PXG-008 (Bead closed at 2026-12-11T21:28:25Z).
  - implementation commits: d2f6a31c7111, 2b0d7039eeb3, c5dcc51624f7
  - Bead note:
    tier routine on claude: per task tag
    Commit c5dcc51 sets pi_extensions in config.json. Host steps not run from this worktree (main checkout and personal Pi settings): run './scripts/nogg pi-ext install glm-usage' in the main checkout, then 'pi remove npm:pi-glm-usage'; 'pi list' still shows npm:pi-glm-usage. Bead left open until then. Evidence of host steps (pi-ext list, pi list, usage --agent pi) still to record.
    orchestrator 2026-12-12, host steps done with PO approval: nogg pi-ext install glm-usage and web-fetch (installed into ~/.pi/agent/settings.json packages), pi remove npm:pi-glm-usage. Evidence: nogg pi-ext list prints 'glm-usage enabled, installed' and 'web-fetch enabled, installed'; pi list shows only the two repo extensions. Z.ai is still not_ready (no login), which blocks SPEC-xj5h.

<!-- nogg:SPEC-xj5h:2026-12-13T09:30:03Z -->
- 2026-12-20T10:36:30+00:00 — SPEC-xj5h closed for TASK-PXG-009 (Bead closed at 2026-12-13T09:30:03Z).
  - implementation commits: none found
  - Bead note:
    orchestrator 2026-12-12: the host prerequisite from SPEC-wyhz is now done. Still blocked: Pi provider zai is not_ready (no /login zai or ZAI_API_KEY on the host); the live glm-usage quota check needs a real Z.ai key, which only the PO can provide.
