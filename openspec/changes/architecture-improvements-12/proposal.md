# Make the phone chat hub answer faster and stay consistent: one compiled reader for the Console, the shared hidden-character rule everywhere, live ticket pages that stay current, junk-proof dismissals, German confirmations and one library loader in the CLI

## Why

The twelfth architecture review looked at the Console as the phone chat
hub that v3.31.0 ships, at the CLI's speed on the delivery host (a
Raspberry Pi) and at maintainability hot spots in `scripts/nogg`. It
verified the open discoveries SPEC-opvwf, SPEC-88qnb, SPEC-hsd78,
SPEC-kspti, SPEC-15roo, SPEC-h5zus and SPEC-l5zyq against develop
`d1513786`. Measurements were taken on raspberrypi (aarch64, 4 cores,
Python 3.13.5, Node 22.23.2) on 2026-12-16 at a load average of about 2.
Each finding is backed by a reproduction or cited code:

- **Every Console read pays a 0.74 s compile.** The Console starts one
  `nogg` process per read (`console/server/nogg-client.js:84-90`), and
  every caller but a restricted one compiles `scripts/nogg` (20,182 lines)
  from source (`scripts/lib/nogg_launch.py:74-85`, `:638-652`), a rule the
  PR #853 security review kept on purpose. Compiling takes 0.739-0.752 s;
  `nogg api version` takes 1.05 s, `api chat` 1.21 s and `api health`
  1.34 s (medians). An open Chat page reads every 3 s while the
  conversation moves (`console/web/views/chat.js:22`,
  `console/server/routes/chat.js:64`), so each new message shows at least
  a second late, and the Console's paced reads (`console/server/sessions-source.js:8`,
  `console/server/tickets-source.js:9-20`) spend up to about 14 s of CPU a
  minute on compiling alone. A forked process that already holds the
  compiled code runs the whole module body in 0.15 s.
- **Three server checks still skip the shared hidden-character rule.** A
  ticket's title, description and move reason are refused only for format
  characters (`console/server/actions.js:116-118`, `:128`), the planner
  path check lets DEL, C1, U+2028 and zero-width characters through
  (`console/server/nogg-client.js:328`), and the shared fixture loop
  leaves out the chat send, the voice draft and the Pi search request
  (`console/test/hidden-chars-server.test.js:102-116`) (SPEC-hsd78).
- **A live ticket page shows a stale next step.** A live update redraws
  only the release section (`console/web/views/ticket.js:627-634`,
  `:638-641`), while the "Nächster Schritt" card at the top of the phone
  page decides its text and button from the same live state (`:495-497`)
  and is never redrawn. The Board applies whichever of its extra reads
  answers last (`console/web/views/board.js:387-395`), so an older answer
  can overwrite a newer one (SPEC-h5zus).
- **Junk waiting keys can push real dismissals out.** The host accepts a
  dismissal for any well-formed key and drops the oldest entries when the
  record is full (`console/server/planner/waiting.js:85-90`); since
  TASK-AIL-001 the server builds the same waiting rows from the reads it
  holds (`console/server/routes/notifications.js:36-41`, `:122-125`), so
  it can now tell a live key from a dead one. A return time is read with
  a lenient date parser that also takes a time without a zone
  (`waiting.js:47-57`) (SPEC-opvwf).
- **English and dead text on German pages.** The default confirmation
  question is English (`console/web/actions.js:22`) and is what the send-back
  confirmation shows (`console/web/ticket-sendback.js:158`); the Roadmap
  move reasons are English sentences (`console/web/roadmap-order.js:154-181`);
  eight message keys are written twice in each catalog, and for
  `settings.refreshNote` the first text is silently replaced
  (`console/web/messages.js:189`, `:322`, `:1416`, `:1549`) (SPEC-l5zyq).
- **`scripts/nogg` repeats its library loader about forty times.** Each
  lazy loader repeats the library path setup (30 copies) and half of them
  the bytecode switch (15 copies), e.g. `scripts/nogg:2201-2207`,
  `:2280-2285`, `:13075-13090`, although the launcher already serves the
  library for every run and module load (`scripts/lib/nogg_launch.py:452-463`,
  `:577`); a constant is defined twice (`scripts/nogg:4577`, `:4653`).

## What Changes

- The Console keeps one reader process that compiles `scripts/nogg` once
  and runs each read in a fresh forked child; a read that the reader
  cannot serve runs as a separate process, as today.
- Ticket create and move fields and the planner path check refuse every
  hidden character of the shared rule; the chat send, the voice draft and
  the Pi search request join the shared fixture test.
- A live update redraws the "Nächster Schritt" card with the release
  section, and the Board applies only its newest extra reads.
- When the waiting record is full, dismissals of rows that no longer wait
  leave before those that still wait; a return time must be an ISO time
  with a zone.
- The confirmation question and the Roadmap move reasons come from the
  message table; each message key is written once.
- `scripts/nogg` loads its library modules through one rule.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli-bootstrap`: a held Console reader compiles once and runs each read
  fresh; library modules load through one rule. Added by earlier
  architecture-improvements changes; this delta only adds requirements.
- `console-mobile-experience`: the live ticket card and the Board stay
  current; a full waiting record keeps the dismissals of rows that still
  wait; return times are strict.
- `console-owner-journey`: the Console server refuses hidden characters by
  the one rule; confirmation and move texts are in the page's language.
  Added by `console-agentic-ux`; the delta only adds requirements.

## Impact

`console/server/nogg-client.js`, `scripts/lib/nogg_launch.py` and one new
`scripts/lib` reader module; `console/server/actions.js`;
`console/web/views/ticket.js`, `console/web/views/board.js`;
`console/server/planner/waiting.js`, `console/server/routes/planner.js`;
`console/web/actions.js`, `console/web/roadmap-order.js`,
`console/web/messages.js`; `scripts/nogg`. Docs: `docs/console.md`,
`docs/architecture.md` (*The CLI launcher*), `docs/security-model.md`.

No `nogg api` document shape, exit code, Console route or stored format
changes. Under the feature freeze nothing here is a dispatch, loop,
session-wake or Antigravity feature. No Researcher role and no
text-to-speech. The live phone acceptances TASK-CAX-010, TASK-CCU-002 and
TASK-CVS-004 stay with the Product Owner and are not planned here.
