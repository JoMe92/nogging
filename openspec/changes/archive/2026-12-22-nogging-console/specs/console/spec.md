## ADDED Requirements

### Requirement: The Console is a separate component without runtime dependencies

The Nogging Console SHALL live in its own top-level `console/` directory and run on Node.js 18 or newer
with no runtime package dependency and no build step. It SHALL write only inside the Console state
directory that `nogg api version` reports.

#### Scenario: No dependency is needed

- **WHEN** a packed install starts the Console on a host with Node.js and no `node_modules`
- **THEN** it starts and serves the login page

### Requirement: The Console learns Nogging state only through `nogg api`

The Console SHALL learn Nogging state only by running `scripts/nogg api <verb>` with an argument
vector, a minimal environment, a timeout and an output cap. It SHALL NOT read session records, Beads,
OpenSpec files, logs or the herdr socket. It SHALL refuse to start, naming both versions, when
`nogg api version` does not support its API version.

#### Scenario: Only one module starts processes

- **WHEN** the Console's contract test scans `console/server/` and `console/web/`
- **THEN** only `console/server/nogg-client.js` imports `node:child_process`

#### Scenario: A mismatched interface is refused

- **WHEN** `nogg api version` reports `supported` [2] and the Console speaks version 1
- **THEN** the Console exits non-zero naming versions 1 and 2, and serves nothing

### Requirement: `nogg console` starts the Console on loopback

`nogg console` SHALL start the Console in the foreground, bound to `127.0.0.1` on port 7480 unless
`--port` says otherwise. `init` and `update` SHALL install the `console/` directory. `doctor` SHALL
report nothing about the Console while it has never been started.

#### Scenario: A default start binds loopback

- **WHEN** the operator runs `nogg console`
- **THEN** the server listens on `127.0.0.1:7480` and on no other address

#### Scenario: An unused Console stays quiet

- **WHEN** a freshly installed repository runs `doctor`
- **THEN** no line mentions the Console

### Requirement: Every request needs a login, loopback included

The Console SHALL serve data only to a browser holding a valid session cookie, on every bind including
loopback. The cookie SHALL be `HttpOnly`, `SameSite=Strict` and signed with a secret kept in the
Console state directory with mode `0600`. Rotating the secret SHALL end every session.

#### Scenario: No cookie, no data

- **WHEN** a client without a session cookie requests `/api/v1/sessions` on loopback
- **THEN** the answer is 401 and holds no session data

#### Scenario: Rotation logs everyone out

- **WHEN** the operator rotates the secret
- **THEN** every existing cookie is refused

### Requirement: A session starts only from a one-time login code shown to the operator

A session SHALL start only by redeeming a single-use login code stored only as a hash. `nogg console
login [--rotate]` SHALL create a code and print the link `http://<addr>:<port>/#login=<code>` only
when `nogg api caller`, run from the command's own process, reports the class `operator` or
`orchestrator`. For `operator` the link SHALL go only to a terminal and last 10 minutes. `nogg
console` SHALL print a first link only for `operator` at a terminal.

#### Scenario: A code works once

- **WHEN** a login code is redeemed a second time
- **THEN** the second attempt is refused and no cookie is set

#### Scenario: An expired code is refused

- **WHEN** a login code is redeemed 11 minutes after it was printed
- **THEN** it is refused

#### Scenario: A supervised session gets no link

- **WHEN** a process inside a supervised Lead, planning, specialist or loop session runs `nogg console
  login`
- **THEN** it is refused and no code is created

### Requirement: The Orchestration Agent gets one short-lived link per request

For the `orchestrator` caller class, `nogg console login` SHALL print the link once to the command's
standard output, terminal or not. The code SHALL be valid for 5 minutes, and creating it SHALL delete
every earlier unredeemed code that the `orchestrator` class created, so at most one such link is
redeemable at a time.

#### Scenario: The Orchestration Agent gets one link

- **WHEN** the Orchestration Agent runs `nogg console login` with standard output captured by its tool
- **THEN** one link is printed and its code is refused 6 minutes later

#### Scenario: A second orchestrator link kills the first

- **WHEN** the Orchestration Agent runs `nogg console login` twice before either link is redeemed
- **THEN** only the second link's code can start a session

#### Scenario: A claimed orchestrator name is not the orchestrator

- **WHEN** a process outside the orchestrator's process tree sets the orchestrator's session name in
  its environment and runs `nogg console login`
