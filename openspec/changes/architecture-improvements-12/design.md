# Design: architecture-improvements-12

## Context

Round twelve of the Product Owner's standing order (2026-12-15): with no
startable work, review the architecture and plan improvements in speed,
security, UX/UI and maintainability. Focus: the Console as the phone chat
hub of v3.31.0, the CLI's speed on the Pi, and size and duplication in
`scripts/nogg`. Measured on raspberrypi (aarch64, 4 cores, Python 3.13.5,
Node 22.23.2), develop `d1513786`, 2026-12-16, load average about 2;
medians of five runs unless named.

Discoveries verified: SPEC-15roo (operator speedup not delivered),
SPEC-hsd78 (hidden-character follow-ups), SPEC-opvwf (return-time parser,
junk keys), SPEC-88qnb (notifier row build outside its `try`),
SPEC-kspti (subscription cap, VAPID subject), SPEC-h5zus (stale release
state, Board extras), SPEC-l5zyq (English and duplicate catalog texts).

## Evidence

### Evidence 1: a Console read is mostly a compile

| Measurement | Result |
|---|---|
| `python3 -c pass` | 0.017 s |
| compile `scripts/nogg` in process | 0.739-0.752 s |
| `nogg api version` | 1.049 s |
| `nogg ceremony` | 1.161 s |
| `nogg api chat <unknown> --cursor 0` | 1.214 s |
| `nogg api health` (3 runs) | 1.339 s |
| forked child of a process holding the compiled code: run the whole module body | 0.152-0.158 s |
| peak RSS of a process holding the compiled code | 81 MB (bare interpreter 61 MB) |

The Console spawns one process per call (`console/server/nogg-client.js:84-90`).
The launcher compiles from source for every caller that is not restricted
(`scripts/lib/nogg_launch.py:74-85`, `:638-652`); the PR #853 review kept
that rule because a same-user session can read the cache key and forge an
entry (SPEC-15roo). The paced reads while a browser looks: sessions and
health every 15 s, tickets and attention every 30 s, roadmap, delivery,
discoveries, loops, usage and graph every 60 s, release every 120 s
(`console/server/sessions-source.js:8`, `console/server/tickets-source.js:9-20`),
about 18 reads a minute, about 14 s of CPU a minute on compiling alone.
The Chat page reads every 3 s while the conversation moves
(`console/web/views/chat.js:22-26`), one `nogg api chat` each
(`console/server/routes/chat.js:64`).

### Evidence 2: hidden-character gaps on the server

`ticket.create` title and description and `ticket.move` reason refuse only
format characters (`console/server/actions.js:116-118`, `:128`); `nogg`
refuses control characters in the title (`scripts/lib/console_ticket_board.py`),
so nothing has reached a Bead, but the Console is the stated first check.
The planner path check is `/[\0-\x1f]/` (`console/server/nogg-client.js:328`),
which passes DEL, C1, U+2028 and zero-width characters to `nogg planner
source`. The shared fixture loop (`console/test/hidden-chars-server.test.js:102-116`)
leaves out the chat send, the voice draft and the Pi search request, the
check of the planner query is a source-text match (`:94-95`), and the extra
refusal of U+2065 (`console/server/automation-rules.js:15-16`,
`console/server/pi-search.js:28-31`) has no test.

### Evidence 3: stale state on live ticket and Board pages

The ticket page's live client sets the live state and redraws only
`[data-release]` (`console/web/views/ticket.js:627-634`, `:638-641`). The
"Nächster Schritt" card computes its summary and primary button from the
same live state (`:495-497`) and is built once (`:555`), so after a live
change it keeps the old step and an enabled button the server then
refuses. The Board's extra reads (roadmap, sessions, delivery) are started
on every poll and applied on arrival without an order check
(`console/web/views/board.js:387-398`).

### Evidence 4: the waiting record and the rows the server now builds

