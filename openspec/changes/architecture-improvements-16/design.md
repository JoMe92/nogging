# Design: architecture-improvements-16

## Context

Round sixteen of the Product Owner's standing order (2026-12-15): with no
startable work, review the architecture and plan improvements in speed,
security, UX/UI and maintainability. Main input of this round: the five
security review follow-ups of 2026-12-16, recorded as discoveries
SPEC-vzlh5, SPEC-sm7e5, SPEC-nukpr, SPEC-u1467 and SPEC-lrpk1. Each was
verified against develop `c2d941c0` on raspberrypi (Raspberry Pi 5,
aarch64, 4 cores, Python 3.13.5, Node 22.23.2), 2026-12-16, load average
about 0.5. Timings are single runs unless named; a speed target is a host
measurement for the Bead note, never a CI timing assertion.

TASK-CPX-008 (console-chat-ux-1) is changing the chat panel's update path
in `console/web/chat.js`, next to `console/web/views/chat.js`. Nothing
here touches either file; the Markdown fix stays inside
`console/web/chat-markdown.js` and its test.

## Evidence

### Evidence 1: the chat sender classifier is quadratic (SPEC-u1467)

`user_sender` (`scripts/lib/console_api_chat.py:163-175`) decides whether a
user-role row is the owner or a system row. Its last rule runs
`_HARNESS_TAG.search` and then `_HARNESS_TAG.sub` (`:173`) with the pattern
`<(system-reminder|task-notification|command-[a-z-]+|local-command-[a-z-]+)>.*?</\1>`
and `re.DOTALL` (`:158-159`) over the whole raw text. For each tag opener
without a closing tag the lazy `.*?` runs to the end of the text, so a row
of N unclosed openers costs about N² steps. Measured through `user_sender`:

| Row of repeated `<system-reminder>` | Time |
| --- | --- |
| 4,998 characters | 0.011 s |
| 19,992 characters | 0.170 s |
| 39,984 characters | 0.689 s |
| 131,070 characters | 7.16 s |
| 204,000 characters | 17.36 s |

The adapters classify before the text is bounded (`:189`, `:207`, `:221`;
the 12 KiB display bound comes later, `:115-124`), and a transcript line is
read up to 256 KiB (`:30`, `:273`). At 256 KiB the cost extrapolates to
about 27 s, over the Console's 20 s read deadline
(`console/server/nogg-client.js:51`), so every chat read of that session
fails while the row is in its last 100 messages. A Claude user row whose
content is only a `tool_result` gives empty text and is dropped
(`:102-112`, `:185-187`); no test pins that. `docs/security-model.md:893-904`
lists the system shapes but does not say that a line the owner types that
starts with `[nogg ` is folded too.

### Evidence 2: two Markdown line patterns are quadratic (SPEC-lrpk1)

`HEADING` (`console/web/chat-markdown.js:11`) is
`^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$`. On a run of blanks
followed by any other character the lazy title and the two blank runs try
every split. It is applied to every line of every message (`:71`, `:312`).
`TABLE_SEPARATOR` (`:14`) repeats the same shape and is tried on each line
that follows a line holding a pipe (`:38`). Measured in Node 22:

| Line | 3,000 blanks | 6,000 | 12,000 |
| --- | --- | --- | --- |
| `# a` + blanks + `x` (heading) | 55 ms | 176 ms | 661 ms |
| `# a` + tabs + `x` (heading) | 38 ms | 150 ms | 601 ms |
| `-` + blanks + `x` after a pipe line (separator) | 21 ms | 83 ms | 331 ms |

`BULLET`, `ORDERED`, `RULE`, `QUOTE` and the fence pattern stayed under
5 ms on the same inputs. A message may be 12 KiB
(`scripts/lib/console_api_chat.py:29`); a chat shows up to 100 messages and
the panel renders each through `renderChatMarkdown` on the phone's main
thread (`console/web/chat.js:178`, `:195`, `:202`). The pathological test
(`console/test/chat-markdown.test.js:223-229`) times two inputs together
against 2000 ms; it has no heading or separator input.

