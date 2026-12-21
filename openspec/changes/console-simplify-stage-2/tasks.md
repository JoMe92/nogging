# Tasks

Highest impact first within each group. Groups share files, so each group is a chain; the groups run in
parallel unless a dependency says otherwise. Every task also updates the matching part of
`docs/console.md` and puts its German strings in the message table. No task changes a server rule.

## 1. The ticket page

- [x] TASK-CS2-001 [standard] [security] [~60 loc: PO-sized slice below the range] Rejecting a ticket on its page asks no native confirmation.
  On the ticket page "Ablehnen" holds the required note and one button and posts one `ticket.reject` with the note and the one idempotency key of an unchanged note, with no browser confirmation; "Zurück an den Planer" and "Zurück an die Leads" keep their own confirmation, accepting keeps its one confirmation, and a reject whose post fails keeps the note.
  Tests: small (red-first: note then one `ticket.reject` post and no confirm call; empty note disables and posts nothing; the same note again reuses the key; the two send-backs still ask and post nothing before the answer; accept still asks).
  Check: `console/test/ticket-rework.test.js`, `console/test/ticket-review.test.js`, `console/test/web-actions.test.js`.
- [x] TASK-CS2-002 [routine] [~50 loc: PO-sized slice below the range] The release section has one action.
  The release section of a ticket shows the release button, its plan-commit pin, scope and cost lines and no "Im Rückstand behalten" button, which only set a status line and wrote nothing.
  Tests: small (red-first: no keep control in the section; release still posts only after its confirmation with the pin; the status line of a withheld release is gone).
  Check: `console/test/ticket-release.test.js`, `console/test/ticket-view.test.js`.
- [x] TASK-CS2-003 [standard] [~100 loc: PO-sized slice below the range] A result's changes and a plan are one tap from where they are seen.
  A ticket in review shows "Änderungen lesen" on its next-step card, which opens the changes of its first Bead with a pull request; a Roadmap row shows "Plan lesen" among its facts without opening Details; the Roadmap shows one control that reveals a change in the Graph ("Im Graph zeigen") and not the second Auswählen toggle; every address that worked before still opens.
  Tests: small (red-first: the card link has the changes address; no link when no Bead has a pull request; "Plan lesen" visible with Details closed; one graph control per row).
  Check: `console/test/ticket-view.test.js`, `console/test/roadmap-order.test.js`.
- [ ] TASK-CS2-004 [standard] [~150 loc: PO-sized slice below the range] The ticket page keeps itself current without repainting typed input.
  The ticket page re-reads its ticket on the Board's polling rhythm and shows no Aktualisieren button; while a note or a scope field has a value or the focus, or an action is running, it does not repaint, so a typed reject note and ticked scope survive; a failed read shows "Erneut versuchen"; polling stops when the page closes.
  Tests: small (red-first: a poll with new facts leaves a typed note and a ticked scope alone; a poll with nothing typed shows the new stage; no Aktualisieren control; failed read offers retry; no poll after close).
  Check: `console/test/ticket-view.test.js`, `console/test/view-polling.test.js`.
- [ ] TASK-CS2-005 [standard] [~140 loc: PO-sized slice below the range] Outcomes and dialogs on the ticket page and the Board are plain German.
  After accept, reject, send-back, release, plan, move and create the page shows its own German sentence chosen by the action and its state and never the server's English sentence; the accept and release confirmations name their facts in plain German without a raw reason code ("accepted"), "Beads ohne Lead" or the flag `--full-access`; hardcoded English on the ticket page ("(no title)", ", a Lead holds it") comes from the message table.
  Tests: small (red-first: each action's done, refused and failed state gives a German line and none of the server's text; the confirmations list the same facts as before in plain words; a missing English fallback key fails the message-table test).
  Check: `console/test/ticket-review.test.js`, `console/test/ticket-plan.test.js`, `console/test/ticket-board.test.js`, `console/test/messages.test.js`.

## 2. Wartet

- [ ] TASK-CS2-006 [standard] [security] [~110 loc: PO-sized slice below the range] A Wartet row has one way into its ticket, the note inline and a Pi decline in one tap.
  A Wartet row links its ticket once, from its title, and shows no other link to the same ticket; "Zurückgeben" shows its required note with one button at once; accepting keeps its confirmation; the Pi search card's Ablehnen posts its decline at once with no browser dialog and Freigeben is unchanged.
  Tests: small (red-first: one link per expanded row; note shown at once and an empty note disables; one `ticket.reject` post; Pi decline posts `{}` with no confirm call and Freigeben posts the displayed session and query; accept still asks).
  Check: `console/test/workspace-review.test.js`, `console/test/cockpit.test.js`, `console/test/pi-search.test.js`.

## 3. The Board

