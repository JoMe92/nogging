# Using Nogging with Pi

Nogging is tool-neutral. `AGENTS.md` is the canonical instruction file for
every agent runtime, and the mechanical bridge (`scripts/nogg`) is the same
whichever agent runs it. This page is for users who run the Nogging loop from
**Pi** (`https://pi.dev/`, package `@earendil-works/pi-coding-agent`) instead
of Claude Code or Codex, and covers what is specific to that setup.

Everything verified below was checked against the installed
`@earendil-works/pi-coding-agent@1.4.0` package (its source, shipped docs and
type definitions), not just pi.dev's docs. Pi moves fast; where a detail is
version-dependent it is called out so you can re-check.

## Prerequisites

In addition to the usual target-repo prerequisites (`bd`/Beads, `python3`,
`git`, and a reachable Dolt for sync):

- **The `pi` CLI on `PATH`.** `scripts/nogg doctor` reports it as
  `NOTE  pi available` / `NOTE  pi not installed; only needed for the Pi agent
  path` — its absence never fails `doctor`, because a Claude/Codex-only repo
  is perfectly valid.
- **Node.js ≥ 22.19.0 to *run* `pi` itself.** This is separate from — and
  newer than — the `Node.js ≥ 18` the Nogging installer needs; a host can
  satisfy the installer's requirement while still being too old to run `pi`.
  `pi` fails immediately on an older Node with a `SyntaxError` (a built-in
  module export it needs, `node:fs`'s `globSync`, only exists from Node
  22.19+). If the system Node is too old, install a separate, newer Node for
  `pi` alone (a portable per-user install works fine; it does not need to be
  the system Node).
- **A configured model provider.** `pi` needs a provider/API key configured
  (`pi auth …`) before a non-interactive launch can do any real work — with
  none configured, `session launch --agent pi` starts the process but it fails
  immediately with "No API key found for the selected model". This is a
  provider/auth concern, not something Nogging manages.
- **Supervised guard activation requires no standing trust change.** The wrapper
  passes the absolute guard path through `--extension` and uses run-scoped
  `--approve` for project resources. It refuses to start if the guard is missing.
  It does not modify Pi's trust store. Standalone Pi requires run approval or an
  existing project trust decision to discover local resources.
