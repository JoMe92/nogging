# Design: architecture-improvements-14

## Context

Round fourteen of the Product Owner's standing order (2026-12-15): with no
startable work, review the architecture and plan improvements in speed,
security, UX/UI and maintainability. Focus: the Console as the phone chat
hub of v3.32.0, the CLI's speed on the Pi, and size and duplication in
`scripts/nogg`. Measured on raspberrypi (aarch64, 4 cores, Python 3.13.5,
Node 22.23.2, Git 2.47.3), develop `81ef56ec`, 2026-12-16, load average
1.2-3.0; medians of five runs unless named. Profiled figures (cProfile)
are larger than unprofiled ones and are marked.

TASK-AID-003 (the doctor move, `scripts/lib/doctor_cli.py`, PR #918) is
open; nothing here touches the doctor group. Discoveries verified:
SPEC-h84kh (reader nits), SPEC-kspti (subscription cap, VAPID subject),
SPEC-15roo (operator speedup).

## Evidence

### Evidence 1: every chat poll repaints the whole transcript

A visible Chat page polls every 3 s, every 15 s when quiet
(`console/web/views/chat.js:22-26`, `:170-174`), and passes each answer to
`panel.apply` (`:194`). `apply` always calls `paint` (`console/web/chat.js:315-329`),
which empties the list (`:284`) and rebuilds every kept message, up to
1,000 (`console/web/chat-history.js:12`), with its Markdown
(`chat.js:295-305`). A poll that brings nothing therefore:

- collapses the owner's text selection inside a message;
- drops the focus that "Jump to start" put on the first message (`:183`),
  so a screen reader loses its place;
- resets a code block's "Copied" label (`console/web/chat-markdown.js:181`);
- rebuilds 100 to 1,000 list items on the phone each time.

Two smaller faults sit on the same page. A retry after a failed first
read clears only the notices (`views/chat.js:265`), so the error card the
failed read added (`:219`) stays above the transcript, and a second
failure stacks a second card. The chat route answers 429 `busy` with
`Retry-After: 1` when four different reads run
(`console/server/routes/chat.js:15`, `:58-60`); the page maps it to
`unavailable` (`console/web/chat-access.js:38`) and shows a red notice for
what the next tick repairs. How often 429 occurs on the host is not
measured.

### Evidence 2: each reader child compiles its library modules

| Measurement | Result |
|---|---|
| `nogg api version` through the reader (15 reads, median of the last 14) | 0.175-0.266 s |
| `nogg api chat` through the reader | 0.372-0.447 s |
| `nogg api tickets` through the reader | 0.89-1.16 s |
| library compile in one read, profiled: `version` / `chat` / `tickets` / `attention` | 0.057 / 0.064 / 0.140 / 0.147 s (14 / 14 / 25 / 28 modules) |
| compile all 113 non-test `scripts/lib` modules (39,054 lines) once | 0.472 s, +8.5 MB resident |
| `stat` of all 113 modules | 0.27 ms |

The reader keeps only `scripts/nogg`'s code (`scripts/lib/nogg_reader.py:66-75`);
each child installs the launcher's finder (`:231`), which compiles every
imported module from source for a non-restricted caller
(`scripts/lib/nogg_launch.py:424-430`, `:399-418`), and `scripts/nogg`'s
own loader compiles the modules it loads directly (`scripts/nogg:26-56`).
TASK-AIC-001 chose this deliberately ("as today",
architecture-improvements-12 Decision 1); the measurements show it is now
the largest fixed cost of a read after the module body.

### Evidence 3: the reader's failure paths (SPEC-h84kh)

- `os.pipe()` and `os.fork()` run unguarded (`nogg_reader.py:105-106`).
  An `OSError` (`EAGAIN`, `ENOMEM`, `EMFILE`) leaves `serve`, the reader
  exits, the pipe's two descriptors leak until then, every waiting read
  is run again as a separate process (`console/server/nogg-client.js:108-123`),
  and after three such exits the Console stays on separate processes
  until it restarts (`:64`, `:185`).
- `tick` reaps a child with `waitpid` (`nogg_reader.py:163-167`, `:208-216`)
  and then may end its group: at the deadline while the drain runs
  (`:170-171`) through `killpg` on the reaped ID (`:124-128`). Once the
  group is empty that ID can be reused. A drain that ends normally
  (`:168-169`) answers without ending the group, so anything the child
  left behind keeps running.
- The compile identity is device, inode, size and modification time
  (`:35-37`); a same-size edit that restores the modification time, or
  lands within one timestamp tick, is not seen.
- Child standard error goes to `/dev/null` (`:222-225`); the
  separate-process path also discards it (`nogg-client.js:368`), so no
  diagnostic is lost compared with today (see *Seen, not acted on*).

### Evidence 4: the Reply flow's token step

`post` fetches the form token, then sends (`console/web/chat-reply.js:62-73`).
The confirmed send wraps the whole `post` in one `try` whose `catch` sets
`unverified` (`:199-206`); an unverified result empties the draft and
keeps the text for **Put the text back** (`:208-212`). When the phone is
offline the token fetch rejects before any send request exists, yet the
owner reads "may have reached the session; read the transcript before you
write again" (`docs/console.md:340-348`). A 401 on the token fetch becomes
`no_token` (`:64`) and reads as a refusal, while `resultText` shows the
login notice only for `login_required` and `owner_required` (`:47`).
`openComposer` awaits the voice status before it draws anything (`:89-91`),
so Reply, a step-up and Restore look dead for one round trip on a slow
tunnel.

### Evidence 5: the Chat landing

The root route reads the session list, tries only the orchestrator group
(`console/web/views/chat.js:83-92`) and otherwise says "No recorded
conversation is available" (`:94`, `console/web/messages.js:49`, German at
`:1280`), though the selector would list Planner and Lead conversations.
The spec scenario "No recorded orchestrator conversation is available"
(`openspec/specs/console-chat/spec.md:141-145`) forbids starting a
session, reading a pane or exposing another session's transcript; a link
that reads nothing exposes none.

