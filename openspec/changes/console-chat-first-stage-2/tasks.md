# Tasks

## 1. Pi search and question cards

- [ ] TASK-CST-001 [standard] [security] [~550 loc] Pi search requests and blocked Leads' questions become answerable cards on Wartet and pinned in the asking conversation; the badge counts the search cards; requests stay byte for byte.
  Scope: design Decisions 1 and 2 (concept slices 7 client part and 8). Wait for PR #1084 (TASK-CFS-003) on develop before starting.
  Pi search: one shared read of the waiting requests feeds a card per request at the top of the Wartet list and its count. The same card is pinned in the requesting Pi planner's conversation. Freigeben posts the displayed session and query; Ablehnen… confirms, then posts an empty body, to the owner-gated path merged by TASK-CFS-004.
  Question card: a new card module replaces the worker-answer form. The answer model, confirmation, fields and key reuse stay. The card stands open on a blocked Lead's row and is pinned above that Lead's composer, with one shared draft. A terminal-dialog question keeps its line.
  No server change, no new route, and nothing resolves on a timer.
  Docs: `docs/console.md` (Wartet auf dich, chat view).
  Tests: "a waiting search shows as the first card and counts in the badge" (small); "Freigeben posts exactly the displayed session and query, and Ablehnen posts {} only after its confirmation" (small); "an owner_required refusal is shown and the request stays undecided" (small); "the answer request (fields, confirmation lines, idempotency key reuse) equals the former form's for an option and for free text" (small); "no post without a chosen option or non-empty text, and none on a timer" (small); "a pinned card and its Wartet card share one unsent draft" (small); "an answerable Lead's conversation pins the card above the composer, and a terminal dialog keeps its line" (small); "`#/` and `#/chat` still open the orchestrator conversation with its composer" (small).
  Check: console/test/pi-search.test.js, console/test/worker-answer.test.js, console/test/cockpit.test.js, console/test/chat.test.js, console/test/routing.test.js, console/test/messages.test.js, console/test/touch-targets.test.js, scripts/package-manifest.test.sh (add the question-card module to its Console module list)

## 2. Review card and chat prefill

- [ ] TASK-CST-002 [standard] [security] [~350 loc: below the range on purpose; accept and reject posted from a new place, kept apart so the allow-list and body check is reviewed alone] A result in review is judged on its Wartet card, and a merge hint only prefills the orchestrator's composer.
  Scope: design Decisions 3 and 5 (concept slice 9).
  Review card: a new card module on a review-stage Wartet row shows each Bead's PR, CI and test proof (no line counts), with Prüfen (the ticket's changes), Annehmen and Zurückgeben…. Accept and reject reuse the ticket page's confirmation and body builders. Reject posts the note only, stays disabled until the note rules pass, reuses its key for the same note, and offers no send-back. After a reject, the card links the ticket.
  Merge hint: "Zusammenführen: PR #n auf GitHub, oder den Orchestrator fragen". "Orchestrator fragen" uses a new one-shot prefill module that the orchestrator composer takes once as the field's value. The prefill is cleaned, at most 2000 characters, dropped after two minutes, and never replaces typed text, which gets a "Vorschlag einfügen" tap instead. The chat send rules stay unchanged.
  Docs: `docs/console.md` (Wartet auf dich, chat view), `docs/security-model.md` (prefill never sends).
  Tests: "reject is disabled without a valid note and posts only {note} once confirmed" (small); "every card action is ticket.accept or ticket.reject and its body equals the ticket page's for the same input" (small); "a retried reject of the same note reuses its key" (small); "the card offers no send-back, release or merge control" (small); "Orchestrator fragen prefills the composer as text and posts nothing" (small); "a prefill with markup stays text, a stale one is dropped, typed text is kept" (small); "`#/` and `#/chat` still open the orchestrator conversation with its composer" (small).
  Check: console/test/workspace-review.test.js, console/test/ticket-review.test.js, console/test/web-actions.test.js, console/test/cockpit.test.js, console/test/chat.test.js, console/test/messages.test.js, scripts/package-manifest.test.sh (add the review-card and chat-prefill modules to its Console module list)

