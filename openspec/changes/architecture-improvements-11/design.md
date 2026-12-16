# Design

## Context

v3.30.0 made the Console the phone chat hub: Chat with the orchestrator,
one "Wartet auf dich" list, content-free notifications, the plan and diff
readers and a first-run guide (console-agentic-ux, TASK-CAX-001 to 009).
The tenth review's TASK-AIX-001 is merged (PR #892) and TASK-AIX-002 is in
review; this round does not plan in `scripts/lib/console_api_diff.py` or in
`console_diff_data` of `scripts/nogg`, which TASK-AIX-002 edits. TASK-CAX-010
is the Product Owner's live phone acceptance and is not planned here.

This round reviewed the phone journey for friction and correctness gaps the
code or a reproduction shows, measured the Console's cost on the delivery
host, and verified the open discoveries the orchestrator named:

- SPEC-ncitn (TASK-CAX-001): `waiting.js` accepts keys for rows that do not
  exist; `untilOf` accepts any future date; `waiting-dismiss.js` falls back
  silently after a failure.
- SPEC-95wiz (TASK-CAX-004): `console_plan_data` reads a whole Git object
  before it cuts.
- SPEC-kspti (TASK-CAX-008): no explicit per-owner subscription cap;
  `VAPID_SUBJECT` is not configurable.
- SPEC-hsd78 (TASK-AIX-001): chat-send, chat-voice and pi-search are not in
  the shared hidden-character fixture loop; two server checks stay narrower.
- SPEC-84vgo (TASK-CAX-006) and SPEC-6cr8m (TASK-CAX-005): diff-comment test
  gaps and the sensitive-name list.
- SPEC-15roo (TASK-AIS-001): the operator CLI speedup was not delivered.

Measurements were taken on the delivery host (raspberrypi, 4 cores, 16 GB,
Python 3.13.5) on 2026-12-16, in the main checkout `/home/jome/src/nogging`
on develop `4152c324`, with the load average stated. Browser-side
reproductions ran the modules of this planning worktree, which is the same
commit, under Node with stand-in `fetch` and storage.

## Evidence and priority

The tasks are ordered by value: what the owner sees wrong on every use
first, then cost on the host, then gaps that need a failure or a paste to
show.

### Evidence 1: a notification counts raw attention items, the list counts rows

`summaryOf` counts every attention item of a "Braucht dich" group
(`console/server/notifications/notifier.js:22-26`) and the summary route
returns it (`console/server/routes/notifications.js:112-116`); the service
worker shows that number (`console/web/sw.js:46-49`). A push is triggered
by any attention item whose key was not seen in the previous read
(`notifier.js:63-65`, `:71`). The list and the phone count instead collapse
repeated records into one row per Bead or ticket, omit stale and internal
signals (`console/web/waiting-model.js:99-150`) and then apply the owner's
dismissals and deferrals (`console/web/waiting-dismiss.js:180-187`).

Reproduction on the live reads of 2026-12-16 (`nogg api attention`,
`nogg api tickets`, load 0.5): `summaryOf` gives `{needs_you: 86, info: 0}`
(72 decision, 14 review items); `waitingRows` gives 22 rows, 8 of them
asking the owner to act. The push would read "Wartet auf dich: 86" and open
a list of 22. A new item of a kind the list omits (for example a further
stopped-session signal of a Bead that already has a row) triggers a push
that adds no row.

### Evidence 2: an open Chat page starts one `nogg` process every 3 s

`console/web/views/chat.js:22` sets `POLL_MS = 3000` and `:238` polls at
that pace for as long as the page is visible; each poll is one
`GET /api/v1/chat/<name>/events?cursor=n` (`:161-167`), and the route
starts one `nogg api chat` per request with no sharing between browsers
(`console/server/routes/chat.js:52-56`). Measured: `nogg api chat
nogg-orchestrator-nogging --cursor <newest>` took 1.30 s wall and 1.25 s
user CPU, three runs, load 0.2; of that, compiling `scripts/nogg` alone
takes 0.76 s (Evidence 7). A visible, quiet Chat page therefore spends
about 20 × 1.25 s = 25 s of CPU per minute, 42 % of one core, 10 % of the
host. The Console itself was idle at the same time (1 tick of CPU in
120 s with no browser open), so this cost is the poll's alone. The
attention feed (30 s) and the tickets and delivery feeds (60 s) are shared
by every browser through the server's refreshers and cost far less.

