> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). Every task was delivered, but the Product Owner ordered the Console and the dashboard removed, so this change is archived without applying its spec deltas. A delta that still describes kept behaviour is carried into `t3-remove-console`.

## Why

The Product Owner's goal of 2026-12-08 is a Nogging that a user steers from a web page, without a
terminal. Stage two (`console-tickets`, released as v3.8.0) put the tickets on a Board, lets the
Product Owner hand a ticket to a planner, release its plan to Leads and see the results. The Board
itself is still read-only. The Product Owner cannot create a ticket, say which ticket comes next,
reorder or set aside tickets, or accept or send back a result from the Console. Each of these still
needs `bd` at a terminal.

The Product Owner's brief of 2026-12-11 (`console-stage-three-brief.md`) asks for these four acts
in the Console, built on stage two's action machinery and with the same security rules.

## What Changes

- **Create a ticket.** A "New ticket" form on the Board (title, description, type, priority) runs the
  named action `ticket.create`. `nogg ticket create` creates one human ticket through `bd`. The text
  travels inside the single-use grant, never on a command line, and stays data everywhere. Title,
  description, type and priority are checked against fixed limits and allow-lists. The verb is
  idempotent by the browser's idempotency key.
- **Move and order tickets.** Each human ticket card gets controls for its column and its place:
  "Make next", up, down, priority, "Later" and "Back to open", and "Drop" with a reason. These run the
  named actions `ticket.move` (an allow-listed status change) and `ticket.order` (a rank and a
  priority). The column is the Beads status. The order is a rank stored on the ticket, and "next" is
  the top of the order. `nogg api tickets` returns the board in that order with a `next` mark.
  Execution Beads are never moved from the Console.
- **Accept or reject a result.** At stage `review`, a ticket offers "Accept" and "Reject" through
  `ticket.accept` and `ticket.reject`. Both record the verdict, the time and how it was given
  (Console or operator, never a person's name). Accepting closes the ticket. Rejecting needs a note
  and puts the ticket at the new stage `rejected`. Neither touches an acceptance report or Git: the
  signed acceptance of a change stays the Product Owner's own commit.
- **Send a rejected result back.** From stage `rejected` the result goes back either to a planner,
  through `ticket.plan`, which now also starts a revision planner for a rejected ticket, or to the
  Leads, through the new `ticket.rework`. That action creates one rework Bead from the rejection note
  and starts one Lead on it within the Lead cap.
- **Ship and check.** A packed-install check, complete docs, and a live acceptance with the Product
  Owner, recorded in an unsigned report.

Every new act runs through stage two's frame: a named `POST /api/v1/actions/<name>`, the session,
`Origin`, CSRF and idempotency checks, a single-use grant, the audit file, and a note on the ticket.
The Console still starts nothing but `scripts/nogg api …` and allow-listed `scripts/nogg ticket …`
verbs. No dispatch, loop, session-wake, tick, bind or service code changes.

## Capabilities

### New Capabilities

None. The new behaviour extends the `console-tickets` and `console-api` capabilities.

### Modified Capabilities

- `console-tickets`: the Board gains create, move and order controls; a ticket gains accept, reject
  and send-back; the action names and the Console's allowed `nogg ticket` verbs grow; the write gate
  covers the new verbs.
- `console-api`: `nogg api tickets` returns the rank order and the `next` mark; `nogg api ticket`
  returns the review record; the derived stage gains `rejected`.

## Impact

- New: `scripts/lib/console_ticket_board.py` (create, move, order),
  `scripts/lib/console_ticket_review.py` (accept, reject, rework) and their tests; Console handlers
  under `console/server/actions/` (`create.js`, `move.js`, `order.js`, `review.js`, `rework.js`);
  web modules for the board controls, the new-ticket form and the review panel;
  `docs/acceptance/<date>-console-board-actions.md`.
- Wiring: `scripts/nogg` (the new `ticket` verbs), `scripts/lib/console_ticket_grants.py` (the gate
  table and the grant's fields), `scripts/lib/console_ticket.py` (the revision planner),
  `scripts/lib/console_api_tickets.py` (rank, `next`, review record, stage `rejected`),
  `console/server/actions.js` (body rules per action), `console/server/grants.js`,
  `console/server/nogg-client.js` (the verb allow-list), `console/server/routes/actions.js`,
  `console/web/views/board.*` and `console/web/views/ticket.*`, the `tickets` and `ticket` schemas
  and examples, `bin/lib/manifest.js`, `package.json`, `docs/console.md`, `docs/console-api.md`,
  `docs/commands.md`, `docs/security-model.md` and `CHANGELOG.md`.
- Depends on `console-tickets`, which is fully merged into `develop`. Archive order: `nogging-console`,
  then `console-tickets`, then this change, because this change modifies requirements that exist only
  in those unarchived changes.