## 3. The "+" sheet

- [ ] TASK-CST-003 [complex] [security] [~450 loc] A "+" in the shell header and the chat header opens one sheet: Idee merken, Ticket anlegen inline, Mit Planer ausarbeiten and Nur fragen; only Weiter acts, through existing writes, and a prefill never sends.
  Scope: design Decision 4 (concept slice 10). Wait for PR #1084 (TASK-CFS-003) on develop before starting.
  A new quick-capture module renders the sheet: a text field with the existing dictation where offered, then the outcomes.
  Idee merken makes a private draft titled with the first line; the full text waits in the draft's composer store, and the sheet says so when it is longer.
  Ticket anlegen posts `ticket.create` with optional type and priority chips, the existing form limits and one idempotency key while the fields are unchanged.
  Mit Planer ausarbeiten is the existing new-idea path.
  Nur fragen › Orchestrator prefills the orchestrator composer with the research line, through the prefill of TASK-CST-002. Nur fragen › Planer makes a private Pi draft with the same line unsent.
  The planner outcomes are disabled with a link to Geräte on a device that is not enrolled. `#/planner/new`, the Board form and the Ideen form stay as they are.
  Docs: `docs/console.md` (header, "+" sheet), `docs/security-model.md` (prefill never sends).
  Tests: "a double tap on Ticket anlegen posts ticket.create twice with one idempotency key" (small); "Nur fragen › Orchestrator sets the composer value and makes no chat-send request" (small); "Idee merken and Nur fragen › Planer create one draft per unchanged text and send no turn" (small); "planner outcomes are disabled with a Geräte link on a device that is not enrolled" (small); "the chat header and the shell header both open the sheet, 44 px targets, no horizontal scroll at 320 px" (medium); "the sheet offers no start, wake, loop or dispatch control" (small); "`#/` and `#/chat` still open the orchestrator conversation with its composer" (small).
  Check: console/test/ticket-create.test.js, console/test/planner-owner.test.js, console/test/shell.test.js, console/test/chat.test.js, console/test/touch-targets.test.js, console/test/messages.test.js, console/test/routing.test.js, scripts/package-manifest.test.sh (add the quick-capture module to its Console module list)

## 4. Notification landing

- [ ] TASK-CST-004 [standard] [security] [~200 loc: below the range on purpose; the service worker and boot routing change, kept apart so the pending-target allow-list is reviewed alone] A waiting notification's tap opens Wartet with the newest card open, also after a cold start through an allow-listed pending target.
  Scope: design Decision 6 (concept slice 11).
  The worker opens `#/cockpit?card=newest` for a waiting push and `#/chat` for a reply push. It focuses and navigates an open window as today. Before opening a new window it stores the target and time in its own pending cache.
  At boot a new pending-target module takes that entry once and deletes it. It routes there, replacing the address, only for the two allowed targets, within two minutes, from the start address. The router accepts `card=newest` only, and Wartet opens and scrolls to its newest visible card.
  The push payload and the counts-only summary are unchanged, and no API answer is cached.
  Docs: `docs/console.md` (notifications), `docs/security-model.md` (notification target).
  Tests: "a waiting push's tap targets Wartet with card=newest and a reply push's targets #/chat" (small); "an open window is focused and navigated" (small); "a fresh allowed pending target routes once and is deleted" (small); "a foreign, stale or second pending target is dropped and the start page opens" (small); "card=newest opens and scrolls to the newest visible card; other card values are ignored" (small); "the worker's activate still deletes only its own shell caches" (small); "every old address resolves, and `#/` and `#/chat` open the orchestrator conversation with its composer" (small).
  Check: console/test/notifications.test.js, console/test/routing.test.js, console/test/cockpit.test.js, console/test/web.test.js, console/test/build-refresh.test.js, scripts/package-manifest.test.sh (add the pending-target module to its Console module list)