### Evidence 6: `scripts/nogg`'s `ticket` verbs and imports

| Measurement | Result |
|---|---|
| `python3 -I -B -c pass` | 0.014 s |
| compile `scripts/nogg` (20,088 lines) in process | 0.782 s |
| `nogg task-sizing` / `nogg api version` (separate process) | 1.121 / 0.973 s |
| `import concurrent.futures` (with `logging`), three runs | 5.6-6.1 ms |
| `import urllib.parse`, three runs | 2.8-3.0 ms |

A reach analysis by reference search (to be confirmed by an AST check in
the Bead) finds about 663 lines reached only from `nogg ticket`: the
roadmap and queue verbs (`scripts/nogg:7845-7924`), automation
(`:7953-8002`), the dispatcher `console_ticket_command` (`:8859-8939`),
the actor, write, plan, transfer and nested-call helpers (`:9283-9394`)
and release, create, board move and order, review, rework, settings and
link (`:9431-9770`). At 38 µs a line that is about 25 ms of compile on
every other call. Release, rework and settings repeat the same fail-closed
live-Lead check and the same launch and kickoff effects (`:9505-9512` /
`:9524-9527`, `:9672-9678` / `:9684-9690`, `:9723-9729` / `:9735-9746`).
Shared with `api` and must stay: `console_ticket_sources`,
`console_ticket_bead`, `console_ticket_plan_commit`, `_ticket_bd`,
`_ticket_bd_json`, `console_automation_signing` and the roadmap plan
helpers. Tests call `console_ticket_command` and `console_ticket_create`
on the loaded `scripts/nogg` (`scripts/console-queue.test.sh:129`,
`scripts/console-decision.test.sh:111`, `scripts/planning-lock-root.test.sh:141`).
`concurrent.futures` is used at `:446` and `:5462` (the second imports it
again locally); `urllib.parse` only at `:307`.

## Goals and non-goals

Goals:

- A phone owner can select, copy and keep focus in a transcript while it
  polls; a failed load or a busy server does not leave stale alarms.
- A Console read compiles no library module whose source is unchanged.
- One failed fork costs one read; no signal reaches a process ID the
  reader already released.
- A send that never left the phone says so and keeps the draft.
- The Chat landing never claims there is no conversation when one can be
  opened.
- Every `nogg` call other than `ticket` compiles about 660 lines less and
  imports two standard modules less, and the fail-closed live-Lead rule
  exists once.

