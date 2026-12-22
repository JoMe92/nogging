# Execution log

<!-- nogg:SPEC-2bm6p:2026-12-15T08:58:16Z -->
- 2026-12-20T10:36:16+00:00 — SPEC-2bm6p closed for TASK-AIM-002 (Bead closed at 2026-12-15T08:58:16Z).
  - implementation commits: 608b25946775, d967f1fe0a70, beee8902395a, c34fe4be6535
  - Bead note:
    Orchestrator: tier standard: ~180-loc-measured-startup-change. routing=pi.
    progress: Allocation only: claimed, worktree ~/src/nogging-spec-2bm6p on feat/task-aim-002 from origin/develop. Task not started; next: restart the Lead session in that worktree and implement help fast path.
    Commits c34fe4be (launcher with bytecode+help cache, help-only skips config/Git, polyglot header, manifest entries, scripts/nogg-cli-bootstrap.test.sh) and beee8902 (scripts/nogg.test.sh help-only checks). Evidence: nogg test changed/commit/bead pass; 12-run median of ./scripts/nogg --help 68.8 ms warm on this host (target &lt;=250 ms); cold first call ~1.3 s compiles and fills the cache.
    Discovery: The new nogg bytecode and help cache lives under XDG_CACHE_HOME/nogging/bytecode. The `nogg api usage` check in scripts/console-api.test.sh points XDG_CACHE_HOME inside its temporary repository and checksums every file there, so the cache write showed up as a repository change and CI failed on PR 810. I narrowed that checksum to skip cache/nogging/bytecode, which is a host cache and not repository state. This needs a Test-Integrity trailer. Follow-up for planning: decide whether read-only API calls should write any user cache at all, or whether those fixtures should keep XDG_CACHE_HOME outside the checked tree.
    CI repair: 608b2594 (console-api usage check ignores the bytecode cache under XDG_CACHE_HOME); console-api.test.sh passes locally, nogg test commit passes.

<!-- nogg:SPEC-8dyn0:2026-12-15T08:57:29Z -->
- 2026-12-20T10:36:17+00:00 — SPEC-8dyn0 closed for TASK-AIM-003 (Bead closed at 2026-12-15T08:57:29Z).
  - implementation commits: 8ca3567bf401, aeb622491cfd, d5c94beffbf5, b76b6acf, 589ffabd
  - Bead note:
    Orchestrator: tier standard: ~140-loc-mobile-UI-fix. routing=pi.
    progress: Claimed and allocated worktree ~/src/nogging-spec-8dyn0 on branch feat/task-aim-003 (from origin/develop). Task not started; signalled blocked so the session can be restarted in that worktree. Next: implement TASK-AIM-003 there.
    Commits b76b6acf (Board 360px target audit, regular+compact), 589ffabd (focus returns to new-ticket toggle on close; FakeNode.focus). Evidence: nogg test commit + nogg test bead green; touch-targets, ds-board-ticket, ticket-board, web tests pass.

<!-- nogg:SPEC-9xa24:2026-12-15T08:59:55Z -->
- 2026-12-20T10:36:17+00:00 — SPEC-9xa24 closed for TASK-AIM-001 (Bead closed at 2026-12-15T08:59:55Z).
  - implementation commits: c1a035135987, 7fe0da13c535, c0899d617f6d, 231bca448287, 344afe95795c, 14fa57fe31e4
  - Bead note:
    Orchestrator: tier standard: ~260-loc-hook-security-boundary. routing=pi.
    progress: Allocation only: claimed; worktree ~/src/nogging-spec-9xa24 on feat/task-aim-001 from origin/develop. Task not started. Next: restart the Lead session in that worktree and begin TASK-AIM-001.
    progress: Three commits (14fa57fe, 344afe95, 231bca44) implement composition with .beads/hooks, init integration and docs. Next: nogg test bead, close, task-done, push, PR.
    Evidence: commits 14fa57fe (install-hooks composes with .beads/hooks + scripts/install-hooks.test.sh), 344afe95 (init integration + cli.test.sh), 231bca44 (docs). nogg test commit green per commit; nogg test bead green (144 s); install-hooks, pre-rebase-guard, pre-commit, pre-commit-writer, commit-msg tests green. This repo's own tracked .beads/hooks were not rewritten (hooksPath unset here).
    Review follow-up commits 7fe0da13 (Beads block in subshell, nested-marker/symlink/shebang refusal, atomic write, tests) and c1a03513 (install.js git-common-dir). Independent code-reviewer pass done; test changed and test commit green; install-hooks.test.sh green.
    Discovery: Independent review found that .beads/hooks is tracked in Git, so composing the Nogging block in place leaves the working tree dirty, and a checkout, reset or new linked worktree restores the committed hooks without the Nogging block until scripts/install-hooks runs again; a later bd hooks install may also drop it. The task slice does not say whether composed hooks should be committed. Suggested follow-up for planning: decide on committing the composed hooks or a doctor/recover check that flags an active .beads/hooks without the Nogging block.
