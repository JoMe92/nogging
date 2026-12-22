# Design

## Context

The eighth review's three tasks are closed and merged (PR #861, #865,
#860). This round reviewed the discoveries those Beads and the latest
security reviews left for a planner:

- SPEC-zbgof (TASK-AIE-001): the security review of PR #861 found that the
  Claude write guard runs without `-I` and imports outside its `try`.
- SPEC-89l0v (TASK-AIE-002): the commit checks and every `scripts/nogg`
  start now run with `-I -B` (commits 4b7c79ff, 6f69bc42). The tool guards
  were out of that task's scope.
- SPEC-97rej (TASK-AIE-003): the idle-host targets for `doctor` (4.6 s) and
  `recover` (1.9 s) were left to be measured.
- SPEC-6cr8m (TASK-CAX-005) and SPEC-99iww (TASK-CAX-002): the reviews of
  PR #878 and #868 found gaps in the hidden-character and sensitive-path
  rules of the new read verbs, and a prefill rule the spec should confirm.

The review then measured the host where the operator, the orchestrator,
the loop timer and the Console run: the main checkout `/home/jome/src/nogging`.
Measurements were taken on the delivery host (raspberrypi, 4 cores, 16 GB,
Python 3.13.5) on 2026-12-16, on develop `c1cdd0f3`, with the load average
stated. Timings are medians of three or five calls unless stated otherwise.
Profiles used `python3 -m cProfile` on the same launcher the operator uses.

## Evidence and priority

1. **The Console's live stream asks for every session's liveness once per
   listed session.**
   - The Console service keeps one `nogg api watch` child
     (`console/server/live.js:103-116`). Over 30 s it used 11.8 s of CPU,
     39 % of one core, at load 1.7. A 45 s profile spent 31.1 s in
     classification.
   - The stream's classifier calls the session classifier without a
     liveness set (`scripts/nogg:9808`). The classifier then reads it
     itself (`:13358`), and that read decodes every session record and
     queries tmux and herdr (`:3883-3916`). The one-shot `sessions` verb
     already reads liveness once per snapshot (SPEC-oir9, `:9802-9807`).
   - The store holds 998 records; a snapshot lists 138 (open, or ended in
     the last 24 hours). So one rebuild reads the store and the backends
     138 times: 141 store reads and 141,846 record copies in the profile,
     0.225 s per listed session.
   - The first snapshot took 31 s. A full rebuild runs every 60 s
     (`scripts/lib/console_api_watch.py:42`, `:514`) and costs about 15 s.
     A rebuild after a record or events file changes reclassifies only
     the changed sessions, still at 0.225 s each.
2. **`doctor` and `recover` in the main checkout.**
   - Main checkout, load 1.9 to 2.1: `doctor` 19.1 s, `recover` 7.4 s. The
     same commands in this planning worktree, load 1.4: 4.3 s and 2.1 s.
     The eighth round's numbers came from a worktree.
   - Worktree integrity: `doctor` runs it itself (`scripts/nogg:18834`) and
     again inside `recover_scan` (`:17909`, `:18990`). Each pass checks all
     241 implementation worktrees whose path exists
     (`:411-428`). Per worktree it starts `git rev-parse --git-dir`,
     resolves `origin/develop^{tree}` again, runs a full status with every
     untracked file, and a `git show` per dirty path (`:3159-3218`). One
     `doctor` call: 482 classifications, 1,564 Git processes, 10.5 s.
   - Measured alone: status 13 ms and `rev-parse` 2 ms per worktree; the
     241 statuses on four threads took 1.2 s at load 0.7.
   - The installer-leftover scan walks the whole checkout and prunes only
     `.git`, `node_modules`, `.venv`, `__pycache__`, `.dolt` and `.beads`
     (`:18257-18272`). In the main checkout, 26,851 of the 29,766 files it
     visits are under `.nogging/state`, which is runtime state the
     installer never writes (`bin/lib/manifest.js:269` ignores it).
     4.2 s, most of it in path arithmetic.
   - The session store is decoded and copied 14 times in one `doctor`
     call (2.4 s) and 6 times in one `recover` call (1.0 s). `doctor` and
     `recover` already run inside one call scope (`:17994`, `:20052`) that
     shares other reads (`:187-205`).
