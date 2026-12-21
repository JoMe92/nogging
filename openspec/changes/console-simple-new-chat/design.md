# Design: a simple new chat, and fewer steps everywhere

Checked against `develop` at c0b3bba6. Nothing here adds a route, a grant, a launch path, dispatch, a
loop or session wake (feature freeze, see the proposal). Tasks 2, 4, 5, 6 touch the send and launch path
or the retained text and are tagged `[security]`; so are 8, 10 and 11, which remove a confirmation.

## Decision 1: The default target of a new chat (task 1)

A new chat is a supervised **Planner** session started by the existing `session.start` (stage-3
Decision 3): it is the only conversation the Console may start, it takes the planning role's normal
profile and never `--full-access`, it is capped by `console.max_chat_sessions`, listed in the session
list and stoppable from its conversation. The orchestrator is the always-on chat behind the Chat
destination and is not started from "+".

The default agent is the **first entry of the host's planning routing (`GET /api/v1/routing`, role
`planning`) whose runtime is ready** (`GET /api/v1/capabilities`, no error), in the routing file's own
order: the host's order of preference, not a Console constant. The default tier is `standard` when that
entry allows it (an entry without a tier list allows every tier), else the entry's first listed tier.
With no ready routed entry there is no default and the screen says so; it never falls back to an agent
the routing does not list (the server refuses it anyway with `agent_not_listed`). The reads, the
`agent`/`tier` vocabulary and `routedFor` stay as they are; only the preselection is new.

## Decision 2: One screen, one Senden (tasks 2 and 3)

The "+" in the shell header and the chat header still opens the one sheet (it covers the screen, Back
and Escape close it, the text stays). The sheet becomes "Neuer Chat":

- the text field first, focused, with dictation where offered (unchanged, it never sends);
- one chip under it names the default ("Claude · Standard"). Tapping it expands, in place, the agent
  chips (ready and routed agents only) and tier chips; nothing is required and nothing is hidden behind
  another sheet;
- one **Senden**. No outcome row, no "pick" hint, no Weiter. Senden is disabled only while the text is
  empty, no target exists, or the device is not enrolled (then with the existing link to Geräte).

**The tap on Senden is the confirmation** (PO decision 2026-12-16 for chat sends, applied here): the
native browser confirmation is removed, because the chip beside the button already names agent and
tier. The request is unchanged: `session.start` with `confirmed: true`, the form token, one idempotency
key per unchanged agent, tier and text (a double tap or a retry starts one session), the server's agent
readiness check, planning-routing check, cap and grant digest. Nothing else posts from the sheet.

Idee merken, Mit Planer ausarbeiten and Nur fragen leave the sheet: the first two make the long draft
path the PO described, and "Nur fragen to the orchestrator" is one tap away as the orchestrator's own
composer. Private planner drafts stay reachable under Arbeit and Planer; the Planer page's own "Neuer
Chat" button is renamed so two buttons no longer share a name. **Ticket anlegen** stays as one quiet
text link under Senden, "Stattdessen als Ticket": it uses the existing hand-over (the text opens the
Board's New ticket form, which already carries the type and priority choice, limits and idempotency key
and posts `ticket.create`); the sheet itself no longer posts `ticket.create`.

## Decision 3: A start is an object that outlives the screen (task 4)

`session.start` takes up to a minute, so the screen cannot wait for it. A small store holds at most
three **pending starts** per browser tab: `{key, agent, tier, text, startedAt, state}` with state
starting, started (session name), or failed (refusal code). It runs the one `session.start` request,
so leaving the screen, the sheet or the conversation does not cancel or double it. It is mirrored in
`sessionStorage` so a reload resumes with **the same key** (a retry asks the server again with that key
and gets the already started session back, or the refusal, instead of a second session). An entry is
dropped when its start has been seen in the list, when the owner discards it, or after 30 minutes. The
text is kept only for this and only in this tab's `sessionStorage`; it is never written to
`localStorage`, a log or the audit. On success the store also calls the existing "started here" memory
(unread from the first reply).

## Decision 4: The starting conversation and the list entry (tasks 5 and 6)

On Senden the sheet closes at once and the Console opens the conversation of the pending start at an
address of its own. That view is the ordinary chat layout: the owner's text as a sent bubble marked
"Wird gesendet" (the existing optimistic bubble), the status line "Der Chat wird gestartet", the
composer inactive. When the start ends with a session the address is **replaced** (Back does not return
to the starting view) by the real conversation; the bubble settles on the real first row, which the
existing receipt rule already shows as the owner's. If the first message was not delivered
(`first_message: failed`) the view says so, keeps the text and sends nothing again (unchanged rule).
When the start is refused, the view shows the German sentence chosen by the refusal's code (never the
server's text), puts the text back in a field with Senden (same key until the text changes) and a
"Verwerfen" button.

