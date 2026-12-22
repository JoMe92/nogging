## ADDED Requirements

### Requirement: `nogg api` prints one JSON document per call

`nogg api <verb>` SHALL accept the verbs `version`, `caller`, `sessions`, `watch`, `session`,
`output` and `routing`. A one-shot verb SHALL print exactly one document holding `api_version`,
`generated_at` (UTC ISO 8601) and either `data` or `error` with a `code` token and a one-line
`message`. It SHALL exit 0 with `data`, 1 with `error` and 2 on a usage error.

#### Scenario: An unknown verb is a usage error

- **WHEN** an operator runs `nogg api frobnicate`
- **THEN** the exit code is 2 and nothing is written

#### Scenario: A failing source is an error document

- **WHEN** `nogg api sessions` cannot read the session store
- **THEN** it prints one document with `error.code` set and no `data`, and exits 1

### Requirement: `nogg api` never changes state

No `nogg api` verb SHALL mutate Beads, a session record, a herdr or tmux session, or any file outside
its own cache, and no verb SHALL start a herdr server, a tmux server or Dolt.

#### Scenario: Reading changes nothing

- **WHEN** `nogg api sessions` runs while the herdr server is down and Dolt is stopped
- **THEN** no herdr server, tmux server or Dolt server is started, and no session record changes

### Requirement: The interface is versioned and published

`nogg api version` SHALL report every API version it speaks, the Nogging version, the canonical
repository root and the Console state directory. Within one API version, fields SHALL only be added.
The contract SHALL be documented in `docs/console-api.md`, with a JSON Schema and an example per verb
under `schemas/console-api/v1/`.

#### Scenario: The version is reported

- **WHEN** an operator runs `nogg api version`
- **THEN** the output is one JSON document with `api_version` 1, `data.supported` containing 1, the
  Nogging version, the canonical repository root and `data.console_state_dir`, and the exit code is 0

#### Scenario: The output matches the published example

- **WHEN** `nogg api sessions` runs against the test fixtures
- **THEN** its document satisfies `schemas/console-api/v1/sessions.schema.json`

### Requirement: `nogg api caller` tells whether the caller is a supervised session

`nogg api caller` SHALL report `supervised` true with the session name and role when the calling
process belongs to a supervised session by the same proof the rest of Nogging uses, and `supervised`
false otherwise. It SHALL also report `operator_terminal`: the verdict of Nogging's existing
operator-terminal test, with the refusal reason when it fails.

#### Scenario: A supervised session is recognised

- **WHEN** a process inside a supervised Lead session runs `nogg api caller`
- **THEN** `data.supervised` is true and `data.role` is `lead`

#### Scenario: An operator shell is not a session

- **WHEN** the operator runs `nogg api caller` in a login shell
- **THEN** `data.supervised` is false

#### Scenario: A session pane is not an operator terminal

- **WHEN** a process with a pseudo-terminal inside a pane of the shared herdr server runs `nogg api caller`
- **THEN** `data.operator_terminal.ok` is false and a reason is given

### Requirement: `nogg api caller` reports a caller class proven from the session record

`nogg api caller` SHALL report `class`: `orchestrator` when the ancestry-proven session has the role
and profile `orchestrator` with the command floor lifted and is this checkout's orchestrator session;
`session` for any other proven session; `operator` when no session is proven and the operator-terminal
test passes; `unknown` otherwise. A session name in the environment SHALL never make a class by itself.

#### Scenario: The Orchestration Agent is its own class

- **WHEN** a process inside the running orchestrator session runs `nogg api caller`
- **THEN** `data.class` is `orchestrator` and `data.supervised` is true

#### Scenario: A Lead is a session

- **WHEN** a process inside a supervised Lead session runs `nogg api caller`
- **THEN** `data.class` is `session`

#### Scenario: An orchestrator role without its profile is a session

- **WHEN** a proven session record has the role `orchestrator` but the `restricted` profile
- **THEN** `data.class` is `session`

#### Scenario: A claimed name makes no class

- **WHEN** a process whose ancestry proves no session sets `NOGG_SESSION_NAME` to the orchestrator's
  name and runs `nogg api caller`
- **THEN** `data.class` is `unknown`


### Requirement: `nogg api sessions` lists sessions by role

`nogg api sessions` SHALL list the supervised sessions of the canonical checkout that are active or
ended within the last 24 hours. Each entry SHALL carry a group: `orchestrator`, `planning`,
`execution` or `loop`. A `specialist:<type>` session SHALL name the Lead session with the same Bead as
its parent when one is listed.

#### Scenario: Sessions are grouped by role

- **WHEN** an orchestrator, a planner, a Lead and a specialist on the Lead's Bead are running
- **THEN** they appear with groups `orchestrator`, `planning`, `execution` and `execution`, and the
  specialist names the Lead as its parent

#### Scenario: Old sessions are left out

- **WHEN** a session ended 30 hours ago
- **THEN** it is not listed

### Requirement: Session entries carry allow-listed fields only

Each session entry SHALL carry only: name, role, group, parent, Bead id, planning id, harness, backend, requested model, reasoning effort, tier, profile label, lifecycle state, live
status, status source, start and end time, the scrubbed first line of the exit reason and the basename
of the working directory. No entry SHALL carry a command line, prompt, environment, settings path, log
path, socket path, process id or token.

#### Scenario: Secrets never leave

- **WHEN** a session record holds a launch command with an API token in it
- **THEN** no part of the command or the token appears in the output