3. **The tool guards can be talked out of their decision.**
   - `scripts/hooks/pre-tool-use-openspec-guard` runs `python3 -B -c` and
     imports `json` and `sys` before its `try`. Python puts the working
     directory first on the module path for `-c` and honours
     `PYTHONPATH`.
   - Reproduced in a temporary repository on `c1cdd0f3`, target
     `openspec/x.md`, no planning lock: exit 2 (blocked) normally; exit 0
     (allowed) with a `json.py` that exits 0 in the working directory;
     exit 1 with a failing `json` on `PYTHONPATH`. Claude Code blocks only
     on exit 2.
   - `.agents/hooks.json` and `templates/antigravity/hooks.json` start the
     Antigravity guard as `python3 ../scripts/hooks/agy-guard`, which also
     honours `PYTHONPATH` and the user site.
   - `scripts/nogg` and the commit checks already start isolated
     (`scripts/nogg:7-10`, SPEC-89l0v).
   - Supervised sessions keep the OS mount fence, so the guard is their
     early signal. An operator's own unsupervised Claude Code in a
     consumer repository has only the hook.
4. **Hidden characters in owner-facing text.**
   - The cleaner every `nogg api` verb shares removes C0, C1, U+061C,
     U+200B-200F, U+202A-202E, U+2066-2069, U+2028 and U+2029
     (`scripts/lib/console_api.py:15`). It keeps U+00AD, U+180E,
     U+2060-2064, U+206A-206F, U+FEFF, U+FFF9-FFFB and the tag characters
     U+E0001 and U+E0020-E007F, all Unicode format characters (`Cf`) that
     render as nothing. A Bead title or note with them reaches the
     Product Owner's phone as text that reads differently from what it
     holds.
   - Eleven Python modules define their own character set
     (`console_api.py`, `console_api_chat.py`, `console_api_detail.py`,
     `console_api_diff.py`, `console_api_plan.py`, `console_api_usage.py`,
     `console_chat_send.py`, `console_intervention.py`,
     `console_decision.py`, `planner_source.py`, `planner_pi.py`), as do
     `session_pi_inbox.py` (Console messages to Pi) and five Console
     scripts (`chat.js`, `session-intervention.js`, `ticket-format.js`,
     `worker-answer.js`, `new-idea.js`). Five more modules already decide
     by Unicode category `Cc`, `Cf`, `Zl` and `Zp`, or part of it
     (`console_api_tickets.py:128`, `console_roadmap_plan.py:274`,
     `console_ticket_evidence.py:93`, `console_ticket_board.py:63-69`,
     `console_automation.py:70`); so does `new-idea.js` with
     `\p{Cc}\p{Cf}`.
   - The diff verb's sensitive paths are `.env*`, `*.pem`, `*.key`, `id_*`,
     `.nogging/state/` and `.beads/` (`scripts/lib/console_api_diff.py:40-41`).
     The review of PR #878 named `credentials.json`, `*.p12` and `.npmrc`
     as missing.

## Goals and non-goals

Goals:

- An open Console costs the host a small, steady share of one core, not a
  third of it.
- `doctor` and `recover` in the main checkout cost what they cost in a
  worktree plus a bounded per-worktree status.
- No module planted in the working directory or on `PYTHONPATH` changes a
  tool guard's decision, and any failure of the Claude guard blocks.
- Text shown to the Product Owner, or sent from the Console to an agent, is
  cleaned of hidden characters by one rule.

Non-goals:

- No retention for session records, logs or worktrees. Their growth is
  what made these reads expensive; deleting them is a Product Owner
  decision (*Seen, not acted on*).
- No change to any `nogg api` document shape, Console route, `doctor` or
  `recover` line, exit code or guard decision for an honest caller.
- No new feature for dispatch, loops, session wake or Antigravity. The
  Antigravity change is how its guard's interpreter starts.
