# Console: simplify stage 2, the rest of the application

## Why

Product Owner (PO) statement of 2026-12-21: "Das System soll einfach sein, wenig Untermenüs ... Nicht nur
neue, sondern auch der bestehende soll einfach mal erweitert werden. Es soll alles vereinfacht werden, die
gesamte Anwendung." The goal is a Console that feels like the Claude or ChatGPT phone app.
`console-simple-new-chat` (v3.62.0) did the new chat, the chat list, one-step answers, reviews and drops,
a flat Mehr and no Refresh on three pages. This change walks what is left and removes the next steps.

## What was found

Read on `develop` (19fec23f, release 3.62.0) in `console/web` and `console/server`: Board, ticket page,
Wartet and its review card, Roadmap, Mehr, Einstellungen, Agenten, Sitzung, Geräte (enrolment), login and
error states, notifications, the update banner, the chat (conversation, landing, voice, desk), the planner
drafts and the shell. Taps counted from the home screen (Chat); a "step" is a native dialog, a forced
choice, a nested menu or a duplicate path.

| Task today | Taps now | Step that goes | Taps after |
| --- | --- | --- | --- |
| Reject a result on the ticket page, then send it back to Leads | 6 (two native dialogs) | the dialog before the reject (the send-back keeps its own) | 5 |
| Read what a result changed (ticket in review) | 4 | the tab inside the ticket page | 3 |
| Read a plan from the Roadmap | 4 | the details disclosure | 3 |
| Return a result from Wartet with a note | 3 | the reveal of the note field | 2 |
| Decline a Pi search request | 2 (native dialog) | the dialog | 1 |
| Move a Board card | 3 | the ⋯ menu for the two usual moves | 2 |
| Change a model in Einstellungen | 6 (native dialog) | the dialog, unless a Lead starts | 5 |
| Steer a Lead from its Sitzung page | 5 plus typing (native dialog), duplicates the chat | the second path; one link to the chat, whose Senden is the one tap | 4, then the chat's Senden |
| Turn notifications on | 4 | the select with three options | 3 |
| Reach any page after the login expired | dead end | an error that gives no way out | 1 |

Further steps found, all removed by the tasks: an "Im Rückstand behalten" button that writes nothing; an
"Aktualisieren" button as the primary action of the ticket page; "Jetzt aktualisieren" beside a feed that
polls; a second "Neuer Entwurf" creator beside the idea form; an enrolment page with no way back; a
dictation that is thrown away without a word when Senden is tapped; a chat landing with an empty state and
no button, and Back that loops; a second error card on a failed chat read; two "+" and two ← on a wide
screen; Enter-less sending on a desktop; "Ältere Nachrichten laden" beside automatic loading; a reload
button for a new build when nothing can be lost; and German pages that show English: the outcome line
after accept, release and move ("Fertig: accepted the result of …"), the Einstellungen checkbox, session
and agent fallbacks, the model state in the planner chat, dialog jargon ("Grund accepted", "--full-access").

What is already right and stays: one tap on Senden in an existing chat, one-step new chat, human
acceptance of a result with its one confirmation, the release with its plan-commit pin and cost line,
"Zurück an den Planer / die Leads" (they start paid agents), stopping a session, the orchestrator model
switch, revoking a device, deleting a draft, the cloud-dictation consent. Every server check (CSRF, Origin,
owner cookie, `confirmed: true`, idempotency, grant, readiness, routing) stays untouched.

## What changes

Seventeen tasks, each one testable capability, highest impact first, grouped by the files they share so
they can be serialized.

- **Ticket page (1 to 5):** reject without a native dialog; one action in the release section; changes and
  plan one tap from where the result is seen; a page that keeps itself current; plain German outcome lines.
- **Wartet (6):** one way into a row, the note inline, a Pi decline in one tap.
- **Board (7):** German type names, the two usual moves inline, all rows of a stage.
- **Chat (8 to 10):** a landing with a way out, a wide screen without duplicate controls, a dictation that
  never loses words.
- **Planner drafts (11), Sitzung (12), Einstellungen (13):** one creator, one path to steer, one dialog
  only when it costs something.
- **Errors, live pages, enrolment, updates (14 to 17):** a way out of every expired login, no manual refresh
  beside a polled feed, Geräte with a way back and one wording, notifications in one tap, a build that loads
  itself when nothing can be lost.

Nothing adds a route, a grant, a launch path, dispatch, a loop or session wake. No task adds an agent
runtime, a Researcher role, text to speech or a local recogniser.

## Feature freeze

Roadmap Phase 0 (2026-11-16) freezes dispatch, loops, session wake and Antigravity: bug fixes only. **The
Automation and Queue pages are not changed** (they hold native confirms on Pause, Withdraw and "Roadmap-
Version übernehmen"; see Seen, not planned). The Agenten page's loop group is untouched. Task 12 only
points the Sitzung page at the existing chat; it adds no steering behaviour.

## Seen, not planned (each needs a PO decision or a larger design; see design.md)

- Confirmations before an action that starts paid agents (hand a ticket or a draft to the planner,
  release): replace the native dialog with an inline summary and one button, or keep it.
- "Stattdessen als Ticket" creating the ticket at once, with a link, instead of opening the Board form.
- Retiring the private planner drafts (`#/planner`) as a second chat product.
- One scrolling ticket page instead of four tabs; one Board layout instead of two built and hidden by CSS.
- Navigation: the bottom bar up to 1023 px instead of a drawer on tablets; the Wartet count inside a chat.
- An install button on Android; the Automation and Queue confirms; dead code left from the Wartet merge.