The pending start is also **the first entry of the chat list** at once: "<first line of the text> ·
wird gestartet" (or "nicht gestartet" after a refusal), in the switcher and in the chat landing's list;
when the real session is listed it replaces the entry (matched by the session name the start returned).

## Decision 5: A flat chat list (task 7)

The switcher keeps its entry point (the conversation title) and its 15 s read rule but loses its five
role groups. It shows: "Neuer Chat" (opens the sheet), then **one list** of conversations that have not
ended (pending start first, then the orchestrator, then the rest by newest start), then one collapsed
line "Beendet (n)" that expands in place. A row reads "<title> · <role and agent>" with the unread mark.
The title is the first line (at most 60 characters) of the text for a session started in this tab (kept
beside the session names that "started here" already keeps, in `sessionStorage`); otherwise the Bead,
planning id or session name as today. The owner's private planner drafts stay a section of the list on
an enrolled device (they are a different kind of chat), below the sessions.

## Decision 6: One step less elsewhere (tasks 8 to 14)

Each is bounded to one behaviour and keeps every server rule.

- **Task 8, Wartet question card.** An option chip is itself the send button with the option's text as
  label (one tap, no native confirm); the free-text field is shown at once, with one Senden. The body
  still carries the observation and instance, so a stale answer is refused, and one idempotency key per
  answer. Risk: a mistap on a phone sends the wrong option; the labels are the exact text sent, and a
  stale or repeated answer is refused by the server.
- **Task 9, Wartet row.** One "Später" with a fixed one-day default replaces Später plus its 1 h/4 h/1 d
  select; the row title opens the details instead of a separate Details control. "Erledigt für mich"
  stays. A dismissed row still returns when its source revision changes.
- **Task 10, review reject.** "Zurückgeben" shows its note field inline with one button; the native
  confirm after it is removed (the note is still required, `nogg ticket reject` requires one).
  **Accept keeps its confirmation**: it is the human acceptance, it states that it signs nothing, and it
  cannot be undone. Nothing here changes `ticket.accept`.
- **Task 11, Board Drop.** One inline step: the reason field and the Verwerfen button together replace
  the `prompt()` and `confirm()` pair. The reason is still required and written to the ticket; the move
  to closed is unchanged.
- **Task 12, ticket reject.** The destination radio (Planer, Leads, später) is removed from the reject
  form: a rejected ticket already offers "Zurück an den Planer" and "Zurück an die Leads" as next-step
  buttons, and those keep their own confirmation because they start agents. The reject still posts first.
- **Task 13, Mehr.** One flat list of destinations: single-link groups lose their title, the five-step
  guide moves to a "Hilfe" row that opens it (it still shows in the empty states), and the theme switch
  is a visible row instead of a collapsed `details`. No link is removed.
- **Task 14, Refresh buttons.** The manual Refresh beside a live or polled page on Agenten, Sitzung and
  Einstellungen is removed; a failed read keeps its "Erneut versuchen". Pause on the session page stays
  (its wording is specified).

## What stays, by rule

CSRF token and Origin on every write; one idempotency key per unchanged request; `confirmed: true`
required by the server for chat send, session start and stop; the server's readiness, routing, cap and
usage-gate checks; enrolled owner device for everything that starts or sends; human acceptance with its
confirmation; plan-commit pin and cost lines on release; the worktree fingerprint on stop; every string
as text, never markup.

## Existing requirements that change

The four "+" requirements of `console-mobile-experience`, and the selector wording of
`console-chat-unread-reach` (ordering) and "A chat started from this device" (adds the title), are
modified in the spec deltas. A scenario in an open change that names a confirmation this change removes
(the worker answer of `console-product-workspace` TASK-NCW-024) is superseded by this change's
requirement for the same capability; the Lead of task 8 reconciles its tests and records a discovery.

## Dependencies and conflicts

Tasks 1 to 7 are a chain (they share `quick-capture.js`, `chat-switcher.js`, `views/chat.js` and their
tests). Tasks 8 to 14 do not depend on it and run in parallel with it. The change meets
`console-chat-hub-stage-6` (open TASKs HS6-006 to 010 edit `chat.js`, `views/chat.js`,
`chat-switcher.js`) and `console-product-workspace` (open NCW-024, 025, 030 edit worker answers, the
shell, cockpit and ticket views); the planner records both as roadmap conflicts, so neither runs in the
same step as this change.