Non-goals:

- No cross-process compiled-code cache and no change to which caller
  loads a cached entry (PR #853 stays); the reader's code stays in its own
  memory and its children.
- No change to the reader's verb list, channel, bounds or fallback rules,
  and no stdlib pre-import in the reader (see *Proposals*).
- No change to the chat poll pace, the transcript read, the send route,
  the idempotency key or the unverified rule for a send that was posted.
- No change to any `nogg api` document, `ticket` answer, exit code, route
  or stored format.
- Nothing in the doctor group or in dispatch, loops or session wake.

## Decisions

### 1. An unchanged read leaves the transcript alone

`apply` repaints only when something the transcript shows changed: the
kept messages, the older-page boundary, the gaps, the read cursor or the
unread state. A poll answer with no message and no change keeps every
list item, the selection and the focus; times are absolute, so nothing
ages. A new message still repaints and follows the existing scroll rules.
A retry after a failed first read removes that read's error card before
it reads again, and a first failure shows one card. A `busy` answer to a
poll leaves the page as it is and the next tick reads again; a first read
answered `busy` waits the `Retry-After` time and reads once more before it
shows an error.

Alternative: patch the list item by item (rejected: more code for the
same visible result; a new message is rare compared with an empty poll).

### 2. The reader keeps library code in memory and fails one read at a time

At start the reader compiles every non-test module of the running copy's
`scripts/lib` from source, in memory, beside `scripts/nogg`. Before each
fork it checks each module's identity and compiles again any module whose
identity changed; a module it could not compile is left to the child,
which compiles it from source as today. The child's finder and
`scripts/nogg`'s own loader take the inherited code object for a path
whose identity still matches, and otherwise compile from source as
today. The identity used for `scripts/nogg` and for every module adds the
inode change time, which a same-size rewrite or a restored modification
time cannot keep. Nothing is read from or written to a cache or a
`__pycache__`, and a restricted or sandboxed environment still starts no
reader.

A failed `pipe` or `fork` closes what was opened and answers that one
request `refused`, which the Console already runs as a separate process
(`nogg-client.js` `settle`); the reader keeps serving. The reader learns
that a child ended without releasing its process ID (a non-reaping wait),
ends the child's process group at the drain's end or at the deadline, and
only then reaps it, so the group signal can never reach an unrelated
process and nothing the child left in its group outlives the read.

Target (host measurement in the Bead note, never a CI timing assertion):
`api tickets` and `api attention` through the reader about 0.12 s faster,
`api chat` and `api version` about 0.05 s faster; the reader's resident
size grows by at most 15 MB.

Alternative: compile lazily on a child's request (rejected: needs a
channel from child to parent); pre-import the standard library in the
reader (left as a proposal: under load the measured gain, about 30 ms,
was within noise, and it shares module state across reads).

### 3. A send that never left says so

The Reply flow fetches the token before the "may have reached" step. A
token fetch that fails or is not answered 200 ends as "Nothing was sent",
keeps the draft in the composer and keeps nothing for **Put the text
back**; a 401 shows the login notice the page shows elsewhere. Only an
error after the send request was made remains `unverified`. Reply, a
step-up and Restore draw the composer at once with the dictation slot
pending; the slot fills when the voice status arrives, and the status is
read once per opened composer. A second Reply tap while the composer
opens does not draw a second composer.

### 4. The Chat landing names what it can open

When no orchestrator conversation can be read, the landing says that no
Orchestration Agent conversation is recorded and lists the other recorded
conversations the session list names (Planner, Lead, specialist), as
links to their `#/chat/<name>` routes, in the selector's order and
labels. It reads no transcript, starts nothing and does not move to
another route by itself. With no recorded conversation at all it keeps
today's text. German and English texts come from the message table.

### 5. The Board's write verbs leave `scripts/nogg`

The roadmap, queue, automation, plan, transfer, release, create, board
move and order, review, rework, settings and link verbs of `nogg ticket`,
with the helpers only they use, move into one `scripts/lib` module that
only `ticket` loads. They reach `scripts/nogg`'s helpers through a host
object that looks each name up when used, as `scripts/lib/worktree_cli.py`
does, so configuration, `ROOT` and a test's replacement still apply.
Anything `api`, `evidence` or `roadmap` also uses stays.
`console_ticket_command` and `console_ticket_create` stay in `scripts/nogg`
as thin delegates because tests call them there. Inside the move the
three copies of the fail-closed live-Lead check and of the launch and
kickoff effects become one helper each. `concurrent.futures` and
`urllib.parse` are imported in the functions that use them. The
`answer`, `intervene` and `chat-send` verbs stay for a later slice.