- No new cache and no cache across calls.
- No wall-clock assertion in CI. Targets are host measurements in the Bead
  note, taken in the main checkout with the load recorded.

## Decisions

### 1. The live stream reads liveness once per rebuild

- Each rebuild of the stream, the first snapshot, a full rebuild and a
  rebuild after a change, reads the liveness of all sessions once, at its
  start, and passes that set to the classifier of every session it
  classifies.
- A session that starts or ends during a rebuild shows in the next one.
  The stat check every 2 s still triggers that rebuild, as today.
- The one-shot `sessions` verb keeps its own single read. The detail verbs
  (`session`, `output`) classify one session and are unchanged.
- Same output: for a fixed store and fixed backend answers, the snapshot
  and change events equal those of today.
- Targets, host measurements in the Bead note, main checkout: the first
  snapshot within 3 s, from 31 s; the stream's CPU over 60 s with the
  Console open and no session changing at most 5 % of one core, from 39 %.

### 2. `doctor` and `recover` read the main checkout's state once per call

- Worktree integrity is read once per call. Inside `doctor`, the
  `recover` section reuses the result of the `doctor` section, or the
  other way round, through the existing call scope.
- The upstream tree is resolved once per repository per call, not once
  per worktree.
- A worktree whose status lists nothing is clean after that one status
  call. Only a worktree with dirty paths pays the per-path comparison of
  today. The statuses may run on a small bounded pool of threads, at most
  the number of cores; the order of the output lines stays the order of
  the worktree records.
- The installer-leftover scan does not descend into `.nogging/state`. The
  installer never writes there, so the leftovers it finds are the same.
- The session store is decoded once per `doctor` or `recover` call. Each
  caller still gets its own copy, so no caller's change reaches another,
  as the call scope already guarantees for other reads.
- Same output: the `doctor` golden snapshots and `recover` output pass
  unedited, and a half-applied, a mixed and a dirty worktree are reported
  as before.
- Targets, host measurements in the Bead note, main checkout, load
  recorded: `doctor` at most 7 s, from 19.1 s; `recover` at most 3.5 s,
  from 7.4 s. The eighth round's 4.6 s and 1.9 s remain worktree numbers;
  in the main checkout they would need fewer worktrees on disk.

### 3. The tool guards run isolated and fail closed

- The Claude write guard starts Python with `-I -B`: no working directory,
  `PYTHONPATH` or user site on the module path, and no compiled file
  written. Every statement, its imports included, sits inside the `try`,
  so any failure ends in the blocking exit 2 with the boundary message.
- `.agents/hooks.json` and `templates/antigravity/hooks.json` start the
  Antigravity guard with `-I -B`. Its decision code does not change; it
  already loads the boundary module by path. An installed repository
  gets the new command through `update`, which merges `hooks.json` as
  today.
- The emit hook in the same `hooks.json` and the Claude settings' hook
  commands are not boundary decisions and are out of scope. They start
  `scripts/nogg`, which is already isolated.
- Security argument for the reviewer: with `-I`, the only code the guard
  runs is the standard library and the boundary module read by an
  absolute path beside the hook. Both sit where `scripts/nogg` sits, so
  the change adds no trust boundary; it removes two ways to bypass the
  existing one.

### 4. One hidden-character rule for owner-facing text

- A hidden character is any character of Unicode category `Cc` (control),
  `Cf` (format), `Zl` (line separator) or `Zp` (paragraph separator).
  This is the rule five modules and `new-idea.js` already apply. It covers
  every set listed in Evidence 4, the tag characters included.
- One small Python module under `scripts/lib/` and one Console module
  under `console/web/` hold the rule. Each takes the options the callers
  need today: keep the line feed, keep the tab, replace with a space or
  remove.
- Every module listed in Evidence 4, and the five that already decide by
  category, use it. Each keeps its own choices: whether a line feed or a
  tab survives, whether a hidden character is removed, replaced or makes
  the input refused (the chat send path refuses), and its length limits.
- The Console module serves the five Console scripts. The server-side
  rule stays the bound: the Console scripts clean input before it is sent,
  and the `nogg` side cleans again.
