# Bound the chat classifiers, require a real push contact and keep session events inside the session store

## Why

The sixteenth architecture review takes the security review follow-ups of
2026-12-16, recorded as discoveries, and verifies each one against develop
`c2d941c0`. Measurements were taken on raspberrypi (aarch64, 4 cores,
Python 3.13.5, Node 22.23.2) on 2026-12-16 at a load average of about 0.5.
Four of the five discoveries still hold; one is already fixed:

- **A user row of unclosed harness tags can stall the chat read**
  (SPEC-u1467). The sender classifier runs a lazy, dot-all pattern over the
  whole raw row text (`scripts/lib/console_api_chat.py:158-159`, `:173`).
  A row of repeated `<system-reminder>` openers takes 7.2 s at 131,070
  characters and 17.4 s at 204,000; a row may be up to 256 KiB
  (`:30`), which extrapolates to about 27 s, above the Console's 20 s read
  deadline (`console/server/nogg-client.js:51`). Every chat read of that
  session then times out. A Claude user row that holds only a tool result
  has no test, and the docs do not say that a line the owner types
  starting with `[nogg ` is folded as a Nogging delivery.
- **Two Markdown line patterns backtrack quadratically on blanks**
  (SPEC-lrpk1). The heading pattern (`console/web/chat-markdown.js:11`)
  takes 661 ms on `# a` followed by 12,000 blanks and `x`; the table
  separator pattern (`:14`), tried on every line after a line with a pipe
  (`:38`), takes 331 ms on `-` followed by 12,000 blanks and `x`. A
  message may be 12 KiB (`scripts/lib/console_api_chat.py:29`), and a
  chat parses up to 100 messages on the phone's main thread. The
  pathological test's 2000 ms budget is close to what today's code needs
  on its own inputs, so it may be flaky on a busy runner.
- **The push contact accepts addresses with no host** (SPEC-sm7e5).
  `nogg api version` accepts `mailto:@`, `mailto:a@`, `mailto:@b`,
  `https://:443` and `https://\evil` (`scripts/lib/console_api.py:61-73`),
  and the Console signs with any non-empty string it is given
  (`console/server/notifications/push.js:53-54`). The hand-over from the
  version answer to the server (`console/bin/nogg-console.js:268-269`) has
  no test. The docs do not say that the push services see the value.
- **A session name from the environment can leave the session store**
  (SPEC-nukpr). `session emit`, `session signal` and
  `session completion-check` take `NOGG_SESSION_NAME` unchecked
  (`scripts/nogg:11745-11751`), and so does the hook path
  (`scripts/lib/session_emit.py:150`); the name is joined into the events
  path (`:111-123`, `scripts/nogg:11395-11396`). A name of `../../../x`
  gives `<root>/.nogging/state/sessions/../../../x.events.jsonl`, and
  `/tmp/abs` gives `/tmp/abs.events.jsonl`. The Pi inbox already refuses
  such a name (`scripts/lib/session_pi_inbox.py:43`, `:66-71`).
- **Already fixed: the reader follow-ups** (SPEC-vzlh5). TASK-AIH-002
  (commit `d7b33693`) catches every compile failure of a library module
  (`scripts/lib/nogg_reader.py:96`), moved `ReaderUnitTests` above the
  `__main__` guard (`scripts/lib/nogg_launch_test.py:1045`, `:1146`), and
  waits out a closed output in the tick loop instead of a blocking wait
  (`nogg_reader.py:200-205`, `:212-223`). Nothing is planned for it.

## What Changes

- The chat sender classifier takes time in step with a row's length; a
  row that is nothing but closed harness tags is still a system row.
- The heading and table separator patterns of the chat Markdown take
  time in step with a line's length and render exactly as today.
- A push contact needs a host (and a local part for `mailto:`); the
  Console applies the same rule again before it signs.
- `session emit`, `session signal` and `session completion-check` refuse a
  session name that is not shaped like a session name, on both the hook
  path and the full CLI, before anything is written.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: sender classification and Markdown parsing stay linear
  in the length of their input.
- `console-notifications`: the push contact needs a host and is checked
  where it is signed. Added by an unarchived change; the delta only adds
  a requirement.
- `session-observability`: a session event is written only for a name of
  session-name shape.

## Impact

`scripts/lib/console_api_chat.py`, `console/web/chat-markdown.js`,
`scripts/lib/console_api.py`, `console/server/notifications/push.js`,
`scripts/lib/session_emit.py`, `scripts/nogg` (the supervised session name
check). Docs: `docs/security-model.md`, `docs/configuration.md`.

No event line, `nogg api` document shape, exit code, Console route or
stored format changes. Under the feature freeze nothing here is a
dispatch, loop, session-wake or Antigravity feature: the session name
check is a bug fix that refuses only names no launch creates. No
Researcher role and no text-to-speech. `console/web/views/chat.js`,
`console/web/chat.js` and the chat panel update path, where TASK-CPX-008
of console-chat-ux-1 is in flight, are not touched. The live phone
acceptances TASK-CAX-010, TASK-CCU-002 and TASK-CVS-004 stay with the
Product Owner and are not planned here.
