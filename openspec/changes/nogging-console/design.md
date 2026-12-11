## Context

The Product Owner's goal of 2026-12-08: run Nogging from a user interface built around herdr. The
main screen shows every running agent, grouped by Orchestrator, Planning Agent and executing agent,
with its harness (Claude Code, Codex, Pi). Later a ticket board for humans hands work to a planner,
then to Leads, and brings evidence back for review. The system must run stably. After the first
installation the user should not need the terminal.

The Product Owner added two decisions the same day. First, the interface is a **new component inside
this repository, decoupled from the existing code**, with a narrow, documented interface to `nogg`
(CLI and JSON), not an extension of the dashboard modules. Second, work is pushed and released in
regular slices, and enough tasks are independent for parallel Claude and Codex workers.

Facts verified for this design (2026-12-08, on the delivery host):

- **herdr 0.9.5** (protocol 22, schema_version 1) runs the dedicated `nogging` namespace. Its socket
  API speaks newline-delimited JSON over a `0600` Unix socket and has no authentication of its own.
  `session.snapshot` returns workspaces, tabs, panes and agents. An agent has `agent` (harness:
  `claude`, `codex`, `pi`), `agent_status` (`idle`, `working`, `blocked`, `done`, `unknown`),
  `agent_session`, `cwd`, `pane_id`, `terminal_id` and `terminal_title`. It has no role field.
  `events.subscribe` streams `pane.*`, `tab.*`, `workspace.*`, `layout.updated` and per-pane
  `pane.agent_status_changed`. Events have no replay and no sequence shared with snapshots. A slow
  reader gets `events_lost` and is disconnected.
