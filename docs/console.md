# Console

The Nogging Console is a browser view of every agent working in this repository. It is a
separate component in the `console/` directory: Node.js 18 or newer, the standard library
only, no `node_modules` and no build step. It learns Nogging's state only by running
`nogg api`, Nogging's versioned read-only JSON interface, and it writes only inside its own state
directory, `.nogging/state/console/` in the canonical checkout.

The Console arrives in steps. This page has one heading per part; a part that has not
arrived yet says so.

## Start

```bash
./scripts/nogg console                 # http://127.0.0.1:7480/ until Ctrl-C
./scripts/nogg console --port 7500     # another port; a taken port is an error
./scripts/nogg console --help          # every verb and flag
```

`nogg console` runs `node console/bin/nogg-console.js` in the foreground, with the
canonical checkout as working directory. Before it binds anything it runs
`nogg api version` and refuses to start, naming both versions, when that Nogging does not
speak the Console's API version. Then it listens on `127.0.0.1` and on no other address,
and prints the address it serves.

The installer copies `console/` on `init` and `update`. It stays unused until someone runs
`nogg console`, and `nogg doctor` says nothing about the Console until then.

## Login

Every data request and event stream needs a login, on loopback too. A browser logs in
only with a one-time link printed on the operator's own terminal:

```bash
./scripts/nogg console                 # prints a first link after the address it serves
./scripts/nogg console login           # a fresh link for a Console on 127.0.0.1:7480
./scripts/nogg console login --port 7500
./scripts/nogg console login --rotate  # log every browser out, then print a fresh link
```

The link looks like `http://127.0.0.1:7480/#login=<code>`. Open it in the browser: the
page reads the code from the fragment, removes it from the address bar, sends it once, and
opens the overview. A code works **once** and for **10 minutes**; after that the page says
the link does not work and names the command for a fresh one. The code rides in the
fragment, so it never reaches a server log or a `Referer`.

Who gets a link:

- `nogg console login`, and `nogg console` when it prints its first link, run
  `nogg api caller` from their own process and print a link only when it reports an
  **operator terminal**: a login terminal, not inside a supervised session or the shared
  tmux or herdr server. A supervised agent session is refused and no code is created.
- The link is printed only when standard output is a terminal. Piped or redirected, `login`
  refuses and creates no code, and `serve` prints only how to get a link.

The session is a cookie named `nogg-console-<port>`, `HttpOnly`, `SameSite=Strict`,
`Path=/`, valid for 30 days, and signed with the Console secret. `--rotate` replaces that
secret: every existing cookie is refused at once, and an open event stream ends at its next
heartbeat. Five failed logins from one address within a minute, or twenty from all
addresses, make the Console refuse further logins (`429`) until the minute has passed.

Files, all in the Console state directory (`.nogging/state/console/`, mode `0700`):

| File | What it holds |
|---|---|
| `secret` | 32 random bytes that sign every cookie, mode `0600`. A copy with wider access is refused, not used. |
| `login-codes/<sha256>` | One file per unused code, named by the code's hash and holding its expiry; deleted when the code is redeemed or found expired. The plain code is never stored. |

There is no control socket: `nogg console login` writes the code's hash itself, and the
server deletes it on redemption. Any process running as the operator's user can read these
files, as for the dashboard; see Security.

## Overview