### Evidence 3: the push contact (SPEC-sm7e5)

`valid_contact` (`scripts/lib/console_api.py:61-73`) checks a prefix, the
length and the absence of blanks and control characters. For `mailto:` it
asks only for one `@`; for `https:` only for a non-empty authority without
`@`. It returns the value for `mailto:@`, `mailto:a@`, `mailto:@b`,
`https://:443` and `https://\evil` (run on develop). `loadVapid`
(`console/server/notifications/push.js:53-54`) signs with any non-empty
string it is given, so the Python check is the only gate. The server gets
the value from the version answer in `console/bin/nogg-console.js:268-269`;
`console/test/notifications.test.js:400` tests the route with the value
already in its dependencies, and nothing tests the hand-over.
`docs/configuration.md:94` does not say that the push services see the
value.

### Evidence 4: the supervised session name (SPEC-nukpr)

`_supervised_session_name` (`scripts/nogg:11745-11751`) returns
`NOGG_SESSION_NAME` when it is set; `session completion-check` (`:11856`),
`session emit` (`:11897`) and `session signal` (`:11933`) use it. The hook
path reads the same variable (`scripts/lib/session_emit.py:150`). Both
join it into a path: `session_events_path` (`scripts/nogg:11395-11396`) and
`events_path` (`scripts/lib/session_emit.py:111-123`), which also tests
`<name>.json` in the canonical store. Called directly on develop,
`events_path` returns `repo/.nogging/state/sessions/../../../escaped.events.jsonl`
for `../../../escaped` and `/tmp/abs.events.jsonl` for `/tmp/abs`. Every
name a launch makes matches `^[a-z0-9][a-z0-9_-]{0,200}$`
(`scripts/lib/session_backend.py:35-39`; every record in the main
checkout's session store matches), and the Pi inbox already refuses any
other (`scripts/lib/session_pi_inbox.py:43`, `:66-71`). The variable is
set by the launch; a process that can set it can already write as the
user, so this is hardening, not a privilege boundary.

The review also asked for launcher tests that leave an orchestrator's
`turn_end` and an Antigravity session to the full CLI. They exist
(`scripts/lib/nogg_launch_test.py:706-707`).

### Evidence 5: the reader follow-ups are fixed (SPEC-vzlh5)

TASK-AIH-002 (`d7b33693`, SPEC-cdlfx) answered all three: a library
module whose read or compile raises any `Exception` is left to the child
(`scripts/lib/nogg_reader.py:87-97`); `ReaderUnitTests`
(`scripts/lib/nogg_launch_test.py:1045`) sits above the `__main__` guard
(`:1146`); a read whose output ended before its child exited is marked and
finished by the tick loop at the child's exit or its deadline
(`nogg_reader.py:200-205`, `:212-223`), and `finish` waits only for a child
that has exited or whose group was just killed.

## Goals and non-goals

Goals: close the four verified follow-ups with small, separately reviewed
fixes, each with a test that fails on today's code.

Non-goals: no change to which rows are system rows, to the Markdown
subset, to the push payload or key file, or to the events file format; no
new session command, event or field; no change to `console/web/chat.js`,
`console/web/views/chat.js` or the chat panel's update path.

## Decisions

### 1. Classify harness tags with a forward scan

The harness-tag rule becomes a forward scan: skip blanks, require a known
tag opener at the current position, find its matching closing tag with a
plain substring search from there, continue after it, and stop with
`owner` at the first position that is not blank and not a known opener or
when an opener has no closing tag. That is one pass over the text, and it
accepts exactly the rows the pattern accepts today: text that is nothing
but closed known tags and blanks. A length cap was rejected: a long
genuine reminder row would then show as the owner, which is the trust
signal the classifier protects. The docs gain one sentence: an owner's
line that starts with `[nogg ` is folded as a Nogging delivery, nothing is
lost because the row expands on tap. Alternative rejected: changing the
`[nogg ` rule, which would let a delivery show as the owner.

### 2. Make the two Markdown patterns linear

The heading pattern takes the title as an optional run that ends on a
non-blank character, so a blank run has only one way to match; the closing
`#` sequence and trailing blanks are taken off afterwards as today. The
table separator pattern gets the same treatment: each cell is an optional
colon, dashes, an optional colon, with blanks only between cells. Every
existing rendering test keeps its output. The pathological test times
each input on its own and sizes each so today's code would take over 20 s
on the Pi while a linear parser needs milliseconds; the 2000 ms budget
then has a wide margin both ways.

### 3. A push contact needs a host, and the Console checks it again

A valid contact is `mailto:` with a non-empty local part without `@`, `/`,
`?` or a backslash, one `@`, and a host name; or `https://` with a host
name, an optional port from 1 to 65535, and an optional path, with no `@`
and no backslash anywhere. A host name is letters, digits, hyphens and
dots, starting and ending with a letter or digit. The length, blank and
control rules stay. `loadVapid` applies the same rule and falls back to
the project URL for anything else. One list of accepted and refused
contacts is read by both the Python and the JavaScript tests, so the two
checks cannot drift. A test starts the Console's `main` with a version
answer that names a contact and checks the push route signs with it.
`docs/configuration.md` advises a role address, because the push services
see the value.

### 4. Refuse a session name of the wrong shape

`_supervised_session_name` refuses a name that does not match the session
name shape of the Pi inbox, with a message naming the rule and the same
exit code as an unset name, before anything is read or written. The hook
path leaves such a name to the full CLI, before it reads stdin, so the
refusal and its exit code are the CLI's own. The rule is defined once in a
library module the hook path, `scripts/nogg` and the Pi inbox share. Under
the feature freeze this is a bug fix: no name a launch creates is refused.

## Proposals (not executable in this round)

- **The stop check without the CLI.** Carried over from round fifteen:
  `turn_end --guard` still compiles `scripts/nogg` on every trusted turn;
  moving it needs the completion check's reach measured first.
- **The client's system label.** The chat view labels a system row by the
  text's prefix while the sender comes from the server (SPEC-u1467,
  `console/web/views/chat.js`). Labelling only; deferred until
  TASK-CPX-008 has merged, because it edits the same panel.
