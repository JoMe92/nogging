# Nogging Console API v1

`nogg api` is a read-only JSON interface. One-shot calls print one UTF-8 JSON
document. Successful documents contain `api_version`, UTC `generated_at` and
`data`; failures contain the same envelope and an `error` with a stable `code`
and one-line `message`. Exit codes are 0 for data, 1 for an error document and
2 for invalid usage. Fields may be added within v1; clients ignore unknown
fields. A new read verb is additive within v1. A field removal or changed meaning
requires a new API version; release version bumps follow the repository's release procedure.

## Hidden characters

Every verb cleans text it answers with one rule, held in `scripts/lib/hidden_chars.py` (and, for the
Console scripts and the Console server, in `console/web/hidden-chars.js`): a hidden character is any character of Unicode
category `Cc` (control), `Cf` (format: bidi marks, embeddings, overrides and isolates, zero-width
marks, the soft hyphen U+00AD, U+180E, U+2060-2064, the byte-order mark, U+FFF9-FFFB and the tag
characters), `Zl` or `Zp` (line and paragraph separator). Each place keeps its own choices: whether a
line feed or a tab survives, whether a hidden character is removed, replaced by a space or refuses
the input (a chat message, guidance or an answer is refused), and its length limits. A zero-width
joiner is a format character too, so a joined emoji shows as its parts. A Console script cleans
before it sends, and `nogg` cleans again. The Console server takes the same rule for what only it
cleans (planner artifacts and context, interview answers, drafts, device labels, audit lines) and for
what it refuses (a chat message, a reject note, an automation reason, a search query); the local
search approval refuses private-use, unassigned and non-space whitespace characters on top of it.

## version

`nogg api version` reports `supported` API versions, the Nogging package
version, canonical repository `root`, `console_state_dir`, and `notifications`
(`true` only when `console.notifications` is literally `true`), and
`notifications_contact` (`console.notifications_contact` when it is a `mailto:`
address or an `https:` URL without credentials, at most 256 characters, with no
space or control character; else `null`). The Console
stores its own state only under that directory. In an installed repository the
version is the one the installer recorded as `nogging_version` in
`.nogging/config.json` (`unknown` when none is recorded); a `package.json` of
the repository itself is never read as Nogging's.

## caller

`nogg api caller` reports whether the process has Nogging's supervised-session
proof. When true, `name` and `role` identify the session. `operator_terminal`
reports the existing operator-terminal check as `ok`, with a `reason` when it
refuses. A supervised session does not count as an operator terminal.

`class` is the caller class, decided in `nogg` from the proven session record
alone:

| Class | When |
|---|---|
| `orchestrator` | the ancestry-proven session has role and profile `orchestrator`, the command floor lifted, and is this checkout's `nogg-orchestrator-<slug>` |
| `session` | any other proven session (Lead, planner, specialist, loop) |
| `operator` | no session is proven and the operator-terminal check passes |
| `unknown` | anything else: an ambiguous proof, a session name in the environment that ancestry does not confirm, a shell that is not an operator terminal |

`NOGG_SESSION_NAME` alone never yields a class. A consumer treats a missing or
unrecognised class as a refusal, so an older `nogg` without the field fails
closed. The Console's gated acts accept only `operator` and `orchestrator`.
`nogg console service status` prints the last five gated acts from the Console's
audit file, each with its caller class and, for a session, the session name (for example
the orchestrator's); it never prints a code, a link or the secret.

## sessions

`nogg api sessions` lists active sessions and sessions ended within the last
24 hours under `groups.orchestrator`, `groups.planning`, `groups.execution`,
and `groups.loop`. A specialist names its matching Lead as `parent` when that
Lead is present. Entries contain only the documented session identity,
configuration labels, lifecycle/live status, timestamps, a scrubbed exit
reason and the working-directory basename. They never expose commands,
prompts, environment, paths, process IDs, or tokens. Live status and
`status_source` come from Nogging's one-shot classifier. A `limit` includes
`limit_reset_at` when known. A latest `done` or `blocked` signal decides the status only when
it is not older than the live classification's evidence (the time of the event that decided
it): a Lead that signalled `blocked` and was resumed shows `working`, source `event`. A session
whose lifecycle state is `running`, `starting` or `idle` is never `done` from its record alone,
for example when its backend does not answer; without a fresh `done` signal it shows its live
status, or `unknown` with source `record`.

Every entry carries `state`, one of `running`, `idle` or `ended`, from one rule (`console_api.session_state`):
`ended` when the record has an end time, its lifecycle is terminal (`stopped`, `failed`, `ended`, `exited`,
`done`, `completed`, `killed`) or the live classification proves the process gone (a record that still says
`running` then has `status` `unknown`, shown as "record not closed"); `running` when not ended and the status
is `working` (including waiting on background work) or the lifecycle is `starting`; `idle` otherwise, such as
waiting for input, at a usage limit, after a `done` or `blocked` signal, or with an unknown status. `status`
and `status_source` are unchanged and serve as the note after the state word. Every count of sessions that
`nogg api` returns is a count by `state`, and no reader counts lifecycle states of its own. A `running`
session also carries `last_output`, the last line with words in it from the end of its log, plain text,
redacted and scrubbed, at most 120 characters (null when there is none); it is read once per answer and
shared by every client. `state` and `last_output` are an additive, minor change of the version 1 schemas;
no existing field changed.

`unmanaged` contains agents from this repository's workspace in the dedicated
herdr namespace that have no session record. Each entry has `harness`, `status`,
working-directory basename and a scrubbed terminal title. Other repositories'
workspaces are excluded. If herdr is unavailable, the managed session list
still succeeds using Nogging's remaining status sources and `unmanaged` is
empty.

## watch

`nogg api watch` is one long-lived process that prints newline-delimited JSON
events, each with `api_version` and `type`:

- `snapshot` first, with `generated_at` and the full `sessions` data, plus
  `herdr_down`: `true` while watch has no herdr event stream and reads only
  session records and lifecycle events (a tmux-only install always shows it);
- `session.changed` with one session entry, in the `sessions` shape, whenever
  that entry differs from what was last sent, including a new session;
- `session.removed` with the `name` of a session that left the list;
- `agent.changed` with a new unmanaged herdr agent. Unmanaged agents carry no
  identity, so an agent that vanished or changed is sent as a fresh `snapshot`;
- `heartbeat` with `generated_at`, every 15 seconds.

Every event is built from state re-read through the `sessions` code, never from a
raw herdr event. The inputs are herdr pane lifecycle and agent-status events,
read through watch's own read-only client (the socket must be owned by the
user, mode `0600`, not a symlink, under 108 bytes, and the same socket the
server receipt records); a stat check every 2 seconds of the records directory
and each active session's events file, re-reading only the changed sessions;
and a full re-read every 60 seconds. One rebuild (the first snapshot, a full
re-read, or a re-read of the changed sessions) asks tmux and herdr which sessions
are alive at most once and classifies each re-read session against that answer;
a session that ends after that read shows as ended in the next rebuild. A new pane renews the subscription; a
subscription refused because a pane vanished is renewed without it. Any end of
the herdr stream (end of file, an error, a lost-events notice, a server restart)
counts as lost events: watch reconnects with backoff (0.5 s doubling to 30 s)
and prints a new `snapshot`. watch never starts a herdr server and writes no
state. It exits 0 when its standard input closes or on SIGTERM; a reader should
treat any other end as a reason to restart it.

## session

`nogg api session <name>` returns `data.session` (the allow-listed fields of one
session, as `sessions` lists them, whatever its age), `data.history` and
`data.latest_signal`. The history is the session's state changes with their
times, oldest first and at most 50: `started`, each state its own events imply
(`working`, `idle`, `needs_input`, `limit`, `waiting_background`, `ended`; a
repeat of the same state is not a change), the `blocked` and `done` signals, and
the lifecycle state it ended in. `latest_signal` is the newest `done` or
`blocked` signal unless a later turn started, with its excerpt, or `null`.
`data.signal_is_current` is `true` when that signal decided the status and `false` when it is
older than the live evidence (or there is none). A
name that matches no record, or is not a valid session name, is the error
`unknown_session` (exit 1). A name is only ever matched against the records; it
is never used as a path.

