# Close the last private hidden-character sets in the Console, keep a renamed credential file hidden in a branch's diff, and stop one line separator from hiding removed assertions

## Why

The tenth architecture review followed up the discoveries and security
reviews of the ninth round (SPEC-xh023, SPEC-vzna6, SPEC-w009q, SPEC-ari5a)
and of the console-agentic-ux pull requests (SPEC-84vgo, SPEC-kspti,
SPEC-95wiz, SPEC-ncitn, SPEC-h5zus), and re-measured the ninth round's
targets in the main checkout. Measurements were taken on raspberrypi (4
cores, Python 3.13.5) on 2026-12-16, on develop `03f5ae6b`, with the load
average named for each. Each finding is backed by a reproduction or cited
code:

- **The Console server and three Console scripts still use private sets.**
  The ninth round gave owner-facing text one hidden-character rule (Unicode
  `Cc`, `Cf`, `Zl`, `Zp`) and moved seventeen Python modules and five
  Console scripts onto it. Its security review (PR #884) listed what was
  left: `console/web/ticket-review.js`, `ticket-board.js`,
  `ticket-create.js` and the Console server's `actions.js`, `audit.js`,
  `chat-send.js`, `chat-voice.js`, `pi-search.js`, `automation-rules.js`
  and `planner/*.js`. Nine of those server modules remove control
  characters but no format character: a bidi override (U+202E), a
  zero-width space or a tag character in a planner's artifact, an interview
  answer, a draft, a transfer brief or an audit line passes their cleaning
  (`console/server/planner/artifacts.js:16`, `transfer.js:38`,
  `interview.js:39`, `owner.js:46`, `drafts.js:20`, `audit.js:19`).
  `console/web/workspace-review.js:8` removes only C0 and DEL.
- **A branch's diff shows a credential file that was renamed.** The ninth
  round's requirement says a credential file renamed in a Bead's work stays
  hidden. It holds when the diff is built from the Bead's commits, but not
  while the Bead's branch exists: the branch diff is one merge-base-to-head
  pair, so Git reports only the new name as added
  (`scripts/lib/console_api_diff.py:117-128`, `:191`). Reproduced on
  `03f5ae6b`: a branch that adds `credentials.json` and renames it to
  `settings.json` shows `password=…` in the diff read; after the merge the
  same file is hidden (SPEC-xh023 discovery).
- **One line separator hides removed assertions from the integrity rule.**
  The test-integrity rule splits a diff with `str.splitlines`
  (`scripts/lib/testing_diff.py:151`), which also breaks on U+2028, U+2029,
  U+0085 and form feeds. Reproduced on `03f5ae6b`: a hunk that adds
  `# a<U+2028>b` and removes two `check` lines is reported clean; without
  the separator it is flagged with two fewer assertions. On PR #884 the
  same split made the rule count one assertion too few the other way
  (SPEC-xh023 discovery).

The ninth round's speed targets were checked again in the main checkout:
the Console's live stream used 2.27 s of CPU in 60 s (3.8 % of one core,
target 5 %, load 1.3); `doctor` took 7.7 s and `recover` 4.0 s (targets 7 s
and 3.5 s, load 1.4, 247 implementation worktrees on disk, 6 more than
in the ninth round). No change is planned for them.

## What Changes

- The Console server modules and the remaining Console scripts that clean or
  refuse hidden characters take them from the shared Console module of the
  ninth round, each keeping its own line-feed, tab, replace-or-refuse and
  length choices. `scripts/lib/console_ticket_review.py` also removes line
  and paragraph separators where it removes control and format characters.
  A test fails when a listed module defines its own set again.
- The diff read, while it reads a Bead's branch, also reads the names each
  changed file had in the branch's commits and hides a file whose earlier
  name was sensitive.
- The test-integrity rule splits a diff on line feeds only, so a line or
  paragraph separator inside a changed line never ends a hunk.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-observability`: the Console server and the remaining Console
  scripts use the one hidden-character rule.
- `console-owner-journey`: the diff read follows a file's earlier names in
  the Bead's branch. This capability is added by `console-agentic-ux`; the
  delta only adds a requirement, so either change can be archived first.
- `test-policy`: the integrity rule reads a diff line by line on line feeds
  only.

## Impact

A new or reused Console module for the rule (`console/web/hidden-chars.js`,
which the server can import as it already imports `console/web/live-state.js`);
`console/server/actions.js`, `audit.js`, `chat-send.js`, `chat-voice.js`,
`pi-search.js`, `automation-rules.js`, `nogg-client.js` (search query
check), `console/server/planner/artifacts.js`, `context.js`,
`context-route.js`, `diagrams.js`, `drafts.js`, `extract.js`,
`interview.js`, `owner.js`, `transfer.js`, `waiting.js`;
`console/web/ticket-review.js`, `ticket-board.js`, `ticket-create.js`,
`workspace-review.js`, `planner-diagrams.js`;
`scripts/lib/console_ticket_review.py`; `scripts/lib/console_api_diff.py`;
`scripts/lib/testing_diff.py`. Docs: `docs/console-api.md`,
`docs/security-model.md`, `docs/operating-model.md` (*Test integrity*).

No `nogg api` document shape, Console route, exit code or refusal message
changes. Text that holds a newly covered hidden character is cleaned or
refused where it was not before; that is the point of the fix. Under the
feature freeze nothing here is a dispatch, loop, session-wake or
Antigravity feature.

The operator can act today on findings that need no code (design,
*Operator items*): the usage backlog has grown to 1,783 batches and needs
`nogg token-usage compact` followed by `nogg token-usage collect --drain`;
four Beads have incomplete OpenSpec labels and TASK-CVS-005 is mapped by two
Beads, which `doctor` reports as failures.