### Requirement: Live status merges backend status and lifecycle events

Each session SHALL carry a `status` (`working`, `idle`, `limit`, `blocked`, `needs_input`, `done`,
`stopped`, `failed` or `unknown`) and a `status_source` (`event`, `rollout`, `herdr`, `pane` or
`record`), decided by Nogging's existing one-shot session classification plus the latest `done` or
`blocked` signal; a `limit` SHALL carry its reset time when known. A herdr failure SHALL fall back to
the next source and SHALL NOT fail the listing.

#### Scenario: A herdr session shows herdr's status

- **WHEN** a live herdr session's matching agent reports `working`
- **THEN** its entry shows `status` `working` and `status_source` `herdr`, unless a fresher structured
  event says otherwise

#### Scenario: A tmux session shows its lifecycle state

- **WHEN** a tmux session's latest structured event classifies as idle
- **THEN** its entry shows `status` `idle` and `status_source` `event`

#### Scenario: A usage limit is shown with its reset

- **WHEN** a Codex session's latest turn ended with a usage-limit error naming a reset time
- **THEN** its entry shows `status` `limit` and that reset time

#### Scenario: herdr down does not break the list

- **WHEN** the herdr server does not answer
- **THEN** the listing still succeeds, and herdr sessions fall back to another source

### Requirement: herdr agents without a record are listed separately

`nogg api sessions` SHALL list, under `unmanaged`, the agents in this repository's workspace of the
dedicated herdr namespace that no session record of the canonical checkout owns, each with harness, status, the basename of its working
directory and its scrubbed terminal title of at most 120 characters.

#### Scenario: A hand-started agent is visible

- **WHEN** an operator started Codex by hand in a pane of the dedicated herdr namespace
- **THEN** it appears under `unmanaged` with harness `codex`, and not among the sessions

#### Scenario: Another repository's agents are not listed

- **WHEN** another repository's Lead runs in its own workspace of the same herdr namespace
- **THEN** it appears neither among the sessions nor under `unmanaged`

### Requirement: `nogg api watch` streams a snapshot and then changes

`nogg api watch` SHALL print newline-delimited JSON events, each with `api_version` and `type`: first a
`snapshot` with the full `sessions` data, then `session.changed`, `session.removed`, `agent.changed`
and `heartbeat` events. It SHALL treat herdr events as signals to re-read and SHALL emit the re-read
state, not the raw event. It SHALL write no state and SHALL never start a herdr server.

#### Scenario: A status change is streamed

- **WHEN** a watched herdr agent changes from `working` to `idle`
- **THEN** `watch` prints one `session.changed` event with the session's new status

#### Scenario: A new session appears

- **WHEN** a session record is created while `watch` runs
- **THEN** a `session.changed` event for it is printed within 5 seconds

### Requirement: `nogg api watch` recovers and ends cleanly

When the herdr event stream ends for any reason (a lost-events notice, end of file, an error or a
server restart), `watch` SHALL reconnect with capped backoff and emit a new `snapshot`. It SHALL re-read everything at least every 60 seconds, emit
a `heartbeat` at least every 15 seconds, and exit 0 when its standard input closes or on SIGTERM.

#### Scenario: A lost event stream resynchronises

- **WHEN** the herdr event connection closes or reports lost events
- **THEN** `watch` reconnects and prints a new `snapshot`

#### Scenario: Closing standard input ends it

- **WHEN** the reader closes `watch`'s standard input
- **THEN** `watch` exits 0

### Requirement: `nogg api session` shows one session

`nogg api session <name>` SHALL return the listed fields of one session plus its lifecycle history
(state changes with times) and its latest signal. An unknown name SHALL be the error
`unknown_session`.

#### Scenario: An unknown session is an error

- **WHEN** an operator runs `nogg api session sf-lead-nope-1`
- **THEN** the document's `error.code` is `unknown_session` and the exit code is 1

### Requirement: `nogg api output` returns recent output as safe plain text

`nogg api output <name> [--lines N]` SHALL return at most N lines (default 200, at most 1000) and at
most 64 KiB of recent terminal output: from the live pane when the session is live, otherwise from the
end of its log. Escape and control characters SHALL be removed and secrets scrubbed before output.

#### Scenario: Escape sequences are removed

- **WHEN** a session's recent output holds colour escape sequences and a cursor movement
- **THEN** `nogg api output` returns the text without any escape or control character

#### Scenario: A secret in the output is scrubbed

- **WHEN** a session's output contains an API token
- **THEN** the token does not appear in `nogg api output`

#### Scenario: An ended session shows its log

- **WHEN** the session has stopped
- **THEN** `nogg api output` returns the end of its log as plain text

### Requirement: `nogg api routing` shows how agents are chosen

`nogg api routing` SHALL return, per role, the ordered routing entries of the agent routing file
(agent, backend, eligible tiers, model per tier) or the statement that no routing file exists; the
default harness and backend; and, per harness and tier, the model and effort with their source (table
or project override). An invalid routing file SHALL be reported as data with its validation error, not
as a failure of the verb.

#### Scenario: No routing file

- **WHEN** the repository has no routing file
- **THEN** `nogg api routing` reports `routing_file` as absent and the default harness

#### Scenario: An invalid routing file is shown, not fatal

- **WHEN** the routing file has a duplicate key
- **THEN** `nogg api routing` exits 0 and its data names the file and the validation error