The overview lists every agent in groups: Orchestrator, Planning, Execution (specialists nested
under their Lead) and Loops, then "Not managed by Nogging" for herdr agents of this repository
that no session record owns. A card shows the session name (a link to its detail view), a
harness badge (Claude Code, Codex, Pi, Antigravity, or the harness's own name), model and tier,
the live status with where it came from, the Bead or planning id, the backend and the age. A
usage limit shows when it resets. Active sessions come first; sessions that ended within the
last 24 hours are folded below each group.

The status is a hint taken from the screen or the session's events, not a promise; act on
artefacts, not on it.

The page asks the Console every 15 seconds while it is open. The Console itself reads
`nogg api sessions` at most once every 15 seconds, from one refresher, and only while a browser
looked within the last 5 minutes; any number of browsers share that one call and none starts a
process. When a read fails the page keeps the last good list, marks it stale and says so; with no
good list yet it shows the error and the command to try. Every agent string is shown as text.

## Live

The overview follows changes as they happen. The Console runs exactly one `nogg api watch`
(see [console-api](console-api.md#watch)) and keeps the state it builds in memory: the
`snapshot` it prints first, then every `session.changed`, `session.removed` and `agent.changed`.
If that process ends, or says nothing for 45 seconds (three missed heartbeats), the Console
starts a new one after a wait of 0.5 s, doubling to at most 30 s, and the browsers receive its
fresh snapshot. The wait starts again at 0.5 s once a watcher has stayed up for 30 s.

A logged-in browser opens `GET /api/v1/events`, a Server-Sent Events stream behind the same
session check as every data route. It answers `401` without a login. The stream sends

- `snapshot` on connect (the state as it is now) and again after every watcher restart,
- `change` for each change event, which the page applies to what it shows without a reload,
- `heartbeat` whenever the watcher confirms it is alive, every 15 seconds,

and a comment line every 15 seconds that also repeats the session check: when the secret was
rotated (`nogg console login --rotate`) or the session ended, the stream closes at the next
heartbeat. At most 8 streams are open at once, a cap apart from the request cap; further ones
get `503`. A reader that does not read is disconnected, not buffered.

The page shows "Live · last confirmed N s ago", counted from the last event it received. After
30 seconds without any event it shows a banner that the list may be out of date, reads the list
by polling in the meantime (the single 15-second refresher takes over while no watcher delivers
data) and reconnects by itself; a stream the server refused is opened again after the same
capped wait. While live data flows, the refresher is paused and `GET /api/v1/sessions` answers
from the live state, so neither starts a process.

## Session

Selecting a session in the overview opens `#/session/<name>`, an address that can
be bookmarked. The page shows the session's fields, its lifecycle history, its
latest `done` or `blocked` signal and its recent output as plain monospace text,
from `nogg api session` and `nogg api output` (the last 200 lines). The Refresh
button reads both again; nothing refreshes by itself. The page has no input
control and the Console has no route that sends text or keys to a session: the
session routes accept GET and HEAD only. The name in the address must match the
session-name pattern (letters, digits, `.`, `_`, `-`, at most 128 characters, no
leading punctuation) or the Console answers 404 without starting a process.
Output, like every agent string, is shown as text.

## Agents

The Agents page shows how launches are routed, read-only. It has four parts, each from one
`nogg api routing` call:

- **Routing order**: for each role (`lead`, `specialist`, `planning`) the entries of the routing
  file in the order they are tried, with agent badge, backend (`default` when unset), eligible
  tiers, model selections, allowed models and notes. With no routing file the page says
  "No routing file: every launch uses" the default harness. An invalid file is shown with its
  error and does not hide the rest of the page.
- **Defaults**: the default harness and backend, used for a launch that is not routed.
- **Model and effort per tier**: a table of harness by tier from the model-selection table. An
  effort changed by a project `tier_overrides` entry is marked "project" and names the table's
  value; the others are marked "table".
- **Running sessions**: what each running session actually uses, from its record, linked to its
  detail view.

The page asks the Console every 30 seconds while it is open; the Console reads
`nogg api routing` at most once every 15 seconds for all browsers together and keeps the last good
answer when a read fails. Nothing here changes routing: edit `.nogging/agent-routing.json` in a
planning session and check it with `nogg route check`. Every string is shown as text.

## Network

Not available yet. The Console binds `127.0.0.1` only; any other `--bind` is refused and
nothing is bound.

## Service

Not available yet. `nogg console service enable`, `disable` and `status` are parsed and
answer that they are not built yet. The installer renders `systemd/nogg-console-<slug>.service`
as a placeholder that cannot be enabled, and its next steps never suggest it.

## Security

The Console is built for the day it can start agents, so its rules apply from the first
version, on loopback too.

- **A login on every bind.** Every data route and event stream asks a session check
  first: a signed cookie from a one-time login link (see Login). Without a valid cookie
  the answer is `401` and holds no session data. A process running as the operator's
  user can still read the secret or write a code file: Nogging uses no second user.
- **Requests are checked before they are served.** The `Host` header must name the bound
  address and port exactly, or the answer is `421`; this stops a DNS-rebinding page. An
  `Origin` header, when present, must name the Console itself. Only `GET` and `HEAD` are
  accepted, plus `POST` on `/api/v1/login` with a JSON body and a matching `Origin`; any
  other method is `405`. Request size, header count, concurrent connections and request
  time are bounded.
- **Responses carry a strict policy.** Every answer carries
  `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self';
  img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none';
  frame-ancestors 'none'; require-trusted-types-for 'script'`, `X-Content-Type-Options:
  nosniff` and `Referrer-Policy: no-referrer`. API answers also carry
  `Cache-Control: no-store`. Fonts and the logo are local copies; nothing loads from
  another origin.
- **Agent text is text.** `nogg api` strips terminal escapes and control characters and
  redacts secrets before anything leaves it. The browser renders every agent-originated
  string as text, and a test scans `console/web/` for HTML sinks.
- **One process boundary.** Only `console/server/nogg-client.js` starts processes: it runs
  `scripts/nogg api <verb>` with an argument vector (never a shell), the environment the
  Console was started with, a timeout and an output cap. A test checks that no other
  module imports `node:child_process` and that none reads `.nogging/`, `.beads/` or the
  herdr socket.
- **Files.** The shell under `console/web/` is read once at start into a fixed map, so no
  request path reaches the file system.

Read more: [Security model](security-model.md), [Dashboard](dashboard.md) for the
separate read-only Beads view.
