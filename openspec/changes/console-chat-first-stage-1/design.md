# Design: Console chat first, stage 1

The approved direction is the concept "Chat first, work at a glance" (Orchestrator brief,
2026-12-18). This change plans its Stage 1 "Aufgeräumt", slices 1–6, together with the server part
of slice 7. The concept was written from inventories, so the planning session checked it against the
code at `develop` 326f7c54. The decisions below record where a slice had to be adapted.

## Product Owner defaults

These are the defaults for the concept's open questions. The Product Owner can still change them.

- The phone tab reads **"Wartet"**. The page heading and the rail entry keep the full name "Wartet auf dich".
- Chat-send step-up behaviour is unchanged. It has had no step-up since TASK-CCC-004 and TASK-AIP-002, as `console/server/routes/chat-send.js` confirms.
- Merging stays outside the Console.
- No Researcher role is added.
- Voice behaviour is unchanged.

## Verification against the code

| Concept claim | Code at 326f7c54 | Consequence |
|---|---|---|
| 11 nav entries; the phone bar has 5; the drawer repeats them | `SECTIONS` has 11 entries and `BOTTOM_BAR` 5. The drawer renders every section; Design and Devices are phone-only | Confirmed: slice 2 as written |
| The page heading still says "Cockpit" | `registerView('cockpit', { title: 'Cockpit' })` and `pageHeading('Cockpit')` | Confirmed |
| The not-found link says "Back to the Cockpit" but lands on Chat | `error.backCockpit` links to `#/`, which `parseRoute` sends to Chat | Confirmed |
| `#/` opens Cockpit Today (main spec `console-observability`) | `parseRoute('')` gives `chat {default: 1}` | The spec is stale. Decision 3 removes that requirement and states the real start page |
| Raw `nogg api …` hints in error states | The `hint:` of loading, empty and error states renders inside a collapsed "Im Terminal" detail. About 37 message texts also name `nogg …` in visible prose | Adapted, Decision 4 |
| Theme, install hint and notifications move to Einstellungen | Open requirements say "Mehr SHALL explain how to add the Console to the home screen" and "opt in from Mehr" (`console-agentic-ux`, console-notifications) | Adapted, Decision 2: they stay on the Mehr page |
| `#/dashboard*` redirects into Mehr | The open change `console-dashboard` adds "The Dashboard is a section of the Console navigation" and "The present and the history link to each other" | A `console-dashboard` delta modifies both. Archive order applies |
| Owner-cookie gate on `/pi-search/<id>/(approve\|decline)` | The owner cookie is `Path=/api/v1/planner`, so a browser never sends it to `/api/v1/pi-search/…`. Chat send lives below `/api/v1/planner/` for exactly this reason | Adapted, Decision 6: the decision routes move below `/api/v1/planner/pi-search/` |
| Slice sizes 130–190 lines each | `nogg task-sizing` gives 400–1000 production lines per Bead | Slices 1–3 and 4–5 are combined. Slice 6 and the security fix stay small, with stated reasons |
| The guide links name pages "as the phone bar names them" | `architecture-improvements-11` requires the acceptance link to read "Wartet auf dich öffnen" | The bar now says "Wartet". A `console-owner-journey` delta lets the guide use the rail's name |
| New modules must ship | `console/` ships as one directory. `scripts/package-manifest.test.sh` lists the Console modules it requires | Each task that adds a module lists it there and names that test in its Check line |

## Decisions

### 1. Four destinations, and Arbeit as a segment row

Below 768 px the bottom bar is Chat · Wartet · Arbeit · Mehr. From 768 px the drawer and the rail
show the same four entries, labelled Chat · Wartet auf dich · Arbeit · Mehr.

| Entry | Address | Marked current for |
|---|---|---|
| Chat | `#/` | `#/chat`, `#/chat/<n>` |
| Wartet | `#/cockpit` | `#/inbox…`, `#/reviews` |
| Arbeit | `#/board` | `#/ticket/…`, `#/plan/…`, `#/planner…` (the Ideen list, drafts, `#/planner/new`), `#/agents`, `#/overview`, `#/session/<n>` |
| Mehr | `#/more` | the Mehr page and every page under it: Lieferung & Verbrauch, Funde, `#/queue`, `#/roadmap`, `#/automation`, `#/graph…`, `#/settings…`, `#/devices` |

`#/design` stays reachable by its address but marks no entry and appears in no navigation.

Stage 1 cannot merge the Ideen list into the Board yet; that is Stage 3. The Board, the Ideen list
and the Agents page therefore share one segment row, **Aufgaben · Ideen · Agenten**, so each is one
tap from Arbeit. This replaces the Ideen tab of `console-agentic-ux` (TASK-CAX-002). That change's
requirement "Phone navigation puts owner work first" is superseded by this change's version of the
same requirement. `console-agentic-ux` is not edited, and its TASK-CAX-010 stays open as it is.

