# Design: simplify stage 2

Checked against `develop` at 19fec23f. Nothing here adds a route, a grant, a launch path, dispatch, a
loop or session wake (feature freeze, see the proposal). `[security]` marks the tasks that touch an
action route, enrolment or remote control of a session: 1, 6, 12, 13 and 16.

## Method

Three read-only passes over `console/web` (ticket and Board; sessions, settings, enrolment, errors;
chat, voice, planner, shell), each claim traced to a file, then spot-checked by the planner. A step is
kept when it protects a human decision that the server cannot make (below). A step is removed when the
server already enforces the rule (CSRF token, Origin, owner cookie, `confirmed: true`, idempotency key,
grant, readiness and routing checks) and the browser step only repeats it, or when it is a choice with an
obvious default, a menu that hides the one thing a screen is for, or a second path to the same place.

## What stays, by rule

- Human acceptance of a result: its one confirmation, which says nothing is signed.
- Release: plan-commit pin, scope and cost lines. "Zurück an den Planer" and "Zurück an die Leads": they
  start agents, so they keep their confirmation.
- Stopping a session and the orchestrator model switch (both restart or end paid work), revoking a
  device (can lock the owner out), deleting a draft (preview token), the cloud-dictation consent (audio
  leaves the host), the Lead start in a settings request (cost), the Pi search approval.
- Server: CSRF and Origin on every write, the owner cookie, `confirmed: true` for chat send, session
  start and stop, one idempotency key per unchanged request, the grant digest, readiness, routing and cap
  checks. No task changes a server rule; tasks 1, 6, 12, 13, 16 only drop or reorder a browser step.
- Every string is text, never markup; every message comes from the German-first message table.

## Decisions

**D1, tasks 1 and 6: a reject and a Pi decline need no dialog.** `ticket.reject` writes a note and leaves
the ticket open; the Wartet review card already posts it without a dialog (SNC-010). The ticket page asked
twice because it bundled the reject with a chosen send-back; SNC-012 removed the choice but kept the
dialog. A decline of a Pi search is the safe direction and the request expires anyway. Risk: a mistap
posts a reject note; the note is required and the page offers the send-back as the next step.

**D2, task 2: the "Im Rückstand behalten" button goes.** It sets a status line and writes nothing; not
releasing is the default.

**D3, task 3: the next page is one tap away.** A ticket in review offers "Änderungen lesen" on its next-
step card (the review card on Wartet already has "Prüfen"); the Roadmap row shows "Plan lesen" in its
facts line instead of inside Details; the duplicate Auswählen toggle goes (the "Im Graph zeigen" link
stays).

**D4, task 4: a ticket page that polls must not repaint over typing.** The ticket page reads once and has
Aktualisieren as a primary button. It follows the Board and polls like it, with one rule: while a note
field or a scope checkbox has the focus or a value, or an action runs, the page does not repaint, so a
typed reject note or ticked scope survives. A failed read keeps "Erneut versuchen".

**D5, task 5: German outcomes.** The server's outcome sentence is English and stays (it is also written to
logs). The browser shows its own German sentence chosen by the action and its state, never the server's
text, as the new-chat refusals already do. Dialog jargon ("Grund accepted", "Beads ohne Lead", "--full-
access") becomes plain German while every fact the dialog lists stays.

**D6, task 6: one way into a Wartet row.** The row title opens the ticket; the other links to the same
ticket (up to four) go. "Zurückgeben" shows its note at once with one button, as the Board's Drop does.

**D7, task 7: the Board.** The type select shows "Funktion, Fehler, Aufgabe, Aufräumarbeit, Epic" (values
unchanged); Nach oben and Zurückstellen / Wieder öffnen sit on the card, the rarer moves stay in ⋯; a stage
shows all its rows (no "mehr (n)" fold, the page already scrolls).

**D8, tasks 8 and 9: the chat shell.** The landing replaces its address as the new-chat start view does, so
Back leaves the chat. An empty landing offers "Neuer Chat"; a failed list offers "Erneut versuchen". A failed
first read shows one notice. On a width of 768 px and up the chat header's "+" and ← are hidden (the shell
has both) and the newest message is marked read as soon as it is seen, as on a phone; Ctrl or Cmd plus Enter
sends where the device has a hover pointer (Enter stays a new line, so a phone is unaffected).

