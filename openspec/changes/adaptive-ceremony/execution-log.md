# Execution log

<!-- nogg:SPEC-bok8:2026-12-08T14:56:23Z -->
- 2026-12-20T10:36:16+00:00 — SPEC-bok8 closed for TASK-CER-006 (Bead closed at 2026-12-08T14:56:23Z).
  - implementation commits: aac3102d2d08, 2a1c58c1ff2a, 05ffe1d37429, fdac2166095f, 3b95143, 61c285c, 354ccfc, e6a6a4c
  - Bead note:
    Planned 2026-11-17 in adaptive-ceremony (roadmap phase 1). Read the task slice in openspec/changes/adaptive-ceremony/tasks.md, the design Decisions it names and specs/adaptive-ceremony/spec.md, plus the execution contract at the end of tasks.md. Everything sits behind ceremony.mode; under the default always-full nothing changes. Lead: Pi, --agent pi --full-access, no --tier, no subagents (inline specialist work). Feature freeze in AGENTS.md applies. Before allocating, verify every prerequisite execution commit is integrated into develop.
    tier standard: mostly moving Markdown out of AGENTS (Pi lead, no --tier per PO)
    Discovery (CER-006): the installer reads the mode in bin/lib/ceremony.js targetMode(ctx), a second reader next to scripts/nogg ceremony_settings (JavaScript side cannot call the Python accessor); doctor recognises the lean block by the marker line '&lt;!-- nogging:instructions lean -->'.
    commits 3b95143, 61c285c, 354ccfc, e6a6a4c, fdac216, 05ffe1d, 2a1c58c, aac3102; merged by #428 as aac3102 (merged on PO instruction 2026-12-08, CI not required)

<!-- nogg:SPEC-2cz5:2026-12-11T13:57:29Z -->
- 2026-12-20T10:36:16+00:00 — SPEC-2cz5 closed for TASK-CER-003 (Bead closed at 2026-12-11T13:57:29Z).
  - implementation commits: 422be9442640, b96bf40c189e, c517437e8765, bf4a780bb726
  - Bead note:
    Planned 2026-11-17 in adaptive-ceremony (roadmap phase 1). Read the task slice in openspec/changes/adaptive-ceremony/tasks.md, the design Decisions it names and specs/adaptive-ceremony/spec.md, plus the execution contract at the end of tasks.md. Everything sits behind ceremony.mode; under the default always-full nothing changes. Lead: Pi, --agent pi --full-access, no --tier, no subagents (inline specialist work). Feature freeze in AGENTS.md applies. Before allocating, verify every prerequisite execution commit is integrated into develop.
    tier standard on claude: see task tag
    Commits: bf4a780 (measurement, hook via nogg fast-lane-check, test stages, task-done backstop, tests), c517437 (docs, changelog). Evidence: nogg test changed and test commit green; also ran commit-msg.test.sh, ceremony-quick, commands, cli, task-done-broker, ceremony-cli tests, all green. Branch pushed.

<!-- nogg:SPEC-3uit:2026-12-08T14:56:26Z -->
- 2026-12-20T10:36:16+00:00 — SPEC-3uit closed for TASK-CER-004 (Bead closed at 2026-12-08T14:56:26Z).
  - implementation commits: 9e6d095b8a1e, 538fbe4a62b8, 64206ccc198b, f65a34c, 3b95143, 61c285c, 354ccfc, e6a6a4c, fdac216, 05ffe1d, 2a1c58c, aac3102, 5a6800f, db69655, b169450
  - Bead note:
    Planned 2026-11-17 in adaptive-ceremony (roadmap phase 1). Read the task slice in openspec/changes/adaptive-ceremony/tasks.md, the design Decisions it names and specs/adaptive-ceremony/spec.md, plus the execution contract at the end of tasks.md. Everything sits behind ceremony.mode; under the default always-full nothing changes. Lead: Pi, --agent pi --full-access, no --tier, no subagents (inline specialist work). Feature freeze in AGENTS.md applies. Before allocating, verify every prerequisite execution commit is integrated into develop.
    tier standard: lite spec template and score, clear spec; orchestrator takeover on PO instruction 2026-11-21, stacked on #426/#428
    commits f65a34c, 3b95143, 61c285c, 354ccfc, e6a6a4c, fdac216, 05ffe1d, 2a1c58c, aac3102, 64206cc, 538fbe4, 9e6d095, 5a6800f, db69655; merged by #437 as b169450 (merged on PO instruction 2026-12-08, CI not required)

