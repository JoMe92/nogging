# Keep the phone transcript still, make Console reads cheaper and sturdier, say honestly when a send never left, and move the Board's write verbs out of `scripts/nogg`

## Why

The fourteenth architecture review looked at the Console as the phone chat
hub that v3.32.0 ships, at the CLI's speed on the delivery host (a
Raspberry Pi) and at size and duplication in `scripts/nogg`. It verified
the open discoveries SPEC-h84kh, SPEC-kspti and SPEC-15roo against
develop `81ef56ec`. Measurements were taken on raspberrypi (aarch64,
4 cores, Python 3.13.5, Node 22.23.2, Git 2.47.3) on 2026-12-16 at a load
average between 1.2 and 3.0. Each finding is backed by a reproduction or
cited code:

- **Every chat poll rebuilds the whole transcript.** A visible Chat page
  reads every 3 s (15 s when quiet) and hands each answer to the panel
  (`console/web/views/chat.js:194`), whose `apply` always repaints
  (`console/web/chat.js:315-329`); the repaint empties the list and
  rebuilds every message, up to the 1,000 kept, Markdown included
  (`chat.js:284`, `:295-305`). An answer with no new message therefore
  collapses a text selection, drops the focus a "Jump to start" gave the
  first message, and resets a code block's "Copied" label. A retry after
  a failed first load leaves the old error card above the transcript
  (`views/chat.js:219`, `:265`), and a transient `busy` answer
  (`console/server/routes/chat.js:58-60`) shows a red "Conversation
  unavailable" notice (`console/web/chat-access.js:38`).
- **Each Console read compiles its library modules again.** The reader
  of TASK-AIC-001 compiles `scripts/nogg` once, but each forked read
  compiles every `scripts/lib` module it imports from source
  (`scripts/lib/nogg_reader.py:219-233`, `scripts/lib/nogg_launch.py:424-430`):
  0.057 s for `api version`, 0.064 s for `api chat`, 0.140 s for
  `api tickets` and 0.147 s for `api attention` (profiled). Compiling all
  113 library modules once takes 0.47 s and 8.5 MB.
- **The reader dies on a failed fork and leaves its child's group
  unguarded after the reap** (SPEC-h84kh). `os.pipe()` and `os.fork()`
  are not guarded (`nogg_reader.py:105-106`), so an `EAGAIN` or `ENOMEM`
  ends the reader, every waiting read falls back to a full separate
  process, and three such ends switch the reader off until the Console
  restarts (`console/server/nogg-client.js:108-123`, `:185`). A child
  reaped before its drain ends is answered without ending its process
  group (`nogg_reader.py:163-171`), and a later deadline signals a group
  whose leader was already reaped (`:170-171`, `:124-128`). The compile
  identity misses a same-size edit within one timestamp tick (`:35-37`).
- **A send that never left the phone says it may have arrived.** The
  Reply flow fetches its form token inside the same `try` as the send
  (`console/web/chat-reply.js:62-65`, `:199-206`); an offline phone or a
  dropped tunnel fails the token fetch, the owner reads "Unverified: may
  have reached the session", and the draft is emptied. An expired login on
  the token fetch reads as a refusal, not the login notice
  (`chat-reply.js:47`, `:64`). Every Reply tap first waits for a
  voice-status round trip before the composer appears (`:89-91`).
- **The Chat landing says "no conversation" while Lead chats exist.** The
  root route only tries orchestrator sessions (`views/chat.js:83`) and then
  shows "No recorded conversation is available" (`:94`,
  `console/web/messages.js:49`), with no way to the Planner or Lead chats
  the selector offers.
- **Every `nogg` call compiles the Board's write verbs.** Compiling
  `scripts/nogg` (20,088 lines) takes 0.78 s of a 1.12 s
  `nogg task-sizing`, 38 µs a line. About 663 lines of `nogg ticket`'s
  board, plan and release verbs are reached only from `ticket`
  (`scripts/nogg:7845-7924`, `:7953-8002`, `:8859-8939`, `:9283-9394`,
  `:9431-9770`), and the fail-closed live-Lead check is copied three times
  in release, rework and settings (`:9505-9512`, `:9672-9678`,
  `:9723-9729`). `concurrent.futures` (5.6-6.1 ms, with `logging`) and
  `urllib.parse` (2.8-3.0 ms) are imported for every call but used by two
  functions (`scripts/nogg:17`, `:307`, `:446`).

## What Changes

- A chat read that brings nothing new leaves the transcript, selection and
  focus as they are; a retry clears the failed load's card; a `busy`
  answer waits for the next read without an alarm.
- The reader compiles the library modules once in memory and hands them
  to each read, compiling again any module whose source changed; a failed
  fork costs only that read, and a read's process group is ended before
  its process ID is released.
- A send whose token step fails says nothing was sent and keeps the
  draft; an expired login shows the login notice; Reply opens at once.
- The Chat landing without an orchestrator conversation names the
  recorded conversations it can open, as links that read nothing.
- `nogg ticket`'s board, plan and release verbs move into a library
  module loaded only by `ticket`, with one fail-closed live-Lead rule, and
  two standard modules are imported only where used.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: an unchanged read keeps the transcript in place; a send
  that never left says so; the landing names the recorded conversations.
- `cli-bootstrap`: the reader keeps library modules compiled and survives
  a failed fork; the Board's write verbs load only for `ticket`. Added by
  earlier architecture-improvements changes; the delta only adds
  requirements.

## Impact

`console/web/chat.js`, `console/web/views/chat.js`,
`console/web/chat-reply.js`, `console/web/messages.js`;
`scripts/lib/nogg_reader.py`, `scripts/lib/nogg_launch.py`;
`scripts/nogg` (the `ticket` verbs and two imports), one new `scripts/lib`
module for the Board's write verbs. Docs: `docs/console.md` (*Chat*,
*Reply*), `docs/architecture.md` (*The CLI launcher*),
`docs/security-model.md` (*The Console's reader*).

No `nogg api` document shape, exit code, Console route, stored format or
`ticket` answer changes. Under the feature freeze nothing here is a
dispatch, loop, session-wake or Antigravity feature. No Researcher role
and no text-to-speech. TASK-AID-003 (the doctor move, PR #918) is not
touched; the `ticket` move starts from a develop that holds it. The live
phone acceptances TASK-CAX-010, TASK-CCU-002 and TASK-CVS-004 stay with
the Product Owner and are not planned here.