## output

`nogg api output <name> [--lines N]` returns `data.name`, `data.lines` and
`data.truncated`: the last N lines (default 200, at most 1000) and at most 64 KiB
of the session's recent output. A live session answers with its pane's visible
text from its backend; an ended session, or a live one whose pane reads empty,
answers with the end of its log, including the rotated generations. At most 256
KiB of the log is read. Escape sequences and control characters are removed
(a carriage return keeps what the terminal ends up showing), then `redact` and
`scrub_secrets` run; `truncated` is true when earlier output was left out. An
unknown name is `unknown_session`, as for `session`.

Further limits on `output`: a line is clipped to 2000 characters before any
pattern runs (the secret patterns are slow on one very long line), email
addresses are replaced by `***EMAIL***`, and when the read of a long log started
mid-file, `output` drops its first, partial line and everything up to the next
blank line, so a key body whose header was cut off is not shown. **Pane and log
text is another agent's and can still contain absolute paths and other
host-specific text** that no pattern recognises; the Console shows it only to a
logged-in operator.

## chat

The read-only nogg api chat <name> verb returns the transcript of one recorded
supervised Orchestrator, Planning, Lead or specialist session running Claude,
Codex or Pi as a common data.identity, data.first,
data.messages, data.latest, data.cursor, data.floor and data.truncated shape.
A snapshot also carries data.older: the cursor at or below which messages were
left out, or null when the snapshot reaches the first message.
nogg api chat <name> --cursor N returns the bounded messages after that cursor
(data.gap: false). When N lies below data.older, it answers data.gap: true with
a fresh snapshot, so the reader pages the missed range back before it treats
anything as read; a cursor ahead of the transcript answers data.reset: true.
nogg api chat <name> --before N returns one page (data.page: true) of at most
50 messages whose cursor is at most N, oldest first, and data.older to continue
from (null at the first message). A page reads backwards in 512 KiB chunks and
at most 8 MiB per request; a page that runs out of budget returns fewer
messages and a boundary to continue from, never skipping one. A boundary beyond
the transcript answers data.reset: true with a snapshot; a negative or
malformed one, or --cursor and --before together, is bad_cursor. Cursors are byte offsets within that exact transcript; the
Console uses them only for this recorded session identity. Snapshots read at
most 2 MiB of transcript history and return at most 100 messages. Each message
is at most 12 KiB, has only sender, text, cursor and time, and excludes tool
records. A text cut at 12 KiB carries `cut: true`. A transcript line is read up
to 256 KiB; a longer line of at most 8 MiB is read whole when a read needs it,
the inline data of its image blocks (Claude and Pi `image`, Codex `input_image`)
is dropped, and the row is parsed when the rest fits 256 KiB. Its message then
carries `images`, the number of its images (at most 20), and may have empty
text; no image data is returned. A snapshot or page boundary inside such a line
reads back to the line's start, so its message shows once; any other longer
line stays out. time is the source timestamp the transcript row recorded (Claude and
Codex row timestamp, Pi entry or message timestamp) as UTC ISO 8601 with
milliseconds, or null when the row has none usable; it is never guessed.
A message Claude queued while the agent was working (a `queued_command`
attachment row in prompt mode) is read as a user-role row at its own cursor and
gets the same sender rule: the owner's text shows as owner, a Nogging delivery
or harness notification as system. A queued slash command or shell escape is
not a message, and a later user row repeating the queued text in the same read
is shown once.
A message may also carry a `kind`: `question` (an agent's runtime question),
`answer` (the owner's answer to it) or `runtime`. `runtime` marks a Claude
assistant row flagged `isApiErrorMessage` (a login expiry or usage limit that
Claude Code writes itself): its sender stays `agent`, so the newest-agent-message
read and the unread marks count it, and the Console draws it as a notice of the
runtime, not as the agent's reply. Codex and Pi messages never carry `runtime`.
From a Claude transcript only conversation rows are read: rows of type `user`
or `assistant` and the queued prompt above. Every other row type, such as an
`api-request-blob` copy of an earlier message, yields nothing in snapshots,
resumes, older pages, the question lookback and the unread read, so a copied
reply neither shows twice nor moves the newest agent message. A Claude user
text holding complete paste wrappers (`<pasted_content id="…">` … the matching
`</pasted_content id="…">`) has each wrapper replaced by its content before
the sender rule; an unmatched, nested or malformed wrapper stays text, but
its leading paste tags are skipped and the sender rule judges the text after
them; a leading paste tag that does not parse makes the row system. Codex and
Pi rows are read unchanged.
Outside the Orchestrator conversation (a Planner, Lead or specialist), a
user-role text the sender rule calls the owner's keeps the sender `owner` only
when it matches a receipt of a `pending`, `started`, `queued` or `unverified` Console send
to that session and conversation; any other such text, such as
a kickoff, an Orchestrator brief or a dispatcher note, gets the sender `input`.
A receipt holds the SHA-256 of the sent text and, in newer receipts, the
SHA-256 of its normalised form (line endings unified, outer blanks removed),
never the text; matching uses the normalised digest and falls back to the exact
digest for an older receipt. The lookup reads at most the 500 newest receipts,
and an unreadable store or receipt matches nothing, so a text is never shown
as the owner's without a match. Machine-shaped rows stay `system`; the
Orchestrator conversation, the unread read and the newest-agent-message cursor
are unchanged.
The sender rule decides on the text as it is shown: before the paste-tag skip,
the injected prefixes and the harness-tag check, every adapter removes hidden
characters (the one rule of `scripts/lib/hidden_chars.py`, keeping line feeds
and tabs), so a byte-order mark or zero-width character before `[nogg ` cannot
make a delivery show as the owner's. The returned text is unchanged by this
step; a row of only hidden characters yields nothing. Assistant rows are never
reclassified.
A session the Console started (`session.start`) also has its first owner row
matched against the SHA-256 in that session's own start receipt under
`<console state>/started-sessions/`, under the same fail-closed reading: an
unreadable store, a failed first message or another session's receipt matches
nothing, and only the first such row counts.
Digest replay limit: a digest match is not proof of authorship. A receipt
counts as sent from the moment the send has `started`, even if delivery is
never established, and the match binds only session, conversation and text
digest, not one transcript occurrence. A later identical text, most likely a
short one such as `ok`, in the same session and conversation can therefore be
shown as `owner` although the owner did not send that row. `owner` is a display
attribution, not authentication; nothing may grant authority on it.
The record's runtime id and working directory must match the Claude project
transcript or the Codex rollout header. The API does not infer a Codex id,
change a session record or read a terminal pane. A missing or unsupported
conversation fails closed as transcript_missing, transcript_unavailable or
unknown_session.

Pi limitation: a Pi session is read only from the record's own
pi_session_file, whose name ends in _<pi_session_id>.jsonl and whose session
header names that id and the recorded working directory and is no fork. The
API never searches Pi's session directories by time or working directory;
a Pi record without a recorded file (a cold session before it reported one),
or with any mismatch, fails closed as pi_identity_unverified. Reading a
Planning, Lead or specialist conversation adds no sending: the Reply flow
stays scoped to the Orchestrator.

The Console routes /api/v1/chat/<name>,
/api/v1/chat/<name>/events?cursor=N and /api/v1/chat/<name>/history?before=N
require login and accept GET only. They
call this API and return no raw runtime records. Unread cursors live in the
browser's Console-scoped local storage; advancing one does not change runtime
or Beads state.

## chat-unread

`nogg api chat-unread` answers, for at most 12 recorded Orchestrator, Planning and
Lead conversations (the Chat selector's order: conversations that have not ended first, then
ended ones, each part by role, then newest start; a record is ended when it has an end time or a
terminal lifecycle state, as in the session list), `identity` (`session`,
`agent`, `role`, `conversation`) and `newest`, the cursor of the newest agent message, found by
reading the transcript backwards in chunks within a fixed budget of 1 MiB per conversation. It
returns no text. A conversation whose newest agent message is not found within the budget, or whose
transcript cannot be read, is `unknown: true` with `newest: null`, never read; one with no agent
message has `newest: 0`. `left_out` counts the conversations beyond the bound. The Console route
`/api/v1/chat-unread` requires login, accepts GET only, shares the transcript reads' in-flight bound
and answers `429` beyond it. The server stores no read state.

## question

`nogg api question <name>` returns one session's current
question and whether a reviewed answer from the Console can reach it. `data.question` is the newest
`blocked` signal or `needs_input` event of the session's current launch that no later turn has
cleared, or `null`: its `observation` (an opaque id of that event in that launch), `kind`,
`asked_at` (`null` unless it is a valid time), `text` (cleaned like every other text, at most 300
characters) and up to four `options`
the text itself lists as `1. … 2. …` or `A) … B) …`. `data.instance` is an opaque id of the launch:
a replacement session that claims the same Bead has another one. `data.answerable` is `true` only for
a live Lead (`role` lead) that holds a Bead, runs Claude, Codex or Pi with its inbox, and asked with
a `blocked` signal; otherwise `data.reason` is the first of `ended`, `not_lead`, `no_bead`,
`unsupported_agent`, `no_question` or `dialog_question` (a `needs_input` is a dialog of the runtime,
such as a permission prompt, and is answered at the terminal: the Console never types into one).
`data.task` is the Bead's OpenSpec task, or `null` when Beads cannot say.

`data.receipt` is the newest answer to this launch, or `null`: `state` is `queued` (Pi accepted it
and runs it after its current turn), `started` (the transport confirmed the worker took it), `unknown`
(the transport did not confirm it; it is never sent again) or `resolved` (the transport confirmed it,
the worker started a turn after it and the answered question is no longer its current one). `resolved` is derived on
each read and needs that new evidence; a receipt never holds the answer's text. An unknown name is
`unknown_session`.

The one write is `nogg ticket answer`, the named action `ticket.answer`: the operator, or a
single-use Console grant that names the whole target (`session`, `instance`, `bead`, `observation`,
`kind`) and the answer (`option` or `text`, at most 4096 bytes). nogg checks the target, then checks
it again under the session's delivery lock just before the first effect of the existing verified
send (Pi inbox, Codex queue or the verified pane path); a changed question or launch is `stale` and
nothing is sent. One answer per question: the same answer again returns the recorded outcome (an
unknown one changes only on the transport's own evidence of it, Pi's acknowledgement or Codex's
receipt, never on some later turn and never by sending again), a
different one is `already_answered`. Receipts are private files under
`.nogging/state/console/responses/` (0600 in a 0700 directory).

`GET /api/v1/sessions/<name>/intervention` returns the exact Lead launch, task and a bounded
worktree preview. `POST /api/v1/actions/session.intervene` requires a fresh CSRF token and explicit
confirmation. It carries either same-task guidance (at most 2048 bytes) or a stop bound to the
preview's worktree fingerprint. Unknown ownership, task identity, transport or worktree state
refuses before an effect. A stop preserves the worktree and does not clean up or silently restart
the Lead; any later start goes through ordinary release and eligibility checks. A guidance receipt
distinguishes queued, started and unconfirmed delivery. The text is kept out of the audit record and
the private receipt, and an unconfirmed action is never sent again.

## loops

`nogg api loops` lists the loop definitions that `nogg loop list` shows, as `data.loops`: `name`, `state`
(`enabled`, `paused`, `suspended`, `disabled`, `unapproved`, `other-host` or a global pause), `schedule`
("every 30m", "at 02:00, 14:00"), `mode` (`send` or `launch`), `target`, `last_run_at` (when the loop was
last evaluated; null when never), `last_outcome` and `next_at` (the next slot, UTC; null when unreadable).
It reads, never writes; a prompt, a host and every person stay out. A missing definitions file is an empty
list. See `schemas/console-api/v1/loops.schema.json`.

## capabilities

`nogg api capabilities` prints what a Lead of each agent may do under the configured default
profile (`session_launch_profile`, else `restricted`): the same version-2 answer that `nogg session
capabilities --agent <agent> --json` derives from what `session launch` resolves, so the CLI, the
orchestrator and the Console read one answer. It reads, never writes, and exits 0 even when an
agent's answer cannot be derived.

- `default_agent`: the `session_agent` configuration, with the historical `claude` default.
- `agents`: one entry per agent, always in the order `claude`, `codex`, `pi`, `antigravity`, each
  with `agent`, `schema_version` (2), `profile`, `capabilities`, `effective_authority` and `error`.
  An agent whose profile is missing or broken has `capabilities` and `effective_authority` null and
  an `error` that names the file relative to the checkout. Pi's entry also carries `os_isolation`,
  the version-1 sentence.
- `capabilities`: `launch_child_sessions`, `reach_dolt`, `push`, `open_pull_request`,
  `rebase_without_operator`, `in_process_specialists` and `isolation`. Each has `answer` (`yes`,
  `no` or `unknown`; a caller treats `unknown` as no), `reason`, and `enforced_by`, the control
  that enforces it: `profile` (a runtime permission file), `sandbox` (an OS boundary the runtime
  applies), `guard` (a same-user extension or hook), `launch` (a flag or refusal of the launcher) or
  `none`. `isolation` is `yes` only behind Codex's workspace or read-only sandbox; for Claude Code
  and Pi it is `no`, enforced by `none`, and its `limited_by` lists what limits the session
  instead. Missing isolation is reported here, never enforced.
- `effective_authority`: `profile`, `read_only`, `command_floor` (`on` or `lifted`),
  `openspec_fence` (`on` or `off`) and, for Pi, the guard's `authority`.
- Antigravity's answers are not derived and read `unknown`.

Every string is redacted, scrubbed and stripped of control characters; a value outside the
contract reads `unknown` or `none`. See `schemas/console-api/v1/capabilities.schema.json` and the
example beside it.

## routing

`nogg api routing` prints the data behind the Console's Settings area. It reads, never writes, and
a missing or invalid file is data, not a failure: the verb exits 0 and says what it found.

- `routing_file`: `status` is `absent` (no file; every launch uses `default_harness`), `present`
  or `invalid`. `path` is the file relative to the main checkout (null when absent); `error`
  names the JSON path and the rule of an invalid file, bounded and scrubbed.
- `default_harness` and `default_backend`: from the `session_agent` and `session_backend`
  configuration, with the historical `claude` and `tmux` defaults.
- `roles`: per role (`lead`, `specialist`, `planning`) the ordered entries of the routing file as
  written: `agent` (`agy` shown as `antigravity`), `backend` (null for the default), `tiers`,
  `models` (tier to `model` and `effort`, and for Pi `provider` when the entry names one),
  `allow`, `on_unknown` and `note`. Empty when the file is absent or invalid.
- `models`: harness to tier to `model`, `model_source`, `effort`, `effort_source` and
  `table_effort`. The values come from the model-selection table; a source is `project` when a
  `tier_overrides` entry in `.nogging/config.json` changed the table's value, else `table`. A cell
  whose model is overridden also carries `table_model`, the table's model; `table_effort` is the
  table's effort. A Pi cell also carries `provider`, the Pi provider ID of its model, and its
  effort is a Pi thinking level. It is the first row of the tier's provider `order` (with
  `order_source`, `project` when `tier_overrides` orders the providers), and `rows` holds every
  row keyed by provider ID, each with `model`, `effort` and `source`. Which provider is ready is
  not probed: a launch takes the first ready one, and `nogg models --agent pi` shows it. Empty
  when the table is missing or invalid; the rest of the document is unaffected.
- No session is listed here: the `sessions` part is gone (a minor change of the schema, version 1).
  What a session uses is on its entry of `nogg api sessions` and `nogg api session`.
- `pending_settings`: the open settings requests (Beads labelled `nogg:settings` in any status but
  `closed`, made by `nogg ticket settings`), each with its `id`, the requested `tier`, `agent`,
  `model` and `effort` (a value, `table` for the table default, or null when not changed),
  `status`, and `lead`, the name of a live Lead session on the Bead (null when none). Beads is read
  with `bd --readonly --sandbox`; when it does not answer the field is null, never an empty list.

Every string is redacted, scrubbed and stripped of control characters. See
`schemas/console-api/v1/routing.schema.json` and the example beside it.

## tickets

`nogg api tickets` prints the board. Beads are the tickets. It reads, never writes: Beads are read
only with `bd --readonly --sandbox` and Dolt auto-start off, one `list` and one `ready` call per
read, and a Dolt server that does not answer is the error `beads_unavailable` (exit 1; nothing is
started). `data` holds:

- `tickets`: every Bead that is not closed, plus the newest 100 closed within the last 14 days. Each
  entry has `id`, `title`, `status` (`open`, `in_progress`, `blocked`, `deferred`, `closed`),
  `priority`, `type`, `labels`, `parent`, `ready` (listed by `bd ready`), `blocker_count` and
  `dependent_count` (open ones), `kind`, `change`, `task_id`, `stage`, `rank` and `next`.
- The entries are in the Board's order: column by column in the status order above, and within a
  column the human tickets with a rank in rank order, then every other Bead by priority (none last)
  and id.
- `rank` is a human ticket's place on the board, the integer in its `nogg_rank` metadata that `nogg
  ticket order` writes (a lower rank comes first). It is null for an unranked ticket and for every
  execution Bead.
- `next` is true for exactly one entry: the open human ticket with the lowest rank. With no ranked
  open human ticket, no entry carries it. It is a mark only: nothing starts because of it.
- `kind` is `execution` for a Bead with an `openspec:task:` or `openspec:followup` label (its
  `change` is the `openspec:change:` label) and `ticket` for every other Bead, a human ticket (its
  `change` is the link below).
- `stage` is derived on every read and stored nowhere. It is null for an execution Bead and, for a
  human ticket, one of `none` (no planner session, no link), `planning` (a planner session for the
  ticket is live), `planner-ended` (planner sessions exist, none live, no plan yet), `plan-review`
  (linked to a change that exists on local `develop` and has Beads, no release record), `in-work` (a
  release record and an open Bead of the change), `rejected` (a release record, every Bead of the
  change closed, the latest review round a rejection and no Bead of the change closed after it, and
  no planner of the ticket live; with one live the stage is `planning`), `review` (a release record
  and every Bead of the change closed, otherwise) and `done` (the ticket is closed). The facts behind
  it: the label `nogg:change:<change>` (the link), the `nogg_release` metadata (the release record),
  the `nogg_review` metadata (the review rounds), the `closed_at` time of the change's Beads, and
  session records with role `planning` and planning id `ticket-<id>` or `ticket-<id>-r<N>` (the Bead
  ID in lower case).
- `planning_lock`: `held` and, when held, the name of the holding `session`.
- `settings`: `max_leads` (1 to 5, default 5), `lead_access` and `planning_access` (`default` or
  `full-access`, default `default`), read from the `console` object of `.nogging/config.json`.
  Nothing here writes them. A value that is out of range or unknown reads as its default and its key
  is named in `settings_invalid`. `live_leads` counts the live Lead sessions of the checkout.

## ticket

`nogg api ticket <id>` prints one Bead: the fields above except `rank` and `next`, plus `description` (the first 16 KiB) and
`notes` (the last 16 KiB), `description_truncated` and `notes_truncated`, `created_at`, `updated_at`,
`closed_at`, `dependencies` and `dependents` (each with `id`, `title`, `status`), `parent_ticket` and
`children`. An unknown or malformed id is the error `unknown_ticket` (exit 1) and starts nothing.

A human ticket also carries `plan` (the linked `change`, whether it is `on_develop`, the `plan_commit` (the latest
local `develop` commit that touched the change, `null` off `develop`: the commit a release
confirms), its `tasks`
with done mark and Bead status, the `planners` with live status, and the `release` record with its
time and plan commit) and `progress` (per Bead of the change: status, ready mark, its Lead
`sessions` with live status as in `sessions`, and the latest `done` or `blocked` `signal`).

A human ticket also carries `review`, whose `rounds` list every verdict on its result, oldest
first: `round` (from 1), `verdict` (`accepted` or `rejected`), `at`, `by` (`console` for the
Console, `operator` for a login terminal), `plan_commit` (the released plan commit the verdict was
given for, or `null`) and `rework` (the ids of rework Beads made for that round). It never holds the
browser session's hash, which only Beads and the Console audit file keep for matching, nor a name or
an address. "Closed after the rejection" compares a Bead's `closed_at` from Beads with the round's
`at` from `nogg`'s clock, both to the second: on machines whose clocks disagree, a rework closed
within that skew can leave the ticket at `rejected`, where it can still be accepted. `nogg ticket accept` and `nogg ticket reject` write these rounds (see
[Console](console.md#accepting-a-result)).

## roadmap

`nogg api roadmap` prints the changes under `openspec/changes/` of the canonical checkout, without
`archive/`. Each change has `name`, a `summary` (the first sentence of the proposal's `## Why`, at most
300 characters), `tasks` (`id`, `done`, `text` (first sentence, at most 200 characters), `tier`,
`security`, `size`, and the exact `bead_id` with its `bead_status`; both are `null` when no single Bead
carries the change and task pair), `tasks_done` (tasks whose exact Bead is closed) and `tasks_total`,
`state` (`open`, or `done` when the change has tasks and every one has an exact closed Bead), `planned_at` (its newest planning
commit) and the `linked_tickets`. Changes with open tasks come first, newest planning commit first;
done changes come last. `archived` lists the ten most recent archived changes by `name` and `date`.

