# Console chat hub, stage 3: start a chat that lands, and lose no message

## Why

The Product Owner (PO) goal of 2026-12-13 is that the Console is their chat hub on the phone, like
the Claude or ChatGPT app. On 2026-12-20 the PO reported that starting a new chat with Claude, Codex
or Pi from "+" still does not work. This change reads four flows end to end in code and tests and
plans only the gaps that are real. `console-chat-hub-followups` (open) already covers the model
switch, image hygiene, selected states and reduced motion; nothing here repeats it.

## What was found

### (a) "+" › Neue Sitzung starten › the conversation

Read from `console/web/quick-capture.js` to `scripts/lib/console_session_start.py` and the chat view,
and checked against this host (`nogg api routing`, `nogg api capabilities`, the console state
folder). Four causes, one of them deterministic.

1. **The sheet offers runtimes the host refuses (Codex and Pi).** The sheet's chips come from the
   capabilities read alone: on this host Claude, Codex and Pi all read ready. The launch decides
   again, and `nogg ticket session-start` accepts only a runtime the routing file lists for the
   `planning` role (and tier). The routing file here lists `planning: [claude]`. A Codex or Pi chip
   therefore passes the confirm dialog and ends in "This runtime is not ready for a planning
   session here. Nothing was started." Without any routing file, no runtime starts at all. The
   current spec scenario "A Codex session next to the orchestrator" cannot hold on this host.
2. **A new session lands on a dead end.** The sheet opens `#/chat/<name>` at once. A Claude or Codex
   session has no transcript yet, so the read answers `transcript_missing`. The view maps that to
   the "no recorded conversation" notice, which is not retryable: no automatic retry, no polling, no
   composer. A Pi session whose header is still empty answers `pi_identity_unverified`, which shows a
   red error card. Only a manual reload helps. Both states are pinned by tests as they are today;
   no test covers "missing, then appears".
3. **The start gives no feedback.** The launch and the first message's readiness wait can take a
   minute; the button only shows busy. A refusal shows the server's English sentence in a status
   line below Weiter. A first message that could not be delivered (`first_message: failed`) is
   ignored. If the PO closes the sheet while it runs, completion still jumps to the new chat.
4. **The PO's own first message is not labelled theirs.** In a Planner or Lead conversation a row
   counts as "Du" only when a Console chat-send receipt matches. The first message of a started
   session was delivered by the start, which writes no such receipt.

What is **fine**: capabilities read, enrolment gate, CSRF and origin checks, the confirm dialog (a
synchronous `confirm` in the tap), idempotency and the cap, the session list and switcher entries
(role · agent · name), send to a Planner or Lead. The console state folder has no start receipt at
all, so no start has ever reached `nogg` on this host: the Codex and Pi refusal happens there, and
for Claude nothing in code explains a failure after the tap. Items 2 and 3 are the likely
experience. TASK-HS3-012 pins the whole path in one test; if Claude still fails on the PO's phone
after release, the new visible reasons name the cause, and the Lead records it as a discovery.

### (b) Chat list and composer

Every running Planner and Lead is listed with role, agent and name, grouped, and opens with history
and a composer. Gaps: the sheet's list is read once per render, so a session started while Chat is
open is missing; a failed list read looks like "nothing runs"; a failed first read leaves a bare
disabled composer with no reason and no way out.

### (c) Unread marks and the jump to the newest message

They work for every Orchestrator, Planner and Lead on Claude, Codex and Pi; the jump control and the
divider are role-neutral. One gap sits on the flow of (a): a conversation is marked only for
messages newer than the first read this device saw. The first reply of a chat the PO just started
usually arrives before the next 30 s poll, becomes the baseline and is never marked.
The desktop rule (an open conversation stays unread until "mark read") belongs to
`console-chat-ux-1`.

### (d) No message lost

Agent to phone is sound: cursor polling resumes on `visibilitychange`, gaps and resets are recovered,
the read cursor is stored. Phone to agent has three losses:

- `offline.js` clears the whole page on every `offline` event, which a sleeping or switching phone
  fires, and reloads on `online` without asking whether a composer holds text or a send is running.
  The draft is page memory only, so it is gone.
- An ambiguous send (response lost, 5xx) keeps a faded bubble that looks sent, with no way to try
  again, although the server already answers a repeated idempotency key with the first result.
- A refused planner-draft turn (any HTTP answer) clears the stored draft text.

## What changes

- **The "+" sheet offers only what the host will start** (TASK-HS3-001, TASK-HS3-002 [security]):
  chips from capabilities and the planning routing list; the route refuses an unlisted runtime
  before a grant.
- **A started chat lands** (TASK-HS3-003, TASK-HS3-004): a young session's missing transcript is a
  "Sitzung startet" wait with automatic retry; the sheet shows progress, fixed German reasons and
  the delivery of the first message, and never jumps away from a closed sheet.
- **The PO's first message is "Du"** (TASK-HS3-005 [security]).
- **The chat list and composer say what is true** (TASK-HS3-006, TASK-HS3-007).
- **The first reply of a chat started here is marked unread** (TASK-HS3-008).
- **A sleeping or reconnecting phone loses nothing** (TASK-HS3-009, TASK-HS3-010 [security],
  TASK-HS3-011).
- **Docs and one end-to-end test** of the start path (TASK-HS3-012).

## Not in this change

- Dispatch, loops, session wake and Antigravity (feature freeze). A Researcher role, speech output
  and a local recognizer wait for the PO.
- **Decisions for the PO, not planned:**
  - Enabling Codex and Pi for planning is routing configuration on the host (`planning` list of the
    routing file; see `docs/configuration.md`). A restricted Codex Planner cannot reach Dolt
    (`nogg api capabilities`), so it chats but cannot run `bd`.
  - Storing a chat draft across a tab kill. Drafts stay in page memory by the 2026-12-16 decision;
    this change only stops the page from destroying them on connection events.
- The unread read's cap of 12 and its 1 MiB scan bound: on this host the live conversations come
  first and are read; only ended ones are left out.

## Impact

- Specs: `console-mobile-experience` (two MODIFIED, one ADDED), `console-chat` (three ADDED),
  `console-chat-unread-reach` (one ADDED), `console-chat-optimistic-send` (one MODIFIED, one ADDED).
- Code: `console/web/quick-capture.js`, `chat-access.js`, `chat-switcher.js`, `chat-unread.js`,
  `offline.js`, `chat-reply.js`, `chat-pending.js`, `messages.js`, `views/chat.js`,
  `views/planner-chat-panel.js`, `console/server/routes/session-control.js`,
  `scripts/lib/console_api_chat.py`, `scripts/lib/console_chat_send.py`.
- Docs: `docs/console.md`, `docs/console-api.md`, `docs/security-model.md`.
