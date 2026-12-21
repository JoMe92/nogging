# Tasks

Highest impact first: sections 1 to 4 are the new chat, section 5 the chat list, sections 6 to 12 the
smaller simplifications elsewhere. Every task also updates the matching part of `docs/console.md`.

## 1. A new chat has a default target

- [x] TASK-SNC-001 [standard] [~90 loc: PO-sized slice below the range] The default target of a new chat is the host's first ready planning runtime.
  The default target of a new chat is the first entry of the host's planning routing whose runtime is ready, at tier standard, or at the entry's first listed tier when standard is not allowed; with no ready routed entry there is no default and the sheet says that no runtime is released for planning. The agent and tier vocabulary, both reads and the routing check stay as they are.
  Tests: small (routing order decides over a fixed order; standard not listed gives the first listed tier; an entry without tiers allows standard; none ready; routing absent or invalid; red-first for each).
  Check: `console/test/quick-capture.test.js`.

## 2. Type, tap Senden once

- [x] TASK-SNC-002 [standard] [security] [~230 loc: PO-sized slice below the range] The "+" opens one "Neuer Chat" sheet: type, tap Senden once, no choice and no confirmation dialog.
  The "+" opens one "Neuer Chat" sheet: the text field focused, dictation where offered, one chip naming the default ("Claude · Standard") that expands in place to agent and tier chips, one Senden, no outcome row, no Weiter and no hint step. One tap on Senden posts one `session.start` with the default or chosen agent and tier, the text, `confirmed: true`, the form token and the one idempotency key of unchanged agent, tier and text, and shows no browser confirmation; a refusal shows its German sentence by code and keeps the text; on a device that is not enrolled Senden is disabled with the link to Geräte; nothing posts before Senden. The sheet still waits for the start and then opens the conversation (made optimistic in section 3).
  Tests: small (red-first: one tap makes one post with `confirmed: true` and no confirm call; a double tap one key; typing and opening the chip post nothing; each refusal code gives its sentence and keeps the text; not enrolled; no default); medium (the `session.start` route through the Console server with a stub `nogg`: refused without `confirmed`, unlisted agent, cap and repeated key as before).
  Check: `console/test/quick-capture.test.js`, `console/test/session-control.test.js`, `console/test/action-body.test.js`.
- [x] TASK-SNC-003 [standard] [~140 loc: PO-sized slice below the range] The sheet offers no draft outcomes; a ticket is one quiet link to the Board form.
  The sheet no longer offers Idee merken, Mit Planer ausarbeiten, Nur fragen or inline ticket fields and makes no draft; "Ticket anlegen" becomes one quiet link, "Stattdessen als Ticket", that hands the text to the Board's New ticket form through the existing hand-over and posts nothing; the Planer page's create button is renamed so it does not read "Neuer Chat".
  Tests: small (the link opens the Board form with title and description filled and no request; the sheet posts nothing but `session.start`; the Planer page keeps its list and its own create button under the new name).
  Check: `console/test/quick-capture.test.js`, `console/test/ticket-create.test.js`, `console/test/moved-views.test.js`.

## 3. The chat appears at once