- **THEN** it is refused and no code is created

### Requirement: Requests are checked before they are served

The Console SHALL refuse a request whose `Host` does not name the bound address and port exactly, or
whose `Origin`, when present, does not match it. It SHALL accept only `GET` and `HEAD`, plus `POST` on
the login endpoint with a JSON body and a matching `Origin`. It SHALL bound request size, header
count, concurrent connections and request time, and limit failed logins.

#### Scenario: A rebinding attack is refused

- **WHEN** a request to the loopback Console carries `Host: evil.example:7480`
- **THEN** the answer is 421 or 400 and holds no data

#### Scenario: A cross-site login is refused

- **WHEN** a login `POST` carries `Origin: https://evil.example`
- **THEN** it is refused and no cookie is set

#### Scenario: Other methods are refused

- **WHEN** a client sends `DELETE /api/v1/sessions`
- **THEN** the answer is 405

### Requirement: Responses carry a strict policy and use local assets only

Every response SHALL carry a Content-Security-Policy that allows only same-origin scripts, styles,
images, fonts and connections and requires Trusted Types, plus `X-Content-Type-Options: nosniff` and
`Referrer-Policy: no-referrer`. API answers SHALL carry `Cache-Control: no-store`. No asset SHALL load
from another origin.

#### Scenario: The policy is sent

- **WHEN** a logged-in browser loads the overview
- **THEN** the page and every API answer carry the policy headers, and no request leaves the origin

### Requirement: Agent text is shown as text

