# Design: Console chat hub, stage 3

Checked against `develop` at 5e5a7a4a and this host's `nogg api routing`, `nogg api capabilities`
and `nogg api chat-unread`. No new route, no new write path, no dispatch, loop or wake control.

## Decision 1: The routing file's planning list is the truth for what starts

`nogg ticket session-start` accepts a runtime only if the routing file lists it for `planning` (and
its tier), and fails closed without a file. The sheet and the route used only the capabilities read,
so they promised more than the host does. The sheet now takes `GET /api/v1/routing` (already
served, read-only, cached 15 s) as well: a chip needs a ready capability and a planning entry whose
`tiers`, when it names any, include the chosen tier. An absent, invalid or empty planning list shows
one line ("Für die Planung ist auf dem Host noch keine Laufzeit freigegeben") and no chip. The route
repeats the check with the same reader before a grant and answers `409 agent_not_listed`, so a
hand-posted runtime never gets a grant; `nogg` still decides last. Enabling Codex or Pi is the
operator's routing edit and the PO's call (a restricted Codex cannot reach Dolt); this change does
not touch host configuration.

## Decision 2: A young session waits instead of failing

A read of a conversation fails with `transcript_missing`, `transcript_unavailable` or
`pi_identity_unverified` while the runtime has not written its file or identity yet. The view keeps
the code mapping for any session older than 10 minutes. For a session the list shows as open and
started less than 10 minutes ago, it shows one compact line "Sitzung startet …", retries with the
existing capped back-off, keeps the composer inactive with that reason, and opens it on the first
good read. One list read decides the age, only after a failed first read. Past 10 minutes the old
notice (`none` or `unavailable`) applies, so a truly missing transcript still ends in a clear state.

## Decision 3: The sheet reports the start in the PO's words

The server's refusal sentences stay as they are (fixed, English, no host paths). The sheet maps the
`code` of a refused action to a German sentence from the message table and falls back to a generic
one; it never shows the server's text. While the action runs it shows one line saying the start can
take a minute. It navigates to the new conversation only if the sheet is still open when the start
ends; otherwise the session is in the switcher. A result with `first_message: failed` keeps the
sheet open with "Sitzung gestartet, aber die erste Nachricht kam nicht an" and a link to the
conversation, and keeps the text. Weiter disabled shows which of text, outcome or runtime is missing.

## Decision 4: The first message counts as the PO's own

The start receipt already holds the SHA-256 of the first text and its session. The sender rule for a
Planner or Lead row (`sent_only`) additionally accepts that exact digest for that session, read
from the start receipt store, under the same fail-closed reading as the send receipts (an
unreadable store matches nothing). Assumption the Lead must verify with a real kickoff transcript
fixture: the kickoff delivers the text unchanged. If the kickoff wraps or alters it, the Lead
records a blocking discovery instead of widening the match.

## Decision 5: The conversation list is current and honest

The switcher re-reads the session list each time it opens, using a read at most 15 s old, so a
Planner started while Chat is open appears. A failed read shows "Liste nicht lesbar" with a retry
instead of an empty sheet. When the first read of a conversation fails in any state, the composer
shows the state's reason and the existing "Stattdessen den Orchestrator fragen" fallback, which only
prefills.

## Decision 6: A chat started here is unread from its first reply

The sheet stores the new session's name (at most 20, newest last, in this device's local storage;
never text) on a successful start. The unread rule treats such a session with no stored cursor and
no baseline as baseline 0, so its first agent message marks it. Every other conversation keeps the
first-seen rule of `console-chat-unread-reach`.

## Decision 7: Connection events never destroy the page

`offline.js` replaces the page only when no composer holds text and no send or dictation is in
flight (the same test the build refresh uses, `reloadBlocked`). Otherwise it adds the compact
"Keine Verbindung" line above the page and leaves everything in place. Back online it reloads only
when that test is false; otherwise it removes the line and the views' own retry loops resume. The
installed shell and service worker are unchanged.

## Decision 8: An unconfirmed send can be sent again by hand, with the same key

The client keeps the idempotency key of an ambiguous attempt in the pending entry (page memory,
never stored). If the transcript has not shown the text 90 s after the answer, the faded bubble
gains a small icon button "Erneut senden". Tapping it posts once more with the same key. The server
answers a repeated key with the first result (in-memory 10 minutes and durable receipts), so a
message that did arrive is never delivered twice, and one that did not is delivered now. Nothing is
resent automatically, and no warning text appears. This changes one sentence of the
quiet-ambiguity requirement, and the PO should see it; it follows the PO's own rules (no
"gesendet" notice, no confirm row).

## Decision 9: A refused planner turn keeps the draft

`views/planner-chat-panel.js` clears its stored draft on any HTTP answer. It clears it only when the
Console accepted the turn (a started stream, or a repeat), so a refusal keeps the text for the
retry the panel already offers.

## Test shape

Every task has small tests with the fake DOM or Python unit seams the neighbouring suites use.
TASK-HS3-005 adds one medium test (temporary state folder, real receipt files). TASK-HS3-012 adds
one medium end-to-end test: the real session-control route with a stub `nogg`, then the chat read of
the new session going from `transcript_missing` to present.