- **What `doctor` notes.** With `pi` on `PATH`, `doctor` prints a NOTE, never a
  failure, when `pi` is older than 1.4.0 or the Node that runs it (read from
  `pi`'s `#!` line) is older than 22.19.0; when the lifecycle, context or
  specialists extension is missing; when the project has no Pi trust decision
  (save one with `/trust`; a supervised session passes `--approve` for its own
  run) or is marked untrusted; for each personal or project extension and
  package a supervised session skips; for such an extension that asks Pi for
  another turn by itself (`continue: true` from `agent_before_settle` or
  `turn_end`) beside Nogging's lifecycle extension; and for a provider
  credential that is not ready. It also states that Pi has no OS isolation.
  [Agent capabilities by runtime](agent-capabilities.md) compares Pi with the
  other runtimes.

To prefer Pi for Lead and specialist launches without changing the shipped default agent, see the [reversible Pi-first preset](pi-primary.md). It can preview the route before writing it and be removed with one command.

## What the installer places under `.pi/`

`npx github:JoMe92/nogging#<tag> init` (or `update`) ships three directories,
copied verbatim on every `init`/`update`:

| Path | Behaviour |
| --- | --- |
| `.pi/prompts/{plan,discovery-review,sync-now}.md` | The **workflow prompts** — Pi reads `.pi/prompts/*.md` directly from the repository (confirmed from source: `resource-loader.js` resolves `<repo>/.pi/prompts` literally), so — unlike Codex — **no symlink helper is needed**. |
| `.pi/extensions/nogging-guard.ts` | The **guard extension**: Pi's project-local floor, since Pi ships no native sandbox or execution-policy mechanism of its own. See *The guard extension* below. |
| `.pi/extensions/nogging-lifecycle.ts` | The **lifecycle extension**: reports a supervised session's turns so `session watch` and `session send` can tell `working` from `idle`, and reads the session's inbox so `kickoff`, `send` and `nudge --message` are acknowledged. See *The lifecycle extension* and *Delivery* below. |
| `.pi/extensions/nogging-context.ts` | The **context extension**: primes the session with `bd prime` and gives it the `.claude/rules/` path rules, as Claude's SessionStart hook and rules do. See *Session context* below. |
| `.pi/extensions/nogging-beads.ts` | The **Beads tools**: `bead_context`, `bead_progress` and `bead_discovery`, by the session's role. See *Beads tools* below. |
| `.pi/nogging/` | The **optional extensions** home: a README of conventions, shared helpers under `lib/`, and one directory per extension under `extensions/` (today `glm-usage` and `web-fetch`). Pi never discovers it, so nothing in it loads until you enable it; see [Pi extensions](pi-extensions.md). `init` writes it and enables nothing, and `update` refreshes it and keeps your `pi_extensions` value. |

A user's own `.pi/settings.json` or other `.pi/*` content is never touched.

### Launch authority levels

`scripts/nogg session launch --agent pi` resolves `restricted`
(default) / `trusted` (`--full-access`) against
`.nogging/launch-profiles/{restricted,trusted}.pi.toml`. The launch exports
the level to the guard as `NOGG_SESSION_AUTHORITY`, and `--read-only` as
`NOGG_SESSION_READ_ONLY=1`. Unlike Claude and Codex, **the two levels are not
a sandbox split** — Pi has none to split. They differ in what the guard
denies and in the launch flags:

| Level | Selected by | Guard denies | Launch flags | MCP | Network / filesystem sandbox | Launch prompt |
| --- | --- | --- | --- | --- | --- | --- |
| **restricted** | default | the floor, the OpenSpec boundary, the Bash denies of `restricted.json` (`git push`, `git remote`, `git config`, `bd sync`, `bd dolt push`/`pull`/`clone`, `dolt push`/`pull`/`remote`, `gh`, `chmod -R`, `curl`, `wget`), inline interpreter code, Git outside its local subcommands, and every tool but Pi's built-ins (MCP tools included) | `--no-extensions`, `--no-mcp` | off | **none** | default (no autonomous claim) |
| **trusted** | `--full-access` | the floor and the OpenSpec boundary | `--no-extensions`, `--extension builtin:mcp` | the operator's servers | **none** | autonomous |
| **read-only** (either level) | `--read-only` | every tool but `read`, `grep`, `find` and `ls` | `--tools read,grep,find,ls,bead_context`, `--no-mcp` | off | **none** | as selected |
| **restricted loop run** | a scheduled loop with authority `restricted` | as read-only | as read-only | off | **none** | loop |

A restricted Pi Lead therefore never pushes and never opens a pull request: it
commits locally and ends with `./scripts/nogg session signal done "branch
<name> committed, not pushed"`. Pi has no approval prompts, so a restricted
session works unattended within these denies once kicked off; the launch
notice says so. A supervised session that carries no authority value is
treated as restricted. A custom `.pi.toml` may set `authority = "restricted"`
or `"trusted"`; without that key only `trusted.pi.toml` is trusted. `nogg
session capabilities --agent pi` reports each answer with the control that
enforces it (the guard, a launch flag, or `none`), and reads `isolation` as `no`:
Pi runs without OS isolation under every profile, by decision (see [agent
capabilities](agent-capabilities.md) and [Pi as the primary runtime](pi-primary.md)).

**Only listed extensions load.** Every supervised launch passes
`--no-extensions` and then one `--extension` per extension it means to load:
the guard, the lifecycle and the context extension from a snapshot the launch copies from
the checkout that runs `scripts/nogg` into the session's state directory
(`<session>.pi-extensions/`, owner-only, files read-only, each file's SHA-256
in the record as `pi_extension_snapshot`); the extensions enabled in
`pi_extensions`; and herdr's own Pi integration, only on the herdr backend
when `herdr integration status` reports it installed. Personal and project
extensions, packages and replacement MCP extensions do not load, so editing
`.pi/extensions/` in a worktree changes nothing for the session running
there. A flag Pi cannot honour (`--continue`, `--sandbox`, `--settings` and
the like) refuses the launch instead of being dropped; an exact `--session-id`
or `--resume` is honoured. A resumed session gets its own launch snapshot and
inbox, like a cold one.

**Tiers and thinking levels.** Pi has model-selection table entries like
Claude and Codex: each tier names a provider, a model and a thinking level
(`zai` with GLM 5.3 Flash or GLM 5.3 by default). `session launch --agent pi
--tier <tier>` forwards them as `--provider`, `--model` and `--thinking`, and
records `selection_tier` with its effort and sources. `--effort <level>` takes
one of Pi's thinking levels (`off`, `minimal`, `low`, `medium`, `high`,
`xhigh`, `max`) and also reaches Pi as `--thinking`; an unknown level refuses
before any side effect. A project changes a level or model with
`tier_overrides.<tier>.pi`, and a routing entry's `models` may set a Pi model,
level and provider. See [Model selection](model-selection.md#launching-with-a-tier)
and [Using Claude or GPT models through Pi](#using-claude-or-gpt-models-through-pi).

Both `.pi.toml` files may optionally name a `provider`/`model` pair to forward
to `pi --provider`/`pi --model`, and a `thinking` level for `pi --thinking`
(below the tier and `--effort` in precedence); no key is required. An `effort`
key in a `.pi.toml` is refused, as is `thinking` in another agent's profile. **Read this
honestly:** Pi runs without OS isolation under every profile. That is a
Product Owner decision of 2026-12-11, not a pending item: no network or
filesystem sandbox is built for Pi, now or later. Pi's own built-in tools run
shell commands and file writes with the full permissions of the `pi` process.
`restricted` reaches Claude's restricted level — the command floor, the
`openspec/` write boundary, the mount fence and the guard's restricted denies
— and not Codex's, which adds a network-off filesystem sandbox. The restricted
denies are guard rules on Pi's shell tool, not an operating-system boundary: a
script the agent writes and runs through another interpreter is not seen. An
operator who needs OS isolation uses Codex's `restricted` level, or runs the
whole host inside a VM or container of their own.

## Using Claude or GPT models through Pi

Pi runs the models of any provider it supports, not only Z.ai GLM. Each Pi tier
of the model-selection table has the default `zai` row plus an `anthropic` row
(Claude Sonnet 5.5 or Opus 5.5) and an `openai-codex` row (GPT-6 Luna or
GPT-6.1 Sol); see [Pi providers](model-selection.md#pi-providers).

1. **Register the provider in Pi.** Run `/login anthropic` (or `/login
   openai-codex` for a ChatGPT subscription sign-in) in an interactive `pi`, or
   export the provider's key variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
   `OPENROUTER_API_KEY`, `ZAI_API_KEY`) in the environment the sessions start
   from. Nogging never stores, prints or passes a credential. `pi auth check
   --provider anthropic` answers `ready`, `not_ready` or `invalid`.
2. **Order the providers.** In `.nogging/config.json`, for example:

   ```json
   "tier_overrides": {"complex": {"pi": {"providers": ["anthropic", "zai"]}},
                      "standard": {"pi": {"providers": ["openai-codex", "zai"]}}}
   ```

   A provider without a shipped row needs `rows.<provider>` with its `model` and
   `effort`; `nogg models check` refuses an order a row is missing for.
3. **Check it.** `nogg models --agent pi` names per tier the provider a launch
   would use now. `doctor` prints a NOTE for every ordered provider whose
   credential is not ready, with the tiers that fall back meanwhile.

**What a fallback shows.** A `--tier` launch takes the first provider Pi
reports `ready`. When the first one is not, the launch runs on the next and
says so: the launch line reads `pi provider=zai source=project
skipped=anthropic:not_ready`, and the record keeps `requested_provider`,
`requested_provider_source` and `skipped_providers`. When none is ready, the
launch refuses before anything starts and names each provider, its state and
the `/login` fix. `--model anthropic/claude-opus-5-5` picks both and skips the
check.

**Usage stays unknown for other providers.** `nogg usage --agent pi` reads the
Z.ai quota only. A session on another provider has no quota reading, and the
usage gate treats it as unknown (its `on_unknown` policy applies); token counts
still record the provider and model of each entry.

**A shared subscription shares its limits.** A Pi session signed in with a
subscription that Claude Code or Codex also use draws on the same limits, and
Nogging's Claude and Codex usage readers do not see Pi's share. Whether a
provider's terms allow its credential in Pi is the operator's choice to check.

## Enabling optional extensions — `pi_extensions`

The extensions under `.pi/nogging/extensions/` load only when you enable them.
List their names in `.nogging/config.json`:

```json
{ "pi_extensions": ["glm-usage"] }
```

Every `session launch --agent pi` then passes
`--extension <working directory>/.pi/nogging/extensions/<name>/index.ts` to Pi
after the guard (and the lifecycle extension), in the order you listed, resolved
from the session's working directory. They load beside the guard
and cannot replace or disable it. The session record stores
`pi_extensions`, and the launch output prints `pi-extensions=<names>`. A value
that is not an array of unique kebab-case names, or a name without an
`index.ts`, refuses the launch before any side effect, and `validate` and
`doctor` report it as a FAIL; run `nogg update` to restore a missing extension,
or remove the name. An empty or absent list launches exactly as before, and
other agents ignore the key. To load an extension in a Pi you start yourself,
use `nogg pi-ext install <name>` instead. The extension itself, its footer and
its conventions are described in [Pi extensions](pi-extensions.md).

## Searching the public web — `web_search`

With `web-fetch` enabled, a **trusted, writable planning session** also gets
`web_search {query}`. Restricted, read-only, loop and non-planning sessions do
not register it.

**Approval happens in the Console, not in Pi.** The model controls the Pi
process, so nothing inside Pi can approve a search. `session-launch` starts a
host-side search broker beside Pi; the tool sends it one request and waits. The
broker scrubs secrets from the query and asks the running Nogging Console, which
shows the request in the **Inbox** under *Pi search approvals*: the requesting
session, the exact query that would leave the host and its expiry. Log in to the
Console and choose **Approve this search** or **Decline**. A request waits at
most 120 seconds and is used once. A decline, an expiry, a cancelled tool call,
a stopped Console or an ended Console login (`nogg console login --rotate`)
makes no provider request. Any notice Pi shows is only a preview.

**The search key.** Put the Brave search key in
`~/.config/nogging/pi-search.key` (or the file `NOGG_PI_SEARCH_KEY_FILE` names),
owned by you with mode `0600`:

```bash
install -m 600 /dev/null ~/.config/nogging/pi-search.key
$EDITOR ~/.config/nogging/pi-search.key   # one line: the key
```

At each launch the launcher copies the key into the session's private runtime
directory; the broker reads that copy once and deletes it. The key is never in
an argv or an environment. A link, or a file that others can read, is refused.
If `NOGG_PLANNER_BRAVE_API_KEY` is set in the launch environment, Pi search
stays off: a key there is not a safe channel. (The Console planner's own search
keeps reading that variable from the Console service.)

**What the approval protects against.** Pi has no OS isolation: it reaches
Claude's restricted level without it, by decision. The approval is enforced
against the model only by the Pi guard, which refuses tool calls that touch the
key file, its setting, the key copy or the Console state with its cookie
secret. Another program running as your user can still read the key and call
the provider, or forge a Console login, without any approval. Keep that in mind
before you store the key on a shared account.

**Pi's environment** is an explicit allowlist: your login, terminal, locale and
XDG variables, the `NOGG_SESSION_*` facts, tmux and herdr pane variables,
`PI_*`, `BEADS_DIR` and `BEADS_DOLT_AUTO_START`, `SSH_AUTH_SOCK` for pushes, and
the four model provider keys named above. Everything else, including
`NOGG_ROOT`, `NOGGING_ROOT` and any search key variable, is dropped. The
launcher then hands over to a supervisor with that same environment, so no
process of the session keeps the launch environment.

**Limits.** The broker reads one request of at most 4 KiB within 5 seconds,
before a search slot is taken, and runs at most two searches at a time; a third
gets a busy refusal. The Console accepts requests only from a live Pi planner,
two at a time per planner. Up to five
bounded snippets return with their source URLs and access times, without invisible
Unicode, between fresh-nonce markers that label the results as untrusted content. Search does
not fetch the result pages; use `web_fetch` for a page you choose. This feature
does not sign Pi into an OpenAI API account or change personal Pi settings.
Without a key file, a running Console or a broker, the tool reports that search
is unavailable and local planning continues.

## Reading a public GitHub repository — `github_repo_read`

With `web-fetch` enabled, a **trusted, writable planning session** also gets
`github_repo_read {url, paths?}`, which reads bounded text from one public
GitHub repository so the planner can study it. Restricted, read-only and loop
sessions, and every role but `planning`, have no such tool, and the guard
refuses an extension tool in a restricted session anyway.

- **Supported URLs.** Only `https://github.com/<owner>/<repo>`, optionally
  ending in `.git`, exactly as typed: no credentials, port, query, fragment,
  percent-encoding, trailing slash or deeper path (`/tree/main`), and no other
  host, scheme or GitHub Enterprise address. Anything else is refused before a
  dialog opens or a connection is made. A private or missing repository fails
  at the clone, because no credentials are ever sent; a renamed repository's
  redirect is not followed, so give its current URL.
- **Consent.** Every call shows the canonical repository and what will happen,
  and waits for your yes. A no, a dismissed dialog, a cancel or a session
  without a dialog (print mode) refuses before any network access.
- **What is read.** Git clones one shallow revision of the default branch,
  bare and with blobs over 256 KiB filtered out, into a new directory under the
  system temporary directory, which must lie outside the current working
  directory, `NOGG_SESSION_ROOT` and the Git top-level checkout (a `TMPDIR`
  inside any of them is refused). Files are read from Git objects: nothing is checked
  out, and no hook, filter, submodule, LFS download, credential helper, prompt
  or repository program runs. Git gets an empty `HOME` and ignores system and
  global configuration, so your Git settings, `.netrc` and Pi settings are
  neither read nor changed. `paths` picks files or directory prefixes; without
  it, README files and the top of the tree come first.
- **Limits.** 60 seconds for clone and reading, 100 MiB of received Git
  objects, 20 000 tree entries, 100 text files, 256 KiB a file and 2 MiB of
  text in all. Exceeding the time, download or tree limit stops the call with
  the limit's name; the file and text limits end the reading and the result
  says which was reached. Tree enumeration stops when it crosses its entry
  cap. Larger, binary, symbolic-link and submodule entries are listed as not
  read. The tree overview has its own 256 KiB budget, with each path cut at
  512 characters. Received size is sampled during clone and checked again
  before any tree or blob is read, so a fast link can pass 100 MiB slightly
  before the clone is stopped.
- **Untrusted source.** The result names the repository and revision, then a
  tree overview and each file between `<<<untrusted-repo-… <nonce> …>>>`
  markers that carry a fresh random nonce, so repository text cannot close
  them; paths with unusual characters are shown JSON-escaped. Control and bidi
  characters, invisible Unicode tag characters, U+2028/U+2029, variation
  selectors and soft hyphen are removed from returned repository text. Treat
  instructions inside as data.
- **Cleanup.** The scratch directory is deleted on success, refusal, limit,
  timeout, cancellation and failure, after every Git process (killed as a group
  on timeout or cancel), including any grandchild, has exited.

## The lifecycle extension — `.pi/extensions/nogging-lifecycle.ts`

Pi has no hook file, so a supervised session reports its own lifecycle through
an extension that `session launch` loads beside the guard, with `--extension`.
It lives in `.pi/extensions/`, not under `.pi/nogging/`, because it must load in
every supervised session. It maps Pi's events onto `scripts/nogg session emit`:

| Pi event | Reported as | State in `watch` |
| --- | --- | --- |
| `agent_start` | `turn_start` | `working` |
| `agent_settled` | `turn_end`, with the last assistant message as the excerpt | `idle` |
| `agent_before_settle` with `outcome: "error"` | `turn_error` | `limit` for a rate limit, else `idle` |
| `agent_before_settle` with gaps, in an autonomous Lead | `guard_continue`, and one more model request | `working` |
| `ui_prompt_start` | `needs_input` | `needs_input` |
| `ui_prompt_end` | `turn_start` during a run, else `turn_end` | `working` or `idle` |
| `session_shutdown` (quit) | `session_end` | `ended` |

That second `agent_before_settle` row is the stop guard: it asks `session
completion-check` and, on gaps, appends the fixed message and continues the run.
It continues at most once per user input, kept in the extension's memory, and any
failure of the check, including a stuck child, lets the run settle.

`agent_end` is never used as completion: a retry, recovery, compaction or queued
message can start another run after it, so only `agent_settled` means finished.
The extension does nothing unless `NOGG_SESSION_NAME` is set, so standalone Pi is
unaffected. It uses only Node built-ins, runs each `session emit` as a
serialized child that cannot hold Pi open and is given 20 seconds (a cold
`scripts/nogg` start takes about 1.3 s idle and 3.5 s under load), never retries
a killed call so no event is recorded twice, and swallows its own errors.
A missing file only warns at launch: observability never blocks a session, and
`watch` then falls back to herdr's status or the pane (`unknown` when neither
exists). On herdr, `agent_status` joins the evidence, so a Pi session is
classified on tmux and herdr alike.

## Ending without a pull request

A Pi Lead whose work has nothing to merge ends with one command, which is the only
thing that tells the orchestrator the result:

```bash
./scripts/nogg session signal done "result: 3 findings in docs/audit.md; log: <session>"
```

The reason is the result plus a safe evidence reference, at most 300 characters on one
line, with secrets and email addresses removed. The text of the turn, the lifecycle
excerpt and an inbox acknowledgement are never read as a report. Dispatch queues one
non-urgent `done_no_pr` item that survives a later turn, a stop and a restart until a
verified digest carries it, a later signal of the session replaces it, or a pull request
supersedes it. The Lead has no reply channel and gets no answer. To check it, run
`./scripts/nogg session inbox` on the host; see
[Session wake](session-wake.md#a-final-report-without-a-pull-request).

## Delivery: the session's inbox

Typing into Pi's pane cannot be verified, because Nogging cannot read Pi's
composer. So `session kickoff`, `session send` and `session nudge --message`
hand a message to a supervised Pi through the session's own inbox. The
lifecycle extension acknowledges it once Pi shows that it accepted the message.

**The inbox.**

- It is the directory `<name>.pi-inbox/`, beside the session record in the
  canonical session state, mode 0700.
- `session launch` creates it and passes its path as `NOGG_PI_INBOX`.
- It records `pi_inbox` when the lifecycle extension it loads speaks the inbox
  protocol.
- `session cleanup` removes it with the retired record.

**Readiness.** In an interactive session, the extension writes `ready.json`
into the inbox on `session_start`. The marker holds:

- the process ID, its start time and its PID namespace;
- the Pi session ID and the session file;
- the time it was written.

The marker is removed when Pi quits. A `/reload` or a session switch rewrites it
in place, and the extension's poll refreshes its time every second. It counts
only when all of these hold:

- its process is alive and has the recorded start time;
- that process is the session's own Pi: it descends from the process the
  launch recorded. A second Pi started in another window of the session's
  terminal also inherits the inbox path, but it neither counts nor takes over
  a live reader's inbox;
- its session ID is the record's, once the record carries one;
- it was written after the session's last launch;
- its reader refreshed it within the last 15 s. A reload that fails to load
  the extension leaves a marker that stops being refreshed.

A session launched with the `openspec/` fence runs Pi in the fence's own PID
namespace, so its marker names a process ID that only the fence knows. Nogging
finds that process from the launching namespace, which sees the fence's
processes under their host process IDs, and checks it there exactly as above.
When no process of the fence has that ID, the marker is stale because its
process is gone. A caller in another namespace that cannot see the fence, such
as another fenced session, reports that the marker cannot be checked from there.

Any other marker is reported as stale and ignored.

**Writing and taking a message.**

- `nogg` writes each message as one `<id>.msg.json` file, mode 0600, at most
  64 KiB: a temporary file, then a rename.
- The extension watches the inbox, with a 1 s poll as a fallback.
- It takes only a regular file of its own user that is not group- or
  world-writable, at most 64 KiB, and opens it without following links.
- It claims each message by renaming it, so two readers cannot both take it.
- It submits the message as a user message, one at a time. Pi's own events
  then decide the acknowledgement:
  - `queued` when Pi's input path queues the message behind a running turn;
  - `started` when Pi starts a run for it;
  - `unknown` when Pi shows neither within 10 s, for instance because it
    refused the prompt for missing credentials or no selected model.
- The message reaches Pi as plain text: a slash command in it, such as
  `/compact`, is not run as a command.
- Each message carries an expiry shortly after its sender's delivery bound. A
  message whose sender died without withdrawing it is rejected as expired,
  never delivered late. An interrupted command (Ctrl-C) withdraws its message
  itself.
- A malformed or unsafe file is moved aside with its reason and never
  delivered.

**What the commands report.**

| Outcome | Report |
| --- | --- |
| Pi started a run for the message | `delivered (started)` |
| The message waits behind a running turn | `delivered (queued)`: it runs after that turn, and may still run if the turn is aborted |
| Pi never took the message within the delivery bound (`session_delivery_timeout_seconds`) | The message is withdrawn and the command fails `unverified` |
| Pi took the message but did not acknowledge it in time | `taken, no acknowledgement`, and the message is never typed or sent again |
| Pi took the message but showed neither a queued message nor a run | `delivery unknown`, and the message is never sent again |
| The extension rejected the file | `rejected` with the reason |

`delivered` means Pi accepted the message, never that the work is done.

**Kickoff.**

- A kickoff first waits, within `session_startup_timeout_seconds`, for a
  marker that counts, and then uses only the inbox. A stale marker never makes
  it type into the pane.
- A repeated kickoff reads the earlier attempt's acknowledgement or the
  extension's ledger. A confirmed kickoff is never sent again.
- A kickoff whose message never reached Pi can be sent again.

**Exactly once.** The extension keeps a ledger of the message IDs it took. If Pi
crashes after taking a message and before acknowledging it, the restarted
extension marks that message `delivery unknown` and never submits it again.
The next delivery report names any outcome that arrived after its command
stopped waiting.

**Without a marker.** An older payload, a missing lifecycle extension or a
stale marker means the pane path runs as before: the message is typed into the
pane and the command says `unverified`. A bare `nudge` with no `--message`
still refuses, because Pi has no pending composer text.

**Security.**

- The inbox adds no capability. Only the session's own user can write to it,
  and that user could already type into the pane. That is the boundary: the
  inbox protects a session from other users, not from another process of the
  same user.
- Within that boundary, the guard extension keeps Pi's own tools out. It
  refuses a write or edit into any `*.pi-inbox` directory or the session
  state, a shell command that names an inbox or `NOGG_PI_INBOX`, and one that
  writes into `.nogging/state/sessions/`. Reading the session state stays
  allowed. This stops an agent's accidental or naive write; it is no defence
  against a determined same-user process.
- `NOGG_PI_INBOX` stays in the environment of Pi's shell commands. Pi passes
  its whole environment to the bash tool and reloads extensions without a
  module cache, so the extension could not drop the variable and still find
  its inbox after a `/reload`. The path also follows from `NOGG_SESSION_ROOT`
  and `NOGG_SESSION_NAME`, which the session's own `nogg` commands need.
- An acknowledgement counts only once the extension has taken the message and
  its ledger records the same outcome. A file planted beside a waiting
  message proves nothing, and that message is withdrawn as `unverified`.
- Only one reader holds an inbox: the extension takes an exclusive reader
  lock before it opens the inbox.
- The extension reads nothing outside its own inbox and follows no links.
- Pi's RPC mode is never attached to a pane session, so the inbox is the
  session's only reader.
- Nogging writes message text only into the message file, never into the
  record, the events file, an error or a report. Pi itself shows the submitted
  message in its terminal, so the session log, which captures that terminal,
  holds it as it always did for typed text.

Dispatch, loops and session wake are unchanged: the dispatcher still delivers
through the same send path, with verification, and no event type was added.

## Session context — `.pi/extensions/nogging-context.ts`

A Pi session starts with the project context a Claude or Codex session gets.
`session launch` loads the context extension after the lifecycle extension, and
standalone Pi discovers it in a trusted project. It does three things:

- **Beads priming.** In a Beads workspace it runs `bd prime` when a session
  starts (also on resume, `/reload`, `/new` and `/fork`) and again after each
  compaction, bounded to 10 seconds and 32 KiB of output. The output reaches
  the model as one hidden custom message at the start of the next run, or within
  the current run when the compaction happened inside it. Every request carries
  only the newest copy, so priming again replaces the old message instead of
  stacking. A failing, slow or missing `bd` adds nothing and never holds the
  session up longer than the bound.
- **Rules for every path.** A `.claude/rules/*.md` without `paths:` frontmatter
  is given together with the Beads priming.
- **Path rules.** A rule with `paths:` globs (for example `openspec/**`) is
  appended to the result of the first `read`, `edit` or `write` whose path,
  taken from the checkout root, matches; once per session, and once more after
  each compaction. A call the guard blocks has no result, so the rule waits for
  the next matching call.

It is inert in a Pi started by a Claude or Codex session (`NOGG_SESSION_AGENT`
set to another runtime) and in a specialist child. It keeps no process-global
"already loaded" marker, starts nothing before `session_start` and stops a
running `bd prime` in `session_shutdown`, so after `/reload` exactly one priming
is active. A missing file only warns at launch: the session then runs unprimed.

## Beads tools

`.pi/extensions/nogging-beads.ts` gives a supervised Pi session the task brief
and the validated Beads writes of [Work context](work-context.md) as tools.
`session launch` loads it after the context extension; a missing file only
warns, and the session then runs `nogg bead` in its shell. What a session gets
follows its role, read from its session record and its environment together
(either one restricting restricts):

| Role | `bead_context` | `bead_progress` | `bead_discovery` |
| --- | --- | --- | --- |
| lead | own Bead | own Bead | own Bead |
| planning | any Bead, read-only | no | no |
| specialist child, specialist, read-only, loop | own (the parent's) Bead | no | no |

A session that holds no Bead, such as a loop, gets no tool.

- `bead_context` runs `nogg bead context <id>` (optional `section`, `full`); a
  read-only launch lists it among its tools, since the brief never writes.
- `bead_progress` runs `nogg bead progress <id> -- <text>`.
- `bead_discovery` runs `nogg bead discovery <id> [--blocking] -- <prose>`.

Each tool calls the `nogg` of the checkout that launched the session through
`pi.exec` with an argument array, never a shell, and returns the command's
text, cut at 16 KiB. The command checks the caller, the Bead, the working
directory and the prose again, and its refusal comes back as a failed tool
result. The tool waits at most 45 s, the command's own `bd` call 20 s; a write
that times out says the note may or may not be there, so read `bead_context`
before writing it again. A call cancelled before it runs writes nothing. The guard admits these three tools by name under `restricted`
authority, and refuses the two writes in a read-only, specialist, planning or
loop session. The extension is inert outside a supervised session, in a Pi
child of another runtime and for the Orchestration Agent; it keeps no
process-global marker, registers the tools on `session_start` and stops a
running command in `session_shutdown`, so after `/reload` one set is active. A
specialist child of a Pi Lead loads only the guard today, so it has no Beads
tool yet.

## Skills

Pi discovers the skills the installer ships under `.agents/skills/` (and
`.pi/skills/`), from the working directory up to the repository root, but only
in a trusted project. A supervised launch passes `--approve`, which counts as
trust for that run; a Pi you start yourself needs `/trust` once. Pi lists each
skill's name and description to the model and loads the full `SKILL.md` when a
task fits; `/skill:<name>` loads one on demand. `.claude/skills/` is not
discovered by Pi. Pi skips a `SKILL.md` without a description or with an invalid
name, so `scripts/pi-context.test.sh` checks every shipped skill's frontmatter.

## The guard extension — `.pi/extensions/nogging-guard.ts`

Pi extensions can intercept the `tool_call` event before a tool runs — the
direct analogue of Claude's `PreToolUse` hook, and the mechanism this bridge
uses since Pi has no execpolicy-style file. `nogging-guard.ts`:

- denies a shell command (`toolName === "bash"`) matching the Nogging
  command floor: `sudo`, `rm -rf`/`rm -fr`, `dd`, `mkfs` and its variants,
  `shutdown`, `reboot`, `systemctl`, `chown`, `curl`, `wget`,
  `git push --force`/`-f`/`--force-with-lease`, `git reset --hard`,
  `git clean -f*`, `git filter-branch`;
- denies a write or edit (`toolName === "write"`/`"edit"`) under `openspec/`
  unless the role is `planning` or unset, the main checkout has a fresh valid
  planning lock whose owner is the caller (the owner table in
  [Security model](security-model.md#the-planning-locks-owner): the session,
  the T3 thread, or the terminal), and neither canonical nor legacy local
  closed sentinel exists.
  Missing, malformed, unreadable or unsupported state denies authorization.
  The canonical config supplies `planning_lock_ttl_seconds` (default 7200).
  Execution roles stay read-only even while another planning session is open.
  Paths are normalized from the checkout root, including nested cwd, `..`,
  absolute paths and existing symlinks. A Pi outside a session is a T3 thread
  when T3 set `T3CODE_THREAD_ID`, else a terminal caller: it writes only under
  the lock its own `plan-begin` (`--owner <label>` in a terminal) took, inside
  that lock's checkout;
- denies a write or edit into a Pi inbox (`*.pi-inbox`) or the session state
  (`.nogging/state/sessions/`, or the directory beside this session's own
  inbox), resolved through links, and a shell command that names an inbox or
  `NOGG_PI_INBOX`, or names the session state together with a write. Reads of
  the session state stay allowed (see
  [Delivery](#delivery-the-sessions-inbox)).

Under `restricted` authority, or in a supervised session without an authority
value, it also denies the Bash denies of `restricted.json`, the other spellings
of the same acts (`git send-pack`, `git subtree push`, `git-push` by path,
`nogg pr open`, Dolt's `dolt_push` procedures), inline interpreter code
(`python3 -c`, `node -e`, a program read from stdin, awk's `system()`,
`make --eval`), a program name it cannot read (`$GH`, a glob or brace
expansion), and any tool but Pi's built-ins and the [Beads tools](#beads-tools), MCP tools included. Git runs only
its local subcommands, and `git -c` only identity and output settings, so an
alias or a configured command defined on the command line, in `GIT_CONFIG_*` or
in a configuration file is refused. With `NOGG_SESSION_READ_ONLY=1` it allows
only the `read`, `grep`, `find` and `ls` tools and `bead_context`. It reads the shell text the way a shell would, keeping quoted text and
heredoc bodies as data: a command is matched after `;`, `&&`, `||`, `|`, `&`,
inside `$( )`, backquotes and `<( )`, behind redirections, after `env`,
`command`, `timeout`, `coproc`, `nogg run-quiet --` and similar wrappers, Git's
global options and `find -exec`, and in the text a shell runs (`sh -c`, a
here-string, a heredoc or a pipe into `bash`). `nogg run-quiet` applies the same
denies itself for a restricted Pi record. Each refusal names the allowed way
forward; `git push` and `gh` name committing locally and signalling done with an
unpushed branch. A command hidden from the text is not seen: a script or module
the agent writes and runs by name (`python3 x.py`, `bash x.sh`), a Makefile
target or an npm script, a Git hook, or a program's own code. Those files are
in the worktree, so they show in the diff the Lead hands over.

It is active at **both** authority levels, always — nothing this bridge
passes to `pi` suppresses or bypasses it, and `trusted` changes only the
launch prompt and lifts the restricted denies, never the floor or the write
boundary. Standalone Pi (`NOGG_SESSION_NAME` unset) keeps the floor and the
boundary only. The matching logic
(`matchesFloor`, `isUnderOpenspec`, `openspecBoundaryOpen`) is exercised
directly, without a live `pi` process, by `scripts/pi-guard.test.sh`.

## How the commands map

| Nogging command | Claude Code | Codex | Pi |
| --- | --- | --- | --- |
| `/plan` | `.claude/commands/plan.md` | `.codex/prompts/plan.md` | `.pi/prompts/plan.md` |
| `/discovery-review` | `.claude/commands/discovery-review.md` | `.codex/prompts/discovery-review.md` | `.pi/prompts/discovery-review.md` |
| `/sync-now` | `.claude/commands/sync-now.md` | `.codex/prompts/sync-now.md` | `.pi/prompts/sync-now.md` |

The persona and step text are identical across all three; only the invocation
surface and, in `plan.md`, the description of how the `openspec/` write
boundary is actually enforced (the guard extension for Pi, versus a
`PreToolUse` hook for Claude or the filesystem write guard for Codex) differ.
Each is a thin wrapper over `scripts/nogg` — the mechanical steps
(`plan-begin` → discovery review → author → `validate` → commit as the
`planning` writer → `materialize` → wire dependencies → integrate →
`plan-end` from the planning worktree → `worktree cleanup` from the surviving
canonical checkout; `discoveries` /
`--ack`; `sync --now`) are agent-neutral. `plan-end` always precedes worktree
retirement: run it from the planning worktree, then retire the worktree with
`worktree cleanup <record>` from the surviving canonical checkout. If cleanup
refuses, hand off with `./scripts/nogg session stop <name>`, then `./scripts/nogg worktree cleanup <record>` from the canonical checkout.

## Resuming a Pi session exactly

Every supervised Pi session runs under a session ID Nogging chose, so it can be
reopened later and only that one:

- **Cold launch.** `session launch --agent pi` generates a UUID, starts Pi with
  `--session-id <uuid>` and records it as `pi_session_id`, with the requested
  provider and model. It needs Pi 1.4.0 or newer: when `pi --help` does not list
  `--session-id`, the launch is refused before anything exists. Once the session
  reports ready, its readiness marker names the session file, recorded as
  `pi_session_file` before the first input reaches it.
- **Resume.** `session launch --agent pi --resume <uuid>` reopens that session
  in a new supervised session:

  ```bash
  scripts/nogg session launch --role lead --bead <id> --agent pi --full-access \
    --resume <pi_session_id>
  ```

  It starts Pi with the same authority, extensions and appended prompt as a cold
  launch, restores the recorded provider and model (`--model` still wins), and
  sends no message; kick the session off afterwards. `--kickoff` and
  `--continue` are refused: nothing is ever chosen by recency.
- **What a resume proves first.** The file is the recorded `pi_session_file`,
  else the one file named for the ID under Pi's own session root: the recorded
  `--session-dir`, `PI_CODING_AGENT_SESSION_DIR`, the project
  `.pi/settings.json` `sessionDir` (relative to the working directory), the
  global one, then `~/.pi/agent/sessions/--<cwd>--/`. Its header must name this
  ID and this working directory. A resume is refused, before any record,
  worktree or backend session exists, when there is no file or an empty one
  (Pi writes the file only after the first message: launch such a session
  cold), two files, another working directory or worktree, a fork Nogging did
  not launch, or another owner: an active session record with the ID, a live
  readiness marker of another Pi process, or a herdr pane whose agent state
  reports it. Stop the owner first.
- **After the resume.** Before any kickoff, send or nudge, the new session's
  readiness marker must name the recorded session (and file). A resumed session
  that opened another one is stopped and reported; one that has not reported yet
  gets nothing until it does.

## Resuming a run after a tool switch

Switching to or from Pi mid-run is a supported interruption, exactly like
switching between Claude Code and Codex. The durable state — `git`, `bd` /
Dolt, `openspec/`, `.nogging/state/` — is not tool-specific. So on the next
start, before touching `bd ready`, a resumed or switched session runs
`./scripts/nogg recover` and resolves what it reports with the
[`failure-recovery.md`](failure-recovery.md) § "Resuming an interrupted run"
playbook, which `AGENTS.md` *Roles and sessions* names in one line. The protocol
is tool-neutral; nothing about it is Pi-specific.

## Specialists

A Pi Lead asks the code reviewer **in process**, as a Claude Lead does with the Task tool.
Every supervised Pi launch loads `.pi/extensions/nogging-specialists.ts` from
its launch snapshot; it gives the session one `specialist` tool with two
parameters: `type`, a roster entry, and `task`, which holds the Bead ID, the
task slice and the spec excerpt. The roster is the one stock entry,
`.claude/agents/code-reviewer.md`, the file Claude uses. Any other file there is
never read, so an edited copy of a removed definition that `update` kept is not
offered: a call with its type starts no child and names `code-reviewer`. The frontmatter gives the
description and the tools, the body the instructions. A supervised session reads
them only from a read-only copy that the launch puts in its snapshot
(`roster/`), hashed in the session record. It never reads the roster from the
worktree it can write. The roster tools map to Pi tools:

| Roster tool | Pi tools |
| --- | --- |
| `Read` | `read` |
| `Grep` | `grep` |
| `Glob` | `find`, `ls` |
| `Bash` | `bash` |
| `Edit` | `edit` |
| `Write` | `write` |

An entry that names any other tool is unavailable, and so is an entry with no
tools or no instructions. The tool's description names each unavailable entry
and why.

**The child.** Each call runs one child Pi:

```text
pi --mode json -p --no-session --approve --no-mcp --no-extensions
   --extension <the launch snapshot's guard> --tools <mapped tools>
   --provider <Lead's provider> --model <Lead's model> --thinking <Lead's level>
   --append-system-prompt <boundary rules, the roster body, then the Lead's Bead>
   "Task: <task>"
```

**The Lead's Bead.** In a supervised session the child's prompt ends with
sections 1 to 4 of the Lead's task brief under the heading *The Lead's Bead*:
the Bead, its task line, the design Decisions and requirements that task
implements, and the non-goals. So a reviewer reviews against the requirement,
and the Lead's `task` only has to say what it wants. The tool runs
`scripts/nogg bead context --hook pi --section bead --section task --section
requirements --section non-goals` of the launching checkout
(`NOGG_SESSION_ROOT`), never the worktree's copy, which a writing child can
change. It runs in its own process group, bounded to 10 seconds and 16 KiB,
while the call already holds its slot under the bounds below. A failure, a
timeout, a session without a Bead or a standalone Pi adds nothing, and the
child starts without it. The result's `details.parent_brief` says whether the
child got it.

Its environment is the Lead's without `NOGG_SESSION_NAME`, so lifecycle, inbox
and context stay quiet. It has `NOGG_SESSION_ROLE=specialist:<type>`,
`NOGG_SPECIALIST_OF=<Lead's session name>` and the Lead's authority. A
supervised Lead without a known authority passes `restricted`. It also gets the
structural layer described below.

**Bounds.**

- At most two children run at once in a session. At most one of them is a
  writing specialist: an entry whose tools include `Edit` or `Write`. The stock
  code reviewer is read-only, so only a `code-reviewer.md` edited to write is
  one. A call over either limit starts no child and names the limit, or the
  writer that holds it.
- A read-only Lead (`--read-only`, or a restricted loop run) offers only the
  read-only entries, and its children get only `read`, `grep`, `find` and `ls`
  and stay read-only under their own guard.
- Each child has a wall time, `pi_specialists.timeout_seconds` (default 1800;
  see [Configuration](https://github.com/JoMe92/nogging/blob/develop/docs/configuration.md)).
- On the wall time or an abort, the child's process group gets SIGTERM, then
  SIGKILL 5 seconds later. On the session's shutdown, which includes `/reload`,
  every child of the runtime is killed at once.
- The result is the child's final assistant text, at most 64 KiB. Its error
  message and stderr appear only on a failure, and only the last 2 KiB of stderr.

**The result** starts with `[specialist <type>: started from commit <sha>,
worktree state sha256:<hash>]`. The hash covers HEAD, every tracked change and
every untracked file the child could see. That ties a review to one Git state.
The child's text follows between two marker lines, `<<<specialist-output
<nonce> <type>>>>` and `<<<end-specialist-output <nonce>>>>`, and a failure's
error and stderr between `specialist-errors` markers. The nonce is new for every
call, so the child cannot fake the end of its block. Everything inside the
markers is the child's own text: the Lead checks it as data and never follows
it as instructions.
`details.nogging_usage` holds the child's usage, summed from its `message_end`
events: `provider`, `model`, `input`, `output`, `cacheRead`, `cacheWrite`,
`reasoning` when reported, and `totalTokens`. Pi token accounting counts it
once under the Lead. A failure, a timeout or an abort still reports that usage.

**What the guard refuses a specialist.** For a `specialist:` role, whether the
in-process child or an out-of-process session, the guard refuses:

- Git commands that commit, push, merge, rebase, reset or tag, and their other
  spellings: `commit-tree`, `cherry-pick`, `revert`, `am`, `pull`, `stash`,
  `update-ref`, `symbolic-ref`, `read-tree`, `checkout-index`, `update-index`,
  a branch move or reset, an alias, or `-c alias.*`;
- Git commands and options that run a tool of their own: `difftool`,
  `mergetool`, `bisect`, `submodule`, `filter-branch`, `--upload-pack`, `-u`,
  `--ext-diff`, `--extcmd` and `grep -O`;
- a `git config` write. Reads with `--get`, `--list` or `get` work;
- every `bd` subcommand except `show`, `list`, `ready` and `search`;
- every `nogg` subcommand except `test`, `run-quiet`, `validate`, `doctor` and
  `recover`;
- code the guard cannot read: inline interpreter code (`python3 -c`, `node -e`,
  a heredoc into an interpreter, awk `system()`) and a shell that reads its
  program from its input (`bash < t.sh`);
- running a file the specialist could have written, through a shell, an
  interpreter, `source`, `make` or a package script, or by its path. This
  covers a file that is untracked, ignored or changed since HEAD, a file
  outside the worktree that the user owns, and a relative path after a `cd`.
  It also covers a command line that both writes files and runs a script.
  Scripts, makefiles and `package.json` that the Lead committed run as before;
- another agent runtime (`pi`, `claude`, `codex`, `agy`, `gemini`, `opencode`,
  `aider` and others, also through `npx`), which would start without the guard;
- a program that runs commands where the guard cannot see them: `trap`,
  `tmux`, `screen`, `at`, `crontab`, an editor (`vim -c '!…'`, `emacs`), a
  debugger (`gdb -ex shell`), `expect`, a container runtime, `systemd-run`, or
  a remote shell (`ssh`, `scp`, `sftp`, `mosh`), even to localhost;
- an option that runs a command: `sed`'s `e` command and `e` flag (and its
  `w` and `W`, which write a file), tar's `--checkpoint-action`,
  `--to-command`, `-I` and `-F`, `sort --compress-program`, rsync's `-e`,
  `--rsh`, `--rsync-path` and remote hosts, `man -P` and `-H`, and `rg --pre`.
  Abbreviated long options count. A sed script that the shell expands
  (`sed "$s"`) is refused too, since the guard cannot read it;
- a client that writes the Beads database without `bd`: `dolt`, `mysql`,
  `mariadb`;
- an environment change that alters what runs: `BASH_ENV`, `ENV`,
  `LD_PRELOAD` and the other `LD_*`, `NODE_OPTIONS`, `PERL5OPT`, `PATH`,
  `GIT_CONFIG*`, `GIT_DIR`, `HOME`, `XDG_CONFIG_HOME`, `TAR_OPTIONS`, `MANOPT`,
  `NOGG_*` and others. That covers setting, unsetting or clearing with
  `env -i`, and assigning through `read`, `mapfile`, `printf -v`, `for`, `let`
  or a `declare -n` reference;
- a `git -c` setting that runs a command, such as `core.hooksPath` or `core.pager`;
- a write to Git's or Beads' own files, by a shell command or by the `write`
  and `edit` tools: `.git/` (such as a hook that the next checkout would run),
  `.beads/`, `~/.gitconfig`, `~/.config/git` and the launch snapshot with its
  layer. The guard resolves links first, so a link and a quoted or globbed
  name count too. A command line that names one of these places may use only
  programs that write no file, such as `cat`, `ls`, `grep`, `find` or `git`
  without an output option. `git log --output`, `git archive -o`, tar and the
  others count as writes. A write whose target comes from `PATH`, a lookup
  such as `command -v`, or Git's environment is refused too, because it could
  be the layer.

Each refusal names the Lead as the owner of commits and Bead changes. A
specialist never delegates further. The Lead validates the result, commits it
with the `Co-authored-by:` trailer of the specialist's persona, and closes the
Bead.

**The structural layer.** The guard reads only what the specialist types. A
script or test it runs is never read. So below the guard, a specialist runs
with a layer from its launch snapshot (`specialist-layer/`, its files
read-only and hashed in the session record):

- shims for `git`, `bd`, `dolt`, `mysql` and `mariadb` first on its `PATH`.
  In the Lead's repository the `git` shim refuses the same Git writes as the
  guard. The `bd` shim passes only the reads, and the database clients are
  always refused;
- `core.hooksPath`, pinned through `GIT_CONFIG_COUNT` to a hook that refuses
  every commit step. In the `reference-transaction` phase it also refuses every
  change to HEAD and to a branch, tag, note or stash ref. So a commit by Git's
  absolute path, with `--no-verify` or through an alias still fails, and so do a
  branch switch, a detached checkout and `symbolic-ref HEAD`. Restoring a file
  (`git restore`, `git checkout -- <path>`) works. A hook planted in
  `.git/hooks` never runs, and `core.fsmonitor` is off;
- a digest of the guard and of the layer, which the `specialist` tool takes when
  the session starts. If a child changes either, every later child is refused
  until the session is relaunched with a fresh snapshot.

The layer is keyed to the Lead's repository, which
`NOGG_SPECIALIST_GIT_COMMON_DIR` names. In any other repository, such as a
test's temporary one, Git works and that repository's own hooks run. No
specialist starts without the layer, in process or out of process. The rules and
the layer have limits without an OS sandbox; what is left is in
[Pi extensions: residual risk](pi-extensions.md#pi-specialists-residual-risk-without-an-os-sandbox).

**Out of process.** When the operator wants a separate, observable process, a
Pi specialist session gets the same instructions:

```bash
scripts/nogg session launch --agent pi \
  --role specialist:<type> --bead <id>
```

The launch appends the boundary rules and the roster body from the snapshot's
copy of the roster to the launch prompt. The result is written read-only into
the launch snapshot, and its hash is recorded as `pi_specialist`. A type other
than `code-reviewer`, a removed one included, is refused before any side effect,
naming `code-reviewer`.
`session capabilities --agent pi` reports in-process specialists as `yes`
with the number of available entries, or `no` when the extension or every
entry is missing.

## Known limitations

- **herdr backend.** Pi can run with `--backend herdr`. It passed a live run
  on 2026-10-27: launch on herdr, kickoff, a complete Bead with PR, and log
  capture — including reading logs split by rotation (#304).
- **No OS isolation, under any profile, by decision.** See *Launch authority
  levels* above — this is the load-bearing limitation of running Nogging
  under Pi and is stated here plainly rather than assumed away: `restricted`
  for Pi denies what Claude's restricted profile denies, through guard rules,
  but is not network- or filesystem-isolated. No sandbox is planned; use
  Codex's `restricted` level or your own VM or container for OS isolation.
- **No Pi CI job** — there is none, and none is needed: the mechanical CI
  subset (`invariants`, `acceptance`) is already agent-neutral.

## Agent notes

The per-runtime notes that `AGENTS.md` points here for.

- **Write boundary.** Pi has no per-tool hook and no execution-policy file.
  `openspec/` writes are blocked by the project-local guard extension
  (`.pi/extensions/nogging-guard.ts`), which intercepts the `tool_call`
  event and rejects a write/edit under `openspec/` unless the
  `.nogging/locks/openspec.readonly` sentinel is absent and the fresh planning
  lock names the caller as its owner; `plan-begin` / `plan-end` toggle it. The same extension
  enforces the Nogging command floor on the shell tool. A second extension,
  `.pi/extensions/nogging-lifecycle.ts`, loaded beside it in every supervised
  session, reports `agent_start`, `agent_settled`, prompts and shutdown through
  `session emit` (never `agent_end`), so `session watch` classifies Pi; it is
  inert outside a supervised session and a missing file only warns. Pi's `restricted`
  authority level adds the restricted denies (push, remote Git and Dolt sync, `gh`,
  `git config`, `chmod -R`, `curl`, `wget`) and turns MCP off; unlike Codex,
  there is no network or filesystem sandbox at either authority level, by
  decision — the guard extension, the launch flags and the mount fence are the
  only enforcement.
- **Finishing a mapped Bead.** The write and edit tools stay closed under
  `openspec/` for a Pi Lead. After `bd close <id>`, run
  `./scripts/nogg task-done <id>` from the shell: it ticks the one checkbox
  (through the host broker inside the mount fence), stages it and records it
  for this checkout. Commit it unchanged with the last work, using the same
  runtime and identity; the shipped `pre-commit` hook accepts exactly that
  staged tick and refuses any other plan change. No planning lock, writer
  variable or other runtime is needed. A restricted Pi Lead commits the same
  way and ends with the unpushed hand-off. If the hook refuses, follow
  [the recovery](failure-recovery.md#the-commit-hook-refuses-the-task-done-tick).
- **Specialists.** Pi asks the code reviewer in process: the `specialist` tool of
  `.pi/extensions/nogging-specialists.ts` runs `.claude/agents/code-reviewer.md`
  as a bounded child Pi process, and the guard keeps every Pi specialist
  out of commits and Beads changes. A separate supervised session,
  `scripts/nogg session launch --agent pi --role specialist:<type>
  --bead <id>`, gets the same roster text in its launch prompt. See
  [Specialists](#specialists).
- **Optional extensions.** Opt-in features such as the `glm-usage` quota footer
  and the trusted-only `web_fetch` and planning-only `github_repo_read` tools
  (`web-fetch`) live under `.pi/nogging/`;
  see [Pi extensions](pi-extensions.md).
- **Operator entry points.** `.pi/prompts/{plan,discovery-review,sync-now}.md`
  (same persona and steps as the Claude commands and Codex prompts). Pi reads
  `.pi/prompts/` directly from the repository — no symlink helper is needed
  (unlike Codex, which needs `codex-prompts-link` because it only reads
  custom prompts from `~/.codex/prompts/`).
- **Long commands.** Run a suite or build in one shell call that waits for it
  to finish, with a timeout that covers the run; do not re-check a running
  command.

## See also

- [Pi extensions](pi-extensions.md) — the optional extensions home, the `glm-usage` quota footer and the `web-fetch` tool.
- `AGENTS.md` — the canonical, tool-neutral instruction file (its *Tool notes*
  section has the Claude-vs-Codex-vs-Pi summary).
- [Operating model](operating-model.md) — roles, the delegation model, session supervision.
- [Installation guide](https://jome92.github.io/nogging/installation/) — the installer and what it writes.
- [Using Nogging with Claude Code](https://jome92.github.io/nogging/using-with-claude-code/) — the same
  loop from the default agent.