<!-- nogg:SPEC-olgu:2026-12-08T14:56:21Z -->
- 2026-12-20T10:36:16+00:00 — SPEC-olgu closed for TASK-CER-001 (Bead closed at 2026-12-08T14:56:21Z).
  - implementation commits: e6a6a4c5d704, 354ccfc7d6c9, 61c285c23078, 3b951433f358, aac3102
  - Bead note:
    Planned 2026-11-17 in adaptive-ceremony (roadmap phase 1). Read the task slice in openspec/changes/adaptive-ceremony/tasks.md, the design Decisions it names and specs/adaptive-ceremony/spec.md, plus the execution contract at the end of tasks.md. Everything sits behind ceremony.mode; under the default always-full nothing changes. Lead: Pi, --agent pi --full-access, no --tier, no subagents (inline specialist work). Feature freeze in AGENTS.md applies. Before allocating, verify every prerequisite execution commit is integrated into develop.
    tier standard: ceremony.mode switch, default always-full (Pi lead, no --tier per PO)
    Discovery (CER-001): the trigger-word list is exactly Decision 2's ten examples; triage thresholds are fixed in code at 3+ files (full) and 1-2 files; a bad ceremony key falls back per key, not for the whole block; lite.min_score has no upper bound check; 'nogg triage --bead' appends the triage line even under always-full.
    commits 3b95143, 61c285c, 354ccfc, e6a6a4c; merged by #426 as aac3102 (merged on PO instruction 2026-12-08, CI not required)

<!-- nogg:SPEC-x7l9:2026-12-08T14:56:25Z -->
- 2026-12-20T10:36:16+00:00 — SPEC-x7l9 closed for TASK-CER-002 (Bead closed at 2026-12-08T14:56:25Z).
  - implementation commits: 6803245b63a6, 3f28156a7a4d, 41b0d6a31573, 74f191d4334b, 766df3d
  - Bead note:
    Planned 2026-11-17 in adaptive-ceremony (roadmap phase 1). Read the task slice in openspec/changes/adaptive-ceremony/tasks.md, the design Decisions it names and specs/adaptive-ceremony/spec.md, plus the execution contract at the end of tasks.md. Everything sits behind ceremony.mode; under the default always-full nothing changes. Lead: Pi, --agent pi --full-access, no --tier, no subagents (inline specialist work). Feature freeze in AGENTS.md applies. Before allocating, verify every prerequisite execution commit is integrated into develop.
    tier standard: fast-lane Bead creation and task-done path, clear spec; orchestrator takeover on PO instruction 2026-11-21, branch stacked on CER-001/CER-006 (PRs #426/#428)
    Findings: task-done/kickoff are gated on ceremony mode, so open fast-lane Beads cannot finish after switching back to always-full; acceptance field key acceptance_criteria unverified against a real Bead; worktree implement refuses fast- branches under always-full; branch rule checks form only.
    commits 74f191d, 41b0d6a, 3f28156, 6803245; merged by #436 as 766df3d (merged on PO instruction 2026-12-08, CI not required)

<!-- nogg:SPEC-zynl:2026-12-08T14:56:27Z -->
- 2026-12-20T10:36:16+00:00 — SPEC-zynl closed for TASK-CER-005 (Bead closed at 2026-12-08T14:56:27Z).
  - implementation commits: b1694507b1be, 8f2d631e5095, 3e0563687149, f65a34c, 3b95143, 61c285c, 354ccfc, e6a6a4c, fdac216, 05ffe1d, 2a1c58c, aac3102, 64206cc, 538fbe4, 9e6d095, 5a6800f, db69655, 2c85c4f
  - Bead note:
    Planned 2026-11-17 in adaptive-ceremony (roadmap phase 1). Read the task slice in openspec/changes/adaptive-ceremony/tasks.md, the design Decisions it names and specs/adaptive-ceremony/spec.md, plus the execution contract at the end of tasks.md. Everything sits behind ceremony.mode; under the default always-full nothing changes. Lead: Pi, --agent pi --full-access, no --tier, no subagents (inline specialist work). Feature freeze in AGENTS.md applies. Before allocating, verify every prerequisite execution commit is integrated into develop.
    tier standard: prompt text plus one note rule; orchestrator takeover on PO instruction 2026-11-21, stacked on #426/#428
    Discovery (CER-005): (1) Decisions 5 and 6 do not name the lite scaffold command; the prompts were written before CER-004 landed and are aligned to its name in a follow-up commit. (2) Decision 3 does not say whether 'nogg quick' needs a planning session or the lock. (3) The code-identifier note treats a bare UPPER_CASE environment variable (PI_CODING_AGENT_DIR, XDG_CACHE_HOME) as a constant and a bare snake_case configuration key (multi_machine) as an identifier; only dotted lower-case keys are exempt, as specified. NOTE-only; an exemption needs a spec decision. (4) With the switch on, open tasks of beads-dashboard, dashboard-phone-access, session-wake-fixes and others show NOTEs. (5) The medium test 'nogg validate still exits zero with a note' lives in scripts/ceremony-cli.test.sh, not on the task's Check line.
    commits f65a34c, 3b95143, 61c285c, 354ccfc, e6a6a4c, fdac216, 05ffe1d, 2a1c58c, aac3102, 3e05636, 8f2d631, 64206cc, 538fbe4, 9e6d095, 5a6800f, db69655, b169450; merged by #438 as 2c85c4f (merged on PO instruction 2026-12-08, CI not required)
