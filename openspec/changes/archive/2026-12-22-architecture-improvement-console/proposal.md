# The Console reads one gate, one snapshot route and its own message table

## Why

The architecture review of 2026-12-22 (planning id arch65) looked at `console/` (server, web, tests) against develop `e9511f01`, after the last four reviews had worked on `scripts/nogg` and `scripts/lib`. The Console suite passes (2072 tests, 96.5 % line coverage), so the gaps are few and small. Six are proven with file and line evidence:

- **Two raw message keys reach the screen.** The Evidence tab of a ticket prints `work.knownFrom` instead of "Bekannt aus N Nutzungsereignissen" (`console/web/ticket-work-record.js:121` asks for `work.knownFrom*`; the catalogs hold `record.knownFrom*`, `messages.js:1164`, `:2502`). The Settings table of pending requests prints `settings.bead` as its first column header (`console/web/views/settings.js:77`; no such key). Three Work record hints still say "tippe auf Aktualisieren", a button the ticket page lost in TASK-CS2-004 (`messages.js:2494`, `:2501`, `:2507`).
- **One security gate is hand-copied.** CSRF token, own origin and enrolled device are checked by the same 20 lines in `routes/chat-send.js:58-73`, `routes/session-control.js:54-69`, `routes/orchestrator-model.js:71-86`, and as the exported `ownerOf` in `routes/chat-images.js:35`. The copies already differ in wording and unavailable code, and a fix to one does not reach the others.
- **Twelve routes are one route.** `attention`, `capabilities`, `delivery`, `discoveries`, `graph`, `health`, `insights`, `loops`, `release`, `roadmap`, `tickets` and `usage` (`console/server/routes/*.js`, 22-25 lines each) differ only in path, source name and two sentences.
- **A dead module still ships.** `console/web/running-strip.js` has no production caller since the chat moved to `agent-sheet.js` (discovery of TASK-CFT-002); `index.html:62` still loads it, and only one test keeps it.
- **About 100 catalog entries are unused** in both languages, so `console/web/messages.js` (2 704 lines) carries texts for screens that no longer exist.
- **A security refusal has no test.** After `tailscale serve` the enable path checks the Funnel status again and removes its own mapping (`console/server/tailscale-serve.js:141-155`); lines 144-145 and 152-153 never run in the suite.

## What changes

1. The send, session-control and model-switch routes and the image upload call one shared owner gate. Every message and status stays.
2. The twelve snapshot routes are built by one helper. Every path, status, header and sentence stays.
3. The unused running strip is removed with its page tag, its test and its six catalog entries.
4. The two raw keys and the three stale hints are fixed, red first.
5. The proven unused catalog entries are removed.
6. A test shows that a public Funnel found after enabling is refused and rolled back.
7. A test shows how the Agents page reads: a login that ended, a failed read that keeps the last list, and leaving the page stops its reads.

## Not planned

- `chat-voice.js` and `pi-search.js` hold the same gate copy, but dictation is local-recognizer work and the Pi search approval belongs to the open `plr-consent` change (`SPEC-tens`, `SPEC-7syk`); both stay as they are and can take the helper later.
- The 26 one-line `asArray` and 6 `asObject` constants in `console/web/*.js` are copies, but each is one line, so a shared module would touch 30 files for no behaviour; left alone.
- `console/test/chat.test.js` (5 574 lines) and `console/web/messages.js` as a catalog are large by content, not by structure; no split without a defect.
- Exported but internally used constants (`server/**`) are style, not dead code.
- The old Inbox and Reviews code and their catalog entries (`inbox.*`, `review.*`, `answer.*`) are the Product Owner's open stage-2 decision and are not touched. `console/server/planner/public-research.js` is already reduced to `validateQuery`; nothing to remove.
- The 451 pending discoveries (12 open) were searched for Console follow-ups and each hit was checked against the code: the chat-send step-up endpoint, the unbounded `readSessions` and the constants `actions/roadmap.js` duplicated are already gone, and the unreferenced `board.dropConfirm*` and `running-strip.js` notes are tasks 3 and 5 below; the 12 open ones are live acceptances, the loop send bug and `SPEC-9pvs`, which sit under the freeze.
