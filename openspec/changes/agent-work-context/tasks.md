## 1. The brief and the writes

- [x] TASK-AWC-001 [standard] [~750 loc] `nogg bead context <id>` gives any runtime a sourced, read-only task brief, and says plainly when the task mapping is missing, the plan changed after the Bead was created, or Beads cannot be reached.
  Per design Decision 2 and the `agent-work-context` requirements on the brief, its sources and its visible gaps.
  A brief module under scripts/lib/ builds the ten sections from `bd show`, the mapped `tasks.md` line, the cited design Decisions and requirements, the change's non-goals, the explicit dependencies and whether their commits are on `develop`, discovery notes, AGENTS.md hard-rule headings and matching `.claude/rules/` files, the newest `progress:` line and the newest `nogg test` runs for the Bead; each section names its source. `nogg bead context <id> [--json] [--section <name>] [--full]` in scripts/nogg prints it, capped at 16 KiB, with `schema_version: 1` in JSON; it never writes Beads or Git.
  Docs: a new docs/work-context.md (the brief and its sections), the command in docs/commands.md, a CHANGELOG.md line.
  Tests: small (Python, pure, fixture Beads JSON and a temporary change folder): "A brief names its sources", "A missing task mapping is said", "A changed plan is said" (planning commit after the Bead's creation in a temporary repository), the cap and `--section --full`, a fast-lane Bead shows its acceptance criteria; medium (temporary repository, stub `bd`): "Unreachable Beads still gives the plan side" (exit 3, OpenSpec sections printed), "The brief never writes" (stub `bd` records no update), JSON matches the text.
  Check: new scripts/lib/bead_context_test.py; new scripts/bead-context.test.sh. Branch feat/agent-work-context-brief.

- [ ] TASK-AWC-002 [standard] [security] [~650 loc] Progress notes and discoveries go through validated commands, and a Pi session gets the brief, the progress note and the discovery as role-limited tools.
  Per design Decisions 3 and 4 and the `agent-work-context` requirements on validated writes and the Pi tools.
  `nogg bead progress <id> "<text>"` and `nogg bead discovery <id> [--blocking] "<prose>"` in scripts/nogg: own Bead only inside a supervised session, refused for planning, loop and specialist roles, prose only (no JSON, not mostly `key: value` or `key=value` lines), at most 4 KiB, a discovery at least 40 characters, working directory inside the Bead's worktree or the main checkout, `bd` called with an argument list. New .pi/extensions/nogging-beads.ts: `bead_context`, `bead_progress` and `bead_discovery` by the role table of Decision 4, through `pi.exec` with argument arrays, 16 KiB results, registered on `session_start` and cleaned in `session_shutdown`, inert outside a supervised session; the Pi launcher adds it to its explicit extension list and bin/lib/manifest.js ships it.
  Docs: AGENTS.md hard rules 4 and 5 and templates/agents-block*.md name the wrappers as the preferred form and keep raw `bd` valid; the tools in docs/using-with-pi.md; docs/work-context.md; a CHANGELOG.md line.
  Tests: small (Python, pure): "Serialized data is refused" (JSON, key-value lines), the size and length limits, "A planner cannot write execution notes", "A specialist reports to its Lead" (refused); medium (temporary repository, stub `bd` recording argv): "A progress note lands on the session's own Bead", "Another Bead is refused" inside a session, a blocking discovery sets `blocked`, no shell is involved (argument with `;` stays one argument), a call from outside the worktree is refused; small (Node, fake `pi`, injected exec): "Tools follow the role" for lead, planning, specialist child and read-only, "After a reload the tools are registered once", inert without `NOGG_SESSION_NAME`.
  Check: new scripts/bead-writes.test.sh; new scripts/pi-beads-tools.test.sh; scripts/package-manifest.test.sh; scripts/runtime-guidance-docs.test.sh. Branch feat/agent-work-context-writes.

- [ ] TASK-AWC-003 [standard] [~450 loc] A session with a Bead receives the brief at start, at resume and after compaction on Pi, Claude and Codex alike, and a Pi specialist child receives the parent Bead's task and requirements.
  Per design Decision 5 and the `agent-work-context` requirement on the brief arriving by itself.
  `nogg bead context --hook claude|codex` reads the session's Bead from its record, prints the runtime's hook output, prints nothing for a session without a Bead, and on failure prints one line and exits zero. `.claude/settings.json` `SessionStart` (startup, resume, compact) and `.codex/hooks.json` (`SessionStart`, `PostCompact`) call it. .pi/extensions/nogging-context.ts injects the brief beside `bd prime` at the same points as one replaceable message. .pi/extensions/nogging-specialists.ts appends sections 1 to 4 of the parent Bead's brief to a child's prompt. Nothing runs on a timer, and the dispatcher is untouched.
  Docs: the delivery of the brief per runtime in docs/work-context.md and docs/running-work-in-sessions.md, a CHANGELOG.md line.
  Tests: small (Python, pure): the Claude and Codex hook output shapes, a Bead-less session prints nothing, "A broken brief never blocks a session"; small (Node, fake `pi`, injected exec): "Compaction brings the brief back once" (no stacking), a resume re-injects, a specialist child's prompt carries the task and requirements; medium (temporary repository, stub `bd`, stub runtimes): "All three runtimes see the same facts" (the hook outputs of Claude and Codex and the Pi injection carry the same brief text for one fixture Bead).
  Check: scripts/pi-context.test.sh; scripts/pi-specialists.test.sh; new scripts/bead-context-hooks.test.sh; scripts/session-hooks.test.sh. Branch feat/agent-work-context-delivery.

## 2. Evidence and hand-off

- [x] TASK-AWC-004 [complex] [~850 loc] `nogg bead checks <id>` and the Console ticket show which technical criteria are proven on the current worktree state, which are stale or missing, the hand-off state and the human decision apart, and flag repeated identical failures.
  Per design Decisions 6 and 7 and the `agent-work-context` requirement on check evidence and the `test-control` requirement on the worktree state in a run record.
  The `nogg test` run-record writer adds `state` (head, hash of the diff against the head, hash of untracked paths and contents, 1 MiB per-file and 2 s bounds, `unknown` on timeout). The check module derives per stage `proven`, `stale` (naming the relevant changed files), `failed` or `missing`; the `Tests:` scenario names as a checklist with the note that a passing stage proves its suites ran; the hand-off block (committed, pushed, pull request, CI; "committed, not pushed" complete for restricted); the human decision block (ticket accept or reject, acceptance signature), read only; time since claim, the Bead's tokens from the token store, "repeated failure". `nogg bead checks <id> [--json]` prints it; the brief's section 9 uses its summary. `nogg api` adds the `checks` block to the ticket evidence answer with schema and example, and the Console ticket's results show it with the same reasons.
  Docs: the checks in docs/work-context.md, the `state` field in docs/test-control.md, `checks` in docs/console-api.md and docs/console.md, a CHANGELOG.md line.
  Tests: small (Python, pure, fixture run records and injected Git facts): "A pass on the current state proves", "An edit makes a pass stale" (names the file), "A docs-only edit keeps it proven", "A note never proves" (a note claiming success with no run stays `missing`), "Repeated failure is flagged", an old record without `state` is unknown, restricted hand-off complete when committed; medium (temporary repository): the run record carries `state` for a dirty tree and a clean one, the bound turns into `unknown`; small (API, pure): the example satisfies its schema; small (Console, pure): the ticket shows proven, stale and missing with the API's reasons.
  Check: new scripts/lib/bead_checks_test.py; scripts/nogg-test.test.sh; scripts/lib/console_ticket_evidence_test.py; scripts/console-api.test.sh; console/test/ticket-results.test.js. Branch feat/agent-work-context-checks.

- [ ] TASK-AWC-005 [standard] [~600 loc] A Bead moves between runtimes with a written hand-off, a second live writer on the same host is refused, and a late commit from an earlier holder is flagged.
  Per design Decisions 8 and 9 and the `agent-work-context` requirements on the hand-off and one writer per Bead.
  `nogg bead handoff <id> [--next "<text>"]` by the holding session or the operator appends a prose `handoff:` note with owner, Git reference, open criteria, evidence, failed attempts and next step; the brief's section 8 shows the newest. `session launch --role lead --bead <id>` refuses before side effects while another active record with a live backend session holds the Bead, naming it and `session stop <name>`; with `multi_machine` on it also refuses a Bead assigned to a session name with no record on this host. `nogg bead checks` flags a token-carrying commit after the newest hand-off on another branch as a late commit from an earlier holder.
  Docs: switching runtimes in docs/work-context.md and docs/running-work-in-sessions.md, the refusal in docs/failure-recovery.md, a CHANGELOG.md line.
  Tests: small (Python, pure): "A hand-off is prose" (fixed line openers, no JSON), its lines from fixture checks and runs, "A late commit is flagged"; medium (temporary repository, stub `bd`, stub backend): "A second Lead is refused while the first lives" (names the holder, no record or backend session created), "A stopped holder does not block", the `multi_machine` assignee refusal, "The next brief carries the hand-off" across a Pi record and a Codex launch.
  Check: new scripts/bead-handoff.test.sh; scripts/session.test.sh; scripts/lib/bead_checks_test.py. Branch feat/agent-work-context-handoff.

## 3. Acceptance

- [ ] TASK-AWC-006 [complex] [~150 loc: live acceptance report, deliberately small] A live acceptance on the delivery host shows the same brief, writes, checks and hand-off working on Pi, Claude and Codex, recorded in an unsigned report.
  Per every requirement of this change. Use a disposable packed scratch consumer with its own Beads data and a private tmux socket; never the fleet socket, the canonical planning lock, the shared Dolt server's lifecycle or the Orchestration Agent.
  Steps: (1) one fixture Bead's brief is identical in a Pi, a Claude and a Codex session at start and after a forced compaction; (2) the brief says "Beads unreachable" when `bd` is made unreachable for the scratch consumer only; (3) a Pi Lead records progress and a discovery through its tools, and a Pi planner cannot; (4) a test run proves a criterion, an edit makes it stale, a docs edit does not; (5) the Console ticket shows the same states; (6) a Pi Lead hands off, a Codex Lead continues from the brief, then a Claude Lead; (7) a second Lead on the live Bead is refused; (8) a late commit from the first worktree is flagged.
  Stop and clean every session. Write docs/acceptance/<date>-agent-work-context.md from the template with honest pass, fail or skipped per step and an empty `Signed-off-by:` line. A failing step is a discovery on this Bead.
  Tests: none (a manual live acceptance; the automated scenarios belong to 001 to 005).
  Check: scripts/docs-site.test.sh. Branch docs/agent-work-context-acceptance.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
002<-001; 003<-001; 004<-001; 005<-004; 006<-002; 006<-003; 006<-005.

Edges into `pi-harness-parity`: 002<-PIH-001 (the explicit extension list and the authority value);
002<-PIH-007 (the specialist child's role); 003<-PIH-002 (the context extension); 003<-PIH-007
(the specialists extension); 006<-PIH-003 and 006<-PIH-006 (exact resume and verified kickoff on
the live host).

- **First wave.** 001 starts at once; it touches no Pi file.
- **After 001.** 002, 003 and 004 build on the brief module. 005 needs the checks of 004.
- **Acceptance.** 006 follows 002, 003 and 005 here and the named parity tasks.

Every task has its own branch, named in its task line. Before allocating a dependent worktree,
verify that every prerequisite execution commit is integrated into `develop`; a closed Bead alone
is not enough.

## Execution contract

- **Scope.** Each Lead claims its one Bead and works only in its own worktree. It reads the task
  line, the design Decisions it names, Decision 1 and the named requirements. A needed edit to a
  file another task owns (Decision 10) outside the edges is a discovery, not an edit.
- **Tests.** Offline as Decision 1 says. Run the task's `Check:` suites with `./scripts/nogg test
  changed` and `./scripts/nogg test commit`; the full suite is CI's job.
- **Freeze.** No feature in dispatch, loops, session wake or Antigravity. Nothing here continues
  work automatically or runs on a timer.
- **Commits.** Several coherent Conventional Commits within the commit range, each ending in the
  real Bead token. Push the task's branch and open the pull request against `develop` where the
  authority allows; a restricted session commits and signals "branch committed, not pushed". Then
  `bd close`, `./scripts/nogg task-done`, and the evidence note with every commit SHA.
- **Launches.** Write the tier classification to the Bead note. Tasks tagged `[security]` get a
  review pass before the pull request.
- **Never.** Agents never hand-edit OpenSpec. Discoveries carry the `discovery` label and prose. No
  prompt, fixture, doc, test output or evidence note contains an email address or a real API key;
  the owner is named only as Jonas or JoMe92. Nobody signs human acceptance.
