# Design: architecture-improvements-17

## Context

Round seventeen of the Product Owner's standing order (2026-12-15): with no
startable work, review the architecture and plan improvements in speed,
security, UX/UI and maintainability. Inputs: the open follow-ups of the
2026-12-16 security reviews (discoveries on SPEC-l0pra, SPEC-spmd0,
SPEC-sj73x and SPEC-ab7mh), a scan of the Console chat path
(`console/web/chat*.js`, `console/web/views/chat.*`,
`scripts/lib/console_api_chat.py`) and the calls behind it. Every finding
was verified against develop `13e3ede1` on raspberrypi (Raspberry Pi 5,
aarch64, 4 cores, Python 3.13.5, Node 22.23.2) on 2026-12-16 at a load
average of about 0.2. A speed target is a host measurement for the Bead
note, never a CI timing assertion.

TASK-CPX-008, which round sixteen kept clear of, is closed, so the chat
panel and view are free to change. No open Bead edits the files named
here; TASK-NCW-030 (console-product-workspace, open, not started) may
later touch the chat view's layout and should start from the result.

## Evidence

### Evidence 1: a repaint makes about five date formatters per message

`paint` (`console/web/chat.js:450-529`) walks every retained message. For
each it calls `chatDayLabel` (`:124-139`), which calls `dayKey` three times
(`:118-121`: the message's day, today, yesterday) and may build one more
formatter for the short date (`:137`), and then calls `dayKey` once more
itself (`:489`). Every call constructs a new `Intl.DateTimeFormat`. A
rebuilt message adds two more for its byline (`:106`, `:114`). The panel
retains up to 1,000 messages (`console/web/chat-history.js:12`).

Measured with `createChatPanel` and the test suite's fake DOM, Europe/Berlin,
ten read advances averaged:

| Retained messages | First paint | Repaint after a read advance | Repaint, formatters reused |
| --- | --- | --- | --- |
| 100 | 125 ms | 65 ms | 3.4 ms |
| 500 | 477 ms | 319 ms | 12.9 ms |
| 1,000 | 1,194 ms | 553 ms | 23.6 ms |

The reuse column wraps `Intl.DateTimeFormat` in a cache keyed by its
arguments, nothing else changed. A repaint runs on every read advance while
the phone scrolls (`:299-303` → `:418-428`), on each poll that brings a
message (`:582-583`), on a fold or unfold (`:230-235`) and on a send
(`:556`). `history.messages` sorts the whole map on every access
(`console/web/chat-history.js:38`, `:116`); one scroll event reads it three
to four times (`console/web/chat.js:275`, `:290`, `:308`, `:318`). Each
message text also passes `safeChatText` twice, once on merge
(`console/web/chat-history.js:29`) and once when drawn (`console/web/chat.js:205`).

### Evidence 2: a poll with nothing new does a full read

The phone polls `/api/v1/chat/<name>/events?cursor=N` every 3 s, every 15 s
when quiet (`console/web/views/chat.js:21-25`). Each poll runs
`nogg api chat <name> --cursor N`. On the host's orchestrator conversation
(a 214 MiB Claude transcript, 1,123 session records):

| Step | Cost | Where |
| --- | --- | --- |
| `nogg api chat … --cursor N`, end to end | 1.20 s (three runs: 1.214, 1.206, 1.200) | |
| `nogg api version`, end to end | 0.83 s | the fixed start-up, see Proposal 1 |
| load all session records | 188 ms | `scripts/lib/api_cli.py:546-550` |
| `chat_data` resume, real redaction | 138 ms | `scripts/lib/console_api_chat.py:408-472` |
| `chat_data` resume, identity redaction | 37 ms | |
| redaction calls for a resume that returns nothing | 76 | `:437-440`, `:452` |

A resume reads and parses the first 256 KiB to find the first message
(`:437-440`), which a plain resume answer does not return (`:471-472`);
reads and parses the last 2 MiB (`:441-451`); and redacts the last 100
messages (`:452`) before it selects the ones after the cursor (`:467`).
Only a Pi record needs the other records, to refuse a transcript another
record claims (`:258-264`). The transcript is opened by `_size` (`:85-99`)
and twice by `_read_at` (`:58-82`), which repeat the same safe-open and
error mapping; the size and the bytes can come from different files if the
path is replaced between the opens.

### Evidence 3: the push contact rules (SPEC-l0pra)

The security review of PR #954 approved TASK-AIJ-003 with three
follow-ups. Checked on develop:

- Python's `str.isspace` and JavaScript's `\s` differ on exactly one code
  point, U+FEFF, over the whole Unicode range (scan of every code point
  outside the control ranges both rules already refuse).
  `valid_contact('mailto:\ufeffops@example.org')` returns the value
  (`scripts/lib/console_api.py:74`); `validContact` returns `null`
  (`console/server/notifications/push.js:29`, `:36`).
- Both accept `mailto:a,b@example.org`, `mailto:<a>@example.org` and
  `mailto:a"b@example.org` (`scripts/lib/console_api.py:76-80`,
  `push.js:37-42`). A comma separates addresses in a `mailto:` URI and
  angle brackets and quotes are address syntax, so one configured value
  can name more than one mailbox or a display form to the push services.
- `console/test/notifications-contact.test.js:138-142` starts the Console
  with `mailto:ops@example.org` and with `null`; no case starts it with a
  contact the Console's own rule refuses, so the server-level fallback
  for a stub `nogg` that answers a bad value is untested.

### Evidence 4: the missing timing cases (SPEC-spmd0, SPEC-sj73x)

The classifier test `test_long_row_of_unclosed_openers_is_fast`
(`scripts/lib/console_api_chat_test.py:482-488`) is the only long-row case.
Measured through `user_sender` at 256 KiB: closed
`<system-reminder>a</system-reminder>` tags with blanks 0.008 s (system),
blanks, tabs and newlines 0.021 s, one `<command-` opener followed by
letters and no `>` 0.004 s. The Markdown timing block
(`console/test/chat-markdown.test.js:224-230`) has
`| a |\n-` + 100,000 blanks + `x`, but no long separator row: `| a |\n` +
`|-  ` × 25,000 + `x` parses in 4 ms, the same row with `:-:` and tabs in
3 ms. Both are linear by construction; the tests pin it.

### Evidence 5: repeated code on the chat path

`render` in `console/web/views/chat.js:66-319` is one 254-line function:
the landing page that picks a conversation (`:67-112`) and the
conversation itself (`:113-318`) share nothing but `leaveChat`.
`console/server/routes/chat.js` writes the same error answer in its
rejection handler (`:73-78`) and in its `catch` (`:80-85`).
`createChatPanel` (`console/web/chat.js:213-679`, 467 lines) computes
`Math.max(0, scrollHeight - clientHeight)` four times (`:334`, `:349`,
`:427`, `:558`) and finds a list child three ways (`:268`, `:350`, `:415`).
Every chat module has a test file today (`console/test/chat.test.js`,
2,439 lines, 94 tests), so a behaviour-preserving refactor is covered.

### Evidence 6: SPEC-ab7mh is settled

Its review's findings were fixed in `325e77ca` (`launch_scope` and the
canonical store probe check the name, `scripts/nogg:3916`, `:16647`), which
is in develop; the re-review approved it. Nothing remains to plan.