Every string that comes from an agent, a session or a Bead SHALL be rendered as text, never as markup.
The browser app SHALL NOT use HTML sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`,
`document.write`, `eval`, `new Function`).

#### Scenario: Markup in a title stays text

- **WHEN** an agent's terminal title is `<img src=x onerror=alert(1)>`
- **THEN** the overview shows those characters literally and no element is created

#### Scenario: The sink scan passes

- **WHEN** the contract test scans `console/web/`
- **THEN** it finds no HTML sink

### Requirement: The overview shows every agent grouped by role

The overview SHALL show the sessions of `nogg api sessions` in the groups Orchestrator, Planning,
Execution and Loops, plus "Not managed by Nogging" for unmanaged herdr agents, with specialists under
their Lead when it is listed. Each card SHALL show the session name, a harness badge, model and tier,
live status with its source, Bead or planning id, backend and age. Active sessions SHALL come
first; sessions ended within 24 hours SHALL be collapsed below them.

#### Scenario: Roles are grouped

- **WHEN** an orchestrator on tmux, a Codex planner on herdr and a Pi Lead on herdr are running
- **THEN** the overview shows each in its group with the badges Claude Code, Codex and Pi

#### Scenario: An empty system says so

- **WHEN** no session is listed
- **THEN** the overview says that no agent is running and how to start one

### Requirement: Browsers do not cause extra processes

Without live updates the server SHALL refresh the session data at most every 15 seconds from a single
refresher, and no browser request SHALL start a process.

#### Scenario: Many browsers cause no extra calls

- **WHEN** ten browsers load the overview within one second
- **THEN** `nogg api sessions` runs at most once for them

### Requirement: The overview updates live

The Console SHALL run exactly one `nogg api watch` process, restart it with capped backoff when it
ends, and push its changes to logged-in browsers as Server-Sent Events on an authenticated endpoint.
The browser SHALL show when the data was last confirmed, and a banner when the stream has been
silent for more than 30 seconds, and SHALL reconnect by itself.

#### Scenario: A change reaches the browser

- **WHEN** a Lead changes from `working` to `blocked`
- **THEN** an open overview shows `blocked` for it within 5 seconds, without a reload

#### Scenario: A dead watcher is restarted

- **WHEN** the `nogg api watch` process exits
- **THEN** the Console starts a new one and the overview receives a fresh snapshot

#### Scenario: The stream needs a login

- **WHEN** a client without a session cookie opens the event stream
- **THEN** the answer is 401

#### Scenario: Rotation closes open streams

- **WHEN** the operator rotates the secret while a browser holds an open event stream
- **THEN** the stream ends within one heartbeat interval

### Requirement: A session detail view shows recent output as text

Selecting a session SHALL open a detail view with its fields, lifecycle history, latest signal and its
recent output from `nogg api output`, shown as plain monospace text. The view SHALL be reachable by its
own address, refresh the output on request, and offer no way to send input to the session.

#### Scenario: The detail shows output

- **WHEN** the operator opens a running Lead's detail view
- **THEN** it shows the Lead's last lines of output as plain text

#### Scenario: No input control

- **WHEN** the detail view is open
- **THEN** it has no control that sends text or keys to the session

### Requirement: The Agents page shows routing read-only

The Console SHALL have an Agents page showing, from `nogg api routing`, the routing order per role or
that no routing file exists, the default harness and backend, the model and effort per harness and
tier with their source, and the harness, model, tier and profile of each running session. The page
SHALL offer no editing control.

#### Scenario: Routing is visible

- **WHEN** the routing file lists Pi, then Codex, then Claude for the Lead role
- **THEN** the Agents page shows that order for Leads

#### Scenario: An invalid routing file is shown

- **WHEN** the routing file is invalid
- **THEN** the Agents page shows the validation error instead of an order

### Requirement: A network bind is private and an operator or orchestrator act

A non-loopback bind SHALL take a literal address from the private address list (loopback, RFC 1918,
`100.64.0.0/10`, IPv6 unique-local and link-local), never a hostname or a wildcard address, and SHALL
be refused unless `nogg api caller`, run from the command's own process, reports the caller class
`operator` or `orchestrator`. The address rules SHALL be the same for both classes.

#### Scenario: A wildcard is refused

- **WHEN** the operator runs `nogg console --bind 0.0.0.0`
- **THEN** it refuses and binds nothing

#### Scenario: A public address is refused

- **WHEN** the operator runs `nogg console --bind 8.8.8.8`
- **THEN** it refuses and binds nothing

#### Scenario: An agent cannot open the network

- **WHEN** a supervised Lead, planning, specialist or loop session runs `nogg console --bind
  192.168.1.10`
- **THEN** it refuses and binds nothing

#### Scenario: The Orchestration Agent binds a private address

- **WHEN** the Orchestration Agent runs `nogg console --bind 100.101.102.103`
- **THEN** the Console listens on that address

#### Scenario: The Orchestration Agent cannot bind a wildcard

- **WHEN** the Orchestration Agent runs `nogg console service enable --bind 0.0.0.0`
- **THEN** it refuses and nothing is rendered or enabled

### Requirement: The operator or the Orchestration Agent enables the always-on service

`nogg console service enable` SHALL render and enable a systemd user service only when `nogg api
caller` reports the caller class `operator` at a terminal or the caller class `orchestrator`,
recording the bound address. `nogg console service disable` SHALL stop and disable it, for the same
two classes only. `nogg console service status` SHALL stay read-only and open to every caller. The
service SHALL restart the Console when it ends.

#### Scenario: The service survives a crash

- **WHEN** the enabled Console process is killed
- **THEN** systemd starts it again on the recorded address

#### Scenario: An agent cannot enable the service

- **WHEN** a supervised Lead, planning, specialist or loop session runs `nogg console service enable
  --bind 192.168.1.10`
- **THEN** it refuses and nothing is rendered or enabled

#### Scenario: The Orchestration Agent enables the service

- **WHEN** the Orchestration Agent runs `nogg console service enable --bind 100.101.102.103` without a
  terminal
- **THEN** the address is recorded and `systemctl --user enable --now` runs for the Console unit

### Requirement: Every gated Console act is recorded

Every bind of a non-loopback address, `service enable`, `service disable`, created login code and
secret rotation SHALL append one line to `<console_state_dir>/audit.jsonl` (mode `0600`) naming the
time, the act, the caller class, the session name when there is one, and the address and port when
there are any. No line SHALL hold a login code, a link or the secret. `nogg console service status`
SHALL print the last five lines.

#### Scenario: An orchestrator act is visible

- **WHEN** the Orchestration Agent enables the service and creates a login link
- **THEN** `nogg console service status` shows both acts with the class `orchestrator` and the
  orchestrator's session name, and neither line holds the code

### Requirement: The Console works on desktop and phone

The browser app SHALL be usable at widths from 360 to 1920 CSS pixels, by touch, mouse and keyboard,
in light and dark themes, using the Nogging brand colours and local fonts.

#### Scenario: Phone layout

- **WHEN** the overview opens at 390 CSS pixels wide
- **THEN** the groups stack in one column and every card is readable without horizontal scrolling
