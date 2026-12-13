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

### 1. Reuse the host search adapter

Expose a narrowly scoped host bridge for Pi to call the existing search adapter. The bridge accepts
one normalized query and a one-use, query-bound consent grant from the Pi session, then returns
the existing adapter's bounded search results. The Pi extension previews and scrubs the query,
asks for operator confirmation, and only then requests the grant and invokes the bridge. The host
process keeps the provider credential; neither argv, Pi environment, grants, tool results nor logs
contain it. Declines, missing configuration, expiry and cancellation fail closed while local
planning remains available.

Search returns result titles, URLs and bounded snippets only. Pi can use the existing `web_fetch`
tool for a page the operator chooses; the search bridge does not add another fetcher. Mark every
snippet as untrusted source content with a boundary that includes a fresh nonce, as the existing
page reader does.

### 2. Clone and read Git objects without checkout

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

### 3. Preserve session authority and personal configuration

Register both tools only for trusted, writable planning sessions; never for restricted,
read-only or loop sessions. The search bridge receives its query and short-lived grant through a
bounded request channel rather than a shell command string. Do not place credentials or consent
state in personal Pi configuration. The work uses the configured host search provider only and
does not create or enable an OpenAI API login.

### 4. Live acceptance is a manual evidence task

Use the delivery host with the installed Pi and an already configured public search provider.
Search one consented query, verify refusal without consent and the provider key's absence from
Pi-visible input, then analyze one known public GitHub repository. Record the repository URL,
versions, exact consent points, bounded output, refusal cases and cleanup evidence in an unsigned
report. Do not alter personal settings or sign the report.

## Risks / Trade-offs

- **A one-use bridge can be replayed or widened.** Bind the grant to the session, exact scrubbed
  query, expiry and one invocation; test mismatches and replay.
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
temporary.