- **One shared linear-time check for every Console regex.** A small
  test harness that runs each exported pattern of `console/web/` on
  blank, tab and pipe runs would have found Evidence 2 earlier. Needs a
  decision on how patterns are exported for tests.
- **The hook-path configuration reader.** `session_emit._plain_config`
  decides from a pattern whether Git configuration is plain (SPEC-nukpr);
  a mistake only changes where the events file is, but a parser shared
  with the full CLI would remove the second definition.
- **The missing-module test clause of TASK-AIH-001.** Its Tests line asked
  that the full CLI write the event with the new module missing, which
  contradicts its Decision 1 (one append). The implementation refuses
  naming the module, which is the right outcome; the archive of
  architecture-improvements-15 should drop that clause.

## Seen, not acted on

- **A symlinked library directory for the reader** (SPEC-vzlh5). The
  reader keys compiled code by both the path and its resolved form
  (`scripts/lib/nogg_reader.py:81`, `:99`); no test, but no failing case
  was found.
- **Per-character work elsewhere in the chat read.** The redaction and
  e-mail patterns run on text already cut to 48 KiB
  (`scripts/lib/console_api_chat.py:119`); the e-mail pattern took at most
  0.034 s on 48 KiB of blanks, tag openers, `a@` pairs or letters, so it
  needs no change.

## Rollout and recovery

No stored format changes. Each decision is local, and reverting its
commits restores today's behaviour. A contact that today's rule accepts
and the new one refuses falls back to the project URL, which `nogg api
version` reports as `null`; the operator sees it there. All four tasks
are `[security]` and need a security review before merge. TASK-AIJ-001
and TASK-AIJ-004 both edit `docs/security-model.md` and are serialized.
