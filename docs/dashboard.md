# Dashboard

The separate `nogg dashboard` web view is retired. Its history views now live on the Console's
Mehr › Lieferung & Verbrauch page, under "Verlauf": **Work** on Lieferung (`#/more/delivery`) and
**Usage history** on Verbrauch (`#/more/usage`); the old `#/dashboard` and `#/dashboard/usage`
addresses redirect there. Open it with the Console's own login (`nogg console login`, or a link the Orchestration Agent sends
when you ask for the dashboard). See [Console](console.md).

## What moved where

| Dashboard | Console today | Lands in |
|---|---|---|
| Beads by status | Board columns, Graph cluster counts | Dashboard › Work: one tile per status, linking to the Board |
| Project age | — | Dashboard › Work |
| Closed over time | Roadmap: tasks closed in the last 7 days | Dashboard › Work, 30 d / 90 d / all |
| Closed by change | Roadmap progress of open changes | Dashboard › Work (every change, archived ones too) |
| Cycle and lead time | — | Dashboard › Work |
| Activity (created, closed, commits, sessions, test runs) | — | Dashboard › Work |
| Agent-hours | Agents: live sessions; Health: ended in 24 h | Dashboard › Usage history |
| Agents, models and tiers | Usage: tokens per runtime and model; Settings: configured models | Dashboard › Usage history |
| Token usage per runtime and day | Usage: today and 7 d totals | Dashboard › Usage history (30 d / 90 d / all) |
| Commits and changed lines | Delivery: pull requests | Dashboard › Usage history |
| Test cost per stage | Delivery: runs and failures, last 7 days | Dashboard › Usage history (30 d / 90 d / all) |
| Bead table with facets | Board filters; Graph list view | not carried over |
| Bead detail: header, text, dependencies, labels | Ticket page `#/ticket/<id>` | already there |
| Bead detail: commits, sessions, tokens, test cost | — | Ticket page, "Work record" section |
| Graph: ready frontier, neighbourhood, change flow, longest chain | Roadmap frontier and flow; Graph and `#/graph/<id>` | not carried over |
| Freshness chip and source states | Per-section freshness line | Console pattern |
| Token link, pairing, control socket, consent, secret, port 8742, user unit | Console login, `--bind`, `console service` | retired |

## What was not carried over, and why

- **The Bead table.** The Board already lists every Bead with filters, and the Graph's list view
  lists every Bead with its times. A third list would repeat them.
- **The dashboard graph.** The Roadmap shows the ready frontier and the flow, and `#/graph/<id>`
  opens a Bead's change. The neighbourhood beyond one step and the longest chain have no successor;
  a ticket page lists its direct dependencies and dependents.
- **Its own access model.** The token link, pairing, control socket, secret, port 8742 and user
  unit are gone. One login and one bind, the Console's, are easier to secure than two.

## Ending an old exposure

`nogg dashboard` remains as a shim for at least one minor release. The server, `--bind`,
`--list-binds`, `--rotate-token`, `pair` and `service enable` refuse and point to the Console.
`service run` refuses too, so an old unit ends at its next restart.

`nogg doctor` warns while a dashboard unit or control socket is left, and notes a leftover secret
or consent. `nogg dashboard status` shows the same, read-only. To end it, at a terminal:

```bash
./scripts/nogg dashboard service disable
```

It stops, disables and deletes the unit, deletes the consent, the secret and a stale control
socket, and records `revoked`. It is safe to run twice and without a unit. You can also ask the
Orchestration Agent to run it; it reports an exposure but disables it only when you ask.

The audit trail, `.nogging/state/dashboard/audit.jsonl`, is kept. Delete it by hand when you no
longer need it.
