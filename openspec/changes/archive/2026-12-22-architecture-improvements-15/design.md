# Design: architecture-improvements-15

## Context

Round fifteen of the Product Owner's standing order (2026-12-15): with no
startable work, review the architecture and plan improvements in speed,
security, UX/UI and maintainability. Focus of this round: the CLI's speed
on the Pi, size and duplication in `scripts/nogg` and `scripts/lib`, and
the Console server's robustness. Measured on raspberrypi (Raspberry Pi 5,
aarch64, 4 cores, Python 3.13.5, Node 22.23.2, Git 2.47.3), develop
`0a5fb152`, 2026-12-16, load average 0.2-1.6; medians of five runs unless
named. Profiled figures (cProfile) are larger than unprofiled ones and
are marked.

Discoveries verified: SPEC-vzlh5 (three reader follow-ups), SPEC-kspti
(per-owner subscription cap, VAPID subject), SPEC-15roo (operator
speedup). The console-chat-ux-1 chain (TASK-CPX-001 to 008) is editing
`console/web/views/chat.js`, `console/web/chat-reply.js`, the chat CSS,
`console/web/messages.js` and `scripts/lib/console_api_chat.py`; nothing
here touches them.

## Evidence

### Evidence 1: lifecycle hooks compile the whole CLI

A supervised Claude session gets one hook per lifecycle event, each
`scripts/nogg session emit <event>` (`scripts/nogg:3781-3791`):
`UserPromptSubmit` → `turn_start`, `Notification` → `needs_input`,
`StopFailure` → `turn_error`, `SessionEnd` → `session_end`, and `Stop` →
`turn_end --guard`. Codex installs only `turn_end --guard --runtime codex`
(`scripts/lib/session_hooks.py:25-28`). A supervised Pi session runs
`session emit` for `turn_start`, `turn_end`, `turn_error`,
`guard_continue`, `needs_input` and `session_end`, one after another
(`.pi/extensions/nogging-lifecycle.ts:681-700`, `:794-846`).

`session emit` (`scripts/nogg:12576-12609`) reads the hook's standard
input, keeps a whitelist of fields, redacts it and appends one line to the
session's own events file; only `turn_end --guard` runs the stop check
(`session_stop_guard`), and only an Antigravity session takes the
Antigravity path. The work it does needs `session_signals`,
`session_pause`, the redaction rule, the configuration's
`session_state_dir` and the main checkout; none of the other 18,000 lines.

