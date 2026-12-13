## Context

`TASK-PIH-008` supplies a bounded Pi `web_fetch` tool for a URL selected by the user. The Console
planner's `TASK-NCW-015` already has a host-side Brave search adapter at
`scripts/lib/planner_web_search.py`. It scrubs queries before preview and egress, requires an
owner-scoped single-use consent grant, pins outbound requests to verified public IPv4 addresses,
and caps query size, result count, response bytes, excerpts, redirects and elapsed time. The
Console route keeps the provider key outside the model process. The Pi work should reuse these
controls rather than create a second search client.

## Goals / Non-Goals

**Goals:** provide a Pi planning session with consented web search and safe, read-only analysis
of public GitHub repositories, with clear provenance and bounded resources.

**Non-Goals:** changing `web_fetch`; reading private repositories; executing or checking out
foreign repository code; adding model providers or changing Pi settings; enabling an OpenAI API
login; changing the Console planner UX or its search provider.

## Decisions

### 1. The authenticated Console owner session authorizes Pi search

The current Pi-local dialog is advisory: the model controls that process and any same-UID caller
can reach its socket and write its grant files. Do not treat a Pi confirmation, socket identity,
same-UID file permission or model-writable grant as operator consent.

The host accepts a closed search-request shape and keeps each pending request in host-owned
in-memory state, bound to the supervised Pi session, exact normalized and scrubbed query, expiry
and one use. The owner sees that request in an authenticated Console prompt and confirms or
declines it there. The Console action uses the existing owner session and CSRF protection. This
reuses the human approval pattern in NCW-015: the preview is held in process memory, scoped to the
owner and draft, short-lived, and the final action must repeat the exact displayed query. For Pi,
the pending request and approval remain in the host; no grant token or writable grant file goes to
the model. Reuse its authenticated owner and CSRF checks, but not its grant-file handoff: a
same-UID model can change a writable grant file. Without an owner Console approval, the host makes
no provider request. If the Console is unavailable, search refuses while local planning continues.

The Console planner's public search path already normalizes and scrubs the query, checks the exact
preview before egress, and calls the existing host adapter. Reuse that adapter's public-address
checks, redaction, limits, timeout and citations. Search returns snippets only; Pi may use the
existing `web_fetch` tool for an operator-selected page. Mark every snippet as untrusted source
content with a fresh nonce boundary.

The existing sandbox broker provides useful mechanics: a closed request schema, a private Unix
socket, a bounded request, a read timeout, session/worktree ownership checks and a versioned
contract feature. Reuse those patterns where the Pi host bridge crosses the sandbox boundary. The
broker documentation explicitly says this is not an authentication boundary, so it cannot approve
consent or identify a human against a hostile same-UID caller. Only the authenticated Console
owner action authorizes egress. Cap concurrent requests at two; additional requests fail closed.

### 2. Keep the provider key out of launcher and Pi environments

The host search process receives the configured key through a private file descriptor or a
read-once 0600 file, never through an argv value or an environment variable. The launcher passes no
key-bearing environment to Pi and closes the key descriptor before Pi starts. Use an explicit
environment allowlist (`env -i`) for Pi; in particular, `NOGG_ROOT` is not exported into its
environment. Verify the key is absent from `/proc/<pid>/environ` for launcher, broker and Pi
processes. The host does not write the key into grants, request state, results or logs. If a safe
key channel cannot be established, public search is unavailable and local planning continues.

Each broker request has a 5-second read deadline and a maximum of 4 KiB. Partial, oversized or
malformed requests are refused and do not reach the provider. A full two-request concurrency cap
returns a bounded busy refusal without queuing unbounded work.

### 3. Clone and read Git objects without checkout

Accept only canonical `https://github.com/<owner>/<repo>` URLs, optionally ending in `.git`, with
no credentials, query, fragment or custom port. Use Git's HTTPS transport with redirects,
submodules, template hooks, system and global configuration, checkout, LFS and external helpers
disabled. Clone one shallow revision with blob filtering into a newly created scratch directory
outside the checkout. Read selected blobs through Git object commands after checking their sizes;
never populate a worktree or invoke repository-provided tooling.

Enforce limits before analysis: at most 60 seconds for clone and reading, 100 MiB of received Git
objects, at most 100 text files, at most 256 KiB for one file and 2 MiB of text total. Reject
binary and oversized blobs. Bound tree enumeration and stop if it exceeds the same elapsed-time
budget. Use a `finally` cleanup path for success, failure, timeout and cancellation. Keep all
repository text marked as untrusted; do not make hidden instructions authoritative.

### 4. Preserve session authority and personal configuration

Register both tools only for trusted, writable planning sessions; never for restricted,
read-only or loop sessions. The search bridge receives a closed request through a bounded channel,
not a shell command string. It receives no consent token from Pi; owner approval stays in the
Console host process. Do not place credentials or consent state in personal Pi configuration. The
work uses the configured host search provider only and does not create or enable an OpenAI API
login.

### 5. Live acceptance is a manual evidence task

Use the delivery host with the installed Pi and an already configured public search provider.
Search one query approved in the authenticated Console, verify Pi-local confirmation alone is
refused, key absence from process environments, broker timeout and concurrency refusals, then
analyze one known public GitHub repository. Record the repository URL, versions, exact consent
points, bounded output, refusal cases and cleanup evidence in an unsigned report. Do not alter
personal settings or sign the report.

## Risks / Trade-offs

- **A hostile model can submit many requests.** Bind each pending request to the session, exact
  scrubbed query, expiry and one invocation; cap concurrency and test mismatches and replay.
- **A same-UID broker is not an identity boundary.** Use it only to transport closed requests. The
  Console owner action is the consent authority; do not infer consent from socket or file access.
- **Repository content can prompt the agent.** Return it as clearly marked untrusted text and
  never execute or check out it.
- **Git hosting can return unexpectedly large trees or blobs.** Use partial shallow clone, inspect
  object sizes before reading blobs, enforce aggregate limits and clean temporary data on every
  exit path.
- **A host may not have a search credential.** Report that public search is unavailable; do not
  change local planning behavior or prompt for an OpenAI login.

## Migration Plan

No migration. `web_fetch` remains unchanged. The new tools are additive and do not write personal
Pi settings. Rollback removes the new extension and host bridge; scratch repositories are always
temporary. Search fails closed if owner approval or the private key channel is unavailable.