- Known effect, accepted: a zero-width joiner (U+200D) and non-joiner
  (U+200C) are format characters, so a joined emoji shows as its parts and
  scripts that need a joiner render without it. The Console's languages
  are German and English. Today's `clean` already removes both.
- The diff verb also hides `credentials.json`, `*.p12`, `*.pfx`, `.npmrc`,
  `.netrc` and `.pypirc`, the common files that hold a password or a
  private key.
- The prefill rule of SPEC-99iww (a line feed is kept, every other `Cc`,
  `Cf`, U+2028 and U+2029 removed) is this rule with the line feed kept;
  the delta states it.
- Same output for ordinary text: the existing golden tests of the read
  verbs pass unedited.

## Seen, not acted on

- **Every Console request compiles `scripts/nogg`.** As an operator caller,
  `nogg api version` takes 1.01 s (load 1.7); `sessions` 2.1 s, `tickets`
  2.6 s, `delivery` 3.1 s, `insights` 3.2 s. About 1 s of each is the
  compile that only a restricted caller may skip (PR #841, #853). The
  eighth round left this trade-off with the Product Owner; nothing new
  changes it.
- **Hook emits for trusted sessions.** Claude's `UserPromptSubmit` and
  `Stop` hooks and Pi's turn events each start `nogg session emit`; a
  trusted session or the orchestrator compiles the CLI for each (1.06 s,
  90 MB). 940 events were written on 2026-12-15. Moving `emit` into a
  small module as TASK-AIE-002 did for the commit checks would save about
  1 s of waiting per Claude prompt. It is session-wake code under the
  feature freeze; left for a round after the freeze lifts.
- **The dispatch pass decodes the session store four times** (0.72 s of a
  2.1 s pass); the loop tick averaged 2.5 s of CPU per minute over the last
  24 hours. Dispatch runs no call scope today, and adding one to a writer
  is a larger change than a read fix; left under the freeze.
- **Growth.** The main store holds 998 session records and 1.4 GB of
  session files (2,200 lock files among them); 372 linked worktrees of
  about 29 MB each are on disk, 241 of them implementation worktrees. A
  retention rule for records, logs, locks and integrated worktrees needs a
  Product Owner decision first.
- **Variation selectors** (U+FE00-FE0F, U+E0100-E01EF) are category `Mn`
  and can carry hidden data too. Removing them changes how emoji look;
  left out of Decision 4 and noted for the Product Owner.
- **The plan verb reads a whole blob before it cuts** (SPEC-95wiz review).
  Its source is planner-authored text under a timeout; not acted on.
- **Zombie `bd`, `git` and `dolt` processes under a Pi Lead** were seen
  during the review; they belong to the Pi harness, not to Nogging.

## Operator items

No code change is needed for these:

- Three test process trees from a planner's prototype run on 2026-12-15
  (a herdr stub's recorder, log writer, launch wrapper and stub agent)
  were left running under the user's systemd manager after their
  temporary directory was removed: PIDs 1259117, 1311515 and 2722943 and
  their children, about 130 MB, 6 to 10 hours old. They can be stopped
  with `kill`.
- `doctor` still asks for `nogg dashboard service disable`.
- Integrated implementation worktrees can be retired one by one with
  `nogg worktree cleanup <record>`; each also makes `doctor` and `recover`
  cheaper.

## Rollout and recovery

- Decisions 1 and 2 change how reads are shared. Reverting a task restores
  the per-session and per-section reads. The answers are the same either
  way.
- Decision 3 changes how two hooks start Python. Reverting it restores
  the bypass; nothing else depends on it.
- Decision 4 changes which characters are removed. Text with a newly
  covered character loses it; nothing is stored differently, so a revert
  shows it again.
- Order: the four tasks are independent. TASK-AIN-001 and TASK-AIN-002 edit
  `scripts/nogg` in different places. TASK-AIN-004 edits
  `scripts/lib/console_api_diff.py` and Console scripts that
  console-agentic-ux tasks also edit, so that conflict is recorded on the
  Roadmap.