- [x] TASK-SNC-004 [standard] [security] [~190 loc: PO-sized slice below the range] A start is a pending object that outlives the sheet and resumes with the same key.
  A start is a pending object that outlives the sheet: at most three per tab with agent, tier, text and idempotency key in the tab's session storage only, running the one `session.start` request, reporting starting, started (session name) or failed (refusal code); a reload or a second Senden resumes with the same key and starts no second session; it is dropped when its session is listed, when discarded or after 30 minutes; its text is never written to local storage, a log or the audit; success records the session as started here with a title of at most 60 characters from the text's first line (the unread rule keeps working).
  Tests: small (red-first: same key after reload; fourth start refused locally; 30-minute drop; no write to local storage; success records name and title; refusal keeps text); medium (two tabs' stores stay apart in a fake storage pair).
  Check: `console/test/chat-starts.test.js` (new), `console/test/quick-capture.test.js`, `console/test/chat.test.js`.
- [ ] TASK-SNC-005 [standard] [~150 loc: PO-sized slice below the range] A new chat is the first entry of the conversation list at once.
  Senden closes the sheet at once and a pending start is the first entry of the conversation list and of the chat landing's list, named by the first line of its text and marked "wird gestartet" (or "nicht gestartet" after a refusal); when the real session is listed it replaces the entry, matched by the session name the start returned.
  Tests: small (entry first at once; replaced when listed; refusal mark; an entry for a start of another tab is not shown).
  Check: `console/test/chat.test.js`, `console/test/chat-landing.test.js`.
- [ ] TASK-SNC-006 [standard] [security] [~260 loc: PO-sized slice below the range] The starting conversation shows the owner's bubble at once and becomes the real chat.
  The starting conversation has an address of its own and the ordinary chat layout: the owner's text as a sent bubble "Wird gesendet", the status "Der Chat wird gestartet", an inactive composer; when the start returns a session the address is replaced by the real conversation (Back skips the starting view) and the bubble settles on the real first row, which stays the owner's; a first message that was not delivered is said, keeps the text and sends nothing again; a refusal shows the German sentence by code, puts the text back in a field with Senden (same key until the text changes) and a Verwerfen button; a reload shows the same view.
  Tests: small (red-first: bubble before the start returns; replacement of the address and Back; one settled bubble, no duplicate; each refusal code; first message failed sends nothing; reload resumes); medium (a stub `nogg` start that takes seconds, then returns, through the Console server).
  Check: `console/test/chat.test.js`, `console/test/chat-pending.test.js`, `console/test/chat-send.test.js`.

## 4. The chat list is one list

- [ ] TASK-SNC-007 [standard] [~160 loc: PO-sized slice below the range] The conversation list is one flat list with titles.
  The conversation switcher shows a "Neuer Chat" row that opens the sheet, then one list of conversations that have not ended (a pending start first, then the orchestrator, then the others by newest start) with a title, role and agent and the unread mark, then one collapsed "Beendet (n)" line that expands in place, then the owner's private drafts on an enrolled device; no role headings; the title is the first line (at most 60 characters) of a session started in this tab, else the Bead, planning id or name; the 15-second read rule and the failed-read notice stay.
  Tests: small (several roles without headings; order; collapsed ended group expands; title from the text, from the Bead, from the name; unread mark; drafts below; failed read keeps the notice).
  Check: `console/test/chat.test.js`, `console/test/chat-landing.test.js`.

## 5. Answering a worker is one tap

- [x] TASK-SNC-008 [standard] [security] [~110 loc: PO-sized slice below the range] Answering a worker question on Wartet is one tap or one send.
  On the Wartet question card an option is a button labelled with the exact text it sends and one tap sends it; the free-text field is shown without a reveal step and sends with one Senden; no native confirmation is asked; the request still carries the observation and instance and one idempotency key per answer, and a stale answer is refused and said as before; the superseded confirmation scenarios of an open change are reconciled and a discovery is recorded.
  Tests: small (red-first: one tap makes one post with the exact option text and no confirm call; free text; stale answer refused; double tap one key).
  Check: `console/test/worker-answer.test.js`, `console/test/cockpit.test.js`.

## 6. A Wartet row defers with one control

- [x] TASK-SNC-009 [routine] [~100 loc: PO-sized slice below the range] A Wartet row defers with one control.
  A Wartet row offers one "Später" that defers for one day and "Erledigt für mich"; the row title opens the details; the duration select and the separate Details control are gone; a dismissed row still returns when its source revision changes.
  Tests: small (Später defers one day with no choice; title opens details; dismissed row returns on a new revision).
  Check: `console/test/cockpit.test.js`, `console/test/workspace-inbox.test.js`, `console/test/workspace-inbox-view.test.js`.

## 7. Giving a review back, dropping a card and rejecting a ticket

- [x] TASK-SNC-010 [standard] [security] [~110 loc: PO-sized slice below the range] Giving a review back takes one step after the note.
  On the review card "Zurückgeben" shows its required note inline with one button and no native confirmation follows; accepting keeps its one confirmation that says it signs nothing.
  Tests: small (red-first: note then one `ticket.reject` post, no confirm call; empty note disables; accept still asks its confirmation and posts `ticket.accept` only after it).
  Check: `console/test/ticket-review.test.js`, `console/test/workspace-review.test.js`.
- [x] TASK-SNC-011 [standard] [security] [~90 loc: PO-sized slice below the range] Dropping a Board card is one inline step.
  Drop on a Board card is one inline step, a required reason field and one button, replacing the prompt and the confirmation; the reason is still written with the move to closed.
  Tests: small (red-first: reason then one `ticket.move` to closed, no prompt or confirm call; empty reason disables and posts nothing).
  Check: `console/test/ticket-board.test.js`, `console/test/ds-board-ticket.test.js`.
- [x] TASK-SNC-012 [routine] [~90 loc: PO-sized slice below the range] Rejecting a ticket asks no destination.
  The ticket's reject form holds the note and one button with no destination choice; after the reject the page offers "Zurück an den Planer" and "Zurück an die Leads", each keeping its own confirmation.
  Tests: small (reject posts first and alone; the two send-backs appear and still ask; the old radio is gone).
  Check: `console/test/ticket-rework.test.js`, `console/test/ds-board-ticket.test.js`.

## 8. Mehr and the live pages

- [x] TASK-SNC-013 [routine] [~90 loc: PO-sized slice below the range] Mehr is one flat list.
  Mehr is one flat list with no title over a group of one link, the five-step guide behind a "Hilfe" row (still shown in the empty states), and the theme switch as a visible row; every destination Mehr links today stays linked.
  Tests: small (every earlier href present; guide closed by default and opened by Hilfe; theme row visible and switches).
  Check: `console/test/moved-views.test.js`, `console/test/shell.test.js`.
- [x] TASK-SNC-014 [routine] [~70 loc: PO-sized slice below the range] A live page has no manual Refresh.
  Agenten, Sitzung and Einstellungen show no manual Refresh beside a live or polled read; a failed read keeps "Erneut versuchen"; Pause on the session page stays.
  Tests: small (no Refresh control on the three pages; failed read offers retry and retries; Pause unchanged).
  Check: `console/test/session.test.js`, `console/test/settings-request.test.js`, `console/test/moved-views.test.js`.

## Dependencies

- TASK-SNC-002 follows TASK-SNC-001 (shares `console/web/quick-capture.js` and `console/test/quick-capture.test.js`).
- TASK-SNC-003 follows TASK-SNC-002 (same files).
- TASK-SNC-004 follows TASK-SNC-003 (hooks into the sheet's start and its test file).
- TASK-SNC-005 follows TASK-SNC-004 (reads the pending-start store; shares `console/test/chat.test.js`).
- TASK-SNC-006 follows TASK-SNC-005 (shares `console/web/views/chat.js` and `console/test/chat.test.js`).
- TASK-SNC-007 follows TASK-SNC-006 (shares `console/web/chat-switcher.js`, `console/web/views/chat.js` and `console/test/chat.test.js`).
- TASK-SNC-009 follows TASK-SNC-008 (both change the Wartet view and `console/test/cockpit.test.js`).
- TASK-SNC-010 follows TASK-SNC-009 (shares the Wartet view and `console/test/workspace-review.test.js` with the review card).
- TASK-SNC-012 follows TASK-SNC-011 (shares `console/test/ds-board-ticket.test.js`).
- TASK-SNC-014 follows TASK-SNC-013 (shares `console/test/moved-views.test.js`).
- Tasks 8, 11 and 13 do not depend on the new-chat chain and start in parallel with it; every task edits its own part of `docs/console.md`.