- **herdr is two programs now.** herdr.dev says: "Herdr TUI is the original Herdr: a terminal app with
  its own server. This is a new, separate program built on herdr-core. They don't share agents."
  The installed program is the TUI. herdr-core (`hc`) speaks JSON-RPC 2.0 with an OpenRPC schema and
  is labelled "preview". No page announces an end of life for the TUI or a migration path ("Herdr
  TUI keeps working"). This confirms the research note in `console-research.md`.
- This planning session itself runs on herdr. Its session record carries `backend: herdr` and a
  `backend_ref` with `pane_id` and `terminal_id`, and the herdr snapshot labels the pane with the
  session name. So records and herdr panes can be joined exactly.
- Nogging already classifies a session's live state in one place: `classify_session_detail` in
  `scripts/nogg` ranks a fresh structured event (`<name>.events.jsonl`), a Codex rollout turn, herdr's
  `agent_status` and the pane adapter, through `session_signals.resolve_state`. Its states include
  `limit`, `waiting_background` and `ended`; its sources are `event`, `rollout`, `herdr`, `pane` and
  `none`. tmux sessions therefore have a live state too, without herdr. Antigravity has no hook source.
- The herdr backend has no reusable socket client: its only socket call is a one-shot `layout.apply`
  inside pane creation, and its server-ownership check can rewrite the server receipt. A watcher needs
  its own read-only client.
- The existing operator-terminal test (`operator_terminal_refusal` in `scripts/nogg`, built on
  `dashboard_security.terminal_refusal`) proves a login terminal by standard input, shared-server
  ancestry and the logind scope, not by standard output.
- `redact` in `scripts/nogg` hides the values of secret-bearing variables in its own environment;
  `session_signals.scrub_secrets` hides secret-shaped text by pattern.
- `nogg test commit` and `nogg test bead` run `scripts/test --only <test files>`, which runs only
  `*.test.sh` and `*_test.py` files today.
- Session records carry `requested_model` and `selection_tier` but no change name; the change of a
  Bead needs a `bd` call.
- The dashboard is a Python standard-library server with a vanilla-JavaScript client and no build
  step (`beads-dashboard` Decisions 2 and 12). Its security model (private bind list, token link,
  HMAC cookie, Host and Origin checks, strict CSP, text-only rendering) is sound, but the Product
  Owner ruled out extending its modules.
- `scripts/nogg` is a single file of about 11,000 lines. One call costs 1.3 to 3.5 s on the
  Raspberry Pi host. A Console that polls one-shot commands often would load the host.
- `configurable-agent-routing` is half delivered: the loader, the decision engine and the launch
  wiring are closed (TASK-RTG-001 to 003); `nogg route preview` and the docs are open.
- Node 22 runs on the host; Nogging requires Node 18 or newer already, for its installer.

## Goals / Non-Goals

**Goals**

- A separate Console component that a user opens in a browser, on desktop and phone.
- One documented, versioned JSON interface between the Console and `nogg`, with no other coupling.
- A live overview of every supervised agent, grouped by role, showing harness, model, tier, state and
  live status, plus herdr agents that no Nogging record owns.
- Four releasable groups in phase (a), with enough independent tasks for parallel workers.
- A security model that is right for a component that will later start agents with real authority.
- An outline for phases (b) to (e) concrete enough to plan each of them later without re-deciding
  the architecture.

**Non-Goals (phase a)**

- Any action that changes state: starting, stopping or prompting a session, moving tickets, editing
  routing. Phase (a) is read-only.
- Changes to dispatch, loops, session wake, tmux, the Orchestration Agent or the dashboard.
- Moving to herdr-core, or making herdr the default backend.
- A public or internet exposure, TLS, hostnames or a reverse proxy.
- A Nogging-native spec tool (SPEC-jbec).

## Decisions

### Decision 1: A new, decoupled component: Node.js, no runtime dependencies, no build step

**Decided by the Product Owner:** a new component, not an extension of the dashboard. This design
picks the stack and the installation.

- **Location:** a new top-level `console/` directory. `console/server/` holds the server modules,
  `console/web/` the browser app (`index.html`, ES modules, CSS, local fonts and logo),
  `console/bin/nogg-console.js` the entry point, `console/test/` the tests.
- **Runtime:** Node.js 18 or newer, ECMAScript modules, standard library only (`node:http`,
  `node:crypto`, `node:child_process`, `node:net`, `node:fs`). No npm runtime dependency and no
  `node_modules` at run time.
- **No build step:** the browser app is plain ES modules served as files. JSDoc types document the
  data shapes. There is no bundler, transpiler or framework. A release ships the directory as it is.
- **Tests:** `node --test` (built in since Node 18). `scripts/console.test.sh` runs them, because
  `scripts/test` finds only `*.test.sh`.
- **Start:** `nogg console [args]` execs `node console/bin/nogg-console.js [args]` with the canonical
  checkout as working directory. `scripts/nogg` gains only that passthrough. The Console has its own
  verbs (`serve`, the default; `login`; later `service`).
- **Installation:** `init` and `update` copy `console/` verbatim (a `verbatimDirs` entry and the
  package `files` list). It stays unused until someone runs `nogg console`. `doctor` stays silent when
  the Console is unused, as with the dashboard.

Why Node: the repository already requires Node, so nothing new needs installing. A different language
from `nogg`'s Python makes the boundary physical: the Console cannot import `scripts/lib`. Without a
build step, a tagged release is runnable as checked out, which the release cadence needs.

**Rejected:**

- *Extend the Python dashboard.* Ruled out by the Product Owner.
- *A second Python server.* It would work, but importing `scripts/lib` would be one line away, and the
  boundary would rest on discipline alone.
- *TypeScript with React or Preact and a bundler (Vite or esbuild).* Needs a build in every release
  and in every consumer install from a Git tag, development dependencies, and slow builds on the
  Raspberry Pi. The Console's client logic (lists, cards, one detail view, a later board) does not
  need a framework.
- *A Go or Rust binary.* A new toolchain, release artefacts per architecture, and no reuse of the
  existing installer.
- *The herdr desktop app or an existing herdr web bridge (Roamgate, Ovis, Shepherdr).* They target
  herdr-core or their own models, know nothing of Nogging's roles, Beads, worktrees or write boundary,
  and none has had a security review. Their ideas are reused (cards, "Needs you", evidence before
  review), not their code.

### Decision 2: The interface: `nogg api`, versioned read-only JSON

The Console talks to `nogg` through one documented interface and nothing else.

- **Verbs (phase a):** `version`, `caller`, `sessions`, `watch`, `session <name>`, `output <name>`,
  `routing`. Every verb is read-only: no `bd` mutation, no herdr or tmux mutation, no file written
  outside its own cache. It never starts a herdr or tmux server and never starts Dolt.
- **Envelope:** one-shot verbs print one JSON document,
  `{"api_version": 1, "generated_at": "<UTC ISO>", "data": {…}}` or
  `{"api_version": 1, "generated_at": "…", "error": {"code": "<token>", "message": "<line>"}}`.
  Exit 0 with `data`, 1 with `error`, 2 for a usage error. `watch` prints newline-delimited JSON
  events with the same `api_version`.
- **Compatibility:** within version 1, fields are only added. Clients ignore unknown fields. A
  removal or a change of meaning needs version 2, and `nogg api version` lists every version it
  speaks (`supported: [1]`). The Console refuses to start against a `nogg` that does not speak its
  version and names both versions.
- **Contract files:** `docs/console-api.md` describes every verb, field and error code.
  `schemas/console-api/v1/<verb>.schema.json` (JSON Schema, draft 2020-12) and
  `schemas/console-api/v1/examples/<verb>.json` are the machine-readable contract. The Python side
  tests that its output matches the examples' shape; the Console side tests against the same
  examples. A small subset validator (types, `required`, `enum`, `additionalProperties`) lives in
  each side's tests, so no dependency is needed.
- **Implementation:** a new module `scripts/lib/console_api.py` holds the verbs, with injected
  readers so its logic is testable without the CLI. `scripts/nogg` gains a dispatch line. The module
  reuses `nogg`'s record store, redactor, backend modules and `session_signals` through injected
  callables, the pattern of `agent_routing.py`.
- **Process rule on the Console side:** exactly one module, `console/server/nogg-client.js`, imports
  `node:child_process`. It runs `<root>/scripts/nogg api <verb> …` with an argument vector (never a
  shell), the environment the Console was started with (so `nogg`'s redactor and session proof work),
  a timeout and an output cap.
- **Scrubbing at the source:** every string `nogg api` emits from a record, an event, a title or
  terminal output goes through both `redact` and `scrub_secrets`, and loses escape and control
  characters. A
  contract test checks that no other Console module imports `node:child_process`, `node:net` for a
  socket other than its own, or reads `.nogging/`, `.beads/` or the herdr socket.
- **Where the Console keeps its own state:** `nogg api version` returns the canonical repository root
  and `console_state_dir` (`<root>/.nogging/state/console/`, gitignored). The Console writes only
  there.

**Rejected:**

- *The Console reads session records, Beads or the herdr socket directly.* Faster, but it couples the
  Console to every internal format and to herdr's pre-1.0 API, and it would hold the raw socket that
  can run any command as the user.
- *An HTTP API inside `nogg`.* `nogg` is a CLI, and a resident Python server would be the dashboard
  again.
- *Many one-shot calls for live data.* 1.3 to 3.5 s per call on the Pi. `watch` gives a single
  long-lived process instead (Decision 3).

### Decision 3: Live state from both sources, merged in `nogg`

The question was herdr socket events, session records, or both. **Both, merged in `nogg api`.**

- **Session records** say who a session is: name, role, Bead, planning id, change, harness (`agent`),
  backend, model, tier, profile label, state, start and end. They are the identity and authority
  source and cover tmux and herdr alike.
- **Live status** says what it is doing. `nogg api` reuses the existing one-shot classification
  (`classify_session_detail`, the read path `session list` already uses) rather than a second merge,
  adds a `done` or `blocked` signal, and maps the result to `status` (`working`, `idle`, `limit`,
  `blocked`, `needs_input`, `done`, `stopped`, `failed`, `unknown`; `waiting_background` counts as
  `working`; `ended` becomes the record's terminal state) with `status_source` (`event`, `rollout`,
  `herdr`, `pane`, `record`) and, for `limit`, the reset time. herdr
  reads part of its status from the screen, and an unknown dialog can read as `idle`, so the status
  is a **hint**. Later phases never gate an action on it; they act on artefacts (a plan commit, a PR,
  a signal).
- **Unmanaged agents:** herdr agents in this repository's workspace of the dedicated namespace (the
  workspace the herdr backend labels with the repository slug; the namespace is shared between
  repositories) that no record owns are listed separately (harness, status, working-directory
  basename, scrubbed title).
- **No change name in phase (a).** A session entry carries its Bead and planning id. Resolving a
  Bead's change would call `bd`, which the interface avoids in phase (a); tickets bring the change
  link in phase (b). The operator sees every
  agent, not only Nogging's.
- **`nogg api watch`** is one long-lived process. It prints a `snapshot` event first, then
  `session.changed`, `session.removed`, `agent.changed` and `heartbeat` events. Its inputs:
  - herdr: its own small read-only client. It checks the socket the records name (owned by the user,
    mode `0600`, not a symlink, path under 108 bytes, socket identity equal to the receipt) without
    rewriting the receipt, reads newline-delimited frames with a size cap, and subscribes to pane
    lifecycle (`pane.created`, `pane.closed`, `pane.exited`) and to `pane.agent_status_changed` of
    known panes (that subscription needs a pane id, so a `pane.created` event triggers a
    resubscription). Each event is a **re-read signal**: `watch` re-reads the affected agent or the
    snapshot and emits the resulting state, never the raw event. Because one unknown pane id rejects a
    whole subscription, a rejection resubscribes without the vanished panes. Any end of the stream (a
    lost-events notice, end of file, an error, a server restart) counts as lost events: reconnect with
    capped backoff and emit a fresh `snapshot`. It never starts a herdr server.
  - records and lifecycle events: a stat-based check every 2 s of the records directory and of each
    active session's events file (size and mtime). Only changed sessions are re-read.
  - a full re-read every 60 s whatever happened, so a missed event costs at most a minute.
  - It ends cleanly when stdin closes or on SIGTERM, and never writes state.
- **The Console** runs exactly one `watch` child (Decision 1 process rule), restarts it with capped
  backoff, keeps the last snapshot in memory, and pushes changes to browsers with Server-Sent Events.
  Until A2 lands, A1 refreshes with one `nogg api sessions` call every 15 s from a single refresher;
  a browser request never starts a subprocess.

**tmux.** tmux stays a supported backend and the permanent fallback; nothing in phase (a) changes it.
tmux sessions show `status_source: events`. **The Orchestration Agent stays pinned to tmux** in phase
(a): its systemd supervision, `claude --continue` adoption and Remote Control registration were
verified on tmux, and the Console only needs to read it.

**What "herdr first" requires to leave experimental** (a later change, `herdr-first`, planned after
phase (a) is released):

1. A live re-acceptance on herdr for Claude, Codex and Pi Leads and planners, recorded in an unsigned
   report (the herdr counterpart of TASK-HSS-008, which is still open).
2. The open herdr and tmux supervision discoveries closed or consciously deferred (the SO_PEERCRED
   field order and the nudge race recorded on SPEC-iohv).
3. `doctor` checks the herdr protocol (22) and schema version against a pinned, tested range, and
   `nogg api` reports a herdr version mismatch as an error code, not a crash.
4. The Console's read-only output view (A3) replaces the refused `session attach --read-only`.
5. A recorded decision on the Orchestration Agent: move it to herdr with the same supervision
   guarantees, or keep it on tmux deliberately.
6. A recorded decision on herdr-core: stay on the TUI 0.9.x line while herdr-core is "preview"; add
   herdr-core as a second backend behind `session_backend.py` when it leaves preview. The `nogg api`
   contract does not change either way.
7. Only then: `session_backend: herdr` as the default for new installs, with tmux as fallback.

**Rejected:**

- *herdr events only.* herdr has no roles and no history, sees only processes in its panes, and drops
  events for slow readers. tmux sessions would vanish from the overview.
- *Records only.* No live status for herdr sessions, and no unmanaged agents.
- *The browser subscribes to herdr through a proxy.* This would expose a socket that runs anything as
  the user (research recommendation 5).

### Decision 4: Security for phase (a), and the frame for later phases

The dashboard is read-only. This Console will start agents with real authority in phase (c). The
model is built for that from the start, so later phases add actions, not a new security model. All
security tasks are tagged `[security]` and get a review pass before merge.

**Phase (a) rules:**

- **A login on every bind, loopback included.** This differs from the dashboard. On a
  single-operator host another local process could otherwise read the overview, and later act. The
  secret is `crypto.randomBytes(32)` in `<console_state_dir>/secret`, created exclusively with mode
  `0600` in a `0700` directory.
- **Who may get a login link.** `nogg api caller` returns, besides the supervised-session proof, the
  verdict of the existing operator-terminal test (login terminal by standard input, not inside a
  supervised session's process tree or the shared tmux or herdr server, inside a logind session
  scope). The Console's own commands that print a link or open the network (`login`, `serve` when it
  prints a link, `--bind`, `service enable`) run `nogg api caller` from that command's own process,
  with its inherited environment, and refuse unless the verdict is "operator terminal". Node has no
  peer-credential check, so there is **no control socket**: the `login` command itself writes the
  hash of a fresh code into `<console_state_dir>/login-codes/` (exclusive create, mode `0600`), and
  the server consumes and deletes it on redemption.
