# Make the phone chat cheap to repaint and to poll, and close the push contact follow-ups

## Why

The seventeenth architecture review follows the Product Owner's standing
order of 2026-12-15. Its inputs are the open follow-ups of the security
reviews of 2026-12-16 (discoveries on SPEC-l0pra, SPEC-spmd0, SPEC-sj73x
and SPEC-ab7mh) and a scan of the Console chat path, the page the Product
Owner uses most on the phone. Every finding was checked against develop
`13e3ede1` on raspberrypi (Raspberry Pi 5, aarch64, 4 cores, Python
3.13.5, Node 22.23.2) on 2026-12-16 at a load average of about 0.2.

- **A chat repaint rebuilds date formatters for every message.** Each
  repaint of the transcript computes a day label and a day key per
  message (`console/web/chat.js:488-489`); each makes a new
  `Intl.DateTimeFormat` (`:106`, `:114`, `:119`, `:137`), about five per
  message. Measured with the panel on the host: a repaint after a read
  advance takes 65 ms at 100 messages and 552 ms at 1,000 retained
  messages (`console/web/chat-history.js:12`); with the formatters reused
  it takes 3.4 ms and 23.6 ms. On the phone a repaint follows every read
  advance while scrolling, every new message and every fold or unfold.
  The history's message list is also sorted again on every access
  (`console/web/chat-history.js:38`, `:116`), several times per scroll
  event (`console/web/chat.js:275`, `:290`, `:308`, `:318`).
- **A chat poll that brings nothing new does most of a full read.** The
  phone polls every 3 s (`console/web/views/chat.js:21`). Each
  `nogg api chat <name> --cursor N` loads all 1,123 session records of
  the host (188 ms; `scripts/lib/api_cli.py:546-550`), reads and parses
  the first 256 KiB and the last 2 MiB of the transcript, and redacts
  every one of the last 100 messages (76 redactions, about 100 ms of the
  138 ms read; `scripts/lib/console_api_chat.py:437-452`) to return an
  empty list. End to end the poll takes 1.20 s, against 0.83 s for a
  bare `nogg api version`. The transcript is opened three times per read
  by two helpers that repeat the same safe-open code (`:58-82`, `:85-99`).
- **The push contact follow-ups** (SPEC-l0pra). The two contact rules
  disagree on exactly one character, U+FEFF: the Console refuses it
  (`console/server/notifications/push.js:29`), `nogg api version`
  accepts it (`scripts/lib/console_api.py:74`); a scan of every code
  point finds no other difference. Both accept a comma, angle brackets,
  quotes, `;`, `:`, `#` and `%` in the `mailto:` local part
  (`scripts/lib/console_api.py:77-78`, `push.js:37-42`), checked on
  develop with `mailto:a,b@example.org` and `mailto:<a>@example.org`. The
  server-level test sends only an accepted contact and `null`
  (`console/test/notifications-contact.test.js:138-142`), never a refused
  one.
- **Two timing cases are missing** (SPEC-spmd0, SPEC-sj73x). The sender
  classifier's long-row test covers only unclosed openers
  (`scripts/lib/console_api_chat_test.py:482-488`); a 256 KiB row of
  closed tags (0.008 s), of blanks (0.021 s) or one long `<command-`
  opener (0.004 s) is linear today but unpinned. The Markdown timing test
  has a blank run after a separator dash but no long `|-  |-  …` row
  (`console/test/chat-markdown.test.js:224-230`), 4 ms today for 25,000
  cells.
- **The chat view and route repeat themselves.** The chat view's render
  function is 254 lines holding both the landing page and the
  conversation (`console/web/views/chat.js:66-319`); the chat route
  writes its error answer twice (`console/server/routes/chat.js:73-78`,
  `:80-85`); the panel computes its scroll end four times
  (`console/web/chat.js:334`, `:349`, `:427`, `:558`).

SPEC-ab7mh has no open follow-up: its review findings were fixed in
`325e77ca`, which is in develop.

## What Changes

- The chat panel reuses its date formatters and works from one sorted
  message list per change, so a repaint costs a few milliseconds and
  shows exactly what it shows today.
- A chat poll reads only the selected session's record (a Pi record
  still sees every record), opens the transcript once, and redacts only
  the messages it returns, with the same answer as today.
- `[security]` Both push contact rules accept only printable ASCII, the
  `mailto:` local part takes only letters, digits, `.`, `_`, `+` and `-`,
  and a server-level test shows a refused contact falls back to the
  project URL.
- The classifier and Markdown timing tests gain the missing long inputs.
- The chat view, route and panel lose their repeated code, with no
  change in behaviour.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: a repaint's cost does not grow with date formatting per
  message, and a poll that brings nothing new does only the work its
  answer needs.
- `console-notifications`: the push contact is printable ASCII with a
  plain mailbox name.

## Impact

- Code: `console/web/chat.js`, `console/web/chat-history.js`,
  `console/web/views/chat.js`, `console/server/routes/chat.js`,
  `scripts/lib/api_cli.py`, `scripts/lib/console_api_chat.py`,
  `scripts/lib/console_api.py`, `console/server/notifications/push.js`.
- Tests: `console/test/chat.test.js`, `console/test/chat-markdown.test.js`,
  `console/test/notifications.test.js`,
  `console/test/notifications-contact.test.js`,
  `console/test/helpers/push-contacts.json`,
  `scripts/lib/console_api_chat_test.py`,
  `scripts/lib/console_chat_cli_test.py`,
  `scripts/lib/console_api_test.py`.
- Docs: `docs/configuration.md` (the contact key).
- No API field, stored format, schema or command changes. Nothing here
  touches dispatch, loops or session wake (feature freeze), and nothing
  adds a Researcher role or speech output.
