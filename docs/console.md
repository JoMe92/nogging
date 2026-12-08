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

Not available yet. Every data request is refused with `401` until the one-time login
arrives; the page itself loads and says how to log in.

## Overview

Not available yet: the overview shows an empty state.

## Live

Not available yet.

## Session

Not available yet.

## Agents

Not available yet: the Agents page shows an empty state.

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
  first. Until the login exists that check refuses everything, so no session data leaves
  the Console.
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