`put` drops expired deferrals and then the oldest entries when the record
passes 500 entries or 64 KiB (`console/server/planner/waiting.js:85-90`).
Round 11 left junk keys alone because the host could not build the rows
(architecture-improvements-11 design, *Seen, not acted on*); TASK-AIL-001
since made the server build the same rows from the reads it holds
(`console/server/routes/notifications.js:36-41`, `:122-125`,
`console/server/notifications/notifier.js:25-28`). The return time goes
through `Date.parse` (`waiting.js:47-57`), which also accepts
`2026-12-20T10:00` (read as the host's local time) and free-form dates;
the browser always sends a full ISO time with `Z`.

### Evidence 5: German pages with English or dead text

`confirmationText` defaults to "Start it now?" (`console/web/actions.js:22`);
the send-back confirmation uses that default
(`console/web/ticket-sendback.js:158`). The move reasons are English
sentences built in the browser (`console/web/roadmap-order.js:154-181`).
Each catalog writes `settings.refreshNote`, `settings.harnessHint`,
`roadmap.tasksClosed` and five `review.criteria.*` keys twice; the first
`settings.refreshNote` text differs from the second and is never shown
(`console/web/messages.js:189` against `:322`, `:1416` against `:1549`).

### Evidence 6: duplication in `scripts/nogg`

About forty lazy loaders (`*_module`, `*_modules`) each add the library
directory to the import path (30 copies of the path expression) and 15 of
them switch off bytecode writing, e.g. `scripts/nogg:2201-2207`,
`:2280-2285`, `:13075-13108`. The launcher already installs the library
finder for every run and every module load
(`scripts/lib/nogg_launch.py:452-463`, `:577`), and `scripts/nogg:26-56`
holds one loader for the boundary modules. `CLAUDE_EFFORTS` is assigned at
`:4577` and again at `:4653`. A scan of top-level definitions found no
other duplicated name and no two functions with the same body.

Group sizes by function prefix (lines): `console` 2,297, `session` 1,851,
`pi` 965, `orchestrator` 760, `main` 697, `bead` 657, `codex` 576. The
groups are spread over the file (`pi_*` from line 1,186 to 15,131), so no
group moves out in one small slice (see *Proposals*).

## Goals and non-goals

Goals:

- A Console read on the Pi costs the module body, not the compile; a chat
  read answers in about half a second instead of 1.2 s.
- Every Console server check of owner- or agent-bound text uses the one
  hidden-character rule, and a test shows it for each module.
- A phone ticket page never offers a step the live state already changed.
- Junk waiting keys never cost a dismissal of a row that still waits.
- German pages show German confirmations and reasons.
- `scripts/nogg` has one library loading rule.

Non-goals:

- No cross-process code cache, no change to which caller loads a cached
  entry (PR #853 stays).
- No resident `nogg` for the operator's shell or for writes (`ticket`,
  `planner` words); see *Proposals*.
- No change to any `nogg api` document, route, refusal or stored format.
- No translation of `nogg`'s own English Roadmap marks.
- No change to dispatch, loops or session wake.

## Decisions

### 1. The Console holds one reader that compiles once and forks per read

The Console starts one reader process through the launcher. It reads
`scripts/nogg` and compiles it from source once, exactly as a direct call
does, and keeps only the code object; it does not run the module body.
For each request it forks a child that runs the compiled code as
`__main__` with the request's argument list, so module-level state
(configuration, records, process ancestry, environment) is read fresh, as
in a separate process. Library modules are imported in the child and are
compiled from source there, as today.

- **Channel.** Requests and answers travel only over the reader's standard
  input and output, which only the Console holds: no socket, no file, no
  port. A request is one bounded JSON line (id, argument list, deadline,
  output cap); an answer is a framed record (id, exit status, output
  bytes).
- **What it serves.** Only `api` verbs the Console already runs, without
  `caller` (it looks at the standard input and terminal) and `watch` (long
  lived). The reader checks the list itself; anything else is refused
  without a fork.
- **Bounds.** At most four children at once; a child is ended with its
  process group at its deadline or when its output passes the cap, and the
  answer says so with the error the spawn path gives today. A request line
  over its size bound is refused.
- **Freshness.** Before every fork the reader compares the script's
  identity (device, inode, size, modification time); on a change it
  compiles again. The children never hold state across requests.
- **Trust.** The reader runs with the Console's environment and user, as
  the per-call processes do. The compiled code lives only in its memory
  and in its children; nothing is read from or written to a cache or a
  `__pycache__`. A restricted or sandboxed environment does not start a
  reader.
- **Fallback.** When the reader cannot start, exits, or answers out of
  frame, the Console runs that read as a separate process, as today, and
  starts a new reader after a pause; after repeated failures it stays on
  separate processes until restart. `docs/console.md` names an
  environment switch that turns the reader off.

Target on the Pi (host measurement in the Bead note, never a CI timing
assertion): `api chat` and `api version` through the reader at most 0.5 s
median, against 1.21 s and 1.05 s; the reader's resident size stays within
about 100 MB over a day.

Alternatives: a shared compiled-code cache (rejected by the PR #853
review); a resident process that keeps the executed module (stale
configuration and records, the open question of round 11); the Unix-socket
reader (a new local entry point that a restricted same-user session could
reach); moving the `api` handlers into `scripts/lib` (still compiled for
every `api` read, see *Proposals*).

### 2. Every server check takes the shared hidden-character rule

The `ticket.create` title, description and `ticket.move` reason refuse
every hidden character of the shared rule, keeping the line-feed and tab
choices that `nogg` makes for the same field; the planner path check
refuses every hidden character. The shared fixture loop covers the chat
send, the voice draft and the Pi search request, a test pins the extra
refusal of U+2065, and the source-text match on the planner query check is
replaced by a test that runs it. Nothing refused today becomes accepted.

### 3. A live update redraws everything that reads the live state

A live update redraws the "Nächster Schritt" card together with the
release section, keeping a running action's controls disabled until it
ends. The Board numbers its extra reads and applies an answer only when it
is newer than the last one applied.

### 4. A full waiting record keeps the dismissals of rows that still wait

When the record passes its bound, the host drops, in this order: expired
deferrals, entries whose key is not a row of the waiting list built from
the reads the Console already holds, then the oldest entries. It starts no
read for this; with no held attention answer the order is today's. A
return time must be an ISO 8601 date and time with a `Z` or numeric
offset; anything else is refused with the existing `400 bad_request`.
Stored entries keep their shape and stay readable.

### 5. Confirmation and move texts come from the message table

The default confirmation question and the Roadmap move reasons are message
keys with German and English texts; the reason keeps the change names and
evidence as values. Each message key is written once per catalog; where
two texts differ, the one shown today stays.

### 6. One library loader in `scripts/nogg`

The lazy loaders become calls of one rule that imports a library module
from the running copy's `scripts/lib`, the same modules as today, with no
`__pycache__` read or written. The duplicate constant is removed. No
command's output changes.

## Proposals (not executable in this round)

- **Smaller `scripts/nogg` for the operator's shell (SPEC-15roo).** Parse
  time is about 37 µs per line here. Moving the `nogg api` data builders
  (about 2,300 lines) into lazily imported `scripts/lib` modules would cut
  about 0.09 s from every non-`api` call; it needs several slices because
  the groups are spread over the file (Evidence 6). Worth a dedicated
  change after Decision 6.
- **The reader for writes and the operator.** Once Decision 1 has run for
  a release, the same reader could serve `ticket chat-send` (the phone's
  send latency) with its idempotency and confirmation unchanged. A reader
  for the operator's shell would be a resident user service; out of scope.
- **`nogg` Roadmap marks as codes.** The Roadmap page translates `nogg`'s
  English marks with patterns (`console/web/views/roadmap.js:211-213`,
  `:234-239`); codes in `nogg api roadmap` would end that, but change the
  document.
- **A configurable VAPID subject (SPEC-kspti).** Carried over from round
  11; low value while one owner runs the host.
- **A real viewport check (SPEC-h5zus).** A headless browser in the test
  kit for the 360 x 800 phone scenarios.

## Seen, not acted on

- **The notifier's row build outside its `try` (SPEC-88qnb).** The row
  build did not throw on 20,000 random JSON-shaped attention, delivery and
  tickets answers (`console/server/notifications/notifier.js:79`), a
  rejected tick is caught by its timer (`console/server/routes/notifications.js:83`),
  and the next tick reads again. A test for it would test an impossible
  case.
- **Per-owner subscription cap (SPEC-kspti).** Still bounded: one
  subscription per device, at most 8 active devices per owner and 16
  owners (`console/server/planner/owner.js:31`, `:36`).
- **Board marks regexes.** See *Proposals*.

## Rollout and recovery

No stored format changes. Decision 1 is additive with a fallback to
today's path and an environment switch; reverting its commits restores
today's behaviour. TASK-AIC-001, TASK-AIC-002 and TASK-AIC-004 are
`[security]` and need a security review before merge. The live phone
acceptances (TASK-CAX-010, TASK-CCU-002, TASK-CVS-004) can run before or
after this change.
