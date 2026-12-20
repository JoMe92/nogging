# Execution log

<!-- nogg:SPEC-kogj7:2026-12-15T08:25:00Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-kogj7 closed for TASK-CCC-004 (Bead closed at 2026-12-15T08:25:00Z).
  - implementation commits: b168d46a02f5, 6e580fc82283, b0cc3572e824, d31a0b7c6c67, 2a8c2fa4afab
  - Bead note:
    Orchestrator: tier standard: ~400 loc send-path change on enrolled device, [security]. routing=pi (PO order). PO is waiting for this (urgent).
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-kogj7 on feat/task-ccc-004 from origin/develop. Task not started; session signalled blocked "restart needed in worktree". Next: a restarted session in that worktree implements TASK-CCC-004.
    Discovery: Nine existing chat tests in console/test/chat.test.js, chat-voice.test.js and chat-send.test.js asserted the per-message terminal-code step-up for chat sends, which Decision 5 of console-chat-copyable-commands removes. They were renamed and rewritten (commit trailer Test-Integrity on the docs commit) to assert the in-app confirmation, the absence of a step-up for sends, and the retained login expiry, device revocation, CSRF, origin, size, idempotency and text-free audit checks; dictation tests still assert its step-up. A side effect worth a planning look: dictation now sits behind a separate "Dictate with a code…" step in the composer, since it keeps its step-up while typed sends do not.
    Evidence: commits 2a8c2fa4 (server: chat send without step-up), d31a0b7c (web: in-app confirmation, dictation keeps step-up), b0cc3572 (docs console.md + security-model.md, Test-Integrity trailer). nogg test changed, test commit (each commit) and test bead pass; docs-site.test.sh passes.
    Security review (code-reviewer specialist): approve; minor finding (dictation grant outlived its message) fixed in b168d46a; test changed/commit green; pushed to PR #805.

<!-- nogg:SPEC-ztppl:2026-12-15T11:22:11Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-ztppl closed for TASK-CCC-005 (Bead closed at 2026-12-15T11:22:11Z).
  - implementation commits: 245113c4d348, 75eb1a17577b, 95367e590ae2, fbaf6c4e
  - Bead note:
    Orchestrator: tier complex: screenshot-re-acceptance-[security]. routing=pi.
    progress: Allocated worktree ~/src/nogging-spec-ztppl on branch feat/task-ccc-005 from origin/develop; task not started. Signalled blocked: restart needed in worktree. Next: relaunch the session in that worktree and start the screenshot re-acceptance.
    evidence: commits 95367e59 (15 synthetic screenshots, desktop 1366x860, phone 432x900 and 360x760) and fbaf6c4e (unsigned report docs/acceptance/2026-12-15-console-chat-copyable-commands.md, Signed-off-by blank). S1-S10 pass with DOM measurements: copy controls 44 px, exact clipboard text, code scrolls with white-space pre, jump control shown only away from bottom and over no text, in-app confirmation with no code field, back sends nothing. Checks: docs-site.test.sh ok; nogg test commit ok x2; nogg test bead ok. PO phone rows P1-P4 open.
    evidence: report commit amended with the task-done tick, now 75eb1a17 (supersedes fbaf6c4e).
    Discovery: Follow-up from the PR 827 re-acceptance, S3 partial: the Console chat header controls Zum Anfang and Sitzungsdetails are 24 px high on desktop and 32 px on phones, under the 44 px touch target the copy controls meet. Evidence: DOM measurements in docs/acceptance/2026-12-15-console-chat-copyable-commands.md. Suggested follow-up: a planning session decides whether the header controls get 44 px targets.
    Discovery: Follow-up from the PR 827 re-acceptance, S6 partial: the round latest-message jump control is 40 by 40 px at every size, under the 44 px target, and at 360 by 760 the header label Zum Anfang wraps onto two lines and touches the arrow of the Sitzungsdetails link (screenshot phone360-02 in docs/acceptance/2026-12-15-console-chat-copyable-commands/). Suggested follow-up: plan a 44 px jump control and a 360 px header layout that keeps Zum Anfang on one line with spacing.

