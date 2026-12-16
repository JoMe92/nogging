# Design

## Context

The ninth review's four tasks are closed and merged (PR #881, #882, #883,
#884). This round reviewed what those Beads and the latest security reviews
left for a planner:

- SPEC-xh023 (TASK-AIN-004): the security review of PR #884 listed the
  Console server modules and three Console scripts that still carry their
  own hidden-character sets. Two discoveries on the same Bead: the diff read
  shows a renamed credential file while the Bead's branch exists, and the
  test-integrity rule splits a diff on more than line feeds.
- SPEC-vzna6 (TASK-AIN-003): the guard nits (the `agy-guard` shebang and
  its module-level imports) are fine while `hooks.json`, which starts it
  isolated, is its only entry point.
- SPEC-w009q (TASK-AIN-002) and SPEC-ari5a (TASK-AIN-001): the speed targets
  were measured at a high load or from a worktree and asked to be measured
  again in the main checkout.
- SPEC-84vgo, SPEC-kspti, SPEC-95wiz, SPEC-ncitn and SPEC-h5zus
  (console-agentic-ux): the review follow-ups of the Console owner journey.
  Those that belong to that change's open tasks are left to it (*Seen, not
  acted on*).

Measurements were taken on the delivery host (raspberrypi, 4 cores,
Python 3.13.5) on 2026-12-16, in the main checkout `/home/jome/src/nogging`
on develop `03f5ae6b`, with the load average stated. Reproductions ran in
temporary repositories under `/tmp` against the modules of this planning
worktree, which is the same commit.

## Evidence and priority