**D9, task 10: a recording is never lost.** Tapping Senden while recording stops and recognises first and
puts the words in the field; nothing is sent from that tap (the words still need a look, PO rule for
dictation). The recording stops itself at its limit. The cloud consent is unchanged.

**D10, task 11: planner drafts.** One creator (the idea form), the plan loads when its sheet opens, the
interview's language follows the Console's language, German words for the model state and the effort.
Retention keeps its explicit Save (a shorter keep time deletes sooner, so it is not a one-tap change).

**D11, task 12: the Sitzung page does not duplicate the chat.** For a session that has a conversation the
steer field is replaced by "Im Chat antworten", because the chat send is the confirmation (PO decision
2026-12-16) and is the same remote control, audited the same way. A session with no conversation keeps
the steer field with its confirmation. "Planer-Entwurf anlegen" loses its English dialog (the draft is
private). Stop keeps its confirmation. Pause stays (SNC-014).

**D12, task 13: Einstellungen.** A settings request writes a Bead that a Lead lands through a pull
request; it costs nothing until a Lead starts. The dialog is asked only when "Lead jetzt starten" is
ticked, which also gets a German label.

**D13, task 14: an error is a way out.** A 401 shows "Zur Anmeldung" (the link the chat already has) and
the host command in the collapsed detail, never "Die Console versucht es gleich erneut" when the feed has
stopped; a German error never prints a `nogg` command outside that detail. One shared state block does it
for every page.

**D14, tasks 15 to 17: a feed that polls has no button; Geräte has a way back; a build loads itself.**
Verbrauch drops "Jetzt aktualisieren". After enrolling or pairing, Geräte offers "Zurück" to the page the
owner came from (remembered like the chat does for the login). One German pair of words: "Gerät
registrieren" for enrolling, "Anmelden" only for the login. Notifications are one button
"Benachrichtigungen einschalten" (subscribes to "needs you"); the choice of what to be told about shows
only once on. "Dieses Gerät" is shown, not collapsed. The update banner stays; when the tab is hidden and
nothing is typed, sending or open, the page reloads itself.

## Conflicts and order

Tasks sharing a file or a test file are serialized (see tasks.md). The message table `messages.js` takes
one entry per string and merges cleanly, so it does not serialize tasks. This change meets the open
`console-product-workspace` tasks TASK-NCW-024 (worker answer), 025 (intervene) and 030 (mobile journey):
it edits the ticket page, the Wartet view, the session page and the shell they also change, so the planner
records a roadmap conflict and the two do not run in the same step. Spec-wise, `console-simple-new-chat`
and its three delta files are unmerged; this change adds a new capability and modifies only a requirement
already in `openspec/specs/`.

## Needs a PO decision (not planned)

1. **Paid-agent confirmations.** Hand to planner, release and "Zurück an …" ask a native dialog. The one-tap
   rule (the tap is the confirmation) was decided for chat sends and applied to a new chat. An inline
   summary line plus one button would remove the dialog, not the safety; keeping it costs one tap. The
   release keeps its plan-commit pin either way. Recommendation: extend to hand-to-planner only.
2. **"Stattdessen als Ticket"** creating the ticket at once (defaults: type Aufgabe, priority P2; title
   the first line; link to the new ticket) saves a screen, but reverses the delivered hand-over to the
   Board form and writes from the sheet.
3. **Retire the private planner drafts** or merge them into the chat list (also removes the plan sheet,
   hand-over checkbox, interview and Quellen steps). Large; needs a decision first.
4. **Cloud dictation consent once per session** instead of per recording.
5. **Tablets**: keep the bottom bar up to 1023 px instead of a drawer; show the Wartet count in the chat.
6. **Ticket page as one scrolling page** with the four tabs gone; one Board layout.
7. **Install button** on Android (`beforeinstallprompt`), the hint hidden once installed.
8. **Automation and Queue** confirms (Pause, Withdraw, adopt a roadmap version): frozen surfaces.
9. **Dead code** from the Wartet merge (the old Inbox and Reviews views and their tests, the running
   strip): about 300 lines and their tests, no behaviour; a cleanup Bead when the PO wants it.