Each task also has `ticked` (the tick in `tasks.md`, kept apart), `mirror` (`matches`, `pending` for a
closed Bead with an empty tick, `reopened` for a tick over a Bead that is not closed, or `unknown`),
`unresolved` (`null`, or `missing`, `foreign`, `labels`, `duplicate`, `repeated` or `status`),
`unresolved_text` and up to five `candidates`, the ids to inspect. Each change has the counters
`tasks_unresolved`, `tasks_reopened` and `tasks_mirror_pending`; a ticket's `plan` carries the same
five counters from the same read. These fields are optional: an older answer without them is shown as
plain counts. Reading never writes to the tracker.

The roadmap also reports the ready frontier and the flow (read-only, from the Beads read it already
makes and the `bd ready` list). Each change has the counts `ready` (open and listed by `bd ready`),
`in_work`, `blocked`, `waiting` (open, neither ready nor blocked) and `closed`, counted over its
task Beads. Each task has `ready` (a boolean) and `blockers`, the ids of the open Beads it waits
for (at most 20; empty when it is closed or waits for nothing). The top-level `flow` section has
`stages` (human tickets per stage, as the board derives them; closed tickets are not counted),
`closed_7d` (Beads closed in the last 7 days) and `oldest_in_progress` (`id` and `age_hours` of the
Bead longest in progress since it started, or `null`). When the stages cannot be derived, `stages`
is empty and the rest still answers. The fields that existed before keep their names and values;
the schema does not require the new ones, so an earlier answer still validates.