Target (host measurement in the Bead note): `scripts/nogg` about 620 lines
shorter and `nogg task-sizing` about 0.03 s faster on the Pi.

The task starts from a develop that holds TASK-AID-003 (PR #918), which
edits `scripts/nogg` and `docs/architecture.md` too; this change and
architecture-improvements-13 are recorded as a Roadmap conflict.

## Proposals (not executable in this round)

- **Operator CLI speed after PR #853 (SPEC-15roo).** No cross-process
  code loading is possible for same-user callers, so the operator's path
  shrinks only with `scripts/nogg`. After Decision 5 the next slices are
  `ticket answer`, `intervene` and `chat-send` (about 360 lines), the
  scattered doctor notes (about 1,030 lines, after PR #918), `session`
  (811), `sync` (361) and `token-usage` (281); `orchestrator` waits until
  the doctor's use of its helpers moved. Each 1,000 lines is about 38 ms.
- **Pre-imported standard library in the reader.** Importing the
  standard modules `scripts/nogg` needs once in the reader saved about
  30 ms a read in two runs, within the load noise of the host; it also
  shares module-level state (random seeds are reset after fork, but
  `logging`, `tempfile` and others hold state). Needs a quiet-host
  measurement and a security look first.
- **Argument rules built per command.** `main` builds 108 parsers with 283
  arguments on every call (26-59 ms measured in process). Building only
  the command that runs would save most of that but rewrites a 520-line
  function every new command touches.
- **Session record retention.** Carried over: every `api chat`,
  `tickets` and `attention` read decodes 1,073 session records (about
  0.19 s profiled), the largest remaining cost of a phone poll; the Pi
  transcript check needs the full list. `session list --all` promises the
  whole history, so retention needs a Product Owner decision.
- **A configurable VAPID subject (SPEC-kspti).** Carried over a fourth
  time: the fixed subject `https://github.com/JoMe92/nogging`
  (`console/server/notifications/push.js:24`) is a valid contact URL; a
  configurable one needs a configuration key and a field in
  `nogg api version`. Low value while one owner runs the host.
- **Duplicated Console command set-up.** The `evidence`, `roadmap conflict`, `ticket` and `planner`
  commands each repeat the Beads environment, the clock, the caller class
  and the source error (`scripts/nogg:7725-7758`, `:7767-7795`,
  `:8865-8898`, `:9113-9177`); one helper would remove about 30 lines once
  Decision 5 has landed.

## Seen, not acted on

- **Per-owner subscription cap (SPEC-kspti).** Still bounded: a
  subscription is stored per device (`console/server/notifications/subscriptions.js:22`,
  `:49-58`), only an active device can store one and only active devices
  are listed (`:60-79`), a revoke removes it
  (`console/server/planner/owner.js:305-306`), and an owner holds at most
  8 active devices and 32 entries, 16 owners per project (`owner.js:31-37`).
- **Child standard error to `/dev/null` (SPEC-h84kh).** The
  separate-process path also discards standard error
  (`console/server/nogg-client.js:368`); no diagnostic the Console used is
  lost.
- **The reader switched off for good after three failures.** Deliberate
  (architecture-improvements-12 Decision 1, *Fallback*); Decision 2 makes
  a failed fork no longer count as one.
- **Planner plan handler left `busy` on a throw (SPEC-99iww).** Already
  fixed: `console/web/views/planner.js:241-247` resets it in `finally`.

## Rollout and recovery

No stored format changes. Each decision is local and reverting its commits
restores today's behaviour; the Console's `NOGG_CONSOLE_READER=0` switch
still turns the reader off. TASK-AIG-002 is `[security]` and needs a
security review before merge. TASK-AIG-005 starts after PR #918 is on
develop. The live phone acceptances (TASK-CAX-010, TASK-CCU-002,
TASK-CVS-004) can run before or after this change.
