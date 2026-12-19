# Design: Console chat first, stage 2

The approved direction is the concept "Chat first, work at a glance" (Orchestrator brief,
2026-12-18). This change plans its Stage 2, "Antworten, wo es fragt": the client part of slice 7 and
slices 8 to 11. Stage 1 is the change `console-chat-first-stage-1`; this change does not edit it, and
it does not edit `console-agentic-ux`. The concept was written from inventories, so the planning
session checked every slice against the code at `develop` 6472fb1e (after TASK-CFS-001, -002 and
-004, with TASK-CFS-003 in PR #1084). The decisions below record where a slice had to be adapted.

## Product Owner defaults

These are the defaults for the concept's open questions. The Product Owner can still change them.

- The phone tab reads **"Wartet"** (as in Stage 1).
- Chat-send step-up behaviour is unchanged. A pinned card or a prefill uses the existing send and
  action paths and adds no step-up and no shortcut.
- Merging stays outside the Console. The review card shows a hint and offers a prefilled chat
  message only.
- No Researcher role is added.
- Voice behaviour is unchanged.
- "Nur fragen" uses only the orchestrator chat and the existing private Pi planner draft. No new web
  search path is added; Pi's existing per-query consent stays the only way a query leaves the host.

## Verification against the code

| Concept claim | Code at 6472fb1e | Consequence |
|---|---|---|
| Slice 7: Pi search approvals as Wartet cards; the server needs the owner gate | TASK-CFS-004 merged the gate. `pi-search-approvals.js` already posts to `/api/v1/planner/pi-search/<id>/(approve\|decline)`. The requests are a separate panel above the list, polled only while Wartet is open, and not counted in the badge | Client only. Decision 1 makes them list cards and counts them |
| Slice 7: an inline card in the planner draft | A search request comes from a live, supervised Pi planner session (`livePiPlanner` in `routes/pi-search.js`), never from a private planner draft | Adapted, Decision 1: the card is pinned in the requesting planner's conversation, not in a draft |
| Slice 7: decline asks for a reason ("Ablehnen…") | The decline route accepts only `{}` (body allow-list) | Adapted: decline asks one confirmation that names the query and sends `{}`. A reason would need a server change for no effect |
| Slice 8: the question card replaces the worker-answer form | `worker-answer.js` builds the form inside the collapsed "Details" of a `session-blocked` row in `views/cockpit.js` only. The conversation shows a text line for a terminal dialog question only (`chat-status.js` `questionLine`) | Confirmed. Decision 2 keeps the pure model and request of `worker-answer.js` and replaces its form with `question-card.js` |
| Slice 8: chips + free text → `ticket.answer` | `ticket.answer` runs through `runAction` with a confirmation, the fields `{session, instance, bead, observation, kind, option\|text}` and a reused idempotency key | Confirmed. The request stays byte for byte, confirmation included |
| Slice 9: review card with `+42 −18`, tests and the PR link | Ticket reads carry PR number, state, CI and test-stage proof per Bead, but no line counts | Adapted, Decision 3: the summary shows PR, CI and test proof, without line counts |
| Slice 9: Zurückgeben… with a note and a return path | The ticket page's reject can chain `ticket.plan` or `ticket.rework`, which start a planner or Leads | Adapted, Decision 3: the card posts only `ticket.reject` with `{note}`, as the page's "decide later" choice does. Sending back stays on the ticket page |
| Slice 10: a header "+" in `shell.js` | Below 768 px a conversation is full screen and hides the shell header and bottom bar (`data-chat-full`) | Adapted, Decision 4: the "+" is in the shell header and in the chat header |
| Slice 10: "Idee merken" through `POST /planner/drafts` | The draft route takes only `{title?, request_id?}` (title at most 120 characters). The existing "Mit dem Planer ausarbeiten" keeps the full text unsent in the draft's composer store (`composerKeeper`, this browser's sessionStorage) | Adapted, Decision 4: Idee merken titles the draft with the first line and keeps the full text the same way, and says so when the text is longer |
| Slice 10: prefill into the orchestrator composer | The chat composer has no prefill. Its draft lives only in page memory | Decision 5 adds a one-shot hand-off that only sets the field's value |
| Slice 11: deep link to the exact card | A push has no payload, and the summary route gives counts only (`console-agentic-ux`, "A notification carries no content and never acts"). Pushes are coalesced to one per device per five minutes. `#/inbox/<kind>/<ref>` already opens one row expanded | Adapted, Decision 6: a tap opens Wartet with the newest card open. No row identifier goes through the push or the summary |
| Slice 11: the tap focuses an open window | `sw.js` already navigates and focuses an open window, and opens `#/inbox` otherwise | Confirmed. The cold-start target is new |
| "No new write route" | Every write in this stage already exists: `ticket.answer`, `ticket.accept`, `ticket.reject`, `ticket.create`, `POST /planner/drafts`, the Pi search decision and `chat-send` | No server change. No task is `[security]` for a new route; they are `[security]` because they touch ticket actions, the owner-gated decision or identifiers |
| Slice sizes 110–190 lines | `nogg task-sizing` gives 400–1000 production lines per Bead | Slices 7 and 8 are combined. Slices 9 and 11 stay small, with stated reasons |
| New modules must ship | `console/` ships as one directory, and `scripts/package-manifest.test.sh` lists the Console modules it requires | Each task that adds a module lists it there and names that test |