### Evidence 3: a failed dismissal stays hidden; the host takes any return time

`send` sets the optimistic map before the request (`waiting-dismiss.js:81`)
and, on a failure, records it and reads the owner's entries again
(`:88-91`). `sync` changes nothing on a 5xx (`:110-116`), so the optimistic
map stays. Reproduced under Node: save answered 500 and read-back 503
leaves `current().has(key) === true`, mode `owner`, failure shown; the row
is hidden on this device while the host never stored it, and returns on
the next good read, so the count jumps. A 403 or 409 switches to local mode
and drops the click, which the "where" line then states.

On the host, `untilOf` accepts any parseable time (`waiting.js:45-51`): a
deferral to the year 9999 is a dismissal that never returns with the
revision, and one in the past only occupies a slot. When the record is
full, the oldest entries are dropped first (`:80`), so expired deferrals
can push out live dismissals. The longest deferral the page offers is one
day (`console/web/workspace-inbox.js:29-33`).

The notification tap navigates the first window of the Console's origin,
including uncontrolled ones (`sw.js:58-64`); `WindowClient.navigate`
rejects for a window this worker does not control, and the tap then neither
navigates nor focuses.

### Evidence 4: a pasted hidden character in a diff comment blocks the reject

`clean` in `console/web/diff-comments.js:63` only normalises carriage
returns; `commentOf` (`:66-73`) keeps every other character, and
`quoteComments` splits only on line feeds (`:124-140`). Reproduced: a
comment `Bitte<U+2028>so nicht<U+200B>.` is quoted as
`> a.js:3: Bitte<U+2028>so nicht<U+200B>.`, which the reject note check
refuses in the browser (`console/web/ticket-review.js:64-65`) and on the
server (`console/server/actions.js:89`, `:231`). The owner sees "invisible
characters" and cannot see where. Text pasted on a phone carries such
characters often. A comment path is made one line (`oneLine`) but not
stripped of other hidden characters (SPEC-84vgo).

The changes page shows its comments panel only when the ticket read yields
a plan commit (`console/web/views/changes.js:123-124`); otherwise, and when
the ticket read fails, the panel is absent and the lines are not
commentable without a word why (SPEC-84vgo).

### Evidence 5: an unverified send clears the composer

`chat-reply.js:197-202` sets `draft = ''` for every answer with a `result`,
`unverified` included, and on a network failure, which is reported as
`unverified` (`:198-200`). The result text says the message may have
arrived and the owner should read the transcript before writing again
(`console/web/messages.js:1309`). The draft lives only in page memory by
design (`:15-16`), so the text is gone for good.

The guide's last step links `#/reviews` and says "Prüfungen öffnen"
(`console/web/onboarding.js:15`, `messages.js:2136`), and the release step
says "Board öffnen" (`messages.js:2130`), while the phone bar names
"Wartet auf dich" and "Arbeit" (`console/web/router.js:55-61`); the Reviews
section no longer exists since TASK-CAX-001.

### Evidence 6: the plan read holds a whole object before it cuts

