# Tasks

## 1. Work stages and Arbeit › Aufgaben

- [x] TASK-CFT-001 [standard] [~650 loc] Work is grouped by stage: a pure rule gives Idee, Geplant, Läuft, Prüfen and Fertig and four agent state words, and Arbeit › Aufgaben lists work by stage with "Braucht dich" pinned.
  Scope: design Decisions 1 and 2 (concept slices 12 and 13). Wait for PR #1091 (TASK-CST-003) on develop before starting.
  A new pure work-stage module holds the stage and state-word tables of Decision 1. `#/board` shows the stage list below 1024 px and the existing status columns from 1024 px.
  Rows waiting on the owner (the Wartet rows' Beads) are pinned under "Braucht dich" and not repeated below. The existing filters sit behind one Filter chip, and `#/board?status=` and `?kind=` set them.
  The card controls move unchanged under each row's ⋯. Drafts show as Idee only on an enrolled device, and the Idee group links `#/planner`.
  The Arbeit segment row becomes Aufgaben · Agenten; `#/planner` and drafts mark Aufgaben. Wartet drops In development, Next and Results; its list, cards, health row and count stay.
  No server change, no new control.
  Docs: `docs/console.md` (Arbeit, Wartet auf dich, route table).
  Tests: "every ticket stage, execution status, draft and unknown value maps to its stage" (small); "every session status and state maps to one of the four state words" (small); "the rows equal the pinned group plus the five stages, and a waiting ticket appears only pinned" (small); "`#/board?status=deferred` sets the status filter and the chip counts one" (small); "every ⋯ control sends the former method, path, body bytes and confirmation" (small); "the segment row has Aufgaben and Agenten, and `#/planner` marks Aufgaben" (small); "Wartet shows no In development, Next or Results section and its count equals the visible rows" (small); "no status columns and no horizontal scroll at 360 px, columns at 1024 px" (small); "every old address resolves, and `#/` and `#/chat` open the orchestrator conversation with its composer" (small).
  Check: console/test/work-stage.test.js, console/test/ticket-board.test.js, console/test/ds-board-ticket.test.js, console/test/ticket-create.test.js, console/test/cockpit.test.js, console/test/overview.test.js, console/test/routing.test.js, console/test/shell.test.js, console/test/messages.test.js, console/test/touch-targets.test.js, scripts/package-manifest.test.sh (add work-stage.js to its Console module list and to console/web/index.html)

## 2. Arbeit › Agenten and the agent strip

- [ ] TASK-CFT-002 [standard] [~500 loc] Arbeit › Agenten shows one row per session with role, title, state word, last event and age and no control; capabilities move to Einstellungen; an agent strip above every composer opens an agent sheet.
  Scope: design Decisions 3 and 4 (concept slices 14 and 15).
  Agenten: the rows of Decision 3, with links to the conversation and the session page. Refresh is the only button. `#/agents` and `#/overview` keep opening it.
  The capabilities section moves unchanged to the new Settings page `#/settings/capabilities` (Fähigkeiten).
  The strip moves from the conversation's ⋯ menu to directly above the composer. It shows the counts of working and waiting agents, or says none works, and is hidden while the keyboard is open.
  Its tap opens a new agent-sheet module that lists the running Planners and Leads with the same rows. Links only: no start, wake, stop or nudge.
  Docs: `docs/console.md` (Agenten, Einstellungen, chat view).
  Tests: "fixture sessions show arbeitet, braucht dich, Fehler and fertig" (small); "the Agenten page, the strip and the sheet hold no form and no posting button for any fixture" (small); "`#/settings/capabilities` shows the unchanged capabilities and marks Mehr" (small); "the strip reads its counts, says so when nothing runs and opens the sheet" (small); "the strip is hidden while the keyboard is open" (small); "a sheet row opens that agent's conversation and Details its session page" (small); "every old address resolves, and `#/` and `#/chat` open the orchestrator conversation with its composer" (small).
  Check: console/test/overview.test.js, console/test/session.test.js, console/test/loops.test.js, console/test/moved-views.test.js, console/test/chat.test.js, console/test/routing.test.js, console/test/messages.test.js, console/test/touch-targets.test.js, scripts/package-manifest.test.sh (add agent-sheet.js to its Console module list and to console/web/index.html)

## 3. The title switcher and the named send target

- [ ] TASK-CFT-003 [complex] [security] [~450 loc] The conversation title opens a switcher sheet grouped by role, the composer names its target, and a not-running target sends nothing and offers an explicit "Stattdessen den Orchestrator fragen" prefill.
  Scope: design Decision 5 (concept slice 16).
  The switcher sheet replaces the selector. Its groups are Orchestrator, Planer, Leads, Meine Planer-Chats (enrolled device only) and Beendet. Choosing changes only the route.
  Beside the send control the composer names role and title as text.
  When the session read shows the conversation's session ended or absent, the composer is inactive with the reason "Agent läuft nicht". Its one fallback button stores a reference through the existing prefill module and opens `#/chat`; nothing sends.
  The orchestrator's composer and a running target's send request stay byte for byte. The server's refusal stays.
  Docs: `docs/console.md` (chat view), `docs/security-model.md` (not-running fallback).
  Tests: "the sheet groups a fixture under its five groups and every former selector choice is present" (small); "choosing an entry changes only the route and posts nothing" (small); "the target label is always rendered as text, also with markup in a name" (small); "an ended target's composer is disabled and no chat-send request is made" (small); "the fallback sets the orchestrator composer's value and posts nothing until send" (small); "a running target's send request equals the former one byte for byte" (small); "`#/` and `#/chat` still open the orchestrator conversation with its composer" (small).
  Check: console/test/chat.test.js, console/test/routing.test.js, console/test/messages.test.js, console/test/touch-targets.test.js, console/test/hidden-chars.test.js

## 4. The segmented ticket page

- [x] TASK-CFT-004 [standard] [security] [~550 loc] The ticket page shows Überblick, Plan, Änderungen, Nachweise and Details ▸ with every action's request and confirmation unchanged, and links a running agent's conversation.
  Scope: design Decision 6 (concept slices 17 and 18).
  The header carries the title, the work-stage chip and the id. The segments are in-page tabs (no new route); Überblick is the default. Every former section sits in exactly one segment or in Details, as the table of Decision 6 says.
  The next step stays above the fold at 360 × 800. `nextSectionId()` selects the segment that holds it. `#/plan/<change>` and the changes reader keep their addresses and are linked.
  Hand to planner, release, accept, reject and both send-backs keep handler, confirmation and request bytes. The confirmations keep naming what they start.
  "Mit dem Agenten sprechen ›" shows only for a running Lead or Planner whose recorded Bead matches the ticket or a Bead of its plan, from the existing session read. No server change.
  Docs: `docs/console.md` (ticket page).
  Tests: "every former section id is in exactly one segment or Details" (small); "the next-step card is above the fold at 360 × 800" (small); "each ticket action posts the former method, path and body bytes with the same confirmation" (small); "the release confirmation names how many Leads start and wait" (small); "the agent link is shown for a running matching session and not for an ended or other one" (small); "the plan reader and changes reader addresses still open" (small).
  Check: console/test/ticket-view.test.js, console/test/ticket-plan.test.js, console/test/ticket-release.test.js, console/test/ticket-review.test.js, console/test/ticket-rework.test.js, console/test/ticket-results.test.js, console/test/diff-comments.test.js, console/test/workspace-review.test.js, console/test/web-actions.test.js, console/test/routing.test.js, console/test/messages.test.js

## 5. The chat-first planner draft

- [x] TASK-CFT-005 [standard] [~400 loc] A planner draft opens on its chat; Plan and Quellen open as sheets over it, the interview offers chips in the chat, and lifetime, export and retention sit under ⋯, with no control lost.
  Scope: design Decision 7 (concept slice 19).
  The three panes stay mounted. Plan and Quellen show as sheets opened from a row under the chat, so the chat's unsent text, a streaming answer and the plan's state survive.
  The interview's answers are chips in the chat pane. Rename stays visible. Archive, lifetime, export, deletion preview and retention move under the draft's ⋯. Übergeben stays in the Plan sheet with its preview and confirmation.
  The draft's requests are unchanged. The Pi draft of "+" › Nur fragen › Planer keeps working.
  Docs: `docs/console.md` (Planner draft).
  Tests: "a draft opens on the chat with Plan and Quellen closed" (small); "typing, opening Plan and closing it keeps the unsent text" (small); "every control of a fixture draft is found in the chat, a sheet or the ⋯ menu" (small); "the existing planner tests pass on the new mount" (small); "the sheets have 44 px targets and no horizontal scroll at 320 px" (small).
  Check: console/test/planner-owner.test.js, console/test/planner-artifacts.test.js, console/test/planner-chat.test.js, console/test/planner-interview.test.js, console/test/planner-context.test.js, console/test/planner-transfer.test.js, console/test/moved-views.test.js, console/test/messages.test.js, console/test/touch-targets.test.js

## 6. Desktop widening

- [ ] TASK-CFT-006 [standard] [~400 loc] From 1024 px the conversation gains a right panel of Wartet and agent rows as links, and the changes reader shows files beside the diff; from 1440 px the ticket shows Plan beside Überblick.
  Scope: design Decision 8 (concept slice 20).
  The panel reuses the existing reads and the agent rows of TASK-CFT-002, holds no action and is not drawn below 1024 px. Wartet rows link `#/cockpit` with the row open.
  Aufgaben's columns (TASK-CFT-001) stay. Motion of sheets and the strip is off under `prefers-reduced-motion`.
  Docs: `docs/console.md` (wide screens).
  Tests: "at 1024 and 1440 px the panel, the changes file list and the ticket side-by-side layout apply" (small); "at 360 px no panel is drawn and the composer stays at the bottom edge" (small); "the panel holds links only and posts nothing" (small); "reduced motion turns the new transitions off" (small); "the contract scan passes" (small); "`#/` and `#/chat` still open the orchestrator conversation with its composer" (small).
  Check: console/test/chat.test.js, console/test/touch-targets.test.js, console/test/contract.test.js, console/test/diff-comments.test.js, console/test/ticket-view.test.js, console/test/routing.test.js, console/test/tokens.test.js