## Decisions

### 1. Pi search approvals are Wartet cards

A shared read of `GET /api/v1/pi-search` runs at the attention feed's pace while the Console is open,
and every three seconds while Wartet or the requesting planner's conversation is open. Each
well-formed request becomes a card at the top of the Wartet list, above the attention rows, and
counts in the Wartet badge. That keeps Stage 1's rule that the count equals the visible rows.

The card shows:

- the requesting session's name, as a link to its conversation;
- the exact query, as text;
- the scrubbing and local-data note;
- the expiry time;
- **Freigeben** and **Ablehnen…**.

Freigeben posts `{session, query}` exactly as displayed. Ablehnen… asks one confirmation that names
the query and then posts `{}`. Both use the merged owner-gated path and CSRF token, unchanged, and
show the refusal text as today. The card has no "Später" and no "Erledigt für mich", because a
request expires within minutes and is decided or gone.

The same card is pinned above the composer of the conversation whose session name equals the
request's `session`. The push summary counts only attention rows, so a Pi search does not raise a
push. That is unchanged.

### 2. The question card

`worker-answer.js` keeps its pure model: `answerModel`, `checkDraft`, `actionFields`, `confirmation`,
`outcomeText` and the per-answer idempotency keys. Its DOM form is replaced by `question-card.js`.

For a `session-blocked` row, the card stands open on the row, not inside "Details". It shows:

- the question as a quote;
- up to four options as chips;
- **Antworten…**, which opens a text field with the byte counter;
- the row's existing **Später** and **Erledigt für mich**.

A chip tap or a send of the text runs the existing confirmation (worker, task, question, quoted
answer). Only a confirmed tap posts `ticket.answer`, with the same fields and the same key reuse as
today. A receipt replaces the controls. A new question clears an unsent draft, and the card never
resolves on a timer. A `session-needs-input` row (a terminal dialog) shows its question read-only,
with the existing "answer at the terminal" reason.

In the conversation of a session whose question read is answerable, the same card is pinned above
the composer, in place of the current question line. The question line stays for a terminal dialog
question. The pinned card and the Wartet card share one draft per session, so text typed in one
appears in the other. The worker-answer request test pins the request bytes before and after the
change.

### 3. The review card

A `ticket-review` row of Wartet shows, without "Details":

- the ticket's title;
- for each Bead, its PR number, state and CI, and its test-stage proof as "Tests: n of m proven";
- **Prüfen**, a link to the ticket's Änderungen;
- **Annehmen**, the existing `ticket.accept` with the ticket page's confirmation and body `{}`;
- **Zurückgeben…**, which opens the reject note field (the `noteFacts` limits and counter). The
  reject button stays disabled until the note is ready. It then posts `ticket.reject` with `{note}`,
  the page's confirmation and a key that is reused for the same note.