<!-- nogg:SPEC-w1467:2026-12-15T09:24:22Z -->
- 2026-12-20T10:36:23+00:00 — SPEC-w1467 closed for TASK-CCC-002 (Bead closed at 2026-12-15T09:24:22Z).
  - implementation commits: d659fab2a32d, ca13cbe3e868, ebed2638c122, 543140d3ca02
  - Bead note:
    Orchestrator: tier standard: ~220-loc-layout-fix. routing=pi.
    progress: Claimed; worktree ~/src/nogging-spec-w1467 on feat/task-ccc-002 allocated from origin/develop. Task not started. Signalled blocked: restart needed in the worktree. Next: restart the Lead in that worktree and implement TASK-CCC-002.
    Evidence: commit 543140d3. nogg test changed/commit/bead green (console/test/chat.test.js 63 pass; scripts/console-chat.test.sh ok). Jump row removed; Zum Anfang in header; round latest button in reserved pane gutter, hidden at bottom; read cursor unchanged by jumps.
    Discovery: Rendering the chat at 432x900 and 360x760 in a real headless Chromium found two layout bugs that the fake-DOM tests could not see. First, the --chat-jump-size variable was set on the pane, a sibling of the latest button, so the button rendered only 2px wide. Second, the jump status shown in the header wrapped and made the pane about 26px shorter right after a jump, leaving the reader short of the latest message. Commit ca13cbe3 fixes both: the variable moves to .chat-pane-wrap, and the status is now announced to screen readers but not shown. The new rendered check (scripts/lib/console-chat-layout.mjs, run from scripts/console-chat.test.sh) replaces my own CSS source-text test from 543140d3; that commit carries a Test-Integrity trailer. The check skips when no runnable Chromium is available. On this host the Playwright headless shell needed X/ATK libraries and fonts that I extracted into /tmp without root, so a CI runner without Chromium would skip it. Follow-up for planning: decide whether CI should install a pinned Chromium so this check always runs.
    Evidence (follow-up): commits ca13cbe3 (CSS fixes from rendering), d659fab2 (rendered screenshot test at 432x900 and 360x760); earlier 543140d3, ebed2638. nogg test changed/commit green incl. 2 rendered sizes with CHROME set; screenshots verified visually.

<!-- nogg:SPEC-ys4wa:2026-12-15T10:11:49Z -->
- 2026-12-20T10:36:24+00:00 — SPEC-ys4wa closed for TASK-CCC-003 (Bead closed at 2026-12-15T10:11:49Z).
  - implementation commits: d6d943e4be34, 9755197e8aba, 63b10dde818f, 492398a893b3, 68f012e89bcb
  - Bead note:
    Orchestrator: tier standard: ~240 loc focused visual fix. routing=pi.
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-ys4wa on branch feat/task-ccc-003 from origin/develop. Task not started. Next: restart the session in that worktree and implement TASK-CCC-003.
    Evidence: commits 68f012e8 (CSS + unit tests), 492398a8 (headless render layout checks). nogg test commit and nogg test bead pass; scripts/console-chat.test.sh passes locally (Chromium render skipped: none on host, CI runs it).
    Discovery: The source-text CSS test added in 68f012e8 was removed in favour of rendered checks in scripts/lib/console-chat-layout.mjs, because the test rules forbid testing source text. This host has no headless Chromium, so the 432x900 and 360x760 rendered screenshot checks only run in CI; follow-up: confirm they pass there on PR 819.
    Evidence follow-up: 9755197e (lighter owner border, bold sender, no opacity; rendered checks at 432x900 and 360x760). nogg test changed + commit pass. PR #819 updated.
    CI fix: d6d943e4 - the fixture template literal swallowed regex escapes, so the rendered page never ran; replaced the regex.

<!-- nogg:SPEC-7yhbb:2026-12-15T08:46:36Z -->
- 2026-12-20T10:36:24+00:00 — SPEC-7yhbb closed for TASK-CCC-001 (Bead closed at 2026-12-15T08:46:36Z).
  - implementation commits: f55ed55eaecd, 41071d7cf3e9, 63e50c20f4e8, 82f929ad362f, e66fbe17
  - Bead note:
    Orchestrator: tier standard: ~650 loc renderer+copy UI, [security] (untrusted text to HTML). routing=pi.
    progress: Claimed SPEC-7yhbb and allocated worktree ~/src/nogging-spec-7yhbb on branch feat/task-ccc-001. The task is not started. Signalled blocked: the session must restart inside the worktree. Next: begin TASK-CCC-001 from the worktree.
    evidence: commits 82f929ad (safe Markdown renderer console/web/chat-markdown.js, Kopieren clipboard/selection fallback, CSS 44px targets, tests console/test/chat-markdown.test.js) and e66fbe17 (docs/console.md). nogg test commit, scripts/docs-site.test.sh and nogg test bead all pass.
    evidence: docs commit amended to 63e50c20 with the task-done tick; PR #807.
    evidence: follow-up commits 41071d7c (near-linear inline parser, CRLF fences, perf test; from code-reviewer security review: no security blockers, no innerHTML/links/images) and f55ed55e (copy targets 44px and code no-wrap/scroll at 360, 432 px and desktop). nogg test changed and nogg test commit pass. PR #807.
