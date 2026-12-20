# Console chat first, stage 2: "Antworten, wo es fragt"

## Why

Stage 1 (`console-chat-first-stage-1`) cut the Console to four destinations. Its owner still hunts for
the places where agents wait on them:

- A Lead's question is answered in a form hidden in a collapsed "Details" of its waiting row. The
  conversation with that Lead only says "answer at the terminal".
- A result in review shows its evidence in the same collapsed detail. Accepting or rejecting it means
  opening the ticket page and scrolling to its review section.
- A Pi search approval is a separate panel above the waiting list. It is not counted in the Wartet
  badge.
- Work is created in six places, and none of them is reachable from Chat.
- A notification tap opens the waiting list at the top. After a cold start on iOS it may open the
  start page instead.

The approved concept "Chat first, work at a glance" (Product Owner, 2026-12-18) plans Stage 2 for
this: cards that are answered where they appear, one "+" sheet for new work, and notification taps
that land on the card.

## What changes

- **Pi search approvals become Wartet cards** (concept slice 7, client part).
  - Each waiting request is a card at the top of the Wartet list and counts in the Wartet badge.
  - The same card is pinned above the composer of the requesting Pi planner's conversation.
  - Approve and decline post to the owner-gated route that TASK-CFS-004 already merged, with the
    same bodies. Decline asks for one confirmation and sends no reason.
- **The question card replaces the worker-answer form** (slice 8).
  - A blocked Lead's question shows on its Wartet row without opening "Details": the question, its
    options as chips, "Antworten…" for free text, and the existing "Später".
  - The same card is pinned above the composer of that Lead's conversation.
  - The `ticket.answer` request, its confirmation and its idempotency key stay byte for byte as
    today. Nothing is answered without the owner's choice or text, and nothing resolves on a timer.
- **The review card** (slice 9).
  - A result in review shows on its Wartet row with Prüfen, Annehmen and Zurückgeben….
  - Zurückgeben… needs a note. The card posts only the existing `ticket.accept` and `ticket.reject`
    with the ticket page's bodies and confirmations. Sending the result back to a planner or to
    Leads stays on the ticket page, so the card starts no agent.
  - There is no merge action. The card says where merging happens and offers "Orchestrator fragen",
    which only prefills the orchestrator's composer.
- **One "+" sheet for new work** (slice 10).
  - A "+" in the shell header and in the chat header opens one sheet with four outcomes:
    - Idee merken: a private draft.
    - Ticket anlegen: `ticket.create` inline, created once through its idempotency key.
    - Mit Planer ausarbeiten: a draft that opens with the text waiting unsent in its composer.
    - Nur fragen: the orchestrator chat or a private Pi planner draft, prefilled only.
  - A prefill never sends.
- **A notification tap lands on the card** (slice 11).
  - A tap on a waiting notification opens Wartet with the newest card open and in view.
  - The service worker focuses an open Console window.
  - On a cold start the Console routes to a stored pending target, which an allow-list checks.

Every old `#/…` address keeps resolving, and `#/` and `#/chat` keep opening the orchestrator
conversation with its composer after every task. The change adds no server route, no start, wake,
loop or dispatch control and no merge action.

## Impact

- Specs:
  - `console-observability`: ADDED requirements for Pi search cards, the question card and the
    review card on Wartet auf dich.
  - `console-chat`: ADDED requirements for asks pinned in the conversation and for a composer
    prefill that never sends.
  - `console-mobile-experience`: an ADDED requirement for the "+" sheet.
  - `console-notifications`: an ADDED requirement for the tap landing and the cold-start target.
- Code, all client side under `console/web/`:
  - new modules `question-card.js`, `review-card.js`, `quick-capture.js`, `chat-prefill.js` and
    `pending-target.js`;
  - changed modules `pi-search-approvals.js`, `worker-answer.js`, `views/cockpit.js`,
    `views/chat.js`, `chat-reply.js`, `shell.js`, `app.js`, `router.js`, `sw.js` and
    `messages.js`.
- Docs: `docs/console.md`, and `docs/security-model.md` (prefill and notification target).
- Out of scope: Stage 3 of the concept (design.md, *Follow-up outline*).