`order` is the order of work of the open changes (a change that is `done` is not in it). The plan
lives in one Beads record (label `nogging:roadmap-plan`, metadata `nogg_roadmap`), which no list or
count of the API includes and which stores no person. `order` has:

- `version`: the plan record's version, `0` while no plan has been recorded;
- `steps`: numbered from 1 with no gaps, each `{step, changes: [{name, placement}]}` where
  `placement` is `recorded` or `suggested`. A recorded step is kept; a change without one is suggested
  one step after the last change it depends on (step 1 when it depends on nothing);
- `dependencies`: `{change, depends_on, evidence}`, derived on every read. A change depends on another
  when one of its open Beads waits, by `blocks` edges, directly or through other open Beads, on an open
  Bead of the other; a closed Bead does not count. `evidence` is the shortest such chain: `bead`
  waits on `waits_on` (with `task` and `waits_on_task`) through the Beads in `via`;
- `conflicts`: `{changes: [a, b], reason}` between two open changes, recorded with `nogg roadmap
  conflict`;
- `warnings`: one per recorded step that a dependency contradicts, with `change`, `waits_on`, both
  steps, a `message` and the `evidence`. The step is never changed silently.

## attention

`nogg api attention` lists what waits for the Product Owner (the Cockpit's "Needs you"). It derives its
items on every read from local state, stores nothing, runs no `git fetch`, no provider probe and no
agent, and changes nothing; it finishes within a few seconds. `items` holds at most 100, `act` first,
then oldest first; `total`, `act` and `watch` count the whole list, so the cap never hides the number
the navigation shows. An item has:

- `kind`: `session-needs-input`, `session-blocked`, `session-limit`, `plan-awaits-release`,
  `result-awaits-review`, `planner-ended`, `discovery-blocking`, `bead-blocked`, `acceptance-unsigned`,
  `develop-diverged`, `ci-failing` (an open pull request against `develop` with failing checks);
- `level`: `act` or `watch`;
- `ref`: what it is about (a session name, a Bead id, a report file, `develop`);
- `since`: when its fact began, or `null` when that is unknown (those sort last);
- `title` and `detail`: plain text, `detail` or `null`;
- `target`: `{"kind": "console", "href": "#/..."}`, a Console address;
- for the Inbox, derived from the kind and never stored:
  `group` (`decision`, `review`, `problem` or `watch`), `source` (the section it came from), `risk`
  (`high`, `medium` or `low`), `impact`, `explanation` and `recommendation` (plain text),
  `affected` (`[{"label", "href"}]`: the ticket or Bead the report is about), `resolution`
  (`{"label", "target", "instruction"}`: a Console page, or, where only the operator can fix it, an
  instruction such as `./scripts/nogg doctor` with a `null` target), `instance` (the worker's start time,
  or `null`) and `observation` (the evidence the report rests on). One report is kept per `kind`,
  `ref`, `instance` and `observation`; a later observation of the same object is a report of its own. A
  blocked session whose reason names a credential, token or login is a `problem`, never a decision, and
  its resolution is an instruction: no credential is typed into the Console.

`sections` has one entry per source (`sessions`, `tickets`, `beads`, `acceptance`, `sync`, `ci`), either
`{"state": "ok"}` or `{"state": "unavailable", "error": "<code>"}` with `beads_unavailable`,
`source_error` or, for `ci`, `not_read` (no `delivery` read in the last 10 minutes) and
`gh_unavailable`. The `ci` source reads the cache of `nogg api delivery` and makes no `gh` call of its
own; the Console asks for a `delivery` read before each `attention` read, so the cache is warm. A
`ci-failing` item has `ref` `pr-<number>` and the target `{"kind": "pull_request", "href": "https://..."}`,
a pull request link that passed the same check as the ticket page's (the configured host,
`/<owner>/<repo>/pull/<number>`), instead of a Console address. A failing or slow source leaves only its own section unavailable and drops only its
own items; the verb still exits 0. No item carries an owner, an author, an e-mail address or a token.