`console_plan_data`'s `git` helper runs `subprocess.run(...,
capture_output=True)` and slices `stdout` afterwards
(`scripts/nogg:8836-8843`); `blob` asks for at most `READ_BYTES` (1 MiB,
`scripts/lib/console_api_plan.py:32`) but the whole object is read first.
Reproduced in a temporary repository whose `develop` holds a 190 MB
`openspec/changes/big/design.md`: the whole read peaked at 393 MB resident,
a pipe read that stops at 1 MiB and ends the process at 11 MB (SPEC-95wiz).
The diff read has the same pattern (`console_diff_data`), but TASK-AIX-002
edits that function now; it is left for after its merge (*Proposals*).

### Evidence 7: the speed of a `nogg` call is its compile

`python3 -c 'compile(open("scripts/nogg").read(), ...)'` takes 0.76 s; the
interpreter alone 0.015 s; `nogg api version` 0.97 s, `api attention`
1.65 s user, `api tickets` 1.70 s user, `api delivery` 1.38 s user (load
0.5-0.7). PR #853 deliberately compiles from source for every caller but a
restricted one, because a same-user session can plant or forge a shared
cache (SPEC-15roo). Every Console read pays the compile.

## Goals and non-goals

Goals:

- A notification and the list it opens show the same count and the same
  new rows.
- A quiet Chat page costs a fifth of today or less, and a reply still
  shows within seconds while a conversation moves.
- The waiting list never shows a state the host did not store; the host's
  record holds only plausible return times.
- A diff comment never blocks the reject it is quoted into.
- An owner never retypes an unverified message.
- The plan read's memory is bounded by its own limits.

Non-goals:

- No change to the notification payload (empty), its German text, the push
  allow-list or the opt-in.
- No change to the chat's authority, confirmation, idempotency or the rule
  that a draft never reaches storage.
- No server-side check that a waiting key names a live row (see
  *Seen, not acted on*).
- No change to `scripts/lib/console_api_diff.py` or `console_diff_data`.
- No cross-process code cache, no resident `nogg` process in this round.

## Decisions

### 1. The notifier uses the waiting rows

The server imports the pure row model `console/web/waiting-model.js`, as it
already imports `console/web/hidden-chars.js` and `console/web/live-state.js`;
it loads under Node without a browser global (it ran so in the reproduction
of Evidence 1). A row of level `act` is "Braucht dich", a row of level `watch` is
"Info". The notifier keys what it has seen by row key and revision, so a
new row, or a row whose revision changed, is new; a raw item that adds no
row is not. The summary route answers, for the calling device's owner, the
rows left visible after that owner's own waiting record, counted as
`{needs_you, info}`, and the service worker shows `needs_you + info`,
which is the number the phone bar shows beside "Wartet auf dich". The
chosen kind decides only which new rows trigger a push: "Braucht dich" a
new `act` row, "Info" any new row.

The notifier reads the attention answer as today (that refresher is awake
while a subscription exists) and takes the delivery and tickets answers the
Console already holds without waking their refreshers; when none is held,
the rows are built without them, as the phone does before its first read.
Waking two more refreshers for every subscription would add about 5 % of
one core with no browser open (Evidence 7).

Alternatives: count in the browser only (the worker loads no module and
must not read pages); a second model on the server (two rules for one
count drift again).

### 2. The Chat page reads fast only while the conversation moves

The page keeps 3 s while the conversation moved in the last two minutes:
a new message arrived, the owner sent, or the page became visible or was
opened. After two quiet minutes it reads every 15 s. A new message, a send
or a return to the page brings back 3 s at once and reads immediately. The
Chat route shares one running read between requests for the same session,
direction and cursor. On a quiet page this is 4 reads a minute instead of
20, about 8 % of one core instead of 42 %; the first message after a quiet
spell appears within 15 s, the ones after it within 3 s.

Alternatives: a long-lived `nogg api chat --follow` (a new verb and a
process per browser; larger, and the compile still runs once per page);
watching the transcript file in the Console (the Console reads Nogging
state only through `nogg`, design Decision 2 of nogging-console).

### 3. The waiting list never hides what the host did not store

When a save fails, the page restores the entries it had before the click
unless a read-back after the failure succeeded, and the warning stays. The
host refuses a return time that is not after the request time or is more
than seven days ahead (400 `bad_request`, the existing refusal shape), and
when the record passes its bound it drops expired deferrals first, then the
oldest entries. A single entry beyond its own bounds is refused as today;
this also states the reading of the agentic-ux scenario "beyond the entry
or size bound" that SPEC-ncitn asked to reconcile. The worker's tap falls
back to focusing an open window and then to opening a new one when
navigating the window is refused.

### 4. Comments are cleaned where they are made

A comment's text loses hidden characters through the shared rule
(`console/web/hidden-chars.js`), keeping line feeds and tabs, with line and
paragraph separators turned into line feeds, when it is saved, read from
storage and quoted; its path is cleaned the same way after `oneLine`. The
changes page shows a short hint instead of the panel when there is no plan
commit or the ticket could not be read, and lines are then not offered as
commentable.

### 5. An unverified send offers its text back

After an `unverified` result the composer stays empty, but the result
offers "Text wieder einsetzen", which puts the exact unsent text back into
the composer without sending. The text stays in page memory only, as the
draft does, and is dropped when the page is left or a later send succeeds.
`started` and `queued` keep clearing it. The guide's links name the page as
the phone bar or the More drawer names it and open the same address.

### 6. The plan read stops at its bound

`console_plan_data` reads Git's output through a pipe up to its limit plus
one byte, then ends the process, under the same timeout and environment;
the `whole` file list keeps refusing an over-long list. The answer and its
`truncated` marks do not change.

## Proposals (not executable in this round)

- **A Console-owned resident reader (SPEC-15roo).** The Console could start
  one long-lived `nogg` reader process from source and send it its read
  verbs over a pipe, so the 0.76 s compile is paid once per Console start,
  not per read (Evidence 7). The code is compiled in a process the Console
  starts and holds; no file is cached, so the planted-cache argument of
  PR #853 does not apply. Open questions before it can be a task: module
  state that today lives for one call (configuration read at import, the
  caller proof through process ancestry), memory over days, and how a
  crashed reader is restarted. It needs its own design and security review;
  Decision 2 removes the largest single caller meanwhile.
- **Bounded reads for the diff read.** Once TASK-AIX-002 is merged, the
  same pipe read of Decision 6 and one deadline for the whole request apply
  to `console_diff_data` (SPEC-6cr8m).
- **A configurable VAPID subject (SPEC-kspti).** `VAPID_SUBJECT` names
  Nogging's repository for every install
  (`console/server/notifications/push.js:24`). A consumer may want its own
  contact; a `console.notifications_subject` key read like
  `console.notifications` would do it. Low value while one owner runs the
  delivery host.
- **The Claude guard as a small boundary module (SPEC-15roo).** The guard's
  0.29 s floor is executing the compiled `scripts/nogg` module; a guard
  decision in a small `scripts/lib` module would cut it.

## Seen, not acted on

- **Waiting keys for rows that do not exist (SPEC-ncitn).** The rows are
  built in the browser from three reads; the host cannot tell a live key
  from a dead one without building them itself. Only the owner's own
  enrolled devices can write the record, it is bounded to 500 entries and
  64 KiB, and after Decision 3 expired deferrals leave first. No rate limit
  is planned.
- **Per-owner subscription cap (SPEC-kspti).** Verified bounded: one
  subscription per device file (`subscriptions.js:22`), at most 8 active
  devices per owner (`console/server/planner/owner.js:36`) and 16 owners
  (`:31`); a revoked device's subscription is removed and never listed
  (`subscriptions.js:37-45`, `:72-76`). At most 128 subscriptions exist.
- **Overlapping notifier ticks.** Eight devices at the 10 s push timeout
  can make one tick outlast the 60 s interval. The next tick then runs
  beside it; `seen` and the per-device push time are set before each send,
  so no device is pushed twice inside its gap. No change.
- **The sensitive-name list (SPEC-6cr8m).** `credentials.json`, `.npmrc`,
  `*.p12` and `*.pfx` are in `SENSITIVE_NAMES` on develop
  (`scripts/lib/console_api_diff.py:41`).
- **Narrower server checks (SPEC-hsd78).** `actions.js` refuses only format
  characters in a ticket title, description and move reason
  (`console/server/actions.js:116-118`, `:128`), but `nogg ticket create`
  refuses control characters in the title itself
  (`scripts/lib/console_ticket_board.py:85`), so nothing reaches a Bead.
  The planner path check (`console/server/nogg-client.js:328`) passes DEL,
  C1 and U+2028 to `nogg planner source`, which reads only a project path.
  The fixture loop covering chat-send, chat-voice and pi-search is test
  consistency only. Worth one small task in a later round; lower value
  than the six here.
- **German strings in `sw.js` and `diff-comments.js`.** `sw.js` copies two
  message-table texts and a test keeps them equal; the diff quote heading
  is agent-bound text and stays English.

## Rollout and recovery

Every task is a Console or `nogg api` change without a stored-format
change: the owner's waiting record keeps its shape, and entries with a
return time outside the new bound that are already stored stay readable and
expire or are dropped first. Reverting a task's commits restores today's
behaviour. TASK-AIL-001, TASK-AIL-003 and TASK-AIL-006 are `[security]`
and need a security review before merge. TASK-CAX-010 (live acceptance)
can run before or after this change; if after, it records the new
notification count.
