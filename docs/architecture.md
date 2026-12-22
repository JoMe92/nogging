# Architecture

This page describes how Nogging is built: the data contracts, the state and
safety rules of the mechanical sync, session supervision and the OpenSpec write
boundary. It is for contributors and for operators who want to know exactly what
is enforced and where.

Nogging deliberately separates semantic decisions from mechanical state
reconciliation. It is not a general-purpose ALM system.

## Data contracts

Every OpenSpec task has one immutable identifier (`TASK-<AREA>-<NNN>`). Every
materialized Bead is created with exactly two labels:

```text
openspec:change:<change-id>
openspec:task:<task-id>
```

A non-task follow-up instead carries `openspec:followup` and exactly one
`openspec:change:<change-id>` label, with no task label. It preserves change
traceability without satisfying a task checkbox. Plain unmapped Beads are
valid. Conflicting or incomplete labels remain explicit diagnostics; Nogging
never repairs them by selecting an arbitrary label or deleting history.

Labels are used because Beads does not provide arbitrary per-issue custom
fields. An execution agent adds a note before closing a Bead listing every Git
commit SHA of the Bead and the validation evidence. A material discovery is
recorded on the active Bead with the native `discovery` label plus a required
human-readable note
(`bd update <id> --add-label discovery --append-notes "..."`); a blocking
discovery additionally sets the Bead status to `blocked`. The mechanical sync
finds pending discoveries by the `discovery` label alone and never parses the
note. It reads the full Bead status set, not the non-closed default, so a
discovery closed before a planning session reviews it still surfaces. Each
note comes from that one `bd list` (an entry without `notes` is an empty
note); only a list in which no entry carries the field costs one `bd show` per
Bead. `nogg discoveries` prints a one-line index per discovery; `--show <id>...`
and `--full` print the notes, `--change <name>` filters by
`openspec:change:<name>`. A planning session records a review with `scripts/nogg discoveries --ack <id>`;
the acknowledgement ledger
(`.nogging/state/acknowledged-discoveries.json`) then hides that Bead, open or
closed. The ledger lives in the main checkout and is shared across linked
worktrees. Legacy IDs merge under a short lock with recovery snapshots and
atomic replacement; malformed input refuses to overwrite valid state. Preserve
this durable review history during recovery and worktree cleanup.

Materialization is idempotent: rerunning it creates only missing mapped Beads
and never duplicates work. Its "already mapped" check reads closed Beads too
(the same full-status read the sync pass uses), so re-running `materialize` for
a change whose tasks are partly done does not duplicate the Beads of the
finished tasks. The planner creates dependencies deliberately with
`bd dep add <child> <blocking-parent>` after materialization; this keeps their
meaning explicit rather than guessing from Markdown order.

## State and safety

Changes are `open`, `done`, or `archived`. `done` requires every mapped Bead to
be closed. `archived` is an explicit Product Owner operation. The sync process
does not archive, push, close Beads, create requirements, or interpret a
discovery.

### The CLI launcher