No navigation list repeats an entry of the bottom bar. Mehr in the bar is a link to `#/more`, not a
drawer opener. The four entries fit 320 px with 44 px targets.

### 2. Mehr is a page

`#/more` is a grouped list.

- **Lieferung & Verbrauch.** Opens `#/more/delivery` once the second task lands. Until then, the group links the existing Cockpit Delivery, Usage and Release pages and the Dashboard.
- **Reihenfolge.** Opens `#/queue`.
- **Funde.** Opens `#/more/discoveries` once the second task lands. Until then, it links `#/cockpit/discoveries`.
- **Einstellungen.** Opens `#/settings`.
- **Geräte.** Opens `#/devices`.
- **Hilfe.** Shows the five-step guide in place, always, not only on an empty project.
- **Dieses Gerät.** The theme control, the notification opt-in and the install hint, collapsed.

The concept moved these device controls to Einstellungen. Two open requirements of
`console-agentic-ux` (console-notifications) place the install hint and the notification opt-in on
Mehr, so they stay on the Mehr page. Einstellungen keeps its three sub-pages unchanged. Every former
`SECTIONS` target except Design is reachable from Mehr or is itself one of the four entries.

### 3. Chat is the start page; Wartet auf dich is the attention page

The main spec still says `#/` opens Cockpit "Today". The code has opened Chat since the chat-first
work, and `console-mobile-experience` already says "Chat is the root route". This change removes the
stale requirement and adds one that states the facts:

- Chat at `#/`;
- Wartet auf dich at `#/cockpit`, with its own heading and no submenu;
- its count equals the visible waiting rows.

The Wartet page shows, in order:

1. the Pi search approvals;
2. the waiting list;
3. the existing In development, Next eligible and Results sections, which stay for Stage 1 and move to Arbeit › Aufgaben in Stage 3;
4. one health summary row.

The deep-link block (`deepLinkNodes`) is removed. The summary row reads "System ok" when every
health line is `ok`. Otherwise it gives the number of lines at `watch`, `act` or `unknown`, as in
"2 Hinweise ›". It links to Mehr › Lieferung & Verbrauch › Zustand, which holds the full table
unchanged.

### 4. Vocabulary: one label per concept, commands only in the terminal detail

| Concept | Label (de) | Replaces |
|---|---|---|
| The attention page | Wartet auf dich (bar: Wartet) | Cockpit, Overview, Übersicht, Today/Heute |
| The Board | Aufgaben | Features, Funktionen |
| Delivery, usage, release and history | Lieferung & Verbrauch | Delivery and usage, Auslieferung und Nutzung, Dashboard |
| Queue, Roadmap and Automation | Reihenfolge | Queue and Roadmap, Warteschlange und Roadmap |
| Discoveries | Funde | Discoveries |
| The Planner list | Ideen | unchanged |

The concept asks for "no CLI hints anywhere". The open requirement "New owners find their first
step in the Console" (`console-agentic-ux`) binds the collapsed "Im Terminal" detail of an empty or
error state, so Stage 1 keeps that detail. What changes is visible text: no German message value
outside that detail names a `nogg …` command. The login-ended messages say to fetch a new login link
on the host, and the command moves into the detail. The German catalog gains a value for every key
the four destinations and the Mehr page show, so none falls back to English. "History" reads
"Verlauf". The not-found link reads "Zum Chat".

### 5. Lieferung & Verbrauch and Reihenfolge

`#/more/delivery`, `#/more/usage`, `#/more/release` and `#/more/health` are the four tabs of one page:

| Tab | Content |
|---|---|
| Lieferung | the Cockpit Delivery sections, then the Dashboard Work history under "Verlauf" with its range and grouping |
| Verbrauch | the Cockpit Usage sections, then the Dashboard Usage history under "Verlauf" |
| Release | the Cockpit Release checklist |
| Zustand | the full health table |

`#/more/discoveries` is Funde. The range and grouping keep their address form
(`?range=30d|90d|all&group=day|week`). Present and history sit on one tab, so the circular links
between the Cockpit pages and the Dashboard disappear.

Redirects replace the address without a new history entry, so Back does not land on the old address:

| Old address | New address |
|---|---|
| `#/cockpit/delivery` | `#/more/delivery` |
| `#/cockpit/usage` | `#/more/usage` |
| `#/cockpit/release` | `#/more/release` |
| `#/cockpit/discoveries` | `#/more/discoveries` |
| `#/dashboard[?q]` | `#/more/delivery[?q]` |
| `#/dashboard/usage[?q]` | `#/more/usage[?q]` |

`#/cockpit/<unknown>` and `#/dashboard/<unknown>` stay not found.

