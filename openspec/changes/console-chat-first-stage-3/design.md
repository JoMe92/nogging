# Design: Console chat first, stage 3

The approved direction is the concept "Chat first, work at a glance" (Orchestrator brief,
2026-12-18). This change plans its Stage 3, "Arbeit im Blick, Gespräche überall", slices 12 to 20.
Stages 1 and 2 are the changes `console-chat-first-stage-1` and `console-chat-first-stage-2`. This
change does not edit them, and it does not edit `console-agentic-ux`. The concept was written from
inventories, so the planning session checked every slice against the code at `develop` 8665f2c4.
That commit has all of Stage 2 except TASK-CST-003 (the "+" sheet, PR #1091). The decisions below
record where a slice had to be adapted.

## Product Owner defaults

These are the defaults for the concept's open questions. The Product Owner can still change them.

- The phone tab reads **"Wartet"**.
- Chat-send step-up behaviour is unchanged. The switcher makes Planners and Leads easier to reach, so
  the composer always names its target, and a not-running target sends nothing. No step-up is added.
- Merging stays outside the Console: a hint and a prefilled chat message only (Stage 2).
- No Researcher role is added.
- Voice behaviour is unchanged.
- "Nur fragen" uses only the orchestrator chat and the existing private Pi planner. No new web search
  path is added.

## Verification against the code

| Concept claim | Code at 8665f2c4 | Consequence |
|---|---|---|
| Slice 12: a new pure `work-stage.js` | `ticket-stage.js` already has `ownerStage()`. It maps the server's ticket stages (`none`, `planning`, `planner-ended`, `plan-review`, `in-work`, `review`, `rejected`, `done`) to owner words and timeline steps. Session state comes from `format.js` `sessionState()` (`running`, `idle`, `ended`) plus the server's `status` (`working`, `idle`, `limit`, `blocked`, `needs_input`, `done`, `stopped`, `failed`, `unknown`) | Confirmed as a new module that builds on these and replaces neither. Decision 1 gives the table |
| Slice 13: `#/board?status=` maps to a filter | The router already accepts `status` (open, in_progress, blocked, deferred, closed) and `kind`, and the Board sets the filter and the active column from them | Confirmed. The filter stays, behind the Filter chip |
| Slice 13: columns only from 1024 px | `views/board.css` draws the columns from 768 px, with one column at a time on a phone | Adapted: the stage list below 1024 px, status columns from 1024 px |
| Slice 13: reorder stays under ⋯ | Card controls (`ticket-board.js` `cardControls`) are buttons on each card | Confirmed. They move into a row ⋯ menu, and a test checks the request bytes before and after |
| Slice 13: drafts as Idee | Drafts come from `GET /api/v1/planner/drafts`, which needs an enrolled owner device. A draft carries id, title, archived and times only | Adapted: drafts show only on an enrolled device. Other devices see tickets and an enrol link. Ideen keeps `#/planner`, with search and archived drafts, linked from the Idee group |
| Slice 13: Ideen merges into Aufgaben | Stage 1 gave Arbeit the segment row Aufgaben · Ideen · Agenten in an unarchived requirement | A MODIFIED delta of "Phone navigation puts owner work first" makes it Aufgaben · Agenten. Archive order applies |
| Stage 1 and 2 follow-up: Wartet's In development, Next and Results move to Aufgaben | `views/cockpit.js` renders them from `overview-model.js`. Stage 1's unarchived requirement lists them on Wartet | A MODIFIED delta of "Chat is the start page and Wartet auf dich is the attention page" drops them there. Aufgaben shows the same work in its stages |
| Slice 14: `#/agents` redirects into Arbeit › Agenten | Since Stage 1, `#/agents` (and its alias `#/overview`) already is the Agenten segment of Arbeit | Adapted: no redirect is needed. `#/agents` stays the Agenten address, and `#/overview` keeps aliasing it |
| Slice 14: no control buttons | The Agents page has a Refresh button and, on an empty page, the "Neue Idee" link. It has no session control | Confirmed. Refresh stays because it only reads. The anti-control test allows only reads and links |
| Slice 14: capabilities matrix → Einstellungen | Settings has the pages models, routing and defaults (`SETTINGS_PAGE_NAMES` in `router.js`) | A fourth page, `#/settings/capabilities` (Fähigkeiten), shows the unchanged `capabilitiesSection` |
| Slice 15: the strip is always visible above the composer | `running-strip.js` is drawn inside the conversation's ⋯ menu and only while something runs (`hideIdle`) | Adapted: the strip moves above the composer, stays when nothing runs, and opens a new agent sheet |
| Slice 15: hidden while the keyboard is open | `chat-viewport.js` already follows `visualViewport` for the dock | Confirmed. The strip uses the same signal |
| Slice 16: the title switcher grouped by role | `chat-switcher.js` is a `<select>` inside ⋯, with ended conversations in an optgroup | Adapted: the title opens a sheet with role groups. The `<select>` goes, and every choice it had stays reachable |
| Slice 16: "Meine Planer-Chats" | Private drafts are not chat sessions. They need the owner-gated drafts read | They are listed only on an enrolled device and open `#/planner/<id>` |
| Slice 16: a not-running target sends nothing | The server refuses with `not_ready` (`console_chat_send.py`), but only after the owner's tap. The client draws the composer for an ended session | Adapted: the client disables the composer from the session read. The server check stays unchanged |
| Slice 16: the fallback prefills a reference | `chat-prefill.js` (TASK-CST-002) hands a text to the orchestrator composer only. It is capped, cleaned and never sends | Reused unchanged |
| Slice 17: start actions confirm with what they start | `releaseConfirmation()` already names `starting` and `waiting`, and `planConfirmation()` names the planner role and route | Confirmed as already true. The task keeps it and pins it with a test; nothing new is built |
| Slice 17: the plan and changes readers merge into segments | `#/plan/<change>` and `#/ticket/<id>/changes/<bead>` are their own views | Adapted: the Plan and Änderungen segments hold the ticket's own sections and link the readers, whose addresses stay. Embedding the readers is not needed |
| Slice 18: needs each session's bead, maybe through a server addition | `nogg api sessions` already returns `bead_id` per session (`console_api.py` `_session_entry`). `running-strip.js` and `ticket-release.js` already use it | No server change. The slice is client only |
| Slice 19: Pi preselected for "Nur fragen" | TASK-CST-003 (PR #1091) creates the Pi draft for Nur fragen › Planer | Nothing left to build here. CFT-005 only keeps that test green |
| Slice 19: Plan and Quellen as sheets | `planner-panes.js` keeps all three panes mounted and switches them with tabs | Adapted: the panes stay mounted, and two of them show as sheets. This keeps chat text, streaming and plan state |
| Slice 20: layout tests at 1024 and 1440 px | `touch-targets.test.js` already evaluates stylesheets at a given width in-process | Confirmed. The same technique, small tests |
| Slice sizes 90–200 lines | `nogg task-sizing` gives 400–1000 production lines per Bead | Slices 12 to 14 are combined, as are 17 and 18. Slices 15 and 16 stay apart, so that the [security] composer change is reviewed alone |
| New modules must ship | `scripts/package-manifest.test.sh` lists the Console modules, and `console/web/index.html` lists the module scripts | Each task that adds a module lists it in both and names that test |

## Decisions

### 1. The work-stage rule

`console/web/work-stage.js` is pure: no DOM, no reads. It exports `workStage(item)`,
`stateWord(session)` and `groupWork({tickets, drafts, waitingBeads, nowMs})`.

| Item | Condition | Stage |
|---|---|---|
| Draft | not archived | Idee |
| Human ticket | closed | Fertig |
| Human ticket | stage `none`, `planning`, `planner-ended`, or unknown | Idee |
| Human ticket | stage `plan-review` | Geplant |
| Human ticket | stage `in-work` | Läuft |
| Human ticket | stage `review` or `rejected` | Prüfen |
| Execution task | status `open` or `deferred` | Geplant |
| Execution task | status `in_progress` or `blocked` | Läuft |
| Execution task | status `closed` | Fertig |

Fertig shows only items closed in the last seven days (`closed_at`, else `updated_at`). Older ones
show through the `status=closed` filter. A deferred human ticket keeps its stage and carries a
"später" mark.

| Session | State word |
|---|---|
| status `needs_input` or `blocked` | braucht dich |
| status `failed`, or `limit` | Fehler |
| ended (`sessionState` is `ended`) and status `done` or `stopped` | fertig |
| ended with any other status | Fehler |
| otherwise | arbeitet |

`waitingBeads` comes from the Wartet model (`waiting-model.js`, the rows' `bead`). A row whose ticket
is in that set goes into "Braucht dich", and nowhere else. The tests are table-driven and small.

### 2. Arbeit › Aufgaben

`#/board` renders, in order:

1. a header with the "Neues Ticket" action and one **Filter** chip;
2. **Braucht dich (n)**, open;
3. Idee, Geplant, Läuft, Prüfen and Fertig (7 Tage).

Läuft is open. The other stages show their first five rows and "mehr". A row shows its title, a
state or stage chip, the Lead or Planner and its age when a session works it ("Lead · 12 min", from
the sessions read the Board already makes), and its ⋯ menu.

The Filter chip opens the existing filter form (kind, change, label, priority, type, text, plus
status) and shows the number of active filters. `#/board?status=` and `?kind=` set it as today.

From 1024 px the existing status columns show instead of the stage list. The ⋯ controls are the same
in both.

Card controls (top, up, down, priority, later, back to open, drop with reason, reopen) move unchanged
into the ⋯ menu. A test records the method, path, body bytes and confirmation of each control on a
fixture before the move; it must pass unchanged after.

Drafts are read through `planner-client.js` only on an enrolled device. The Idee group links "Alle
Ideen ›" to `#/planner`. The "Neues Ticket" form and the `takeForTicket` hand-off stay as they are.
The form has the same fields as the "+" sheet's Ticket anlegen, and the hand-off still opens it.

`router.js` `WORK_SEGMENTS` becomes Aufgaben (board, ticket, plan, changes, planner) and Agenten
(agents, session). Wartet (`views/cockpit.js`) drops In development, Next eligible and Results. The
waiting list with its cards and the health row stay, and so does the count rule.

### 3. Arbeit › Agenten

One row per session, grouped as today (Orchestrator, Planning, Execution, Loops, unmanaged). A row
shows:

- the role label;
- the title (`bead_id`, `planning_id` or name);
- a state chip with the word from Decision 1;
- the last event: the signal excerpt or `last_output`, as text;
- its age.

"Gespräch öffnen" links `#/chat/<name>` where `chatEligible`, and "Details" links `#/session/<name>`.
Refresh stays because it only reads. The capabilities section moves to `#/settings/capabilities`
(Fähigkeiten), a fourth Settings page in `SETTINGS_PAGE_NAMES`.

A test renders every fixture and asserts that the page holds no form and no button other than
Refresh, and posts nothing. The row builder is exported for the agent sheet (Decision 4) and the
desktop panel (Decision 8).

### 4. The agent strip and the agent sheet

The strip sits directly above the composer in every conversation, from the same single sessions read.
It reads "● 2 arbeiten · 1 braucht dich", or "Gerade arbeitet kein Agent". It is one button that opens
`agent-sheet.js`: a dialog listing the running Planners and Leads with the agent rows of Decision 3,
and a link to Arbeit › Agenten. The sheet holds links only.

The strip is hidden while `chat-viewport.js` reports the keyboard open. It leaves the ⋯ menu.

### 5. [security] The switcher, the named target and the not-running fallback

The heading (agent name and state dot) becomes a button that opens a switcher sheet. The sheet has
these groups:

- Orchestrator;
- Planer (running);
- Leads (running);
- Meine Planer-Chats (enrolled device only, up to ten newest drafts, `#/planner/<id>`);
- Beendet.

It reuses `chatChoices()` and the unread marks. Choosing changes only the route. The `<select>` goes.
A test checks that every former choice appears in the sheet.

Beside ➤ the composer shows "an <Rolle> · <Titel>" as text, from the same identity the heading uses.

When the sessions read shows the conversation's session as ended or absent while the transcript has
loaded, the composer is drawn inactive (`inactiveComposer`), with the reason "Agent läuft nicht" and
one button, "Stattdessen den Orchestrator fragen". That button:

1. stores a prefill through `chat-prefill.js`: "Zu <Rolle> <Name> (Ticket <bead>): ", cleaned and capped as before;
2. opens `#/chat`.

The send rule of `chat-reply.js` is unchanged, and a running target's request stays byte for byte.
The server's `not_ready` refusal stays the authority. The client check only stops a send that the
server would refuse.

The orchestrator conversation itself is never disabled by this rule. Its composer follows the
existing `replyAllowed`. Nothing is woken or rerouted without the tap. `docs/security-model.md` gains
one paragraph. This task is `[security]` because it changes when the chat composer may send.

### 6. [security] The segmented ticket page and the agent link

The page shows a header with the title, the work-stage chip (Decision 1) and the id. Then come the
segments, as an in-page tab row with no new route:

| Segment | Sections |
|---|---|
| Überblick (default) | the next-step card, "Mit dem Agenten sprechen ›", the review section (Ergebnis), and the release progress while `in-work` |
| Plan | the plan section, the release section, and "Plan lesen ›" (`#/plan/<change>`) |
| Änderungen | per Bead a link to `#/ticket/<id>/changes/<bead>`, and the diff comments |
| Nachweise | results, evidence and the work record |
| Details ▸ (collapsed) | fields, description, notes, the stage timeline, dependencies, dependents, parent and children |

`nextSectionId()` selects the segment that holds the next step's section. A test maps every former
section id to exactly one segment.

Every action keeps its handler, confirmation and request. A test records the bytes of hand to
planner, release, accept, reject and the two send-backs before the move and checks them after. The
release and plan confirmations keep naming what they start.

**The agent link.** From the session read the page already makes for its live state, a session with
role `lead` or `planning`, `sessionState` not `ended`, and `bead_id` equal to the ticket's id or one
of its plan's Beads shows "Mit dem Agenten sprechen ›" to `#/chat/<name>`. If there are several, the
newest is linked, and the others are listed under it. No server change.

The task is `[security]` because it moves ticket actions that start agents.

### 7. The chat-first planner draft

`#/planner/<id>` shows, in this order:

- the draft heading, with rename and a ⋯ menu;
- the chat with its composer;
- the interview as chips in the chat pane, above the composer;
- a row with **Plan** and **Quellen**.

Each of Plan and Quellen opens its pane as a sheet over the chat. The pane is the same mounted node,
so its state survives. Archive, lifetime, export, deletion preview and retention move under ⋯.
Übergeben (transfer) stays in the Plan sheet with its preview and confirmation.

A control-count test lists every control of a fixture draft before the change. After the change each
one must be found in the chat, a sheet or the ⋯ menu. All existing planner tests must pass on the new
mount.

### 8. Desktop widening

From 1024 px:

- The conversation keeps `--measure` and gets a right panel. The panel holds the Wartet rows as links
  (title, kind and age, opening `#/cockpit` with that row open through the existing `#/inbox/<kind>/<ref>`
  form) and the agent rows of Decision 3. It holds no action. On a phone it is not drawn, and the
  existing reads feed it.
- Aufgaben shows its status columns (Decision 2).
- The changes reader shows its file list beside the diff.

From 1440 px the ticket page shows Überblick and Plan side by side.

Transitions of the sheets and the strip are off under `prefers-reduced-motion`. The tests evaluate
the stylesheets at 360, 1024 and 1440 px in-process, as `touch-targets.test.js` does. The contract
scan must pass.

## Tasks, sizes and dependencies

| Task | Slices | Size | Shares files with |
|---|---|---|---|
| TASK-CFT-001 Work stages and Aufgaben | 12, 13 | ~650 | router.js, shell.js, views/cockpit.js, views/board.js, board.css |
| TASK-CFT-002 Agenten and the agent strip | 14, 15 | ~500 | router.js, views/agents.js, views/chat.js, running-strip.js |
| TASK-CFT-003 Switcher and named target | 16 | ~450 | views/chat.js, chat-switcher.js, chat-reply.js |
| TASK-CFT-004 Segmented ticket page | 17, 18 | ~550 | views/ticket.js, ticket.css |
| TASK-CFT-005 Chat-first planner draft | 19 | ~400 | views/planner.js, planner pane modules, planner.css |
| TASK-CFT-006 Desktop widening | 20 | ~400 | shell.css, chat.css, board.css, ticket.css, changes.css, views/chat.js |

Explicit Beads dependencies:

- **TASK-CFT-001** depends on SPEC-v56ur (TASK-CST-003, PR #1091) and SPEC-sib8f (TASK-CST-004). It
  touches `router.js` and `shell.js`, which those changed or change.
- **TASK-CFT-002** depends on TASK-CFT-001 (`work-stage.js`, `router.js`) and on SPEC-v56ur and
  SPEC-sib8f (`views/chat.js`, `router.js`).
- **TASK-CFT-003** depends on TASK-CFT-002 (`views/chat.js`, the agent sheet pattern) and on
  SPEC-v56ur and SPEC-sib8f (`views/chat.js`, the chat header).
- **TASK-CFT-004** depends on TASK-CFT-001: the header uses its stage word, and the link uses its
  state rule. It touches no shell, router, chat or service-worker file.
- **TASK-CFT-005** has no dependency. It touches only the planner draft modules, which no other task
  touches. It runs in parallel.
- **TASK-CFT-006** depends on TASK-CFT-002 (agent rows), TASK-CFT-003 (`views/chat.js`), TASK-CFT-004
  (`ticket.css`) and on SPEC-v56ur and SPEC-sib8f (`views/chat.js`, the header). It runs last.

Every task appends keys to `messages.js` and paragraphs to `docs/console.md`. Those are additive
blocks; whichever task merges second rebases. SPEC-v56ur and SPEC-sib8f are closed while PR #1091
may still be open, so Beads treats those dependencies as satisfied. The orchestrator must not launch
TASK-CFT-001 before PR #1091 is merged to `develop`.

Each task that touches the router, the shell or the chat keeps a routing test that every old address
resolves and that `#/` and `#/chat` open the orchestrator conversation with its composer. TASK-CFT-003
stays alone at the low end of the range, so that its composer rule is reviewed alone.

## Archive order

This change modifies two requirements that only unarchived changes define in their current form:

| Requirement | Owner change |
|---|---|
| "Phone navigation puts owner work first" (the segment row) | `console-chat-first-stage-1` |
| "Chat is the start page and Wartet auf dich is the attention page" (the work sections) | `console-chat-first-stage-1` |

It must archive after `console-chat-first-stage-1`, and after `console-chat-first-stage-2`, whose
cards and prefill it builds on. Its ADDED requirements in `console-tickets` and `planner-dialogue`
build on the open changes `console-tickets` and `console-product-workspace`, so it archives after
those too. The open TASK-NCW-030 of `console-product-workspace` (mobile owner journey) meets the same
shell, router, ticket and planner files, so a roadmap conflict is recorded between the two changes.
