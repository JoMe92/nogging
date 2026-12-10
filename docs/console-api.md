# Nogging Console API v1

`nogg api` is a read-only JSON interface. One-shot calls print one UTF-8 JSON
document. Successful documents contain `api_version`, UTC `generated_at` and
`data`; failures contain the same envelope and an `error` with a stable `code`
and one-line `message`. Exit codes are 0 for data, 1 for an error document and
2 for invalid usage. Fields may be added within v1; clients ignore unknown
fields. A field removal or changed meaning requires a new API version.

## version

`nogg api version` reports `supported` API versions, the Nogging package
version, canonical repository `root`, and `console_state_dir`. The Console
stores its own state only under that directory.

## caller

`nogg api caller` reports whether the process has Nogging's supervised-session
proof. When true, `name` and `role` identify the session. `operator_terminal`
reports the existing operator-terminal check as `ok`, with a `reason` when it
refuses. A supervised session does not count as an operator terminal.

## sessions

`nogg api sessions` lists active sessions and sessions ended within the last
24 hours under `groups.orchestrator`, `groups.planning`, `groups.execution`,
and `groups.loop`. A specialist names its matching Lead as `parent` when that
Lead is present. Entries contain only the documented session identity,
configuration labels, lifecycle/live status, timestamps, a scrubbed exit
reason and the working-directory basename. They never expose commands,
prompts, environment, paths, process IDs, or tokens. Live status and
`status_source` come from Nogging's one-shot classifier. A `limit` includes
`limit_reset_at` when known. Latest `done` and `blocked` signals take precedence.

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
and a full re-read every 60 seconds. A new pane renews the subscription; a
subscription refused because a pane vanished is renewed without it. Any end of
the herdr stream (end of file, an error, a lost-events notice, a server restart)
counts as lost events: watch reconnects with backoff (0.5 s doubling to 30 s)
and prints a new `snapshot`. watch never starts a herdr server and writes no
state. It exits 0 when its standard input closes or on SIGTERM; a reader should
treat any other end as a reason to restart it.

## session

Reserved for one-session detail and lifecycle history. The initial
implementation returns the `not_implemented` error until the detail task is
delivered.

## output

Reserved for bounded, scrubbed session output. The initial implementation
returns the `not_implemented` error until the detail task is delivered.

## routing

`nogg api routing` prints the data behind the Console's Agents page. It reads, never writes, and
a missing or invalid file is data, not a failure: the verb exits 0 and says what it found.

- `routing_file`: `status` is `absent` (no file; every launch uses `default_harness`), `present`
  or `invalid`. `path` is the file relative to the main checkout (null when absent); `error`
  names the JSON path and the rule of an invalid file, bounded and scrubbed.
- `default_harness` and `default_backend`: from the `session_agent` and `session_backend`
  configuration, with the historical `claude` and `tmux` defaults.
- `roles`: per role (`lead`, `specialist`, `planning`) the ordered entries of the routing file as
  written: `agent` (`agy` shown as `antigravity`), `backend` (null for the default), `tiers`,
  `models` (tier to `model` and `effort`), `allow`, `on_unknown` and `note`. Empty when the file
  is absent or invalid.
- `models`: harness to tier to `model`, `effort`, `effort_source` and `table_effort`. The model
  comes from the model-selection table; `effort_source` is `project` when a `tier_overrides`
  entry in `.nogging/config.json` changed the table's effort (`table_effort`), else `table`. Empty
  when the table is missing or invalid; the rest of the document is unaffected.
- `sessions`: for each running session (`starting`, `running`, `idle`) its `name`, `harness`,
  `model` (the recorded requested model), `tier` and `profile_label` (`FULL-ACCESS` when the
  permission floor is lifted), straight from its record.

Every string is redacted, scrubbed and stripped of control characters. See
`schemas/console-api/v1/routing.schema.json` and the example beside it.

## Schemas and examples

JSON Schema draft 2020-12 contracts and examples are under
`schemas/console-api/v1/`, one pair per verb. Examples use representative
values and are not a source of environment-specific paths or state.
