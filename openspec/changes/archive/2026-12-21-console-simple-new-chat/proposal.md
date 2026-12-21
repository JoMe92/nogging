# Console: a simple new chat, and fewer steps everywhere

## Why

Product Owner (PO) feedback of 2026-12-21, from the Console on a phone: starting a new chat is far
too complicated. Today the PO taps "+", reads a sheet of six outcomes with none preselected, picks
one, saves it as a draft, opens the draft, opens its menu, taps into the text, edits, taps Senden
and then Senden again; only then is the message sent. The PO wants what the Claude and ChatGPT apps
do: tap "+", type the first message, tap Senden once; the new chat appears at once in the chat list
and opens. The same day the PO widened the scope: existing chats and the whole Console must lose
needless steps, required choices and submenus too, highest impact first, new chat and existing chat
before the rest.

## What was found (every step and why it exists)

Read on `develop` (c0b3bba6) in `console/web`, `console/server` and the stage-6 specs; a second,
read-only audit covered every other page (candidate list below).

1. **The "+" sheet makes you choose before you type** (`quick-capture.js`). Six outcomes (Idee
   merken, Ticket anlegen, Mit Planer ausarbeiten, Nur fragen to Orchestrator or Planer, Neue Sitzung
   starten), none preselected; Weiter stays disabled until one is chosen
   (`console-mobile-experience`, "One + sheet captures new work"). It exists because the sheet was
   built as a capture inbox for every kind of new work, not as a chat.
2. **Neue Sitzung starten, the one outcome that is a chat, adds three more steps**: an agent chip
   (only the runtimes ready and listed by the host's planning routing), a tier chip, and a native
   browser confirmation naming both. The confirmation is the second "Senden". It exists because the
   launch starts a paid agent (stage-3 Decision 3). The server already refuses an unlisted or unready
   agent, a launch over the `console.max_chat_sessions` cap and a repeated idempotency key, and it
   requires `confirmed: true`.
3. **The draft path is the long one.** Idee merken and Mit Planer ausarbeiten create a private planner
   draft (`#/planner/<id>`), and the draft's own composer carries a client, model and effort menu that
   must be right before a send is possible. That is a second chat product (private Console planner
   chat), not the supervised session the PO means. Both are called "Neuer Chat".
4. **The new chat is not listed until the start returns.** `session.start` can take a minute
   (`launch`); the sheet waits, and the switcher lists the session only on its next read (15 s rule).
5. **The existing chat is already one tap to send** (the send tap is the confirmation, PO decision
   2026-12-16). What costs steps is the chat list: the title opens a sheet of five role groups
   (Orchestrator, Planer, Leads, Meine Planer-Chats, Beendet) whose rows read "Planer · Claude ·
   nogg-planning-console-1a2b3c4d".
6. **Elsewhere** (audit): a Wartet question answer, a review reject, a Board Drop and a Wartet row's
   Später each carry a native confirm, prompt or select that adds a step without adding safety; the
   ticket reject form forces a destination choice; Mehr repeats the tabs of the pages it links and shows
   the five-step guide always; Agenten, Session and Einstellungen carry Refresh buttons beside a live
   stream. What must stay (human acceptance, plan-commit pin on release, cost confirmations, CSRF,
   idempotency, `confirmed: true`) is listed in the design.

## What changes

Fourteen tasks, each one testable capability, highest impact first. Tasks 1 to 7 are the chain for
the new chat and the chat list; tasks 8 to 14 are independent, smaller simplifications elsewhere.

- **New chat (1 to 6).** "+" opens one "Neuer Chat" screen: the text field (focused), dictation, one
  small chip naming the default target that expands inline, one Senden. The default is the first
  runtime the planning routing lists that is ready, at tier standard. Senden posts the existing
  `session.start` once with `confirmed: true` and the existing idempotency key; no native dialog. The
  screen closes at once, the chat opens as a "starting" conversation with the owner's bubble, is listed
  first in the chat list, and becomes the real conversation when the start ends. A refusal keeps the text
  and says why. Drafts are not part of this flow.
- **Chat list (7).** One flat list, running chats newest first, a title instead of a session name,
  "Neuer Chat" on top, ended chats collapsed under one line.
- **Elsewhere (8 to 14).** Answering a worker question, rejecting in review, dropping a card, deferring a
  Wartet row, rejecting a ticket, the Mehr page and the Refresh buttons each lose one step or one choice.

Nothing adds a route, a grant, a launch path, dispatch, a loop or session wake. Every start still goes
through `session.start` and `nogg session launch --role planning`, appears in the session list and can
be stopped from its conversation.

## Feature freeze

Roadmap Phase 0 (2026-11-16) freezes dispatch, loops, session wake and Antigravity: bug fixes only. This
change reuses the existing launch path and touches none of those. **The Automation and Queue pages are
not changed** (audit candidate 14 is a dispatch surface); see Suggestions.

## Seen, not planned (suggestions for later; each needs a PO decision or a larger design)

- **Choose the first target in the same screen.** A fourth chip "Orchestrator" next to the agent chips
  would send the first message to the always-on orchestrator (existing chat-send path). Not planned: it
  needs a PO decision on whether "+" may ever talk to the orchestrator.
- **Keep a reply draft per conversation.** A draft is lost when switching conversation
  (`chat-reply.js`); today's rule keeps it in page memory only. Needs a decision on writing text to
  browser storage.
- **Retire the private planner drafts as a second chat product** (`#/planner`), or merge them into the
  chat list. Needs a PO decision.
- **One creation path for tickets** (the Board's form, `#/planner/new`, the sheet's ticket link).
- **Ticket page**: four tabs and about twelve disclosures hide options; keep the next-step card and one
  scrolling page. Large.
- **Board**: one layout instead of two built and hidden by CSS; filters out of the default view.
- **Release and hand-to-planner confirmations** are 17 and 5 lines; one summary line, scope preselected.
- **Settings**: four sub-tabs, three read-only; request form in a sheet.
- **Session page**: its steer and stop duplicate the chat; link to the chat instead.
- **Automation and Queue**: confirms on Pause and Withdraw, a nine-field policy form. Frozen surface.
- **Accepting a review** keeps its one confirmation (human acceptance). Undo is not possible.