`scripts/nogg` is a shell/Python polyglot that execs
`scripts/lib/nogg_launch.py`. The launcher runs the CLI as `__main__`. For a
caller at the lowest trust level only, it reuses a code object compiled once
per source and interpreter. That code object is kept, with the `scripts/lib`
modules and rendered help, in `<git-common-dir>/nogging/bytecode/` of the
repository that holds the running copy, and each entry is authenticated with
an HMAC under a per-user key. Every other caller compiles from source. The
launcher reads or writes no `__pycache__` under `scripts/`. Entry points that
load `scripts/nogg` as a module use `nogg_launch.load_module`, which compiles
from source with the cache off: the Claude write guard, the sandbox broker,
the session launcher and the Antigravity guard. `nogg task-tick-check` does
the same. A lifecycle hook that needs no stop check (`session emit <event>`
with at most `--runtime <claude|codex|pi>`) is answered from
`scripts/lib/session_emit.py` without compiling `scripts/nogg`, as the commit
checks are from their module; the main checkout is read from the `.git` files,
and `--guard`, help, any other argument, an Antigravity session, a Claude
orchestrator's `turn_end`, a missing module or an unreadable configuration go
to the full CLI, whose `session emit` appends through the same module. The trust argument is in
[security-model.md](security-model.md#where-compiled-code-lives).

At start-up the CLI resolves the canonical repository state with at most
three Git processes: one `rev-parse` in the starting checkout (bare?, inside
a work tree?, common directory, top level), `worktree list --porcelain`, and
one `rev-parse` in the main checkout (top level, common directory). When a
combined question fails or answers unexpectedly (a bare repository, a
directory outside a work tree, a Git 2.30 that echoes `--path-format`), the
individual questions run as before, so every refusal keeps its message. The
web request library and URL parser are imported only where the GitHub App
request is made, and the thread pool only where it runs.

Some commands live in library modules beside `scripts/nogg`, which loads each
only when its command runs, so every other command compiles less:
`scripts/lib/worktree_cli.py` (`worktree`, `pr`), `scripts/lib/testing_cli.py`
(`test`, `run-quiet`), `scripts/lib/ceremony_cli.py` (`ceremony`),
`scripts/lib/doctor_cli.py` (`doctor`, `audit` and `validate`'s report, with
the host diagnostics only the doctor runs), `scripts/lib/recover_cli.py`
(`recover` and the read-only interrupted-run scan shared with `doctor --recover`),
`scripts/lib/console_sources_cli.py` (the session classifier and the Console pull request,
ticket, release, roadmap and automation readers), `scripts/lib/evidence_roadmap_cli.py`
(`evidence add`, `roadmap conflict` and the locked plan writes shared with `ticket`),
`scripts/lib/ticket_cli.py`
(`ticket`: its board, plan and release verbs, with the one live-Lead rule and
the Lead launch and kickoff that release, rework and settings share),
`scripts/lib/console_send_cli.py` (`ticket chat-send`, `answer` and `intervene`,
and the Planner and Lead image copies), `scripts/lib/discoveries_cli.py`
(`discoveries` and the acknowledgement ledger, whose rules it keeps) and `scripts/lib/api_cli.py`
(`api`: its verb dispatcher and the reads only it reaches; the caller facts,
evidence root and version data stay in
`scripts/nogg`) and `scripts/lib/console_planner_cli.py` (`planner`:
`capabilities`, `turn`, `source` and `web-search`, with the Planner host
builders and login probes), `scripts/lib/token_usage_cli.py` (the `token-usage`
command, bounded store reads, rendering and sync and drain authority checks;
`scripts/nogg` delegates the command and supplies the shared store and query timeout),
`scripts/lib/orchestrator_cli.py` (the `orchestrator` dispatcher, supervisor lifecycle,
status, model selection, recovery and Happier control; the launcher supplies the
canonical checkout, singleton lock and role-specific launch authority)
and `scripts/lib/bead_cli.py` (`bead context`
with its start hook, `progress`, `discovery`, `checks` and `handoff` with its
late-commit check, with the caller proof of a Bead write). A module reaches `scripts/nogg`'s
helpers through a host object that looks each name up when it is used, so the
configuration, `ROOT` and a test's replacement apply. Diagnostics another
command also uses stay in `scripts/nogg`. Without its module a command is
absent or, for `doctor`, `ticket`, `api`, `discoveries`, `planner`, the token usage helpers and the `bead` verbs, fails naming the module (the
`bead context --hook` start hook still prints its one line and exits zero); every other command still
runs.

The Console's reader is the one long-lived use of the launcher
(`nogg_launch.py --reader scripts/nogg`, `scripts/lib/nogg_reader.py`). It
compiles `scripts/nogg` from source once, keeps only the code object, and for
each `nogg api` read the Console sends it forks a child in its own process
group that runs the code as `__main__` with that read's arguments. Module
state is therefore fresh for every read, as in a separate process. It also
compiles the non-test modules of `scripts/lib` once, in memory only, and hands
the child those code objects: the launcher's finder and `scripts/nogg`'s own
library loader take an inherited code object whose path matches, and a module
without one (it failed to compile, or is new to the child) is compiled from
source in the child as before. Before each fork it compares the device, inode,
size, modification time and change time of the script and of every library
module and compiles a changed one again, so a same-size edit with its old
modification time is still seen. A failed pipe or fork, or any failure to
compile `scripts/nogg`, refuses only that read; a library module that fails to
compile in any way is left to the child. A read whose output closed while its
child still runs waits in the tick loop for the exit or its deadline and holds
no other read. There is one reader, and only while serving: `serve` and
`service run` start it, while `login` and the other service actions read
without one. It serves only the Console's `api` read verbs without `caller` and
`watch`, at most four children at once, each ended with its group at its
deadline or past its output cap. It reads and writes no cache entry.

### Closed-Bead reconciliation

The sync pass enumerates every mapped Bead whose status is `closed`, alongside
the non-closed ones, and mirrors each closed Bead to its task checkbox and the
change's `execution-log.md`. `bd list` scopes to non-closed issues by default,
so `scripts/nogg` asks for the full status set explicitly; without this a
closed mapped Bead — the exact thing that should be mirrored — was never seen.

Each execution-log entry carries closure evidence, since an execution agent can
never write the spec itself: the Bead ID and mapped task, the closure timestamp
(`closed_at`, falling back to `updated_at`), the implementation commits found by
scanning `git log` subjects for the enforced `[<bead-id>]` token and by reading
SHAs out of the Bead note (or an explicit "none found"), and the Bead's
human-readable note as an indented block, after the note privacy filter
([Bead notes in tracked evidence](security-model.md#bead-notes-in-tracked-evidence))
has replaced the sensitive values it recognises. Entries stay
idempotent across re-runs through a stable `<!-- nogg:<id>:<closed_at> -->`
event key; a later note amendment moves the timestamp and appends a fresh entry
rather than rewriting history.

A ticked checkbox records **closure**, not integration. Closure means the Bead
is closed in Beads and its task line ticked, by `task-done` in the Lead's last
commit or by this mirror, on the branch where that commit sits. **Integration**
is that branch reaching `develop` through its pull request, and **release** is
`develop` reaching `main`. They stay three separate facts: a tick on an
unmerged branch does not claim the work is integrated, and the hook checks
that verify a tick do not delay it until integration. Where a reader needs to
know whether the progress it shows is trustworthy, it uses the progress reader,
which reports reopened, missing and ambiguous Beads instead of trusting a box.

### Safe-state gate

Before it takes the sync lock, `sync` classifies the repository with
`repo_sync_state()` and **skips the tick** — no mirroring, no commit — when the
working tree is not a safe place to write:

- a fresh `planning.lock` is held (planning and sync must not interleave);
- a merge, rebase, cherry-pick, or bisect is in progress (`.git/MERGE_HEAD`,
  `rebase-merge/`, `rebase-apply/`, `CHERRY_PICK_HEAD`, `BISECT_LOG`, with the
  git directory found via `git rev-parse --git-dir` so linked worktrees work);
- `HEAD` is detached;
- `HEAD` is on a branch in `sync_protected_branches` (default `["main",
  "develop"]`).

A skip is a **no-op, not a failure**: it prints `sync: skipped (<reason>)`,
exits 0, writes no `sync-failure.json`, applies no backoff, and leaves
`last-success.json` untouched, so the next tick simply retries once the reason
clears. This closes a real failure mode: the timer
firing every 30 s used to drop a `chore(sync)` commit onto whatever branch
`HEAD` pointed at, including mid-`git switch` during an integration.

`sync --now` (operator-invoked, `/sync-now`) passes `on_request=True`, which
**allows a protected branch** — a deliberate catch-up after working directly on
`develop` — but still refuses a genuine mid-merge/rebase/cherry-pick/bisect or a
held planning lock, telling the operator to finish that first.

A successful sync records the branch it committed on in `last-success.json`
(`{"at", "branch"}`; a legacy `at`-only file still reads) and prints
`sync: note — mirroring on <new> (last run was on <old>)` when it changes. A
skipped tick writes `.nogging/state/last-skip.json` (`{"at", "reason"}`,
cleared by the next real or no-op sync); `doctor` surfaces it as
`NOTE  last sync skipped: <reason> (<age>)` so a stalled mirror is visible.

### Sync failure handling

`scripts/nogg` takes a short exclusive file lock for each sync. Planning
takes a separate lock. A stale lock has a PID, host, timestamp and TTL, so it
can be inspected and removed deliberately with `plan-end --force` after a
crash.

Mapping audits remain strict. Materialization gates only target-affecting or
global invariants; sync quarantines every identifiable affected change and
reconciles independent valid changes. A degraded pass exits `3`, records
`.nogging/state/sync-mapping-health.json`, and preserves the separate last
complete-success timestamp. Repair clears only resolved scopes and retains the
last partial pass with skipped IDs and reasons. Completion/archive readiness
uses approved mapped tasks plus their explicit blocking dependencies; unlinked
follow-ups never fabricate checkboxes or block completion just by association.

A failed sync writes `.nogging/state/sync-failure.json`: a `classification`
(`transient` or `permanent`), the error, the consecutive-failure `attempts`
count, `max_attempts`, `first_seen` / `last_seen`, and `next_retry_after`.
Classification is mechanical, by exception type — repository-wide identity
ambiguity, duplicate global spec task definitions and unreadable mapping health
are `permanent`; lock contention and `git` / `bd` / JSON errors are `transient`
and retry with capped exponential backoff until `max_attempts`. Every failure
is also appended to `.nogging/state/sync-failures.jsonl`. A successful sync
deletes the active record (the JSONL history is kept). The caller (the timer)
consults `classification` and `next_retry_after` before re-invoking; `sync`
itself stays single-shot and never sleeps or loops. Retry is safe because
execution-log entries have stable event keys.

The sync process sets its own narrowly scoped `NOGGING_WRITER=sync` commit
environment, and before it commits it records the evidence it just staged
(checkout, base commit, its own process and the staged blobs) under
`.nogging/state/sync-commits/`. The installed `pre-commit` hook accepts a sync
commit only from inside that run and only with exactly that evidence; the
record is removed once the commit is made or refused (see *pre-commit* below).

If a planner removes a task whose Bead is active, audit fails closed. The Bead
is retained and reported as orphaned; nothing is deleted or silently closed.

### Multi-machine Beads sync

`multi_machine` (`.nogging/config.json`, default `false`) opts a repository
into explicit Beads sync across machines that share one Dolt remote. It is
read with the same `scfg()`-style accessor as every other config key, so an
install that never sets it behaves exactly as before. When `true`, a
`trusted` or orchestrator session runs `bd dolt pull` once at session start
and `bd dolt push` before it ends if it made any Bead write; `restricted`
sessions are unaffected, since they already cannot reach `bd dolt`
push/pull — see `AGENTS.md` *Multi-machine mode*. `doctor` separately prints
a NOTE (never a FAIL) when local Dolt is ahead of its configured remote,
read from local Dolt refs with no network call — see *Multi-machine mode*
in `AGENTS.md` and the diverged-history recovery path in
`docs/failure-recovery.md`.

## Session supervision

Agent sessions that Nogging starts for Lead Agent or specialist work
are supervised, not ephemeral foreground processes. `scripts/nogg session`
is a mechanical layer over a pluggable, primitive-only session backend seam
(`scripts/lib/session_backend.py`): it starts and tracks processes and makes no
product decision.

- **Substrate.** Supervised sessions run on a switchable backend: `tmux`
  (default and permanent fallback, `scripts/lib/session_backend_tmux.py`) or
  `herdr` (experimental, `scripts/lib/session_backend_herdr.py`; see
  `using-with-herdr.md`). Both backends enforce a host-only server birth rule.
  For tmux, a dedicated tmux server socket (`tmux -L nogging`, `session_tmux_socket`)
  isolates managed sessions from the operator's personal tmux and makes them
  enumerable. The shared tmux server is started only outside the OpenSpec execution
  sandbox: fenced callers (`NOGG_OPENSPEC_FENCED=1`) pass tmux's global `-N` flag
  on every command to prevent starting a server inside the sandbox, and `session launch`
  refuses in `prepare` before records, settings or logs exist if the server is down.
  A server probe connects to the socket, reads `SO_PEERCRED` and inspects `ns/pid`
  and `ns/mnt` links to classify the server (`host`, `sandboxed`, `outside`, `down`,
  `unknown`), reporting `sandboxed` servers via `doctor` WARN and `session list` NOTE
  without killing or signaling the server. For herdr, sessions run in
  labelled panes inside a dedicated local herdr session namespace
  (`session_herdr_session`, default `nogging`). The dedicated herdr server runs in
  the host PID namespace, verified via socket identity and a durable receipt;
  fenced callers cannot start the server. Stray root panes created with the
  workspace are closed after the first layout apply, and orphan panes are strictly
  scoped to records of the calling checkout. The server and agent process run
  as the same non-privileged user; no `sudo`.
- **Naming.** `sf-<role>-<bead>-<nonce>`. Before creating a session Nogging
  checks the metadata store, any leftover log, and backend session existence;
  on a collision it regenerates the nonce and then fails rather than reusing or
  overwriting an existing session.
- **Durable metadata.** One JSON record per session under
  `.nogging/state/sessions/<name>.json`: `name`, `bead_id`, `role`, `host`,
  `started_at`, `working_dir`, redacted `command`, `owner`, `state` (one of
  `starting`, `running`, `idle`, `stopped`, `failed`, `retired`), `log_path`,
  `backend` (`tmux` or `herdr`), `backend_ref`,
  the model selection (`requested_model`, `model_source`, `reasoning_effort`,
  `reasoning_effort_source` — `launch`, `profile` or `runtime-default`, written
  for Claude and Codex only and describing the launch request, not later
  interactive changes — `selection_tier` for a `--tier` launch resolved from the
  model-selection table, `selection_tier_effort` (the effective tier effort) with
  `selection_tier_effort_source` (`table` or `project`, from the `tier_overrides`
  block in `.nogging/config.json`), see `model-selection.md`),
  and `ended_at`/`exit_reason` on a terminal state. Written before the agent
  process is exec'd and updated on every transition. The store is local state
  (gitignored, like the rest of `.nogging/state/`) and safe to delete — a
  deleted record only drops history for an already-finished session.
- **Liveness.** `session list` cross-checks each record against its backend
  (tmux session listing or herdr process- and terminal-bound query); a record still in an
  active state whose backend session is gone is reported as `failed`, never
  trusted as `running` (or reported with unknown liveness if the backend tool
  fails). For herdr, terminal identity (`terminal_id`) and `shell_pid` allow exact
  liveness verification across PID namespaces without reading foreign `/proc` or
  signaling across namespaces, and an agreed-stopped server is recognized as
  definite down. `list` is read-only and runs in a bare SSH shell.
- **Append-only log.** Console output is captured through
  `scripts/session-log-writer` to `<name>.log`, size-rotated to
  `session_log_rotation_depth` at `session_log_max_bytes` (on tmux via
  `tmux pipe-pane -o`; on herdr via `scripts/session-pty-recorder`).
  The writer is implemented in standard Python, streaming binary chunks of up to 64 KiB
  via `O_APPEND` without waiting for line breaks (LF), preventing TUI freezing and
  unbounded buffers while strictly bounding each generation. All rotated generations
  (`<name>.log.1..N`) are preserved on session cleanup. Readable with
  `cat`/`tail`/`less` — no attach.
- **Least authority.** The agent starts via `scripts/session-launch` with
  the resolved launch profile: no `git push`, no remote Dolt
  sync, no destructive shell, no extra directories. The wrapper sets no shell
  trace and takes no token as an argument; the recorded `command` and the log
  are run through a redactor that removes the values of secret-bearing
  environment variables. A name counts as secret-bearing when it contains a
  token, secret, password, key, credential or auth word. The exceptions are
  `NOGG_SESSION_AUTHORITY`, `GIT_AUTHOR_NAME` and `GIT_AUTHOR_DATE`, which
  hold no credential, so a word such as `restricted` stays readable.
- **No autonomous claiming.** `session launch` issues no `bd` mutation (its
  only `bd` call is a read-only `bd show` to confirm the Bead exists). The
  appended system prompt (`.nogging/launch-prompts/no-autonomous-claim.md`) states that
  claiming or starting a Bead is a deliberate operator-directed action.
- **Deliberate lifecycle.** `attach`, `stop`, `cleanup` are explicit
  subcommands; none happens as a side effect of another. `cleanup` refuses a
  record in `starting`/`running`/`idle`, archives all rotated log generations, and
  stops the shared tmux server only when its listing succeeds and is completely empty
  (never killing a server hosting other sessions). For herdr, the dedicated server
  is never stopped by cleanup.

### Scheduled loops

`nogg-loops-<slug>.timer` runs the oneshot `nogg loop tick` every minute in the
main checkout, under a non-blocking `flock` on `.nogging/locks/loops.lock`. The
tick is stateless: definitions come from `loops_file`, and runs, approvals and
the event log live in `.nogging/state/loops/`, and a start is recorded before its
side effect, so a later tick reconciles an interrupted one by `loop_run_id`.
`pause`, `resume` and `remove` do not wait for a tick, which merges their
changes when it writes state. A launch run goes through the same
`session launch` path as any session, with the internal `loop` role, so it gets
the command floor, the `openspec/` fence and usage admission, and it retires
through `session stop` and `session cleanup`. The service sets
`KillMode=process`: a tick can be the process that starts the tmux server, and
the server must outlive the oneshot. A server started that way stays in the
unit's cgroup, so systemd logs a left-over-process notice on later ticks.

### Session wake

`nogg session dispatch` is a level-triggered, stateless pass with no model. It derives
each session's state from live evidence, so a missed event costs nothing, and it decides
through the pure `scripts/lib/session_dispatch.py`, `session_wake.py`, `session_warm.py`
and `session_pause.py` with the facts and the clock passed in. Dispatch is on unless
`session_dispatch.enabled` is an explicit `false`, decided by one function that `session
dispatch`, `session signal`, the tick and `doctor` share.

`nogg loop tick` ends a due pause, then runs one pass, then evaluates loops. The pass has
its own lock, `dispatch.lock`, and its own exception boundary, so a failure of either
side leaves the other running. Its record is the audit log, not the journal, so a queue
held for hours repeats no line. State lives under `.nogging/state/dispatch/` in the main
checkout. With no orchestrator a digest has no target and is held, never dropped or
retried in a loop. See [Session wake](session-wake.md).

### Session supervision vs. Task-tool specialists

The Lead Agent's own session runs supervised (`sf-lead-<bead>-<nonce>`). When
it delegates to a specialist through the Task tool, that call runs **in
process** inside the Lead Agent's session — no separate backend session or record,
visible in the Lead session's log, under the Lead session's profile. A
specialist is given **its own** supervised session
(`sf-specialist:<type>...`) only when the work needs to run as a separate
long-lived agent process the operator wants to observe or stop
independently; it still obeys every specialist boundary rule.

### The Orchestration Agent and the command floor

The orchestrator is one role on two runtimes. The operator's selection (`agent` and `control`) is
saved in `.nogging/state/orchestrator.json` together with one exact-conversation checkpoint per
supported pair (`claude/native`, `codex/native`, `codex/happier`); `scripts/lib/orchestrator_selection.py`
decides selection and exact trust, `orchestrator_authority.py` the per-runtime authority and its
label, `orchestrator_recovery.py` resume and adoption, and `orchestrator_happier.py` the Happier
adapter. `scripts/lib/orchestrator_status.py` is the diagnostic side, a pure function from the
observed facts to one versioned document (`schemas/orchestrator-status/v1`) rendered as the text of
`orchestrator status`, its `--json`, and the one line `session list`, `doctor` and `recover` print,
so every surface reports the same selection, trust preflight, authority, retained floor, IDs,
readiness and exact-resume state. `scripts/nogg` only observes (configuration, the record, the
process) and passes the facts in. Package update and removal leave the state file untouched.

The **Orchestration Agent** is a third supervised session persona, above
Planning and the Lead Agent (see `docs/operating-model.md`). Mechanically it is
an ordinary supervised session — a durable record, an append-only log, listed by
`session list` — with four differences:

- **Pinned to tmux.** The Orchestration Agent always runs on tmux, regardless
  of the configured `session_backend`. `orchestrator run` launches and adopts
  only on tmux, and `--backend herdr` is refused for this role.
- **No Bead.** `--role orchestrator` is launched without `--bead`; the record
  carries `bead_id: null` and `floor_lifted: true`. The session name is the
  fixed singleton `nogg-orchestrator-<slug>` (no nonce); `orchestrator run`
  adopts an existing live one rather than failing on the name.
- **The command floor is lifted — for this role only.** The `orchestrator`
  profile (`bypassPermissions`, empty deny, `nogging_floor: false`,
  `nogging_openspec_readonly: false`) is the *single* documented exception to
  "a fixed command floor cannot be lifted by any profile". `session launch`
  reads those two keys **only** when the role is `orchestrator`; for every other
  role they are ignored and the floor is unioned in and `openspec/` fenced
  exactly as before, so pointing a `lead` session at `--profile orchestrator`
  still runs it floored. This is not an OS sandbox escape — a `trusted` session
  can already push and merge. It is a role that was never meant to be fenced,
  and the safeguards for it are **visibility** (`session list` /  `doctor` show
  it as `FULL-ACCESS`, the append-only log, the durable record) and the
  **single-instance lock** (`.nogging/locks/orchestrator.lock`, which records
  `{pid, host, created_at, pid_start, pid_ns}` and binds staleness to holder
  liveness across PID namespaces rather than age alone), not a
  boundary. The orchestrator home is canonical: resolved from the repository's
  main checkout (`canonical_repository_state(ROOT)`). The lock path
  `<main>/.nogging/locks/orchestrator.lock`, the slug `<slug>` derived from the
  main checkout's directory name, the systemd unit `nogg-orchestrator-<slug>.service`,
  and live session lookup are all canonical across linked worktrees.
  `orchestrator run` in a linked worktree refuses before taking any lock and names
  the main checkout, while `status`, `stop` and `restart` act on the canonical unit
  from any checkout. Any checkout-local `orchestrator.lock` in a linked worktree is
  never read as the lock; `recover` and `doctor` report it as an advisory NOTE with its path.
  The accepted residual risk is that an always-on god-mode session
  that auto-resumes its own conversation is a standing prompt-injection target;
  it is mitigated by delivery-host-only blast radius, full visibility, and the
  single instance, not eliminated.
- **Always-on.** A rendered systemd user service
  (`nogg-orchestrator-<slug>.service`, `Restart=always`,
  `WantedBy=default.target`) runs `scripts/nogg orchestrator run`, an
  idempotent supervisor that keeps the one session alive and resumes its
  conversation with `claude --continue` after a crash or a reboot (with
  `loginctl enable-linger`). The session registers with Remote Control for
  phone access. `doctor` reports the service state and linger without failing
  on its absence — it is opt-in.

## The OpenSpec write boundary

Invariant 5 — execution agents do not alter `openspec/` — is enforced in depth
by three layers plus a CI backstop. Each is independent, and each covers a way
past the others. Layer 1 is tool-agnostic; layers 2–3 are Git hooks.

**1. The pre-edit boundary (filesystem + per-session sandbox).**
Outside a planning session, `openspec/changes/` and `openspec/specs/` are closed
to an execution agent of any tool. Three parts:

- **The sentinel.** `scripts/nogg plan-end` writes
  `.nogging/locks/openspec.readonly` (`{closed_at, by}`); `plan-begin` removes
  it. A fresh install starts with it present (`scripts/install-hooks`, or the
  first `doctor` run where `core.hooksPath` made the installer skip that step).
  It is local state under `.nogging/locks/` (gitignored) and advisory to the
  guards below — not a file-mode change, so `git switch` / `merge` / `checkout`
  and the `sync` writer are unaffected by it.
  It lives beside the planning lock in the main checkout's `.nogging/locks/`,
  found from the current repository root each time it is written or removed.
- **The per-session read-only root.** `scripts/nogg session launch` for a
  non-planning role, when no fresh planning lock is held, adds `openspec/` to
  the session's effective authority as read-only. A Claude session gets
  `Edit`/`Write`/`MultiEdit` `deny` rules for `openspec/**` in its per-session
  effective-settings file (unioned in before the file is written, like the
  command floor). A Codex session gets `openspec/` as a read-only sandbox root
  (`--sandbox-state-readable-root` where the installed `codex` exposes it on a
  plain launch, otherwise the `.codex/rules/` execpolicy deny that
  `codex-onboarding` ships). A planning-role session, or one launched while a
  fresh planning lock is held, keeps `openspec/` writable.
- **The `PreToolUse` guard (Claude Code fast path).**
  `scripts/hooks/pre-tool-use-openspec-guard`, wired into `.claude/settings.json`
  with matcher `Edit|Write`. It reads `.tool_input.file_path` (mechanism
  verified against Claude Code 2.1.237), resolves it under `CLAUDE_PROJECT_DIR`,
  and exits `2` to block the call when the path is under `openspec/` and the
  sentinel is present, or `.nogging/locks/planning.lock` is absent, or that
  lock's `created_at` is older than `planning_lock_ttl_seconds` — the same
  staleness rule `lock()` applies (this closes an
  asymmetric hole where a stale lock blocked `plan-begin` yet still permitted
  edits). It is the fast in-model signal a Claude session sees before the
  sandbox would surface an `EACCES`; it does nothing for other tools, for `Bash`
  writes (`sed -i`, redirection, `git apply`), or when `jq` is missing.
  The guard and the Antigravity guard (`scripts/hooks/agy-guard`) take this
  decision from `scripts/lib/openspec_guard.py`, compiled from source beside
  the hook on each call, never from `scripts/nogg`; the CLI imports the same
  functions. A missing or broken module blocks the call. Both guards start
  Python isolated (`python3 -I -B`), so a module planted in the working
  directory or on `PYTHONPATH` cannot change the decision, and any failure of
  the Claude guard, its imports included, blocks with the boundary message.

`scripts/nogg doctor` reports the boundary: `openspec write boundary: OPEN
(planning lock held, lock age Ns; owner …)` / `LOCKED` / `LOCKED (stale planning
lock present — run plan-end --force)`.

**2. `pre-commit` (result invariant, Git).**
`scripts/hooks/pre-commit` rejects a commit (exit `1`) that stages any path
under `openspec/` (read without rename pairing or path quoting, so a rename out
of `openspec/` counts) unless one of three verified cases holds. An environment
string alone confers no authority: `NOGGING_WRITER` only names which check
`nogg writer-check` runs.

- **Planning writer** (`NOGGING_WRITER=planning`): no execution role
  (`NOGG_SESSION_ROLE` unset or `planning`), no `openspec.readonly` sentinel, a
  fresh, readable `planning.lock` under the canonical checkout, and the
  committing checkout is the one `plan-begin` opened (the lock records it). A
  supervised lock must also be owned by the live planning session the
  environment names, and the commit made in that session's dedicated worktree;
  a direct planner's lock must come from this host. These are the rules
  `plan-begin` and `plan-end` apply. Lock presence never delegates to another
  checkout, and a lock an older `plan-begin` took (naming no checkout) is
  refused until `plan-end` and `plan-begin` run again.
- **Sync writer** (`NOGGING_WRITER=sync`): the commit runs inside a live `nogg
  sync` process of this checkout that holds a fresh sync lock and recorded the
  evidence it staged, on the HEAD it recorded. The staged delta, code included,
  must be exactly that evidence: an `execution-log.md` appended to (or created
  with its generated header) and `tasks.md` checkbox flips of single-row tasks
  that a closed Bead maps. Any other staged path or byte is refused.
- **The task-done tick**: the one execution exception, unchanged
  (`nogg task-tick-check`). A writer claim that fails its check falls through
  to it, so a stray claim grants nothing.

Every refusal leaves the index as it was. The check is local only, not run in
CI, and `git commit --no-verify` skips it. `writer-check` and `task-tick-check`
decide in `scripts/lib/writer_check.py` and `scripts/lib/task_tick.py`, which
the launcher runs compiled from source without compiling `scripts/nogg`;
`sync`, `task-done` and the tick writer import the same record formats.

**3. `commit-msg` (result invariant, Git).**
`scripts/hooks/commit-msg` checks the subject line: Conventional Commit shape
(every commit, planning and sync included), and — unless the commit is a writer
commit — a real Beads issue-ID token
(`\[[A-Za-z][A-Za-z0-9]*-[0-9a-z]+\]`, e.g. `[SPEC-xxx]` or `[myproject-5nql]`; a bare `[]` or `[BEAD-XXX]`
fails). A commit is a writer commit when `NOGGING_WRITER` is `planning` or
`sync` **or** its message body carries a `Nogging-Writer: planning` /
`Nogging-Writer: sync` trailer. The two forms are exact parity: the
environment variable is convenient locally, the trailer travels inside the
commit object so CI applies the identical rule from the pushed history alone. A
writer commit still needs a Conventional subject. A Dependabot dependency
update is also exempt from the Beads-ID token: its subject starts with
`chore(deps` and its body carries Dependabot's own
`Signed-off-by` trailer naming `dependabot[bot]` (nothing else
qualifies). The rejection names the rule
and both exemption forms. For a commit that names a Bead and stages something,
the hook also runs `nogg fast-lane-check <bead>`, which the launcher serves from
`scripts/lib/fast_lane.py` without compiling `scripts/nogg`; under the default
`always-full` mode it decides from the configuration alone and starts no `bd`.
This is proof at the result: execution work that
touched `openspec/` cannot land without either a Beads ID that ties it to
claimed work or the writer exemption the boundary governs. The token is checked
for shape only — the hook does not confirm the ID exists or is claimed — and
only the subject line counts. `scripts/hooks/commit-msg.test.sh` (run by
`scripts/test` and CI) covers the ID, the env exemption and the trailer
exemption; the `twb-guard` section of `scripts/nogg.test.sh` covers the `PreToolUse` guard
(openspec/ block, the sentinel, a stale planning lock, a path outside
`openspec/`); `scripts/hooks/pre-commit.test.sh` covers the task-done tick and
`scripts/hooks/pre-commit-writer.test.sh` the planning and sync writers through
installed hooks; `scripts/hooks/commit-checks-poisoned.test.sh` shows the
installed hooks deciding the same commits when `scripts/nogg` itself cannot run.

The two hooks answer different questions. `pre-commit` decides at commit time,
from live state, whether *this* writer may change the plan now. `commit-msg`
and the CI `invariants` job read only the commit object, so the
`Nogging-Writer:` trailer stays their history marker: CI cannot prove that a
planning lock was live when a past commit was made, and does not try to.

`scripts/nogg`'s deterministic sync commit sets both: the
`NOGGING_WRITER=sync` environment and a `Nogging-Writer: sync` trailer.
Planning commits use a Conventional `docs(openspec):` / `chore(openspec):`
subject plus a `Nogging-Writer: planning` trailer; the non-Conventional
`plan:` subject prefix is retired.

Layers 2 and 3, together with the `pre-push` branch-name check, are installed
into the active hooks directory by `scripts/install-hooks`. Where
`core.hooksPath` diverts Git away from that directory the CI `invariants` job
(below) is the enforced backstop.

### Interaction

| Layer | Runs | Blocks | Left for the next layer or review |
| --- | --- | --- | --- |
| Pre-edit boundary — sentinel + per-session read-only root | before the edit, tool-agnostically (Claude *and* Codex) | a launched execution session of any tool persisting a change under `openspec/changes/` or `openspec/specs/` outside a planning session | an edit by a process outside a launched session (a plain editor, `sed -i` in a bare shell), caught when committed |
| `PreToolUse` guard | before the edit, Claude Code only | the same as a fast in-model signal, and a stale planning lock | Bash writes, non–Claude-Code edits, a missing `jq` |
| `pre-commit` | before the commit | staged `openspec/` paths without verified planning ownership of this checkout, a running sync's exact evidence or the task-done tick | `--no-verify` or an uninstalled hook: the commit lands Bead-less and visible to review |
| `commit-msg` | before the commit | an execution commit naming no real Beads ID | `--no-verify`: caught by the CI `invariants` job, then review |
| CI `invariants` job | on every pull request | a non-conforming head branch, or any introduced non-merge commit that fails the `commit-msg` rule | a branch pushed with no PR yet; a deliberate history rewrite before review |

No single accidental action defeats the boundary. A deliberate bypass
(`--no-verify` plus a hand-written Bead-less commit) is caught by the CI
`invariants` job on the pull request, and past that by human review — the same
place requirement-to-code fidelity already lives.

### Safe upstream integration for a fenced Lead

The fence makes a Lead's own `git rebase` unsafe: git checks files out in path
order and stops at the first read-only `openspec/` path, leaving upstream bytes
written with `HEAD` and the index unmoved and no operation state. Nogg
therefore splits the work. `nogg worktree rebase` runs the engine on the side
that can write `openspec/`: directly for an unfenced caller, or through the
sandbox broker, which accepts a second closed request shape
(`{action: "rebase", checkout, mode: start|continue|abort, session}`; the
`{bead_id, checkout}` task-done shape is unchanged) and advertises the
`rebase-broker` contract feature. The engine owns the refusals, the journal
(`.nogging/state/rebase/`), the backup ref (`refs/nogg/rebase-backup/`) and the
conflict policy; it never resolves conflicts or resets. A pure read-only
classifier (clean, operation-in-progress, half-applied, mixed, dirty, by byte
equality with `origin/develop` blobs) is shared by the refusal text, `doctor`,
`recover` and `worktree repair`, whose snapshots go to
`refs/nogg/repair-backup/`. `scripts/hooks/pre-rebase` stops a raw rebase
before any write. The broker is not an authentication boundary.

### CI backstop: the `invariants` job

Local hooks can be bypassed (`--no-verify`) or diverted by a custom
`core.hooksPath`, so the `invariants` job in
`.github/workflows/nogging-validate.yml` is the enforced backstop: on every
`pull_request` it runs `scripts/check-branch-name` against the head branch and
re-runs `scripts/hooks/commit-msg` over every non-merge commit the PR
introduces (`git rev-list --no-merges origin/<base>..HEAD`, each
`git show -s --format=%B` piped to the hook). It reuses the two rule scripts
rather than re-encoding them, and the `Nogging-Writer:` trailer is what makes
the writer exemption reproducible server-side. A violation fails the PR naming
the branch, or the commit by SHA and subject.

### Limitations

- **Delivery.** The Git hooks run only where `scripts/install-hooks` has put
  them *and* Git actually reads them. When `core.hooksPath` is the
  repository's `.beads/hooks`, the installer composes each Nogging hook after
  the Beads block in that directory, so both run. Any other `core.hooksPath`
  is left unchanged with a warning, and no Nogging hook runs there; the CI
  `invariants` job is the authoritative backstop for branch and commit
  discipline in that case. `nogg doctor` now says so: a missing hook, one
  without the Nogging block, an outdated copy or an uncommitted composed
  `.beads/hooks` file is a WARN or NOTE (never a failure).
  Without the hook nothing verifies writer authority at commit time:
  `NOGGING_WRITER` is then as unchecked as it always was, and only review and
  the CI trailer rule see the commit.
- **Server-side, PR-only.** The `invariants` job runs on `pull_request`, so a
  branch pushed without an open PR is unchecked until one opens, and a commit
  made locally with only `NOGGING_WRITER` set and no trailer passes locally
  but fails CI. `pre-commit` still runs nowhere in CI; review remains its
  backstop.
- **Scope.** The layers govern *who* may write `openspec/` and *that* execution
  work is tracked. They do not judge whether an `openspec/` change is correct or
  agreed; tests, review, and Product Owner acceptance remain that evidence.
- **Tool coverage.** The pre-edit boundary is tool-agnostic: the sentinel and
  the per-session read-only root apply to Claude and Codex alike. The
  `PreToolUse` guard on top is Claude Code-specific and `Edit`/`Write` only; the
  two Git hooks are the portable floor. A Codex read-only sandbox root depends
  on the installed `codex` build — where it is unavailable the `.codex/rules/`
  execpolicy deny (`codex-onboarding`) plus `pre-commit` carry it.

## Invariants

1. Task IDs are unique.
2. Every mapped Bead points to one existing task.
3. A task is checked only when its mapped Bead is closed.
4. A change cannot be done while a mapped Bead is not closed.
5. Execution agents do not alter `openspec/`.

Invariant 5 is enforced in depth by three layers (see *The OpenSpec write
boundary*). Requirement-to-code fidelity is not claimed to be automatically
decidable; tests, review and Product Owner acceptance remain the evidence for
that judgement. The **Orchestration Agent** under an explicit `takeover plan`
instruction is the one persona that writes `openspec/` outside a `/plan`
session; its commit still carries the `Nogging-Writer: planning` trailer, so
the CI `invariants` job accepts it exactly as it accepts a planning session's
commit (see *The Orchestration Agent and the command floor*).