## Goals and non-goals

Goals: a chat repaint on the phone in a few milliseconds; a poll that
brings nothing new without loading every session record or redacting
messages it does not return; one push contact rule in both languages that
admits only a plain mailbox or an https URL; the two timing cases pinned;
less repeated code on the chat path.

Non-goals: no change to what the chat shows, to the API answer, its fields
or bounds, to the poll pace, to the Markdown subset or to the sender
classifier's behaviour. No new Console feature, no Researcher role, no
speech output. Dispatch, loops and session wake are untouched (feature
freeze). The Product Owner's acceptance tasks (TASK-CAX-010, TASK-CCU-002,
TASK-CVS-004, TASK-BEN-009, TASK-BEN-011) are not planned here.

## Decisions

### 1. Reuse date formatters and sort once per change

The panel keeps one formatter per distinct locale, time zone and option
set for the life of the page (a small map in `console/web/chat.js`); a
formatter is built only for a key it has not seen. Today's key and
yesterday's key are computed once per repaint from the repaint's clock, not
cached across repaints, so "Heute" moves to "Gestern" when the clock passes
midnight between two repaints. Each message's day key is computed once per
repaint and shared by the day label and the day separator.

The history keeps its sorted list and rebuilds it only when a merge, a trim
or a snapshot changes the map. It hands out a frozen array, so a caller
(the panel's public `messages`) cannot reorder the history. A message
text is cleaned once, on merge; drawing uses the cleaned text.

Alternative considered: a virtual list that draws only visible rows. It
would change focus, find-in-page and the jump behaviour, and the measured
cost is formatting, not drawing; see Proposal 3.

### 2. A resume does only the work its answer needs

For `chat`, `nogg api chat` reads the selected record from
`<canonical sessions dir>/<name>.json` (the name already passed the chat
name rule) and uses it only when it has the record shape and its own
`name` equals the requested one. A Pi record, a missing file or any
mismatch falls back to today's full read, so a Pi transcript is still
refused when another record claims it, and a record stored under another
file name is still found.

`chat_data` opens the transcript once per call and takes the size and
every read from that one descriptor, which also removes the duplicate
open code. A resume redacts, from the newest message backwards, only what
its answer needs: every message after the cursor, the newest non-empty
message (the answer's `cursor`) and the oldest non-empty message of the
window (`floor`). The first message is read and redacted only when the
answer is a snapshot (`gap` or `reset`, or no cursor). Every answer,
including `gap`, `reset`, `cursor`, `floor` and `older`, is the same as
today's for the same transcript and records.

Alternative considered: read forward from the cursor only. It cannot give
`floor` and `older` without the tail and needs a second validity check of
the cursor; the tail parse costs 37 ms and stays.

### 3. A push contact is printable ASCII with a plain mailbox name

Both rules (`scripts/lib/console_api.py`, `console/server/notifications/push.js`)
refuse a value that holds any character outside printable ASCII (U+0021 to
U+007E) or a backslash. That replaces the two whitespace tests that
differed on U+FEFF with one definition both languages read the same way. A
`mailto:` local part is one or more of letters, digits, `.`, `_`, `+` and
`-`, at most 64 characters; everything else, including `,`, `<`, `>`, `"`,
`;`, `:`, `#` and `%`, is refused. The host and https rules stay as they
are. The shared list `console/test/helpers/push-contacts.json` gains the new
accepted and refused values, and both test suites read it as today. A
server-level test starts the Console with a stub version answer naming a
refused contact and shows the authorisation names the project URL.
`docs/configuration.md` states the stricter shape. A value accepted today
and refused now falls back to the project URL, which `nogg api version`
reports as `null`.

### 4. Pin the two linear cases with long inputs

Tests only: a 256 KiB row of closed harness tags with blanks is `system`,
a 256 KiB row of blanks and one long unterminated `<command-` opener are
`owner`, each within the existing 5 s budget; a pipe line followed by
`|-  ` repeated 25,000 times plus `x`, and the same with `:-:` and tabs,
each parse within the existing 2000 ms budget, timed on its own. No
production change; if a case fails, the Lead records a blocking discovery.

### 5. Split the chat view and name repeated steps once

`console/web/views/chat.js` gets one function for the landing page and one
for the conversation; `render` chooses between them. The chat route builds
its error answer in one function used by both paths. The panel names its
scroll end and its child lookup once. No behaviour, text, class or route
changes; the existing chat tests pass unchanged, and one test pins that a
read that throws before it starts and one that rejects answer alike.

## Proposals (not executable in this round)

1. **The CLI start-up for trusted callers.** `nogg api version` takes
   0.83 s, of which compiling the 17,806-line `scripts/nogg` is about
   0.60 s. The cached-bytecode launcher serves only restricted callers by
   design (`scripts/lib/nogg_launch.py:74-91`, PR #841 and #853 security
   reviews), so the Console service, the orchestrator and the operator pay
   it on every call; the Console makes several per page per poll. Options:
   a long-lived read worker inside the Console service, or a cache only the
   service user can write. Both are security decisions for the Product
   Owner.
2. **Session record growth.** 1,123 records take 188 ms to load, and every
   verb but `version`, `graph` and `discoveries` loads them all
   (`scripts/lib/api_cli.py:546-550`). A retention rule for ended records
   would bound it. Needs a count of ended against live records, which this
   session could not take (the guard keeps the session state directory
   closed to planners), and a decision on what history to keep.
3. **Scroll work on the phone.** Each scroll event measures every shown
   message twice (`console/web/chat.js:272-284`, `:305-313`). After
   Decision 1 the repaint is cheap; whether one pass per animation frame
   is still worth it needs a measurement on a phone, not on the host.
4. **One JSON read helper for Console views.** `views/chat.js:30`,
   `views/session.js:58` and `ticket-read.js:28` each wrap `fetch` with
   different 401, timeout and error rules. Unifying them touches every
   view; plan it with the next Console change rather than here.
5. **The client's system label** (carried from round sixteen). The panel
   labels a system row by its text prefix (`console/web/chat.js:164-166`)
   while the server decides the sender. Labelling only.

## Seen, not acted on

- The chat route's shared read and in-flight bound
  (`console/server/routes/chat.js:14-18`, `:56-69`) are tested
  (`console/test/chat.test.js:1815-1860`).
- The e-mail and secret patterns run on text cut to 48 KiB
  (`scripts/lib/console_api_chat.py:119`); round sixteen measured them as
  linear.

## Rollout and recovery

No stored format, API field or schema changes. Each task reverts on its
own. TASK-AIK-003 is `[security]` and needs a security review before merge;
a contact the new rule refuses falls back to the project URL, visible as
`null` in `nogg api version`. Serialization: TASK-AIK-005 after
TASK-AIK-001 (both edit `console/web/chat.js`), TASK-AIK-004 after
TASK-AIK-002 (both edit `scripts/lib/console_api_chat_test.py`).