The launcher compiles `scripts/nogg` from source for every caller except
a restricted one (`scripts/lib/nogg_launch.py:74-85`, PR #853). All 659
session records created in December are `trusted` (270 Pi, 187 Claude,
152 Codex Leads; 49 planners; one orchestrator). Measured:

| Call | Median |
| --- | --- |
| `session emit turn_start`, trusted caller | 0.833 s |
| the same, restricted caller (cached code) | 0.218 s |
| compiling `scripts/nogg` alone | 0.621 s |

Claude runs `UserPromptSubmit` before it takes the prompt, so a trusted
Claude session waits about 0.8 s on every prompt. The main checkout's
event files hold 4,054 hook-written events (2,467 `turn_end`, 1,277
`turn_start`, 227 `needs_input`, 48 `session_end`, 35 `guard_continue`);
376 to 938 events a day were written over the last six days, and a hook
that records nothing (a filtered event) costs the same call.

The launcher already answers the commit checks from their library module
without compiling `scripts/nogg` (`nogg_launch.py:56-63`, `:599-660`): the
plain form only, anything else to the full CLI, the root and configuration
read as `scripts/nogg` reads them.

### Evidence 2: the secret-redaction rule is copied

`scripts/nogg:3468-3518` holds `SECRET_NAME_RE`, `NON_SECRET_NAMES`, the
linear `name=value` scrubber and its patterns; `:3967-3982` the cached
secret values and `redact`. `scripts/lib/loop_config.py:54-101` holds a
copy of every one of them ("this module is shipped standalone, so it
cannot import them, and the two must stay in step"), and `scripts/nogg`
says "`scripts/lib/loop_config.py` carries a copy" (`:3489`). Both live in
`scripts/lib`'s directory now, and library modules import each other
(`loop_runner.py:141`, `console_api_health.py:295`). The hook path of
Evidence 1 needs the same rule without `scripts/nogg`.

### Evidence 3: two readers, and three ways a reader still stops (SPEC-vzlh5)

`nogg console service run` creates a client for its version and caller
checks (`console/bin/nogg-console.js:179-180`), then `serve` creates
another (`:218-219`); each client starts its own reader on its first read
and never closes it. The running service shows two reader processes, both
children of the Console, 75,744 kB and 75,728 kB resident. `nogg console
login` and the other service actions also start one (`:313-314`) for one
or two reads. A version check through a fresh client took 1,269, 1,278
and 1,453 ms with the reader and 836, 855 and 1,123 ms without it
(`reader: null`): a fresh reader compiles `scripts/nogg` and all library
modules before it forks.

The reader catches `OSError`, `SyntaxError` and `ValueError` around each
compile (`scripts/lib/nogg_reader.py:96`, `:139`, `:325`), and the library
compile before each fork (`:142`) has no guard of its own. Python 3.13.5
raises `MemoryError` ("Parser stack overflowed") for `x=` followed by
200,000 unary minus signs and `RecursionError` ("maximum recursion depth
exceeded during compilation") for `x=1` followed by 300,000 `+1` terms;
either escapes `serve` and ends the reader, and the Console then reruns
every waiting read as a separate process.

`pump` calls `finish` when the pipe reaches its end (`:200-201`), and
`finish` waits for the child with `exited(block=True)` (`:181`). A child
that closes its standard output and keeps running (or one whose output
pipe is closed by something it ran) holds the whole reader in that wait:
no other read is pumped and no deadline is checked until the Console's
own timer gives up on the reader (`console/server/nogg-client.js:199-200`)
and counts a failure. The `ReaderUnitTests` class follows the
`if __name__ == "__main__"` block (`scripts/lib/nogg_launch_test.py:912-916`),
so running the file directly skips it; discovery still runs it.

### Evidence 4: the `api` verbs are compiled by every call (SPEC-15roo)

`scripts/nogg` has 18,478 lines; compiling it takes 0.621 s (minimum of
five) of a 0.831-0.899 s `nogg task-sizing` (minimum and median of
seven), 34 µs a line. A reach check over the module's top-level
definitions (removing `console_api_command` from the call graph of
`main` and the module body) finds 1,036 lines in 41 definitions that only
`nogg api` reaches: the session, routing and capability reads
(`scripts/nogg:7366-7510`), the ticket sources, results and checks
(`:7512-7722`), questions, receipts and interventions (`:7848-8044`),
attention, delivery, insights, work record, health, discoveries, graph,
usage, release, plan, diff and ticket reads (`:8371-8711`), the plan
commit (`:9114-9132`), the verb dispatcher (`:9136-9314`) and loops
(`:9315-9332`). The session classifier closure is written twice
(`:7580-7587`, `:8527-8534`). Eight of the 41 are named by tests or other
modules (`console_api_watch`, `console_api_detail`,
`console_ticket_sources`, `console_usage_data`, `console_ticket_plan_commit`,
`console_automation_signing`, `AUTOMATION_STATE`, `archive_ready_changes`).
The host pattern for moved commands exists (`scripts/lib/worktree_cli.py:1-13`,
`scripts/lib/ticket_cli.py`).

The reader is unaffected: its children take inherited code for every
library module (architecture-improvements-14 Decision 2).

### Evidence 5: `dataclasses` at start

`from dataclasses import dataclass, field` (`scripts/nogg:19`) pulls in
`inspect` and `dis`. Importing `scripts/nogg`'s standard modules with
and without it differs by 15.3 ms (median of 15); `socket`, `uuid`,
`getpass` and `base64` together add 3.6 ms more and have 11, 7, 3 and 1
uses. The three users are two frozen value classes and the pane adapter
(`:1686-1702`, `:3329-3352`); nothing compares, hashes, copies or converts
them with `dataclasses` functions. For `nogg task-sizing` no library
module imports `dataclasses`.

### Evidence 6: the push contact (SPEC-kspti)

The VAPID JWT's `sub` is the constant `https://github.com/JoMe92/nogging`
(`console/server/notifications/push.js:24`, `:78`). RFC 8292 §2.1 asks
for a contact of the application server's operator. Configuration
reaches the Console only through `nogg api version`
(`scripts/lib/console_api.py:43-53`, `scripts/nogg:9156-9157`), as
`console.notifications` does today.

## Goals and non-goals

Goals:

- A lifecycle hook that needs no stop check costs about a fifth of
  today's call for a trusted session, writing the same line.
- One secret-redaction rule in the code base.
- The Console runs one reader, only while it serves, and no compile
  failure or early-closed output stops it or stalls other reads.
- Every `nogg` call other than `api` compiles about 1,000 lines less and
  imports `dataclasses` no longer.
- A consumer host can name its own push contact.

Non-goals:

- No cross-process compiled-code cache and no change to which caller
  loads a cached entry (PR #853 stays).
- No change to the stop check (`turn_end --guard`), the Antigravity path,
  the event schema, the events file or its rotation.
- No change to the reader's verb list, channel, bounds, fallback or the
  Console's three-failure rule.
- No change to any `nogg api` document other than one added `version`
  field, any exit code, route or stored format.
- No feature for dispatch, loops, session wake or Antigravity.

## Decisions

### 1. A hook without a stop check is answered from a library module

A new library module holds the event append of `session emit`: the
supervised session's name, the bounded standard input read, the field
whitelist through `session_signals`, the redaction, the store choice
(the canonical store for the session's own record, else the checkout's)
and the append with rotation, set-aside and `O_NOFOLLOW | O_NONBLOCK`.
`scripts/nogg`'s `session emit` calls it for every event it does not
handle itself, so the rule is written once.

The launcher serves `session emit <event>` with at most `--runtime
<claude|codex|pi>` itself, when the module and configuration are
readable, before reading `scripts/nogg`, in the way it serves the commit
checks. It leaves to the full CLI: `--guard` on `turn_end`, an
Antigravity session, help, any other option or argument, a missing
module, an unreadable configuration, a repository whose main checkout it
cannot tell from the `.git` files without a process, and a Claude
orchestrator's `turn_end` (which also records `context_tokens`). On any
of these nothing has been written yet. The library modules it loads
follow today's trust rule: a trusted caller compiles them from source,
only a restricted caller uses a cached entry.

Expected cost: Python's start, the launcher, about 1,900 library lines
compiled and no Git process; target at most 0.25 s median for a trusted
caller on the Pi, recorded in the Bead note, never a CI timing assertion.

Alternatives: a cached `scripts/nogg` for trusted callers (rejected: PR
#853's review; same-user sessions cannot be kept from forging it); a
shell-only hook (rejected: the redaction and the whitelist would be
written a second time); a long-lived event daemon (rejected: a new
service and socket for an append).

### 2. One secret-redaction rule

The secret-name patterns, the non-secret names, the linear `name=value`
scrubber, the environment-keyed secret values and `redact` move into one
library module. `scripts/nogg` keeps its names as thin bindings (tests
and other modules call them), and `scripts/lib/loop_config.py` imports
the rule instead of its copy. Output is unchanged: a parity test runs the
existing redaction cases through every entry point.

### 3. One reader, only while serving; no failure stops it

`service run` checks the version and the caller with a client that runs
no reader, and `serve` keeps the one client with a reader for the life of
the server. `login` and every service action other than `run` use no
reader. The reader treats any `Exception` from reading or compiling a
library module as "left to the child", and any `Exception` from
compiling `scripts/nogg` as a refusal of that one read, so `RecursionError`
and `MemoryError` stop nothing. When a read's output ends before its
child has exited, the read stops being pumped and waits in the same tick
loop as the others: it is finished when the child exits, and at its
deadline the group is ended and it is answered `timeout`, as today. The
reaped-after-group-ended order of architecture-improvements-14 Decision 2
stays. `ReaderUnitTests` moves above the `__main__` guard.

Alternative: one shared client module-wide (rejected: one-shot commands
would then start a reader they do not need).

### 4. The `api` verbs leave `scripts/nogg`

The 41 definitions only `api` reaches move into one library module that
only `api` loads, reaching `scripts/nogg`'s helpers through a host object
that looks each name up when used (as `scripts/lib/ticket_cli.py` does).
The eight names tests or modules use stay as thin delegates. The session
classifier closure is written once. Anything another command also uses
stays. The moved set is confirmed by an AST reach check in the Bead.
Without the module `nogg api` fails naming it and every other command
runs. Answers are byte-identical: the existing Console API suites run
unchanged.

### 5. `scripts/nogg` imports `dataclasses` no longer

The two frozen value classes and the pane adapter become plain classes
with the same fields, defaults, equality and immutability where they had
it; `socket`, `uuid`, `getpass` and `base64` are imported in the
functions that use them. Target: about 15 ms less per call on the Pi.

### 6. The operator names the push contact

`console.notifications_contact` holds a `mailto:` address or an `https:`
URL without credentials, at most 256 characters, with no space or
control character; `nogg api version` reports it as
`notifications_contact`, or `null` for an unset or any other value, and
the Console signs with it when it is set and with today's constant
otherwise. Read at Console start, like `console.notifications`.

## Proposals (not executable in this round)

- **The stop check without the CLI.** `turn_end --guard` (Claude `Stop`,
  Codex) still compiles `scripts/nogg`, because `session_stop_guard`
  reads Beads and the session's work. After Decision 1 it is the one
  per-turn hook left at 0.8 s for a trusted session; moving it needs the
  completion check's reach measured first.
- **Separate-process reads end their group.** A Console read run as a
  separate process (`console/server/nogg-client.js:242-264`) is spawned
  in the Console's group and only its own process is signalled at a
  deadline, so a `bd` or `git` it started runs on to its own bound. The
  reader and the recognizer already end a group (`:726-745`). Spawning
  detached needs a rule for children still running when the Console
  stops in a terminal; the reader path makes this rare.
- **Further moves out of `scripts/nogg`.** After Decision 4, the next
  single-command groups by reach are `recover` (613 lines), `orchestrator`
  (593, after the doctor's use of its helpers), `sync` (422), `planner`
  (319) and `token-usage` (300); `session` (697) only with the hook path
  of Decision 1 settled. Each 1,000 lines is about 34 ms.
- **Argument rules built per command.** Carried over: `main` builds 134
  parsers (profiled 0.117 s in process with `main`, about 0.07 s of it in
  `add_parser`); building only the chosen command would save most of
  that but rewrites a 694-line function every new command touches.
- **Pre-imported standard library in the reader.** Carried over; needs a
  quiet-host measurement and a security look first.
- **Session record retention.** Carried over; needs a Product Owner
  decision (`session list --all` promises the whole history).

## Seen, not acted on

- **Per-owner subscription cap (SPEC-kspti).** Still bounded: one
  subscription file per device (`console/server/notifications/subscriptions.js:22`),
  only active devices are listed (`:60-79`), a revoke removes it, and an
  owner holds at most 8 active devices and 32 device entries, 16 owners
  (`console/server/planner/owner.js:31-37`). A separate cap would never
  be reached.
- **Console server timers and promises.** The housekeeping timers catch
  their own errors (`console/server/grants.js:79-113`,
  `console/server/routes/planner.js:130-139`,
  `console/server/routes/notifications.js:83`), the request handler
  answers 500 on a throw (`console/server/server.js:47-55`), the send
  promise cannot reject (`console/server/chat-send.js:249-283`), and
  streams are capped and cut off when they fall behind
  (`console/server/routes/events.js:10-12`, `:78-86`). No unhandled
  rejection path was found.
- **Exact duplicate functions in `scripts/lib`.** An AST hash of every
  function of six lines or more finds four pairs of 8-9 lines
  (`console_api_work_record.py:67` / `console_api_insights.py:45`,
  `planner_claude.py:429` / `planner_codex.py:280`,
  `console_ticket_review.py:342` / `console_ticket_settings.py:205`, and
  the classifier of Evidence 4). Below the cost of a task apart from the
  one Decision 4 folds.

## Rollout and recovery

No stored format changes. Each decision is local, and reverting its
commits restores today's behaviour; the hook path falls back to the full
CLI whenever its module is missing, and `NOGG_CONSOLE_READER=0` still
turns the reader off. TASK-AIH-001 and TASK-AIH-005 are `[security]` and
need a security review before merge. TASK-AIH-001, TASK-AIH-003 and
TASK-AIH-004 edit different parts of `scripts/nogg`, and TASK-AIH-005
edits the `version` branch that TASK-AIH-003 moves; whichever merges
later rebases. TASK-AIH-001, TASK-AIH-002 and TASK-AIH-003 all edit
`docs/architecture.md` (*The CLI launcher*).