- [ ] TASK-CS2-007 [standard] [~120 loc: PO-sized slice below the range] The Board shows the usual moves on the card and names types in German.
  A Board card shows Nach oben and Zurückstellen (or Wieder öffnen) as buttons and keeps Höher, Tiefer, Priorität and Schließen behind ⋯; a stage lists all its rows with no "mehr (n)" fold; the new-ticket form names types in German and posts the same values; the English "change" label comes from the message table.
  Tests: small (red-first: the two moves visible and one tap makes one `ticket.move`; the rest behind ⋯; all rows listed; the type options are German with unchanged values; touch targets stay 44 px).
  Check: `console/test/ds-board-ticket.test.js`, `console/test/ticket-create.test.js`, `console/test/touch-targets.test.js`.

## 4. Chat

- [x] TASK-CS2-008 [standard] [~110 loc: PO-sized slice below the range] The chat landing and a failed read give a way out and Back leaves the chat.
  An empty chat landing offers "Neuer Chat", which opens the sheet, and its copy no longer says the Console starts no session; a failed list read offers "Erneut versuchen"; the landing replaces its address so Back from a conversation leaves the chat; a failed first read of a conversation shows one notice, with a way back to the list when the transcript does not exist.
  Tests: small (red-first: empty landing button opens the sheet; error retries; the address is replaced, not pushed; one notice on a failed read).
  Check: `console/test/chat-landing.test.js`, `console/test/chat.test.js`.
- [x] TASK-CS2-009 [standard] [~90 loc: PO-sized slice below the range] A wide chat has no duplicate controls and reads and sends like a phone.
  At 768 px and wider the chat header hides its "+" and back control (the shell has them) and the newest message is marked read once seen, so no "als gelesen markieren" tap is needed; Ctrl or Cmd plus Enter sends on a device with a hover pointer, with the same body and key as Senden, while Enter stays a new line; "Ältere Nachrichten laden" shows only after a failed automatic load.
  Tests: small (red-first: auto-read at a wide width; Ctrl+Enter makes one send and Enter none; no shortcut without a hover pointer; older-messages button only after failure; header controls hidden at 768 px).
  Check: `console/test/chat.test.js`, `console/test/touch-targets.test.js`.
- [x] TASK-CS2-010 [standard] [~70 loc: PO-sized slice below the range] A dictation is never lost.
  Tapping Senden while a recording runs stops it, recognises it and puts the words into the field without sending anything, and a recording stops itself at its length limit and is recognised; the cloud consent and its one-time nonce are unchanged.
  Tests: small (red-first: Senden during a recording yields the words in the field and no post; auto-stop at the limit recognises; consent unchanged; a refused recognition keeps the draft).
  Check: `console/test/chat-voice.test.js`, `console/test/chat.test.js`.

## 5. Planner drafts

- [x] TASK-CS2-011 [standard] [~110 loc: PO-sized slice below the range] The planner draft page has one creator and no manual reload.
  The Ideen page offers one control that creates a draft (the idea form), not also "Neuer Entwurf"; a draft's plan loads when its sheet opens and shows no "Plan neu laden"; the interview's language starts as the Console's language; the model state, effort and size words of the planner chat are German; retention keeps its explicit Save.
  Tests: small (red-first: one creator; plan read on open; interview default language; German words for each model state and effort; retention not saved before Save).
  Check: `console/test/planner-owner.test.js`, `console/test/planner-artifacts.test.js`, `console/test/planner-interview.test.js`, `console/test/planner-chat.test.js`.

## 6. Sessions and settings

- [x] TASK-CS2-012 [standard] [security] [~90 loc: PO-sized slice below the range] The Sitzung page points to the chat instead of a second steer path.
  For a session that has a conversation the Sitzung page offers "Im Chat antworten" in place of its steer field and its confirmation; a session without a conversation keeps the steer field and its confirmation; Stop keeps its confirmation; "Planer-Entwurf anlegen" asks no dialog and its German fallbacks ("Wird gelesen …") come from the message table; Pause is unchanged.
  Tests: small (red-first: a chat-eligible session has the link and no field and no steer post; a session without a chat keeps field and confirmation; Stop still asks; draft button posts with no confirm call).
  Check: `console/test/session-intervention.test.js`, `console/test/session.test.js`, `console/test/moved-views.test.js`.
- [x] TASK-CS2-013 [standard] [security] [~80 loc: PO-sized slice below the range] A settings request asks confirmation only when a Lead starts.
  An Einstellungen request posts one `ticket.settings` with no browser dialog unless "Lead jetzt starten" is ticked, in which case the confirmation naming the cost is asked first; the checkbox label and the "alle Stufen" and profile words are German; the diagnostics row no longer repeats the reload button of the update banner.
  Tests: small (red-first: no confirm call with the box unticked and one post; ticked asks first and posts nothing before the answer; German labels; no reload button in diagnostics).
  Check: `console/test/settings-request.test.js`, `console/test/web-actions.test.js`, `console/test/messages.test.js`.

