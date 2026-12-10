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

Reserved for the streaming API. The initial implementation returns the
`not_implemented` error until the watch task is delivered.

## session

Reserved for one-session detail and lifecycle history. The initial
implementation returns the `not_implemented` error until the detail task is
delivered.

## output

Reserved for bounded, scrubbed session output. The initial implementation
returns the `not_implemented` error until the detail task is delivered.

## routing

Reserved for the read-only agent-routing view. The initial implementation
returns the `not_implemented` error until the routing task is delivered.

## Schemas and examples

JSON Schema draft 2020-12 contracts and examples are under
`schemas/console-api/v1/`, one pair per verb. Examples use representative
values and are not a source of environment-specific paths or state.