- **Login codes** are single-use, valid for 10 minutes, and stored only as a hash. The link
  `http://<addr>:<port>/#login=<code>` is printed only to a terminal. The browser reads the fragment,
  posts it once to `/api/v1/login`, and removes it with `history.replaceState`. The fragment never
  reaches a server log or a `Referer`.
- **The session cookie** `nogg-console-<port>` (a name distinct from the dashboard's, since cookies
  are not scoped by port) is `<expiry>.<random id>.<HMAC>` under the secret: `HttpOnly`,
  `SameSite=Strict`, `Path=/`, 30 days. Rotating the secret (`nogg console login --rotate`, an
  operator act) ends every session, including open event streams, which re-check their session on
  every heartbeat. Event streams have their own connection cap, apart from the request cap.
- **Residual risk, stated:** a process running as the operator's user can read the secret or write a
  code file directly. Nogging uses no second user, as for the dashboard. The gate closes every path
  Nogging itself offers; the profile deny of the frame below closes the agent's file path before any
  action ships.
- **Requests:** a `Host` header that names the bound address and port exactly; an `Origin`, when
  present, that matches it; only `GET` and `HEAD`, plus `POST` on `/api/v1/login` with
  `Content-Type: application/json` and a matching `Origin`. Bounded request size, header count,
  concurrency and time; a failure limiter on login.