## 7. Errors, live feeds, enrolment and updates

- [ ] TASK-CS2-014 [standard] [~140 loc: PO-sized slice below the range] An error state always offers the way out.
  A read refused for a missing or expired login shows "Zur Anmeldung" with the host command in a collapsed detail on Wartet, Verbrauch, Lieferung, Zustand, Einstellungen, Agenten, Sitzung and the pages that share the state block, and says nothing about a retry that will not happen; a German error never prints a `nogg` command outside that detail; any other failed read offers "Erneut versuchen"; hardcoded English fallbacks on Agenten and Wartet ("(unknown directory)", "none") come from the message table.
  Tests: small (red-first: a 401 on each page gives the login link and no retry promise; other failure retries; no command outside the detail; German fallbacks).
  Check: `console/test/components.test.js`, `console/test/cockpit.test.js`, `console/test/moved-views.test.js`, `console/test/messages.test.js`.
- [ ] TASK-CS2-015 [routine] [~50 loc: PO-sized slice below the range] Verbrauch has no manual refresh.
  The Verbrauch tab shows no "Jetzt aktualisieren" and no note about it beside its polled feed; a failed read keeps "Erneut versuchen".
  Tests: small (red-first: no refresh control; retry after a failed read).
  Check: `console/test/cockpit-usage.test.js`.
- [ ] TASK-CS2-016 [standard] [security] [~110 loc: PO-sized slice below the range] Enrolment has a way back and one wording, and notifications are one tap.
  After an enrolment or a pairing Geräte offers "Zurück" to the page the owner came from; enrolling is called "registrieren" everywhere and "Anmelden" means only the login, and the pairing hint names the page that has the button; with notifications off one "Benachrichtigungen einschalten" button subscribes to the owner's needs and the choice of topics shows only once on; on a device that is not enrolled the notifications row links Geräte; "Dieses Gerät" on Mehr is shown, not collapsed; the enrolment and pairing routes, codes and rate limits are untouched.
  Tests: small (red-first: back link after enrol and after pairing; one wording in the table; one subscribe request from the button; the unenrolled row links Geräte; Mehr shows the device rows with no disclosure).
  Check: `console/test/planner-owner.test.js`, `console/test/notifications.test.js`, `console/test/moved-views.test.js`, `console/test/messages.test.js`.
- [x] TASK-CS2-017 [standard] [~60 loc: PO-sized slice below the range] A new build loads itself when nothing can be lost.
  When a newer Console build is known, the tab is hidden and no draft, send or action is open, the page reloads by itself; otherwise the banner and its hold rule stay as they are.
  Tests: small (red-first: hidden and clean reloads once; a draft, a running send or a visible tab never reloads; the banner still works).
  Check: `console/test/build-refresh.test.js`.

## Dependencies

- TASK-CS2-002 follows TASK-CS2-001 (shares the ticket page, `console/test/ticket-view.test.js` and the ticket tests).
- TASK-CS2-003 follows TASK-CS2-002 (same ticket page and test file).
- TASK-CS2-004 follows TASK-CS2-003 (same ticket page and test file).
- TASK-CS2-005 follows TASK-CS2-004 (same ticket page, `console/web/ticket-review.js`, `console/test/ticket-review.test.js`).
- TASK-CS2-006 follows TASK-CS2-005 (the Wartet review card uses the ticket page's review wording and tests).
- TASK-CS2-007 follows TASK-CS2-005 (shares `console/test/ticket-board.test.js` and the outcome lines).
- TASK-CS2-009 follows TASK-CS2-008 (shares `console/web/views/chat.js` and `console/test/chat.test.js`).
- TASK-CS2-010 follows TASK-CS2-009 (shares the reply composer and `console/test/chat.test.js`).
- TASK-CS2-014 follows TASK-CS2-006, TASK-CS2-012 and TASK-CS2-013 (the state block edits the Wartet, Sitzung and Einstellungen views and `console/test/cockpit.test.js`).
- TASK-CS2-015 follows TASK-CS2-014 (same Verbrauch view and state block).
- TASK-CS2-016 follows TASK-CS2-011 and TASK-CS2-014 (shares `console/web/views/planner.js`, `console/test/planner-owner.test.js` and `console/test/moved-views.test.js`).
- Groups 4 (008), 5 (011), 6 (012, 013) and TASK-CS2-017 start in parallel with the ticket chain and each other; every task edits its own part of `docs/console.md`.
- The open `console-product-workspace` tasks TASK-NCW-024, 025 and 030 conflict with this change (recorded as a roadmap conflict).