## delivery

`nogg api delivery` reports what is on its way into `develop`. It runs no `git fetch`, no provider
probe and no agent, changes nothing but its own cache file, and finishes within 8 seconds. Its only
network use is `gh`: one `gh pr list --base develop --state all` call (the 60 newest pull requests)
and one `gh run list --branch develop` call, run together with a 10-second timeout and kept as one
private document in `nogg`'s cache directory (the pull request cache's folder and file rules) for 60
seconds, so any number of readers cause one fill. A missing or signed-out `gh` is cached like an
answer. `data` has `pr_host` (the one host a link may point at), `github_read_at` (when the cache was
filled) and `sections`, each `{"state": "ok", ...}` or `{"state": "unavailable", "error": "<code>"}`:

- `pulls`: `total` and `items` (at most 50, newest change first), each with `number`, `title` (text,
  cleaned like every ticket text, at most 200 characters), `branch`, `bead` (the `[<id>]` token of the
  title, else `<prefix>-<id>` in the branch name, else `null`), `url` (a pull request link on
  `pr_host`, else `null`), `draft`, `ci` (`passing`, `failing`, `pending`, `none` or `unknown`, the
  mapping of the ticket page's `results`) and `updated_at`;
- `merged`: the last 10 merged, each with the same fields except `draft` and `ci`, and `merged_at`;
- `develop_ci`: `ci`, `at`, `commit` (seven characters) and `runs` for the newest commit that has a
  run on `develop`;
- `tests`: for the last `days` (7) days, `runs`, `failures`, `stages` (per stage `runs`, `failures`,
  `waited_runs`, `wait_seconds_total`, `wait_seconds_max`: the time runs waited for a test slot) and
  `daily` (`day`, `runs`, `failures`), from the test run records;
- `sync`: `ahead` and `behind` of local `develop` against `origin/develop`, from local refs.

When `gh` is missing, signed out or fails, `pulls`, `merged` and `develop_ci` are `unavailable` with
`gh_unavailable`; `tests` and `sync` still answer and the verb exits 0 (a source that cannot be read
is `source_error`). No author, owner, e-mail address or token is asked for or returned. Schema:
`delivery.schema.json`.

## discoveries

`nogg api discoveries` lists the discoveries that wait for the next planning session (the Cockpit's
"Discoveries" page): the Beads with the `discovery` label, in any of the statuses `open`,
`in_progress`, `blocked`, `deferred` and `closed`, that `nogg discoveries --ack` has not acknowledged,
which are the ones `nogg discoveries` counts. It reads Beads only through `bd --readonly --sandbox`,
reads the acknowledgement ledgers without merging them, runs no `git fetch`, no provider probe and no
agent, and changes nothing. `items` holds at most 200, in the order of the three `group` values:
`blocked`, then `open` (open, in progress or deferred), then `closed` (awaiting planning review),
oldest first inside a group. `total` counts the whole list and `counts` has the number per group, so
the cap never hides them. An item has:

- `id`, `title` and `status`: the Bead's, as plain text;
- `group`: `blocked`, `open` or `closed`;
- `change`: the change of its task (`openspec:change:<change>`) or of its ticket, else `null`;
- `since`: the Bead's last update, or `null`;
- `note` and `note_cut`: the last 600 bytes of its notes as plain text (`null` when it has none) and
  whether something before them was cut;
- `target`: `{"kind": "console", "href": "#/ticket/<id>"}`.

`sections` has one entry, `discoveries`, either `{"state": "ok"}` or `{"state": "unavailable",
"error": "<code>"}` with `beads_unavailable` or `source_error` (an unreadable acknowledgement ledger
is one); the list is then empty and the counts are 0, so read the section before the counts. No item
carries an owner, an author, an assignee, an e-mail address or a token.

## usage

`nogg api usage` reports quota windows and tokens for the Cockpit's "Usage" page. It reads local files
and the local token store only: it runs no provider probe (Pi's Z.ai request is never made and `agy` is
never started), no `git fetch` and no agent, changes nothing, and finishes within a few seconds. Schema
`schemas/console-api/v1/usage.schema.json`, example `schemas/console-api/v1/examples/usage.json`.

`quota.harnesses` has one entry per harness (`claude`, `codex`, `pi`, `antigravity`, in that order):

- `state`: `ok` (at least one window is known), `stale` (a reading exists but is too old to state a
  share), `unknown` (no usable reading; the reason is on each window), `not_sampled` (Pi or Antigravity
  with no reading at all) or `unavailable` (its reader failed, with `error: "source_error"`; the others
  still answer);
- `windows`: the `short` (5-hour) and `weekly` windows, each with `state` (`known`, `stale`,
  `unknown`), `used_percent` (a number, **null unless known**, so unknown is never zero), `resets_at`,
  `observed_at`, `age_seconds`, `stale` (a known Codex window whose reading is older than its freshness
  limit), `reason` and `hint`;
- `age_seconds`: the age of the newest reading, or `null`;
- `command`: the terminal command that samples or installs the reading, or `null`.

`tokens` is `{"state": "ok", "today", "week", "top_beads"}` or `{"state": "unavailable", "error":
"store_absent" | "source_error"}`. `today` (the current UTC day) and `week` (the last 7 UTC days, today
included) each have `from`, `to`, a `total`, and `runtimes`, each with its `models`; a figure has
`input_tokens`, `output_tokens`, `cache_read_tokens` and `total_tokens` (input plus output), and
`partial: true` when a counter was not reported, which makes the total a floor. `top_beads` lists up to
ten Beads by total tokens in the 7 days. There is no currency amount anywhere, and no owner, author or
token in the answer.

## work-record

`nogg api work-record <id>` returns one Bead's Work record for its ticket page: `commits` (the
commits whose subject carries `[<id>]`, oldest first, with SHA, cleaned subject, production and test
lines, and `totals`), `sessions` (the allow-listed fields of its session records on this host, with
`duration_seconds` and `duration_word` "Running" or "Not recorded"; `host_local` is always true),
`tokens` (`usage` `known` with the known counters and `unknown` for a floor, or `no_usage_event`
with `tokens: null`, which is not zero) and `tests` (seconds and run count per `nogg test` stage).
Each block carries its own `state` (`fresh`, `stale`, `unavailable`, `absent`), `as_of` and, when
not fresh, a fixed `reason`; a busy token store is `stale` with reason `busy` and the store is not
touched. Commits and tokens come from the private caches of `nogg api insights` (Git line
counts per commit, the reduced token figures), each read bounded to 6 seconds; a Git count that ran
out of time leaves `commits` `partial` with `counted` and `total`, and a busy or stale token store
serves the cached figures as `stale`. An id that does not match the Bead
id pattern is the error `unknown_ticket` (exit 1) before any `bd`, `git` or Dolt process starts.
No owner, author, assignee, command, working directory, host or process id is returned. Schema
`schemas/console-api/v1/work-record.schema.json`, example
`schemas/console-api/v1/examples/work-record.json`.
The packed install includes this verb and the Dashboard pages; the retired standalone `nogg dashboard`
server is not part of this API. See [Dashboard in the Console guide](console.md#dashboard).

## insights

`nogg api insights` returns one stage-one document for the Dashboard. It reads Beads once with
`bd --readonly --sandbox` and Dolt auto-start disabled, plus the Git root commit time, local session
records, test-run records, Git commit facts and reduced token figures. Its private cache is under
`$XDG_CACHE_HOME/nogging/console-insights/<checkout key>/` (or `~/.cache/nogging/...`): directory
and file modes are `0700` and `0600`. The root timestamp, counted commit facts and reduced token
figures are its only writes. Beads, sessions, tests, Git and tokens report independent source states
and `as_of` times, so one unavailable source does not hide the others. The answer carries no owner,
author, assignee or person fields; commit cache entries never store an author. Free text is cleaned
with the same rules as ticket text. Schema `schemas/console-api/v1/insights.schema.json`, example
`schemas/console-api/v1/examples/insights.json`.

`data.work` contains status counts, project age and the `30d`, `90d` and `all` ranges. Ranges use UTC
days. Closed counts include a gap before the first recorded close; gaps are `null`, while known days
with no closes are zero. `group=week` is a presentation choice in the Console. The by-change table
keeps unlabelled closes under “No change” and groups overflow into “Other”. Cycle time runs from
`started_at` to close; lead time runs from creation to close. Both report median, nearest-rank p90,
histogram bins and excluded records.

`data.work.activity` holds UTC daily counts of Beads created and closed, commits, sessions started and
test runs. `floors` gives each series' first recorded date: before that date its value is `null`, and
after it a day without a record is zero.

`data.usage_history` carries `sources` plus `activity`, `sessions`, `tokens`, `commits` and `tests`.
Sessions are local to this host. Ended non-orchestrator sessions contribute hours; running sessions
are counted separately, and orchestrator hours stay outside the headline. Each agent lists requested
launch models and selection tiers. Observed models are in the token figures, not the requested list.
The token cache stores reduced totals per Bead, runtime and UTC day, model, floors, partial runtimes,
pending batches and the collector's `last_success_at`; it is reread only when that timestamp moves.
Every Dolt call holds the shared non-blocking read lease on `collector.lock`. If collection owns the
lock, cached figures are returned stale with reason `busy`, and the store is untouched. A token read
has a six-second cap.

Git facts cover branches, remotes and tags, with rebased or cherry-picked copies counted once. The
private cache holds each commit's SHA, cleaned subject, Bead token, production lines and test lines,
never an author. It is refreshed when the `git for-each-ref` hash moves. A read counts new commits for
at most six seconds; incomplete counts report `partial`, `counted` and `total`, then continue on the
next read. A commit without a Bead token contributes to `tokenless`. Test runs report runs, failures,
total and median seconds per stage for 30 days, 90 days and all history; absent stages say “No run”.
Known token totals never convert unknown counters to zero, and this API contains no currency values.

## graph

`nogg api graph` returns the whole Beads graph and its layout for the Console's Graph page. It reads
Beads once, only through `bd --readonly --sandbox` with Dolt auto-start off, and changes nothing; a
failed read is `beads_unavailable`. Schema `schemas/console-api/v1/graph.schema.json`, example
`schemas/console-api/v1/examples/graph.json`.

- `nodes`: every Bead, in id order, with `id`, `kind`, `cluster`, `change`, `task_id`, `status`
  (`open`, `in_progress`, `blocked`, `deferred`, `closed`), `type` (the issue type), `priority`,
  `title` (plain text, at most 120 characters), `created_at`, `closed_at` (only for a closed Bead),
  and its place: `layer`, `x` and `y`. `kind` follows the Board: `execution` for a Bead with an
  `openspec:task:` or `openspec:followup` label and its change's `openspec:change:` label, `ticket`
  for every other Bead (a human ticket, whose `change` is its link), and `other` for an execution
  Bead with no valid change label. The plan record of the order of work (label
  `nogging:roadmap-plan`) is not a node.
- `edges`: every dependency between two nodes, with `from`, `to` and `type` (`blocks`,
  `parent-child`, `discovered-from`, `related` or another type Beads knows). `from` is the Bead that
  is waited on (or the parent, or the Bead a discovery came from), `to` the one that depends on it.
- `clusters`: one per change (`change:<name>`), one for the human tickets (`tickets`) and one per
  issue type for the rest (`other:<type>`), each with `kind`, `label`, `change`, `total`, `counts`
  per status, and the first and last creation time of its nodes.
- `layout`: the size of the map of all clusters and of the node and cluster boxes. A cluster's `x`
  and `y` are the centre of its card on that map; clusters sit in reading order, left to right and
  then the next row, by the creation of their first node. A node's `x` and `y` are the centre of its
  box inside its cluster's own frame, which starts at 0, 0 and is `width` by `height`: a Bead sits
  one layer after the deepest Bead of its cluster it waits on by a `blocks` edge, two barycentre
  sweeps order each layer, and a layer of more than 20 Beads wraps into further columns before the
  next layer starts. The same Beads always give the same coordinates.
- `total` and `truncated`: past 5000 Beads the answer keeps the open ones first, then the newest,
  sets `truncated` to true and keeps the number before the cut in `total`.

A node carries no owner, assignee, creator, description or note, and its title passes the cleaning of
the ticket answers below.

## release

`nogg api release` reports the facts of a release checklist (the Cockpit's "Release" page) and
decides nothing: it never says a release is ready and offers no way to cut one. It runs no `git
fetch`, no provider probe and no agent, changes nothing but the delivery cache file, and finishes
within 8 seconds. Its only network use is the `gh` calls of the delivery verb: `develop_ci` is read
from the same 60-second private cache, so the Delivery page, "Needs you" and this verb cause one
fill. `data` has `pr_host`, `github_read_at` and `sections`, each `{"state": "ok", ...}` or
`{"state": "unavailable", "error": "<code>"}` (`gh_unavailable` for `develop_ci`, else `source_error`);
a failing source leaves only its own section unavailable and the verb exits 0:

- `tag`: `tag` (the newest version tag by version, a release candidate before its final release, or
  `null` when none exists), its `date`, and `commits` on local `develop` since it (merge commits left
  out) with `feat`, `fix` and `other` counted by Conventional Commit type. No subject is returned;
- `changelog`: the lines under `## [Unreleased]` in `CHANGELOG.md`: `lines` (at most 200, each
  `{"kind": "heading" | "entry", "text": ...}`, a wrapped bullet joined into one entry, cleaned like
  every ticket text, at most 400 characters, an e-mail address replaced), `entries` (the number of
  entries) and `truncated`;
- `archive`: `ready` (the active changes whose mapped Beads are all closed, the rule of `nogg doctor`,
  read through `bd --readonly --sandbox`) and `total`;
- `acceptance`: per active change in `openspec/changes/` (not the archive) `items` of `change`,
  `state` and `report`: the newest `docs/acceptance/<date>-<change>.md` is `signed` when a
  `Signed-off-by:` line has a value, else `unsigned`, and a change without a report is `none`; with
  `total` and a count per state;
- `develop_ci`: `ci`, `at`, `commit` and `runs`, as in `delivery`;
- `sync`: `ahead` and `behind` of local `develop` against `origin/develop`, from local refs.

The page derives each check's level and "N of M checks pass" from these facts. No author, owner,
e-mail address or token is returned. Schema: `release.schema.json`.

## plan

`nogg api plan <change>` returns a change's plan as plain text for the Console's plan reader: its
`proposal.md`, `design.md`, `tasks.md` and each `specs/<capability>/spec.md`, in that order. It
reads the Git objects of local `develop` in the canonical checkout, never a working tree, so a
planner's uncommitted edits never show; Git runs without optional locks, with a timeout, and never
fetches. Each Git answer is read through a pipe only up to its bound, and Git is then ended, so a
very large file on `develop` never passes through memory whole. The `data` holds:

- `change` and `archived`: the name asked for, and whether it was found as an archived change. An
  active change is `openspec/changes/<change>/`; an archived one is named by its archived directory,
  like `2026-09-02-end-to-end-acceptance`.
- `commit`: the full id of local `develop` the documents were read from.
- `documents`: one entry per file with `kind` (`proposal`, `design`, `tasks` or `spec`),
  `capability` (the spec's directory, else `null`), `path` (inside the change), `text` and
  `truncated`. A missing file has no entry.
- `spec_files`: how many spec files the change has; `truncated`: whether anything was cut or left
  out.

Bounds: a change name is kebab case only (`[a-z0-9]` words joined by `-`); at most 50 spec files,
256 KiB per document and 1 MiB for every text together (counted in UTF-8 bytes of the texts,
without the JSON around them); each text is cleaned before it is cut, so a secret at the cut is
scrubbed whole; a document cut short is marked
`truncated`, and once the answer's budget is spent later documents keep their entry with empty
text. Every text passes the redactor and the secret scrubber, keeps newlines and tabs and loses
every other control and bidi character; markup is returned as text and never interpreted. A
malformed name, `archive`, or a name with no change on `develop` answers the error document
`unknown_change` with exit 1; a `develop` that cannot be read answers `source_error`. Schema:
`plan.schema.json`.

## diff

`nogg api diff <bead>` returns the changed files of one Bead's work for the Console's changes page.
The id only selects; no path or revision is taken from the request. The work is read in the
canonical checkout like the ticket's checks read it: the branch the Bead's worktree record names,
at its head, against its merge base with local `develop`. When that branch is gone after a merge,
or adds nothing over `develop`, the work is the commits on `develop` whose subject carries
`[<bead>]` (at most 200, merges left out), each against its parent. Git runs without optional locks,
with an 8-second timeout, with no external diff or textconv driver, and never fetches. The `data`
holds:

- `bead`: the id asked for.
- `source`: `kind` (`branch` or `commits`), `branch`, `base` (the merge base), `head` (the newest
  commit read) and `commits` (the token commits, oldest first); the fields a kind does not use are
  `null` or empty.
- `files`: per file `path`, `old_path` (for a rename), `status` (`added`, `modified`, `deleted` or
  `renamed`), `added` and `removed` line counts (`null` for a binary file), `binary`, `hidden`,
  `lines` (the diff's line count before any cut), `text` (its unified diff) and `truncated`. With
  token commits a file's diffs are joined in commit order and its counts summed.
- `file_count`: how many files changed; `text_bytes`: the UTF-8 bytes of every `text` together;
  `truncated`: whether anything was cut or left out.

Bounds: at most 300 files (sorted by path), 512 KiB of diff text per answer and 4,000 lines per
file, each cut marked `truncated`; once the budget is spent later files keep their entry with empty
text. A binary file is listed without content. A sensitive path — a file named `.env*`, `*.pem`,
`*.key`, `id_*`, `credentials.json`, `.npmrc`, `.netrc`, `.pypirc`, `*.p12` or `*.pfx` in any
directory, or anything under `.nogging/state/` or `.beads/` — is listed with its counts and
`hidden: true`, and its diff is never read, also when a later commit renames it. Renames and copies, also of unchanged files, are found
down to 10% similarity within a bounded search (`-l1000`); when Git warns that it skipped that search,
every file of the read is hidden. A large change (more than about 1,000 added or deleted files
against the candidates) can trip that bound; the whole diff is then listed without content, which
fails closed. Git runs in the C locale, so its warning is read untranslated. When the work deletes a sensitive file in any commit, every file it
adds counts as a possible rename and is hidden. On a
branch the read follows the earlier names: one bounded `git log` over the merge base and head (at
most 200 commits, merge commits read against each parent) gathers every name a file had, and a file
is hidden when any of them is sensitive, or when that history could not be read or parsed whole. Every text passes
the redactor and the secret scrubber before it is cut and loses every hidden character (see
[Hidden characters](#hidden-characters)) but newlines and tabs; markup stays text. A malformed id answers `invalid_bead`, a Bead with neither a branch nor a token commit
`no_work`, an unreadable repository `source_error`, each with exit 1. Schema: `diff.schema.json`.

## health

`nogg api health` reports the system's health for the health panel of the Cockpit's "Today" page. It
reads local state only: no `git fetch`, no provider probe, no agent and no network, and it changes
nothing it reads (it creates no test-slot directory and removes no queue ticket). It finishes within a
few seconds. Schema `schemas/console-api/v1/health.schema.json`, example
`schemas/console-api/v1/examples/health.json`.

`sections` has six entries, each `{"state": "ok", "level": "ok" | "watch", ...}` or `{"state":
"unavailable", "error": "source_error"}`; a source that cannot be read leaves only its own section
unavailable and the verb exits 0. The level `act` is in the schema for later rules; no section uses it
yet.

- `host`: `load` (the 1-, 5- and 15-minute load), `cores` and `memory_used_percent` (`null` where
  `/proc/meminfo` cannot be read). `watch` when the 1-minute load is above `cores`.
- `tests`: `slots` (the configured heavy slots), `held` (each holder's `stage`, `since` and
  `age_seconds`), `queue` (the runs waiting for a slot), read through the module `nogg test` uses, and
  `nightly` (`status` `passed` or `failed`, `at`, `head` as 12 characters) from the nightly run's state
  file, or `null`. `watch` when `queue` is more than 2 or the nightly run failed. A slot directory
  `nogg test` would refuse makes the section unavailable.
- `loops`: `total`, `active` (enabled or kept through a pause), `paused`, `suspended`, `inactive`
  (disabled, unapproved or another host's), `next` (`loop` and `at` of the next due run of an active
  loop, or `null`), `failing` (the loops whose last run failed or that are suspended, newest first, at
  most 20) and `last_failed` (`loop`, `outcome` `failed`, `stopped-stale` or `suspended`, and `at`, or
  `null`), all read through the reader of `nogg loop list --json`. `watch` while `failing` is not
  empty.
- `pause`: `paused`, `until`, `keep_loops` and `problem` (why the pause file cannot be used, else
  `null`), read through the reader of `nogg pause --status --json`; who set the pause is left out.
  `watch` when `problem` is set, because such a file pauses nothing.
- `sessions`: `groups` (`orchestrator`, `planning`, `execution`, `loop`, each with `running`, `idle`
  and `ended`) and the totals `running`, `idle` and `ended`, counted by each session's `state` in the
  `sessions` answer of the same read, so they equal the Agents page's counts. `ended` covers the last
  24 hours, as `sessions` lists them. Always `ok`.
- `sync`: `ahead` and `behind` of local `develop` against `origin/develop`, from local refs, and
  `fetched_at`, when the canonical checkout's `FETCH_HEAD` was last written (`null` if never). `watch`
  when both `ahead` and `behind` are above 0.

## evidence

`nogg api evidence <bead> <sha256>` is the only verb that returns file bytes. It prints one
screenshot a ticket's Lead stored with `nogg evidence add`: `bead_id`, `sha256`, `type`
(`image/png`, `image/jpeg` or `image/webp`), `size` and `data`, the bytes base64 encoded. It answers
only for a hash listed in that Bead's `manifest.json` under `.nogging/state/evidence/<bead>/` of the
canonical checkout, after checking again that the file is a regular file of at most 5 MiB whose
magic bytes are the listed type and whose SHA-256 is the hash. A malformed Bead id or hash, a hash
that is not listed, or a file that no longer checks out is the error `unknown_evidence` (exit 1).
The Console's client lets this verb alone print up to 8 MiB. Schema: `evidence.schema.json`.

### results

`nogg api ticket <id>` gives a human ticket a `results` section: `pr_host` (the one host a PR link
may point at: `github.com`, or the host `GH_HOST` names) and `beads`, one entry per Bead of the
linked change, each with

- `bead_id`;
- `pr`: `null` when no pull request is known, else `number` (from the Lead's latest `done` signal
  `PR #<n>`, else the last `PR #<n>` in the Bead's notes), `url` (only an `https://` link on
  `pr_host` with the path `/<owner>/<repo>/pull/<number>` of that number, else `null`), `state` (`open`, `draft`, `merged`, `closed` or `unknown`) and `ci`
  (`passing`, `failing`, `pending`, `none` or `unknown`). They come from one `gh pr view <n> --json
  url,state,isDraft,statusCheckRollup` per pull request with a 10-second timeout, at most four at
  a time, and all of one read within 6 seconds (a call that would start later is `unknown`), so the
  read stays well inside the Console's 20-second limit; answers, failures included, are cached for
  120 seconds under `$XDG_CACHE_HOME/nogging/console-pr/<checkout key>/`; a
  missing `gh`, a failing call or no network gives `url: null`, `state` and `ci` `unknown`, and
  never an error;
- `summary` and `summary_at`: the stored summary, scrubbed like every ticket text, and when it was
  stored;
- `screenshots`: `sha256`, `type`, `size` and `at` per stored screenshot (no file name);
- `criteria` on each Bead: explicit `{id, tested_revision, result, source, at}` references saved
  with evidence; older records without references remain unlinked. `nogg evidence add` accepts
  one reference per command using `--criterion-ref`, `--tested-revision` and `--criterion-result`;
- `approved_revision` and `criteria` on the results section: the full released plan commit and its
  read-only scenario checklist. Each criterion reports `current`, `failed`, `absent`, `conflicting`
  or `superseded`, with the linked evidence source, tested SHA, result, timestamp and age. A `null`
  checklist means the exact source could not be read; an empty list means no structured scenarios
  were present;
- `checks`: the view of `nogg bead checks <id> --json` (see [Work context](work-context.md#checks)),
  with the same reason strings, or `null` when it could not be built. `technical` holds `current`
  (where the Bead's work was read, its head and how many paths differ from it) and per stage
  (`changed` and `commit`, plus `bead` or `full` where the task's `Check:` names them or a run
  exists) its `status`: `proven` (passed on the current worktree state, or on one that differs
  only in `docs/` or Markdown), `stale` (passed on an earlier state; `changed_files` names the
  relevant files changed since), `failed`, `missing` (no passing or failing run) or `unknown` (a
  run without a recorded state, or a state that cannot be read or compared), the `reason`, the
  newest `run` and `repeated_failure`; `scenarios` is the task's `Tests:` checklist, which a
  passing stage does not prove one by one. `handoff` holds the branch, `committed`, `pushed`, the
  `pull_request` and `ci` from the `pr` entry above, `restricted`, `complete` and its `reason`;
  for a restricted Lead "committed, not pushed" is complete. `decision` is the ticket's newest
  verdict and the change's acceptance report, read only. `diagnostics` gives the claim time and
  `repeated_failures`; the ticket page does not read the token store, so `tokens` is `null`. Only a
  run record proves a stage: a note never does. The checkout's local path is left out, and every
  string is cleaned like ticket text. Every Bead's worktree state of one read shares a 6-second
  budget; a Bead past it reads `unknown` with that reason.

A time in the manifest that is not a plain UTC timestamp reads as `null`; no other manifest field
reaches an answer.

The cache directory is the only place these verbs write.

### Ticket answers carry no person data, and their text is plain text

No ticket, roadmap or evidence answer has a field that names a person (owner, creator, assignee,
closer or actor; the lock holder is a session name, under `session`); the release record's actor is
dropped. Every free-text field (title, description, notes, labels, task text and the rest) passes the
redactor and the secret scrubber, loses control characters except line breaks (descriptions and notes
keep theirs), and has each email address replaced by `<address>`. **Only addresses and secrets are
removed.** A name or any other text a human typed into a title, label, description or note stays as
typed; nothing adds one.

Every string is plain text, not markup: `<`, `>` and `&` come through unchanged (a title of
`<img src=x onerror=...>` is returned as exactly that string). **A consumer must escape it or insert
it as text** (the Console renders with text nodes only); never as HTML.

## Console HTTP: chat images and the send body

These browser routes are the Console server's, not `nogg api` verbs. All live under
`/api/v1/planner/` so the enrolled device's owner cookie reaches them, and all need the login session,
the `X-Nogg-Csrf` token and an enrolled device; the two POST routes also the Console's own Origin.

`POST /api/v1/planner/chat-images` takes `{"type": "image/jpeg" | "image/png", "data": "<base64>"}`
and answers `201 {"id": "<32 hex>"}`, never a path. Refusals: `unsupported_type` (415),
`type_mismatch` (415, the magic bytes differ), `too_large` (413, over 6 MiB), `too_many_pixels` (413,
over 8192 px per side), `bad_image` (422), `too_many_images` (429, 20 unsent per login session).

`GET /api/v1/planner/chat-images/<32 hex>` reads a sent image back to the enrolled
device that uploaded it. It needs the login session (else 401) and the `X-Nogg-Csrf` header (else
403), but no Origin. An ambiguous or missing enrolled device, an unknown, unsent or expired id, an
id another device uploaded and a file that fails its re-check all answer the same `404 not_found`.
The answer is the bytes with `Content-Type` from their magic bytes, `X-Content-Type-Options: nosniff`,
`Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox`,
`Cross-Origin-Resource-Policy: same-origin` and `Content-Disposition: inline`. No other route serves
an image.

`POST /api/v1/planner/chat-send/<session>` takes `{idempotency_key, text, confirmed, agent,
conversation, images?}`. `images` lists at most four distinct ids this login session uploaded (another
session's id is `409 unknown_image`); with an image `text` may be empty. The answer is unchanged.

## Schemas and examples

JSON Schema draft 2020-12 contracts and examples are under
`schemas/console-api/v1/`, one pair per verb. Examples use representative
values and are not a source of environment-specific paths or state.
