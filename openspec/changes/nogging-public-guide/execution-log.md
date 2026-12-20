# Execution log

<!-- nogg:SPEC-rse4:2026-12-12T15:52:23Z -->
- 2026-12-20T10:36:29+00:00 — SPEC-rse4 closed for TASK-NPG-001 (Bead closed at 2026-12-12T15:52:23Z).
  - implementation commits: 39d13739b177, 229ee2568c62, badc8a5ac2d0ab26937e62a32175e51fc4f05102, badc8a5a
  - Bead note:
    tier standard: docs-only README; Pi
    progress: Claimed SPEC-rse4 and allocated ~/src/nogging-spec-rse4 on feat/nogging-public-guide; restart in that worktree to begin implementation.
    progress: Recovery confirms this Bead is active in its dedicated worktree; checking the stable release and source evidence before editing README and maintainer claims.
    Discovery: The four existing README diagrams contain outdated instructions or claims: the quick-start image calls the release a prerelease and pins v1.6.0; the daily workflow depicts obsolete planning and test commands; the communication diagram calls all specialists advisory and read-only; the tool map omits herdr and implies runtime state is safe to delete. Visual inspection on 2026-12-12 found these in docs/brand; retain the owner originals but withhold them from the README pending a separate brand decision and refresh.
    progress: Verified published v3.10.1 and visually reviewed legacy diagrams; README and maintainer claims drafted, with stale assets withheld and discovery recorded. Running staged checks before commits.
    progress: Committed claims review and README; the three requested documentation checks passed, and staged checks reported no runnable changed tests. Running Bead validation before close and handoff.
    Evidence: commits 229ee2568c62e36ed12d85b5d0c9bb083522d294 and badc8a5ac2d0ab26937e62a32175e51fc4f05102. Latest published stable tag v3.10.1 verified with gh release view and tagged install data on 2026-12-12. release-pins.test.sh, package-publication.test.sh and security-docs.test.sh passed; nogg test changed, commit and bead skipped because documentation changes select no runnable tests. Manually reviewed README and anchors install, plan-a-change, launch-a-lead, watch-and-steer-sessions, close-out, safety-warning, non-negotiable-boundaries and inspiration-and-related-projects; inspected four diagrams and recorded their stale content as a discovery. Example is illustrative, not a live run.
    Discovery: After SPEC-rse4 was closed, the required task-done command modified openspec/changes/nogging-public-guide/tasks.md to tick TASK-NPG-001. Execution rules prohibit editing or committing openspec, so the resulting uncommitted tick cannot be bundled here; an operator or planning session must resolve this protocol conflict before delivery. The session was signalled blocked.
    Discovery: The operator requested leaving the task-done tick for planning and restoring the file, but restoring openspec/changes/nogging-public-guide/tasks.md would itself edit the execution-forbidden openspec tree. An operator or planning session must restore or handle that tick; task-done tick pending for planning.
    progress: task-done tick uncommitted in worktree, pending for planning; completion is blocked by the conflicting requirement to bundle the tick in the last commit while openspec is read-only.
    tier standard: handed from Pi to Claude only to bundle the task-done tick (Pi cannot commit openspec/) and push
    evidence: PR #604. Commits 229ee2568c62 (claims doc), 39d13739 (README + task-done tick, amended from badc8a5a, never pushed). Latest stable tag v3.10.1 (gh release view: not draft, not prerelease). Reviewed anchors: install, plan-a-change, launch-a-lead, watch-and-steer-sessions, close-out, safety-warning, non-negotiable-boundaries, inspiration-and-related-projects; local links resolve. Checks pass: release-pins, package-publication, security-docs. nogg test commit skipped (no test file changed). tasks.md diff was exactly the NPG-001 tick. Draft only, nothing published.

<!-- nogg:SPEC-qvgc:2026-12-12T16:14:14Z -->
- 2026-12-20T10:36:29+00:00 — SPEC-qvgc closed for TASK-NPG-005 (Bead closed at 2026-12-12T16:14:14Z).
  - implementation commits: d725bac9e05a, b218da828409, 4999db05f3f2, 4f66d19567e9
  - Bead note:
    tier standard: drafts only
    Discovery: SECURITY.md still says the repository is in its private pre-release phase and promises private vulnerability reporting once public, but the repo is public and gh api repos/JoMe92/nogging/private-vulnerability-reporting returned enabled=false on 2026-12-12 (read-only). Release copy must not invite security reports until the owner enables it (decision D6 in maintainers/public-package/README.md). Follow-up for planning: update SECURITY.md wording. Also: dependency TASK-NPG-001 is closed but unmerged (PR #604 open), so its claims table maintainers/public-guide-claims.md is cited from that branch.
    progress: kit drafted in maintainers/public-package/; next: run changed/commit tests, commit in steps, push, open PR
    evidence: commits 4f66d195 (profile and card proposals), 4999db05 (release copy, demo, assets), b218da82 (rollback). Kit in maintainers/public-package/, outside docs/ and package.json files. Checks passed: scripts/public-tree.test.sh, scripts/docs-site.test.sh, scripts/package-manifest.test.sh; nogg test commit/bead ran no tests (docs only, 'Tests: none'). Manual: card metadata and pixels reviewed, release v3.10.1 and homepage/install URL (200) rechecked read-only, no private content. Nothing posted or changed externally. Discovery recorded: SECURITY.md stale and private vulnerability reporting disabled. Tick commit follows.

<!-- nogg:SPEC-2hhu:2026-12-12T16:20:50Z -->
- 2026-12-20T10:36:29+00:00 — SPEC-2hhu closed for TASK-NPG-002 (Bead closed at 2026-12-12T16:20:50Z).
  - implementation commits: ddd42cf4453c, 18dc1e436aeb, dd57ccda05d9
  - Bead note:
    orchestrator: held until NPG-001 (SPEC-rse4) merges; both touch README and guide navigation
    tier standard: docs navigation; NPG-001 merged, hold lifted
    progress: docs drafted and checks green; next: commit in steps, task-done, push, PR
    evidence: commits dd57ccda (first-change rewrite), 18dc1e43 (docs index, getting started, glossary, troubleshooting, guides/operations routes), tick commit follows. Checks passed: scripts/docs-site.test.sh, runtime-guidance-docs.test.sh, security-docs.test.sh, package-manifest.test.sh; offline relative link and anchor check of all 7 changed pages: 0 broken. Manual walk of the four routes (newcomer, owner, operator, contributor) and 'I am stuck' route from each. Console CLI verbs checked against 'nogg ticket --help'. nogg test bead left to CI. Expected outputs use real strings (origin/develop does not resolve after fetch, no pending discoveries); IDs/session names are placeholders. No external publication.
    evidence: tick commit ddd42cf4; branch chore/npg-002-guide-navigation pushed