Reihenfolge keeps the addresses `#/queue`, `#/roadmap` and `#/automation` as its three tabs and adds
a Graph button to `#/graph`. Feature freeze: Queue, Roadmap and Automation only move. A test records
the request each of their controls sends on a fixture (method, path and body bytes) before the move,
and the moved page must produce the same bytes. No control is added.

### 6. [security] The owner gate on Pi search decisions

New routes:

- `POST /api/v1/planner/pi-search/<id>/approve` with `{session, query}`
- `POST /api/v1/planner/pi-search/<id>/decline` with `{}`

They run the chat-send order of checks:

1. the login (server.js);
2. the CSRF token;
3. the request's own `Origin`;
4. the enrolled owner device from the owner cookie, where a missing or ambiguous owner is refused with `owner_required`;
5. the exact body allow-list;
6. the approval store's unchanged exact-match, one-use and expiry rules.

`console/server/policy.js` lists the new path in place of the old one. A POST to the old
`/api/v1/pi-search/<id>/(approve|decline)` is refused with 403 `owner_required` and decides nothing,
because the owner cookie can never reach it. `GET /api/v1/pi-search` (the list) is unchanged. The
Console's approval card posts to the new path and shows the refusal text as it does today. The audit
of a decision stays as it is. The Pi side, the broker socket and the provider adapter do not change.
Docs: `docs/security-model.md`, Pi search section.

## Tasks, sizes and dependencies

| Task | Slices | Size | Shares files with |
|---|---|---|---|
| TASK-CFS-001 Four destinations | 1, 2, 3 | ~450 | router.js, shell.js, messages.js, app.js, docs/console.md |
| TASK-CFS-002 Wartet and Lieferung & Verbrauch | 4, 5 | ~400 | router.js, messages.js, views/more.js, views/cockpit.js, docs/console.md |
| TASK-CFS-003 Reihenfolge | 6 | ~150, below range on purpose | messages.js, docs/console.md |
| TASK-CFS-004 Pi search owner gate | 7 (server) | ~90, security fix | none of the above |

Explicit Beads dependencies: TASK-CFS-002 depends on TASK-CFS-001, and TASK-CFS-003 depends on
TASK-CFS-002. Both pairs share router.js, messages.js and docs/console.md, and TASK-CFS-002 builds on
the Mehr page of TASK-CFS-001. TASK-CFS-004 touches `console/server/routes/pi-search.js`,
`console/server/policy.js`, `console/web/pi-search-approvals.js` and `docs/security-model.md`, which
no other task touches, so it runs in parallel. TASK-CFS-003 is kept apart, below the range, so that
the byte-identical payload check of frozen controls is reviewed on its own. Each task that touches the
router keeps a routing test that `#/` and `#/chat` open the orchestrator conversation with its
composer.

## Archive order

This change modifies or removes requirements that unarchived changes add or modify:

| Requirement | Owner change |
|---|---|
| "Phone navigation puts owner work first" | `console-agentic-ux` |
| "The Cockpit is the Console's start page" and the health requirement | `console-flow-and-graph` |
| "The Dashboard is a section of the Console navigation" and "The present and the history link to each other" | `console-dashboard` |
| "The guide names the pages the phone bar shows" | `architecture-improvements-11` |

It must archive after all four. It ADDs one requirement to `pi-planning-research`, which archives in
either order. The open `console-product-workspace` TASK-NCW-030 (mobile owner journey) will meet the
same shell files, so a roadmap conflict is recorded between the two changes.

## Follow-up outline (not planned here)

These stages get no tasks in this change. Each becomes its own planned change.

- **Stage 2, "Antworten, wo es fragt"** (concept slices 7 client part to 11):
  - Pi search approvals as Wartet cards and an inline card in the planner draft.
  - A question card that replaces the worker-answer form, in Wartet and pinned in the conversation.
  - A review card with Prüfen, Annehmen and Zurückgeben… (a note is required) and a merge hint that prefills a chat message.
  - A header "+" sheet with Idee merken, Ticket anlegen, Mit Planer ausarbeiten and Nur fragen, where a prefill never sends.
  - A notification deep link to the exact card, with a stored pending target on cold start.
- **Stage 3, "Arbeit im Blick, Gespräche überall"** (slices 12 to 20):
  - A pure stage derivation (Idee, Geplant, Läuft, Prüfen, Fertig) and four agent state words.
  - Arbeit › Aufgaben as one stage list that absorbs Ideen and the Wartet sections In development, Next and Results.
  - Arbeit › Agenten.
  - An agent strip above the composer.
  - A title switcher grouped by role, with a named send target and an explicit "ask the orchestrator instead".
  - A segmented ticket page.
  - The "Mit dem Agenten sprechen" link, which needs each session's bead to be readable; check whether `api sessions` already returns it.
  - The chat-first planner draft.
  - Desktop widening.

Neither stage adds a start, wake, loop or dispatch control.