1. **Private hidden-character sets in the Console server and three
   scripts.**
   - The ninth round's rule is every character of Unicode category `Cc`,
     `Cf`, `Zl` or `Zp`, held in `scripts/lib/hidden_chars.py` and
     `console/web/hidden-chars.js`. Its one-definition tests cover the
     Python modules and seven Console scripts of that task.
   - Server modules that remove control characters but no format
     character: `console/server/audit.js:19` (audit lines),
     `planner/artifacts.js:16` and `:35` (planner artifacts shown to the
     owner), `planner/transfer.js:38` (the brief handed to the formal
     planner), `planner/interview.js:39`, `planner/owner.js:46`,
     `planner/drafts.js:20`, `planner/diagrams.js:20`; and with a partial
     bidi list only, `planner/extract.js:45` and `:57`,
     `planner/context.js:118` and `planner/context-route.js:157` (planner
     context sent to an agent).
   - Server modules that already combine a control set with `\p{Cf}`, each
     spelled differently: `actions.js:81-93`, `chat-send.js:42-46`,
     `chat-voice.js:147`, `automation-rules.js:15`. `pi-search.js:28`
     refuses more: private-use, surrogate and unassigned characters and any
     whitespace but a space. `nogg-client.js:298` and `:307` refuse only C0
     and DEL in a search query.
   - Console scripts: `ticket-review.js:15-16`, `ticket-board.js:17-18`,
     `ticket-create.js:20-24` (a control set plus `\p{Cf}`),
     `workspace-review.js:8` (C0 and DEL only, replaced by a space) and
     `planner-diagrams.js:9`.
   - Python: `scripts/lib/console_ticket_review.py:303` removes `Cc` and
     `Cf` but keeps U+2028 and U+2029 in the text it returns.
   - The `nogg` side cleans again where text reaches Beads or an agent
     through `nogg` (the ticket board's text reader, the chat send path).
     Planner artifacts, interview answers, drafts, planner context and
     audit lines are cleaned only by the server. A bidi override in a
     planner's artifact reaches the owner's screen as text that reads
     differently from what it holds; a tag character in planner context
     reaches the planner agent unseen.
2. **The branch diff loses a file's earlier name.**
   - `nogg api diff <bead>` reads the Bead's branch as one pair, merge
     base to head (`scripts/lib/console_api_diff.py:117-128`). A file is
     hidden when its path, or the old path of a rename in one of the pairs,
     is sensitive (`:191`).
   - Reproduced on `03f5ae6b` in a temporary repository: on branch
     `feat/x`, one commit adds `credentials.json` with
     `password=hunter2xyz`, the next renames it to `settings.json`. The
     branch read lists `settings.json` as added, not hidden, with the
     password line. After a fast-forward merge with the branch gone, the
     token-commit read lists `credentials.json` and `settings.json`, both
     hidden.
   - The ninth round's delta already requires the renamed file to stay
     hidden (`console-owner-journey`, *The diff read hides common
     credential files*, scenario *A renamed credential file stays hidden*).
     Its test covered only the token-commit read.
   - The secret scrubber still runs on every line, so a recognised token
     format is replaced either way. A plain password line is not one.
3. **The integrity rule splits a diff on more than line feeds.**
   - `parse_diff` iterates `text.splitlines()`
     (`scripts/lib/testing_diff.py:151`). Python splits there on U+2028,
     U+2029, U+0085, U+000B, U+000C, U+001C-001E and `\r` as well.
   - A changed line that holds such a character becomes two lines. The
     second does not start with `+`, `-` or a space, so the parser leaves
     the hunk (`:184-185`) and ignores the rest of it.
   - Reproduced on `03f5ae6b`: a hunk that adds `# a<U+2028>b` and removes
     `check "a"` and `check "b"` in `t.test.sh` renders no finding; the
     same hunk without the separator renders `fewer assertions: t.test.sh:
     2 fewer assertions`. So the separator hides a weakened test.
   - The other direction was seen on PR #884: a removed line with a
     literal U+2028 ended the hunk early, the added assertions after it
     were not counted, and a correct change needed a `Test-Integrity`
     trailer (commit 7f895f9a).
4. **The ninth round's targets, measured again in the main checkout.**
   - The Console's `nogg api watch` child used 2.27 s of CPU in 60 s, 3.8 %
     of one core, at load 1.3 (target 5 %; 39 % before TASK-AIN-001).
   - `doctor` 7.7 s and 7.8 s, `recover` 4.0 s and 4.0 s, at load 1.3 to
     1.4 (targets 7 s and 3.5 s; 19.1 s and 7.4 s before TASK-AIN-002). A
     profile of `recover` (4.9 s under the profiler): 1.7 s worktree
     integrity over 247 implementation worktrees on four threads, 0.86 s
     in six session-store reads, 0.74 s compiling `scripts/nogg`. The
     store holds 1,852 records. The remaining cost grows with what is on
     disk (*Seen, not acted on*).

## Goals and non-goals

Goals:

- Every place in the Console server and the Console scripts that cleans or
  refuses hidden characters takes them from the one rule.
- A file whose name was sensitive anywhere in a Bead's branch is listed
  without content, whichever way the diff read builds the Bead's work.
- A line or paragraph separator inside a changed line neither hides nor
  invents an integrity finding.

Non-goals:

- No new hidden-character category. Variation selectors stay out, as the
  ninth round decided.
- No change to any `nogg api` document shape, Console route, refusal
  message, length limit or exit code.
- No retention for session records, logs or worktrees, and no change to
  the usage collector's budgets.
- No new feature for dispatch, loops, session wake or Antigravity.
- No wall-clock assertion in CI.

## Decisions

### 1. The Console server uses the shared rule

- The server imports `console/web/hidden-chars.js`, as it already imports
  `console/web/live-state.js`. There is one Console module for the rule,
  not a second copy for the server. If the contract test or the package
  payload needs it, the module is listed for the server the same way.
- Every module listed in Evidence 1 takes its hidden characters from that
  module. Each keeps its own choices: whether a line feed or a tab
  survives, whether a hidden character is removed, replaced by a space or
  refuses the input, and its length limits. A place that refused a control
  character refuses a format character too; a place that replaced one with
  a space replaces the other the same way.
- A place may refuse more than the rule, never less. `pi-search.js` keeps
  its refusal of private-use, surrogate, unassigned and non-space
  whitespace characters on top of the rule.
- Out of scope, because they do not clean owner-facing or agent-bound text:
  `console/server/service.js:104` (systemd unit quoting) and
  `planner/conversation.js:205` (indenting line breaks in a replay, which
  removes nothing). `planner/waiting.js:20` checks a source revision that
  is never shown; it may use the rule but need not.
- `scripts/lib/console_ticket_review.py` uses `scripts/lib/hidden_chars.py`
  where it removes characters, so its text loses U+2028 and U+2029 too;
  its refusals already decide by category and keep their wording.
- The one-definition tests of the ninth round are widened to every module
  listed here, with an explicit list of the out-of-scope exceptions above.
- Security argument for the reviewer: the change only widens what is
  removed or refused, from one shared module the Console already ships. No
  input that was refused becomes accepted. Text that held only characters
  of the old sets is cleaned as before.

### 2. The branch diff follows a file's earlier names

- While the diff read uses the Bead's branch, it also reads the names the
  changed files had in the branch's commits: one read-only `git log` over
  merge base to head with rename detection and `-z` output, bounded like
  the other reads and under the same timeout. A changed file is hidden
  when any of its names along that history is sensitive.
- The answer keeps its shape: the file is listed with its counts, `hidden`
  set and no text. The token-commit read keeps its per-commit pairs and is
  unchanged.
- If that history read fails or hits its bound, the files it could not
  follow are hidden rather than shown. The bound is the existing commit
  bound of the token read (200 commits).
- Security argument for the reviewer: the read takes no path or revision
  from the request; it uses the merge base and head already resolved. It
  can only hide more files.

### 3. The integrity rule splits on line feeds only

- `parse_diff` splits the diff text on `\n`. A trailing `\r` of a line is
  removed before the line is read, so a diff of a file with CRLF line
  endings counts as before.
- A line or paragraph separator, U+0085, a vertical tab or a form feed
  inside a changed line stays part of that line. The assertion and test
  name matchers see the line as Git wrote it.
- Same results for ordinary diffs: the existing integrity tests and the
  check-test-integrity suite pass unedited.

## Seen, not acted on

- **The usage import cannot catch up without the operator.** The spool
  holds 1,783 batches (51 MB), the oldest from 2026-10-17; it grew by
  about 150 batches since the second round counted 1,630 the day before.
  The store is 1,630 MB and has never been compacted. Automatic passes run
  with a 0 s (session stop), 5 s (reap, refresh) or 20 s budget, while a
  batch on the uncompacted store took about 7 s (SPEC-hexjv) and a
  compaction is deferred unless the budget covers 60 s when none is
  recorded (`scripts/lib/token_usage_store.py:192`, `:246-248`). So the
  backlog waits for `nogg token-usage compact` and `nogg token-usage
  collect --drain`, as the third round designed. `doctor` NOTEs the first;
  its stall WARN names `nogg token-usage collect`, which drains for only
  20 s. A self-healing schedule would be loop work under the freeze; the
  WARN's wording can go with the next task that touches usage.
- **`doctor` and `recover` are close to their targets.** Their remaining
  cost grows with the 247 implementation worktrees and 1,852 session
  records on disk; retiring integrated worktrees lowers it directly. A
  retention rule still needs a Product Owner decision.
- **Console owner-journey follow-ups** belong to console-agentic-ux and its
  open TASK-CAX-009 (every Console string from the message table, which
  covers the hard-coded German of `plan-reader.js` and `sw.js`) or to a
  later round: the waiting record's spec says a request beyond the entry
  or size bound is refused while the design and the code drop the oldest
  entries (SPEC-ncitn); a paired device can fill the 500 entries with keys
  of rows that do not exist, and a deferral may end at any future date
  (SPEC-ncitn review); the ticket's live redraw leaves the "Nächster
  Schritt" release button stale and the Board can apply out-of-order badge
  answers (SPEC-h5zus review); a viewport check needs a headless browser
  the test kit does not have (SPEC-h5zus); the `notifications` field of
  `nogg api version`, the push sender's `node:https` exception and the
  401-before-503 order are not yet in a spec (SPEC-kspti).
- **The plan verb reads a whole blob before it cuts** (SPEC-95wiz). The
  ninth round left it; nothing new changes that.
- **The `agy-guard` shebang is not isolated** (SPEC-vzna6). Its only
  entry point starts it with `-I -B`; a direct run is not a supported path.
- **Test stage medians.** `nogg test report` shows the changed and commit
  stages' medians at 15 to 20 s from 2026-12-12 to 2026-12-15, against 1 to
  2 s the week before, with 700 to 1,000 runs a week; the per-test times
  recorded explain only a small part. Today's runs are back at 1.5 to 2.4
  s. Waiting for the shared test slot while many Leads ran at once is the
  likely cause; it needs a measurement of slot waits before any change.
- **27 changes are ready to archive**, the nine architecture-improvements
  changes among them. Archiving is the Product Owner's decision.

## Operator items

No code change is needed for these:

- Run `nogg token-usage compact`, then `nogg token-usage collect --drain`
  from an operator shell, to import the 1,783 waiting usage batches.
- `doctor` FAILs on Beads SPEC-h3v7w, SPEC-sbt4, SPEC-z5lx.1 and SPEC-zhds
  with incomplete OpenSpec labels, and on TASK-CVS-005 being mapped by both
  SPEC-vduna and its review follow-up SPEC-vduna.1. The follow-up should
  carry `openspec:followup` instead of the task label
  (`docs/architecture.md`, *Data contracts*).
- `doctor` still asks for `nogg dashboard service disable`, and the main
  checkout runs no Nogging Git hook.
- Retiring integrated implementation worktrees with `nogg worktree cleanup
  <record>` makes `doctor` and `recover` cheaper.

## Rollout and recovery

- Decision 1 widens what is removed or refused. Reverting it restores the
  private sets; nothing is stored differently.
- Decision 2 can only hide more files. Reverting it shows a renamed
  credential file in a branch read again.
- Decision 3 changes how a diff is split. Reverting it restores the
  separator gap; no record is stored.
- Order: the three tasks are independent. TASK-AIX-001 edits Console
  scripts and server modules that open console-agentic-ux and
  console-product-workspace tasks also edit; those conflicts are recorded
  on the Roadmap, and the Lead rebases onto develop before the pull
  request.