The card shows no line counts: the ticket read has none, and a diff read per card is left to Stage 3's
ticket page.

The card offers no send-back. Sending a rejected result to a planner or to Leads starts agents, so it
stays on the ticket page behind its own confirmation. After a reject the card links there ("Weiter im
Ticket"). The card's request bodies come from the same builders the ticket page uses, and a test
checks that they match the action allow-list of `console/server/routes/actions.js`.

**Merge hint.** Under the actions the card reads "Zusammenführen: PR #n auf GitHub, oder den
Orchestrator fragen". "Orchestrator fragen" prefills the orchestrator's composer with "Bitte PR #n
(Ticket <id>) zusammenführen, wenn alles grün ist." and opens `#/chat`. The owner sends it or not.

### 4. The "+" sheet

A "+" button sits in the shell header (every width) and in the chat header (where the phone hides
the shell header). Both open one sheet (`quick-capture.js`): a text field with the existing
dictation control where it is offered, and four outcomes. Only **Weiter** acts.

| Outcome | What Weiter does |
|---|---|
| Idee merken | `POST /api/v1/planner/drafts` with the first line as title (at most 120 characters) and a request id that stays the same while the text is unchanged. The full text is kept unsent in the draft's composer store, as "Mit Planer ausarbeiten" does today. A toast links the draft. If the text is longer than its first line, the sheet says that the rest waits in the draft on this device |
| Ticket anlegen | `ticket.create` inline, with the type and priority chips (defaults task and 2), title from the first line and the whole text as description. `formFacts` checks the limits. The idempotency key stays the same while the fields are unchanged, so a double tap or a retry creates one ticket. A toast links the new ticket |
| Mit Planer ausarbeiten | The existing new-idea path: a draft, then `#/planner/<id>` with the text unsent in its composer |
| Nur fragen › Orchestrator | Prefills the orchestrator's composer with "Nur recherchieren, nichts ändern: <text>" and opens `#/chat`. Nothing is sent |
| Nur fragen › Planer (privat) | A private draft with the Pi client, the default client; the composer is prefilled with the same research line. Nothing is sent |

The planner outcomes need an enrolled owner device. On a device that is not enrolled, they are
disabled with a link to Mehr › Geräte, and Ticket anlegen stays available. `#/planner/new?q=` keeps
opening the existing form. The sheet adds no route, and the Board's "Neues Ticket" and the Ideen
form stay as they are. Stage 3 merges them.

### 5. A prefill never sends

`chat-prefill.js` is a one-shot hand-off in sessionStorage under one key: `{text, at}`, at most 2000
characters. It is cleaned with `cleanPrefill` (the existing `new-idea.js` rule: line breaks kept,
control and format characters removed). The orchestrator conversation's composer takes it once when
it mounts and removes it. It sets only the textarea's `value`, never markup, and is dropped after
two minutes.

Taking a prefill does not post, does not mark the draft for retry and does not change the send rules
of `chat-reply.js`. The draft still lives in page memory once taken. If the composer already holds
text, the prefill is not applied, and a quiet line offers "Vorschlag einfügen". A planner draft's
prefill uses the existing `composerKeeper`.

### 6. A notification tap lands on the newest card

The push and the summary stay as they are: an empty payload and counts only. A tap on a waiting
notification opens `#/cockpit?card=newest`. The router accepts the one value `newest`. Wartet then
opens and scrolls to its newest visible card, by its `since` time, and marks it with
`aria-current`. A reply notification keeps opening `#/chat`. A tap focuses an open Console window and
navigates it, as today.

For a cold start, before `openWindow`, the service worker stores `{target, at}` in a cache named
`nogging-pending` under one fixed key. At boot, `pending-target.js` takes it once and deletes it. It
routes there, replacing the address, only when:

- the target is exactly `#/cockpit?card=newest` or `#/chat`;
- the entry is less than two minutes old;
- the page was opened at `#/` or with no hash.

Any other value is dropped. The worker's `activate` keeps deleting only its own `nogging-shell-`
caches. Nothing under `/api/` and no answer is ever cached.

## Tasks, sizes and dependencies

| Task | Slices | Size | Files it shares with another task |
|---|---|---|---|
| TASK-CST-001 Pi search and question cards | 7 (client), 8 | ~550 | `views/cockpit.js`, `views/chat.js`, `app.js` |
| TASK-CST-002 Review card and chat prefill | 9 | ~350, below range on purpose | `views/cockpit.js`, `views/chat.js`, `chat-reply.js` |
| TASK-CST-003 "+" sheet | 10 | ~450 | `views/chat.js`, `shell.js` |
| TASK-CST-004 Notification landing | 11 | ~200, below range on purpose | `views/cockpit.js`, `app.js`, `router.js`, `sw.js` |

Explicit Beads dependencies:

- TASK-CST-001 depends on TASK-CFS-003 (SPEC-r8l1n). PR #1084 touches `router.js`, `messages.js` and
  `index.html`, and this task touches `messages.js` and the Wartet page.
- TASK-CST-002 depends on TASK-CST-001, through `views/cockpit.js` and `views/chat.js`.
- TASK-CST-003 depends on TASK-CST-002 (`views/chat.js`, and the prefill module it uses) and on
  TASK-CFS-003 (`shell.js` and `more.js` in PR #1084).
- TASK-CST-004 depends on TASK-CST-001 (`app.js`), on TASK-CST-002 (`views/cockpit.js`) and on
  TASK-CFS-003 (`router.js`).

TASK-CST-003 and TASK-CST-004 share no code file, so they run in parallel once their dependencies
are done. Both append keys to `messages.js` and paragraphs to `docs/console.md`. Those are additive
blocks; whichever task merges second rebases.

SPEC-r8l1n is already closed while PR #1084 is still open, so Beads treats that dependency as
satisfied. The orchestrator must not launch TASK-CST-001 or TASK-CST-003 before PR #1084 is merged
to `develop`.

Each task keeps a routing test that `#/` and `#/chat` open the orchestrator conversation with its
composer, and that every old address resolves. TASK-CST-002 and TASK-CST-004 stay below the range:

- TASK-CST-002 is the one task that posts accept and reject from a new place, so its allow-list and
  body check is reviewed alone.
- TASK-CST-004 changes the service worker and boot routing, so its target allow-list is reviewed
  alone.

## Archive order

This change ADDs requirements only. Two of them build on requirements of unarchived changes:

- The Wartet cards build on "Chat is the start page and Wartet auf dich is the attention page"
  (`console-chat-first-stage-1`). The Pi search cards are rows of the list, so that requirement's
  order and its count rule still hold.
- The notification landing builds on "A notification carries no content and never acts"
  (`console-agentic-ux`). The tap still opens the waiting list, and the push still carries no
  content.

It should archive after `console-chat-first-stage-1` and `console-agentic-ux`.

## Follow-up outline: Stage 3 (not planned here)

Stage 3, "Arbeit im Blick, Gespräche überall" (concept slices 12 to 20), becomes its own planned
change. It gets no tasks here.

- A pure stage derivation (Idee, Geplant, Läuft, Prüfen, Fertig) and four agent state words.
- Arbeit › Aufgaben as one stage list. It absorbs Ideen and the Wartet sections In development, Next
  and Results, and the Board's "Neues Ticket" and the Ideen form give way to the "+" sheet.
- Arbeit › Agenten.
- An agent strip above the composer.
- A title switcher grouped by role, with a named send target and an explicit "ask the orchestrator
  instead".
- A segmented ticket page. Its Änderungen may add line counts to the review card.
- The "Mit dem Agenten sprechen" link. First check whether `api sessions` already returns each
  session's bead.
- The chat-first planner draft.
- Desktop widening, with Wartet in the right panel.

Stage 3 adds no start, wake, loop or dispatch control either.