- **Responses:** `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self';
  img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none';
  frame-ancestors 'none'; require-trusted-types-for 'script'`, plus `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on API answers. No external asset, font or
  telemetry.
- **Agent text is text.** `nogg api` strips terminal escape and control characters and scrubs secrets
  with `nogg`'s redactor before anything leaves it. The browser renders every agent-originated string
  with `textContent` only; a contract test scans `console/web/` for HTML sinks (`innerHTML`,
  `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`).
- **Bind:** loopback by default. A non-loopback bind takes a literal address from the private list
  of the dashboard spec (loopback, RFC 1918, `100.64.0.0/10`, IPv6 ULA and link-local), never a
  hostname or a wildcard. It is refused when `nogg api caller` reports a supervised session. The
  always-on service is enabled once by the operator at a login terminal (A4).

**Operator-only acts (never from the Console, in any phase):** first installation; the launch
authority (profile) per role; turning on `--full-access` as a default; merging to `main` and
releasing; signing an acceptance report. Enabling the service, a network bind, a login link and
rotating the secret are acts of the operator **or the Orchestration Agent** since the Product Owner
decision of 2026-12-10 (Decision 12); they are never acts of the Console itself or of any other
session.

**Frame for phases (b) to (e)**, recorded now so that phase (a) does not have to be undone:

- Every state-changing endpoint is a named action (`POST /api/v1/actions/<name>`), never a generic
  "run" or "send keys". It needs a JSON body, a matching `Origin`, a per-session CSRF token in a
  header, and an idempotency key, so a double click starts nothing twice.
- An action that starts an agent shows what will start (role, harness, model, profile) and asks for
  confirmation.
- The Console never launches agents itself. It records the human's decision through a `nogg` verb
  (for example `nogg ticket move`), and the reconciler (Decision 6) acts.
- Before the first state-changing action ships, every non-orchestrator launch profile denies reading
  `<console_state_dir>/` (Claude settings `deny` on `Read`, the Codex and Pi floors), so an agent
  cannot take the operator's Console session.
- Every action is appended to an audit log (`<console_state_dir>/audit.jsonl`: time, action, target,
  result, session id hash).

**Rejected:**

- *No login on loopback, as in the dashboard.* Acceptable for read-only Beads, not for a component
  that will start agents.
- *Basic authentication or a password.* A browser sends Basic credentials on every request and offers
  no logout; a password is one more secret for the operator to manage on a phone.
- *TLS with a self-signed certificate.* Phones warn on every visit, and it does not replace the
  private-network rule. Out of scope, as in `dashboard-phone-access`.

### Decision 5: Tickets for humans live in Beads (outline for phase b)

Tickets and the roadmap live in **Beads**, with no new store.

- A **ticket** is a Bead of type `feature` with the label `nogg:ticket`. Its **stage** is one label
  `nogg:stage:<stage>`: `idea`, `next`, `planning`, `plan-review`, `released`, `in-work`, `review`,
  `done`. Two flags sit across the stages: **blocked** is the native Beads status `blocked`, and
  **needs input** is the label `nogg:needs-input` with the question in the note.
- **Order** on the board is the Beads metadata key `nogg_rank` (`bd update --set-metadata`), a
  sortable string, so a drag rewrites one ticket.
- **Link to a change:** the label `nogg:change:<change-name>`. The change's Beads are found through
  their `openspec:change:<name>` label; progress is closed over total of those Beads. A ticket never
  carries an `openspec:` label, so the mapping audit does not see it as an incomplete mapping.
- **The roadmap** is the ordered `idea` and `next` columns. The open epics SPEC-kz1p (roadmap layer)
  and SPEC-hg53 (board views) are folded into this: existing epics become tickets by adding the
  labels (`nogg ticket adopt <id>`). A Gantt view is not planned.
- **Writes go through `nogg ticket …`** (`create`, `move`, `rank`, `note`, `adopt`), which call `bd`.
  The Console calls these verbs; it never calls `bd` itself.
- OpenSpec stays the approved intent and stays agent-written. SPEC-jbec is **not needed now**: tickets
  need no new spec format.

**Rejected:**

- *Tracked files in the repository (as in Backlog.md).* Every drag would be a commit on a protected
  branch, conflicts would be common, and the board would wait on Git.
- *A new SQLite store.* A second source of truth beside Beads, with no multi-machine sync, while Beads
  already syncs through its private Dolt remote.
- *herdr metadata.* Display only, with a time-to-live and no history.
- *OpenSpec.* Writable only inside a planning session, so a human could not move a card.

### Decision 6: Automation: one deterministic reconciler in the existing tick (outline for c and d)

- **Who acts:** a new deterministic pass, `nogg ticket reconcile`, run by the existing minutely tick
  after the dispatch pass, under its own lock (`ticket.lock`) and its own exception boundary, like
  dispatch. It is level-triggered and stateless: each tick it reads tickets, session records, the
  planning lock and usage, and decides with a pure module, the facts and the clock passed in.
- **Ticket moved to `planning`:** if no live planner covers the ticket, the planning lock is free and
  usage admission passes, it launches a planner (`session launch --role planning --planning-id
  ticket-<id> …`) through the agent routing for the planning role and kicks it off with the ticket
  text. A held planning lock means "wait", never force. One planner at a time, because the lock is
  singular.
- **Plan ready:** the planner's kickoff tells it to record the change name on the ticket
  (`nogg ticket link`) before `plan-end`. The reconciler moves the ticket to `plan-review` once the
  change is committed on `develop` and its Beads exist.
- **Released by the human:** the reconciler launches a Lead with `session kickoff --change`, within a
  cap `console.max_leads` (default 2), through the agent routing for the Lead role. The ticket goes to
  `in-work`.
- **Lead signals `done` with a PR:** the ticket goes to `review`. A `blocked` signal sets
  `nogg:needs-input` with the signal text.
- **Restart and failure:** the reconciler records an attempt on the ticket (`nogg_attempt` metadata:
  stage, session name, time) **before** the launch, so a crash between the two is seen next tick
  and matched by session name. A session that failed or vanished counts as a failed attempt; after
  two, the ticket gets `nogg:needs-input` with the reason. Backoff between attempts is 5 then 30
  minutes. A usage denial is not a failure; it waits for the reset.
- **Feature freeze.** `AGENTS.md` freezes dispatch, loops and session wake (2026-11-16). The goal of
  2026-12-08 is newer and needs this automation. **This design assumes the freeze is lifted only for:**
  the reconcile pass and its call from the tick, the kickoff texts for ticket planners and ticket
  Leads, and reading `done`/`blocked` signals for tickets. Nothing else in dispatch, loops or wake
  changes. Phase (a) uses none of it. The planning session for phase (c) updates the freeze text in
  `AGENTS.md`, unless the Product Owner vetoes this.

**Rejected:**

- *The Console server launches agents.* A web process with launch authority is the largest target
  there is, and it would duplicate admission, routing and recovery.
- *The Orchestration Agent reacts to moves.* It costs tokens per move, is not deterministic, and it
  is down while it compacts or restarts. It keeps steering and reviewing, as today.
- *An event-driven trigger on the move itself.* A missed event would lose a ticket; level-triggered
  reconciliation cannot miss one.

### Decision 7: Review material and acceptance (outline for phase e)

- **Delivery:** `nogg evidence add --ticket <id> [--summary <file>] [--pr <url>] [--test-report]
  [--screenshot <png>]` stores items content-addressed (SHA-256) under
  `.nogging/state/evidence/<ticket>/` with a manifest, and appends a one-line pointer to the ticket's
  note. The Lead kickoff for a ticket asks for a summary, the PR and the `nogg test bead` result before
  `signal done`; screenshots are optional and only for UI work.
- **Screenshots:** PNG, JPEG or WebP only, checked by magic bytes, at most 5 MB, no SVG. They are
  served with a fixed `Content-Type`, `nosniff` and `Content-Security-Policy: sandbox`.
- **Accept:** a click by the logged-in human moves the ticket to `done` and appends "accepted in the
  Console at <time>". **Send back** needs a comment; the ticket returns to `in-work` and the comment
  goes to the Lead (`nogg session send` with verification) or, if it ended, into the next Lead's
  kickoff.
- **Sign-off stays human.** Accepting a ticket is a human decision recorded on the ticket. It never
  writes the `Signed-off-by:` line of an acceptance report; that stays the Product Owner's own commit.

### Decision 8: Agent routing in the Console

- **Phase (a), read-only (A3):** an Agents page shows, per role, the ordered routing entries from the
  routing file (`configurable-agent-routing`) or "no routing file: every launch uses
  `session_agent`"; the default harness and backend; the model and effort per tier and harness from
  the model-selection table with project overrides; and, per running session, the harness, model,
  tier and profile actually used. `nogg api routing` reads all of this through the existing loader
  and model table, and works when the routing file is missing.
- **Later (phase c):** editing the routing order in the Console writes the routing file through a
  `nogg route` verb that validates before writing. Which roles' authority a launch gets stays an
  operator act (Decision 4).
- Harness badges (Claude Code, Codex, Pi, Antigravity) use the same colour and short label
  everywhere.

### Decision 9: Overview grouping

| Group | Sessions |
|---|---|
| Orchestrator | role `orchestrator` |
| Planning | role `planning` |
| Execution | role `lead`; `specialist:<type>` sessions nest under the Lead with the same Bead, else stand alone in the group |
| Loops | role `loop` |
| Not managed by Nogging | herdr agents in the dedicated namespace with no record |

Active sessions (`starting`, `running`, `idle`) come first; ended sessions of the last 24 hours are
collapsed below each group; older ones are not listed. Task-tool specialists run inside their Lead's
process and are not separate sessions, so they do not appear. Each card shows the session name, the
harness badge, model and tier, the live status with its source, the Bead or planning id, the backend and the
age.

### Decision 10: Test and execution discipline

Tests follow `docs/testing-policy.md`.

- **Python side:** small tests for `console_api.py` with records, herdr answers, event files and the
  clock passed in. Medium tests run `scripts/nogg api …` in a temporary repository against the
  existing fake herdr of the herdr suite and a stub `bd`. `scripts/console-api.test.sh` runs every
  `scripts/lib/console_api*_test.py` by glob, the pattern of `scripts/dashboard.test.sh`.
- **Console side:** small tests (`node --test`) for pure modules: cookie and code handling, request
  checks, bind policy, grouping, event merging, formatting. Medium tests start the real server on
  `127.0.0.1` port 0 with a stub `scripts/nogg` that prints the shared examples, and drive it with
  `fetch`. The browser app gets no DOM tests; its logic stays in pure modules that are tested, and the
  interaction is covered by the live acceptance (CON-009).
- No test sleeps: clocks are injected and tests wait on events with a bounded timeout. No test needs
  a real herdr or tmux server, Dolt, systemd or the network.
- Two deliberate source-text checks, both contract tests: the HTML-sink scan and the
  child-process boundary (Decision 2).
- **Staged runs include the Console.** CON-002 teaches `scripts/test --only` and the staged test
  runner to map a changed `console/` test file (`*.test.js`) to `scripts/console.test.sh`, so
  `nogg test commit` and `nogg test bead` run Console tests, not nothing.

### Decision 11: Static structure and ownership for parallel work

So that parallel Beads do not edit the same files, the two wave-1 Beads create every shared entry up
front, and later Beads fill only their own files:

- **CON-001 (Python side)** creates `scripts/lib/console_api.py` with the verb registry, the
  envelope, `version`, `caller` and `sessions`, and the modules `console_api_watch.py`,
  `console_api_detail.py` and `console_api_routing.py` as stubs whose verbs answer `not_implemented`.
  It adds the `api` dispatch to `scripts/nogg` (next to the `models` verb), every Python module and
  `schemas/` to the installer list and the package `files` list (after `scripts/lib/agent_routing.py`),
  `docs/console-api.md` to the shipped docs list, every schema and example file (the later verbs'
  files complete, so the Console side can build against them), `docs/console-api.md` with a fixed
  heading per verb, and the `api` entry of `docs/commands.md`.
- **CON-002 (Console side)** creates every file under `console/`: `index.html` listing every script
  and stylesheet from the start; the server with one handler file per route under
  `console/server/routes/` (stubs answer 501); a pluggable session check `server/auth.js` (a stub that
  refuses, which tests of data routes replace with a fixed session); the client router with
  `registerView(name, module)` and one stub file per view; the shared tokens and base CSS;
  `nogg-client.js`; stubs of `server/bind.js`, `server/service.js`, `server/live.js`,
  `server/sessions-source.js`; the CLI with every verb and flag of phase (a) parsed and delegating to
  those stubs; `templates/systemd/nogg-console.service.tmpl` as a stub. Outside `console/` it adds the
  `console` passthrough to `scripts/nogg` (next to the `dashboard` verb), `console/` to the
  installer's verbatim directories and the package list (after `scripts/dashboard`), the template to
  the installer's systemd list without a post-install suggestion, `docs/console.md` with fixed
  headings and its shipped-docs entry, the `console` entry of `docs/commands.md`,
  `scripts/console.test.sh`, and the staged-test mapping of Decision 10.
- Concurrent edits of CON-001 and CON-002 meet only in `scripts/nogg`, `package.json`,
  `bin/lib/manifest.js`, `docs/commands.md` and `CHANGELOG.md`, at the different places named above.
  The second to merge rebases and keeps both sides.

| Bead | Python side | Console side |
|---|---|---|
| CON-010 | none | `server/auth.js`, `server/secret.js`, `server/login-codes.js`, `bin` login verb body, `web/login.js` |
| CON-003 | none | `server/sessions-source.js`, `server/routes/sessions.js`, `web/views/overview.*` |
| CON-004 | `console_api_watch.py`, the fake herdr's subscription | none |
| CON-005 | none | `server/live.js`, `server/routes/events.js`, `web/live.js` |
| CON-006 | `console_api_detail.py` | `server/routes/session.js`, `web/views/session.*` |
| CON-007 | `console_api_routing.py` | `server/routes/routing.js`, `web/views/agents.*` |
| CON-008 | none | `server/bind.js`, `server/service.js`, the unit template body |
| CON-011 | `caller` in `console_api.py`, the caller schema, the caller wiring in `scripts/nogg` | the caller gate in `bin/nogg-console.js`, `server/bind.js`, `server/service.js`, `server/login-codes.js`, a new `server/audit.js` |

A shared CSS token, a new shared entry or a contract change after CON-001/002 goes through a
discovery note, not an edit of another Bead's files. A field added to a version-1 schema is allowed
(Decision 2) and is made in the Bead that produces it. `CHANGELOG.md` takes one line per Bead.

### Decision 12: The Orchestration Agent may start and configure the Console (amendment of 2026-12-10)

The Product Owner decided on 2026-12-10, in writing in the orchestrator conversation, that the
Orchestration Agent shall be able to start and configure the Console itself ("Ich will, dass du alles
konfigurieren kannst"). Until then every act that opens the Console to a browser (`login`, `login
--rotate`, `--bind`, `service enable`) demanded the operator-terminal verdict, which the orchestrator
can never pass: it runs in a pane of the shared tmux server. This decision is an amendment of this
change, not a new change: the `console` capability exists only inside this unarchived change, CON-009
is still open, and the requirements it changes (those of CON-008 and CON-010) live here.

**Who the caller is.** `nogg api caller` gains one field, `class`, computed in `nogg` and never in the
Console:

| Class | When |
|---|---|
| `orchestrator` | `calling_session_record()` proves the session by process ancestry, its record has role `orchestrator`, profile `orchestrator` and `floor_lifted` true, and its name is this checkout's `nogg-orchestrator-<slug>` |
| `session` | any other proven session (Lead, planner, specialist, loop) |
| `operator` | no session is proven and the existing operator-terminal test passes |
| `unknown` | everything else: an ambiguous proof, a session name in the environment that ancestry does not confirm, a non-terminal shell |

The existing fields stay. A new field in a version-1 document is allowed (Decision 2), so the API
version stays 1 and the schema gains `class`. The proof is the one Nogging already trusts for every
other authority decision; `NOGG_SESSION_NAME` alone never yields a class, because
`calling_session_record()` already fails closed when ancestry does not confirm it. The Console treats a
missing or unrecognised class as a refusal, so an older `nogg` fails closed.

**The gate.** The Console replaces its operator-only verdict with one caller gate that accepts
`operator` and `orchestrator` and refuses `session` and `unknown`, naming the class. `--bind`, `login`,
`login --rotate`, `service enable` and `service disable` go through it; `service status` stays open
and read-only; a loopback `nogg console` stays ungated as before. The private address list does not
change and applies to both classes. For the `operator` class the terminal rules stay: the link and
`service enable` still need a terminal on standard output. The orchestrator's tool output is never a
terminal, so for the `orchestrator` class the terminal rule is replaced by the link rules below.
`service run` keeps its own checks (no supervised caller, the unit's cgroup, a valid record): systemd,
not the orchestrator, starts the unit.

**The link, and how it reaches the phone.** The only channel to the Product Owner's phone is the
orchestrator's own conversation reply, which Remote Control shows on the phone. So:

- The orchestrator creates a link only when the Product Owner asks for one in the conversation, with
  `nogg console login --bind <address> --port <port>`, which prints the link once on standard output.
  One request, one link.
- A code created by the `orchestrator` class is valid for 5 minutes instead of 10, and creating it
  deletes every earlier unredeemed code of that class, so at most one orchestrator link is redeemable.
  The code file records which class created it; the server ignores that field when it redeems.
- The orchestrator puts the link into its reply to the Product Owner and nowhere else: never a Bead, a
  commit, a file, a notification tool, `session send` or another session.
- The link passes through places Nogging cannot clear: the orchestrator's transcript, the Remote
  Control relay and the session's pane log. That is the dashboard's accepted trade-off
  (`dashboard-phone-access`, Decision 11): the code dies on first use or after 5 minutes, and a reader
  also needs a route to the private address. When the Product Owner reports a refused link, the
  orchestrator runs `nogg console login --rotate` on request, which ends every browser session, and
  says so.
- `nogg console` (serve) prints a first link only for the `operator` class at a terminal; an
  orchestrator start prints none, so a link is always the answer to one request.

**Visibility instead of a fence.** The orchestrator runs with the command floor lifted, so its
discipline is in its prompt. To make its Console acts visible, every gated act (a non-loopback bind,
`service enable`, `service disable`, a created code, a rotation) appends one line to
`<console_state_dir>/audit.jsonl` (`0600`, exclusive create, append only): time, act, class, session
name, address and port. No line holds a code, a link or the secret. `service status` prints the last
five lines, so the Product Owner can ask the orchestrator for them at any time.

**The prompt.** `.nogging/launch-prompts/orchestrator.md` gets a Console section next to the dashboard
section: start the always-on Console with `service enable --bind <Tailscale address>` (from `tailscale
ip -4`), never a wildcard or public address; `service status` and `service disable` on request; a link
only on request, one per request, only in the reply; never read the Console secret or a code file,
never write the service record or the unit by hand; never leave a foreground or backgrounded `nogg
console` process running, because it is neither listed nor stoppable. The line that forbids
installing a persistent service to make a launch succeed stays; the Console service is not a launch.
The dashboard section stays word for word, with its title made explicit that its bind ban is about
the dashboard. `/orchestrate` gets the same short paragraph.

**The trade-off, accepted by the Product Owner.** A compromised orchestrator session, for example one
steered by injected text in a Bead or a log, can now open the Console on a private address and create
a login link through Nogging's own path. It was accepted because:

- the Console is read-only in phase (a), and the bind list keeps it off public networks;
- the orchestrator already runs as the operator's user without a fence, so it could already read the
  secret or write a code file (the residual risk Decision 4 states); the gate only closed Nogging's
  own path, and the Product Owner wants that path open for the orchestrator;
- every act lands in the audit file and `service status`, and `service disable` and `login --rotate`
  undo it;
- every other session stays refused, and so does any process whose ancestry does not prove the
  orchestrator.

Before phase (c) adds the first state-changing action, its planning session re-decides whether an
orchestrator-opened Console may serve actions. That is recorded here so that the decision is not
inherited silently.

**Rejected:**

- *A self-claimed environment variable or a flag as the orchestrator proof.* Any process can set it.
- *Lifting the operator-terminal test for every supervised session with `--full-access`.* The Product
  Owner asked for the Orchestration Agent only.
- *Sending the link with a push-notification tool or writing it to a file for the phone to fetch.* Both
  are one more durable copy; the conversation reply is already the channel the Product Owner reads.
- *A device code typed into the chat.* Weighed for the dashboard and left out there for the same
  reasons; the Console stays consistent.
- *Changing the dashboard rules too.* Not asked for; the dashboard stays as it is.

## Release groups and parallel lanes

Each group ends in a state worth releasing. After the last Bead of a group is integrated, the
Orchestration Agent cuts a minor release (release notes, version, tag). Every Bead is pushed as its
own pull request.

| Group | Beads | What the user gets |
|---|---|---|
| A1 See the sessions | CON-001, CON-002, CON-010, CON-003 | `nogg console` on loopback, login, the grouped overview refreshed every 15 s |
| A2 Live | CON-004, CON-005 | Changes appear within seconds; a freshness indicator and a reconnect banner |
| A3 Look closer | CON-006, CON-007 | Session detail with recent output; the Agents page |
| A4 On the phone | CON-008, CON-009 | Private-network bind and always-on service; packed install; live phone acceptance |

Explicit edges (`A <- B` means A depends on B): 010<-001; 010<-002; 003<-001; 003<-002; 004<-001;
005<-003; 005<-004; 006<-001; 006<-002; 007<-001; 007<-002; 008<-001; 008<-002; 009<-005; 009<-006;
009<-007; 009<-008; 009<-010.

- Wave 1: CON-001 (Python) and CON-002 (JavaScript) start at once, in parallel.
- Wave 2: CON-010, CON-003, CON-004, CON-006, CON-007 and CON-008 can all run in parallel (six
  workers). Data-route tests use the pluggable session check, so they do not wait for CON-010.
- Wave 3: CON-005 once 003 and 004 are integrated. CON-003's refresher exposes a pause that CON-005
  calls while live data flows, so CON-005 does not edit CON-003's file.
- Wave 4: CON-009, the packed install and live acceptance.
- A release point needs every Bead of its group; A1 is not released before CON-010 is in.

The Python-side Beads (001, 004) suit a Codex or Pi worker; the Console-side Beads (002, 003, 005,
008, 010) and the vertical Beads (006, 007) suit any harness. The routing preference in force decides.

## Phases (b) to (e): outline, planned when reached

- **(b) Ticket board.** `nogg ticket create|move|rank|note|adopt` and `nogg api tickets`; a board
  with the stages of Decision 5 as columns, drag and keyboard moves, a ticket detail with notes and
  change progress, the change name on session cards; the action frame of Decision 4 (CSRF, idempotency, audit) and the profile deny on
  the Console state, both `[security]`. Adopting the existing roadmap epics. No automation yet: moving
  to `planning` only records the wish.
- **(c) Ticket to planner.** The reconciler of Decision 6 for the planning stages, the planner
  kickoff, `nogg ticket link`, the `plan-review` view with the proposal and the task list to read,
  and the human's "release" action. Needs the freeze exception. Also editable routing (Decision 8).
- **(d) Release to Lead.** The reconciler for `released` and `in-work`, the Lead kickoff for a ticket,
  `max_leads`, failure and restart handling, "needs input" on the board, stop and send-message actions
  for a running session.
- **(e) Review with evidence.** `nogg evidence add`, the review view (summary, PR link, test result,
  screenshots), accept and send back (Decision 7).
- **Then `herdr-first`** (Decision 3), and retiring the old dashboard once the Console covers its
  views (a Product Owner decision).

## Risks / Trade-offs

- **herdr TUI may stop moving.** Upstream's attention is on herdr-core. Mitigation: herdr stays behind
  `session_backend.py`, the Console never sees herdr, and tmux stays the fallback.
- **herdr status is partly screen-scraped.** It is shown as a hint with its source. No later phase
  gates on it.
- **`scripts/nogg` start-up cost on the Pi.** One `watch` process instead of polling. A1's 15 s
  refresh is one call every 15 s, not one per browser.
- **Two web servers for a while** (dashboard and Console). Different ports, separate secrets; the
  dashboard gets no new features and is retired later by decision.
- **Same-user processes can read the Console secret.** As with the dashboard, Nogging uses no second
  user. Phase (a) is read-only; the profile deny of Decision 4 lands before any action does.
- **The Orchestration Agent can open the Console (Decision 12).** A compromised orchestrator session
  can bind a private address and create a link. Accepted by the Product Owner on 2026-12-10;
  mitigated by the private bind list, single-use 5-minute links, the audit file and `service status`.
  Phase (c) re-decides it before the first action ships.
- **A login on loopback is one more step** for the operator on the host. The login link is printed
  when the Console starts, so it is one click.
- **No DOM tests.** The browser logic is kept in tested pure modules; the live acceptance covers the
  rest.

## Migration Plan

Nothing migrates in phase (a): new files, two passthrough verbs, packaging entries. Removing `console/`
and the two verbs restores the previous state. `update` installs the Console into consumer
repositories; it stays inert until started.

## Open Questions for the Product Owner

Each has a default this plan uses; a veto changes the later phases, not phase (a) unless stated.

1. **Feature freeze.** Default: lifted only for the ticket reconciler, its tick call, the ticket
   kickoff texts and reading signals for tickets (Decision 6), from phase (c) on. Phase (a) needs none.
2. **Login on loopback.** Default: required (Decision 4), unlike the dashboard. Affects A1.
3. **Command and port.** Default: `nogg console`, port 7480 (`--port` to change). Affects A1.
4. **Tickets in Beads** with `nogg:` labels and the existing roadmap epics adopted as tickets.
   Default: yes (Decision 5).
5. **The old dashboard.** Default: kept unchanged, no new features, retired by a later decision once
   the Console covers its views.
6. **Build or adopt.** Default: build; Shepherdr, Roamgate and Ovis are not trialled. A trial in an
   isolated environment can be ordered as a separate task.
7. **herdr TUI vs herdr-core.** Default: stay on herdr TUI 0.9.x; add herdr-core as a second backend
   when it leaves preview.
8. **Orchestrator backend.** Default: stays on tmux through phase (a); decided in `herdr-first`.
9. **Release cadence.** Default: one minor release per group (A1 to A4).
10. **Routing in the Console.** Default: read-only in phase (a), editable in phase (c).
11. **Own spec tool (SPEC-jbec).** Default: not now.
