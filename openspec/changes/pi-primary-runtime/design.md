## Context

The Product Owner (Jonas) asked on 2026-12-11 for Pi to carry Nogging's primary coding agent,
with Claude Code and Codex CLI still selectable without Pi. The research hand-off of that day
(`pi-agent-2026-12-11.md`, a local working paper, not a specification) was planned in the
planning session `pi-agent-integration` as three changes:

- `pi-harness-parity` (revised): the controls Pi lacks.
- `agent-work-context`: the brief, Beads tools, check evidence and hand-off for every runtime.
- this change: the capability contract (research cut 1), the supported way to prefer Pi, and the
  comparison that tells the Product Owner whether Pi is ready (cut 7).

Facts on `develop` at the planning merge:

- `session capabilities` (session-wake design Decision 11, specified in `session-observability`)
  derives six answers per agent from what launch resolves: Claude from its permission profile,
  Codex from its sandbox spec, Pi from the guard's presence; Antigravity answers `unknown`. The
  orchestrator reads it before a kickoff. Its JSON has no version.
- `configurable-agent-routing` is implemented (TASK-RTG-001 to 006 closed): an ordered per-role
  routing file, host-local or tracked, walked by `session launch` without `--agent`; a missing CLI
  is skipped with a recorded reason. TASK-RTG-007 (this repository's own host-local preference)
  and TASK-RTG-008 (live acceptance) are open.
- No runtime under Nogging has an OS sandbox except Codex's per-command sandbox. Pi's own
  `security.md` says isolation must come from a container, VM or sandbox around the process.
- `nogg init` and `update` ship `.pi/` files whether or not Pi is installed; `doctor` treats a
  missing `pi` as a NOTE.

**Product Owner decisions of 2026-12-11** (planning session `pi-po-decisions`, before any task of
this change was claimed). They answer this design's open questions and those of
`pi-harness-parity`, and take precedence over earlier text where they differ:

1. No OS sandbox for Pi: bubblewrap and micro-VM are dropped (OQ1). Decision 3 drops the
   isolation switch and states the consequence.
2. Pi shall be able to use every provider's models, Anthropic Claude and OpenAI Codex/GPT
   included. `pi-harness-parity` Decision 19 plans it (TASK-PIH-011); the comparison here runs
   Pi on the same model as Claude or Codex where the credential is registered (OQ6).
3. Pi shall become available as the Orchestration Agent (OQ2): Decisions 7 to 12, sequenced
   after `dual-runtime-orchestrator`.
4. Lead and specialist go Pi-first; planning moves after the comparison report (OQ3).

## Goals / Non-Goals

**Goals:**

- One versioned answer per agent and authority that the CLI, the orchestrator and the Console
  read alike, which never claims isolation where none exists.
- Pi can be made the preferred runtime per role with one documented, reversible step, without a
  forced provider and without touching an install that has no Pi.
- Measured, comparable numbers for Pi, Codex and Claude on the delivery host before the Product
  Owner moves more roles to Pi, planning included.
- Pi as a third Orchestration Agent runtime, with the same singleton, explicit trust, exact
  resume and a phone channel through the Console, and none of Claude's exceptions.

**Non-Goals:**

- An OS sandbox for Pi or any runtime: decided no (OQ1).
- A remote-control service for Pi such as Happier; the Console is its phone channel.
- Console messaging for a Claude or Codex orchestrator; they keep their native remote control.
- Moving planning to Pi in this change (OQ3).
- Pi's RPC mode, the Codex App Server or the Claude Agent SDK as integration paths (OQ4).
- New tools such as web search, a browser check, LSP or remote control (OQ5).
- A change to the shipped default agent (`session_agent` stays `claude`).
- Any feature in dispatch, loops, session wake or Antigravity. Antigravity's answers stay
  `unknown`, as derived today.

## Decisions

### Decision 1: Test discipline

As `pi-harness-parity` Decision 1: offline suites, stub runtimes recording argv and environment,
temporary `HOME` and repositories, no shared Dolt server, model or network. The live comparison is
TASK-PPR-003.

### Decision 2: Capability contract version 2

`session capabilities --json` keeps every existing key and adds:

- `schema_version: 2`;
- per answer, `enforced_by`: one of `profile` (a runtime permission file), `sandbox` (an OS
  boundary the runtime applies), `guard` (a same-user extension or hook), `launch` (a flag the
  launcher passes), or `none`;
- a capability `isolation`: `yes` only where an OS boundary limits the agent process (Codex with a
  workspace sandbox), `no` with the reason elsewhere;
- `effective_authority`: profile label, read-only, command floor on or lifted, `openspec/` fence
  on or off.

The text output keeps its rows and adds the isolation row. The derivation stays where launch
resolves it; nothing is hand-kept. The orchestrator's existing reading is unchanged.

`nogg api capabilities` returns the version-2 answer for every agent and the configured default
profile, with schema and example, and the Console's Agents page shows one line per agent: the
answers that differ from `yes`, the isolation answer in words, and the enforcing control.

### Decision 3: Isolation is reported, never enforced

Revised by the Product Owner's decision of 2026-12-11 that Pi gets no OS sandbox
(`pi-harness-parity` Decision 20).

- The planned `session_isolation_required` key is dropped. No requirement still needs it: it
  existed to refuse Pi honestly until a sandbox arrived, and none will. Kept, it would refuse Pi
  and Claude on every launch and leave only Codex, which no stated need asks for.
- The capability contract keeps the `isolation` answer, so isolation is never claimed where none
  exists, and the Console still says where it is missing.
- **Consequence, documented** in `docs/agent-capabilities.md`, `docs/security-model.md` and
  `docs/pi-primary.md`: Pi and Claude sessions run without OS isolation under every profile, and
  Nogging has no setting that refuses a launch for that. Their limits are the guard or the
  permission profile, the command floor, the `openspec/` fence, the mount fence and visibility.
  An operator who needs OS isolation routes the role to Codex's restricted level, or runs the
  host inside a VM or container of their own.

### Decision 4: The Pi-first preset

`nogg route preset pi-first [--write]` builds a routing file from `templates/agent-routing.pi-first.json`:

- roles `lead` and `specialist`: Pi on the configured default backend, then Codex, then Claude,
  each with the tiers of the model-selection table and no provider fixed beyond what the table
  and `tier_overrides` say; Pi's provider comes from its rows and provider order
  (`pi-harness-parity` Decision 19), never from the preset;
- role `planning`: unchanged until a planning revision has read the comparison report (OQ3,
  decided);
- no orchestrator entry: the orchestrator is not routed.

Without `--write` it prints the file and a preview per role and tier. Revision of 2026-12-12
(discovery on SPEC-flzq): a real routing decision needs a launch context, because `nogg route`
refuses an execution role without a Bead and its admission checks the Bead's authority, the
backend, the model and provider, and usage. The preview is therefore one of two kinds:

- **Conditional, the default.** Each row is labelled conditional and shows the entry order the
  preset would try, the model and provider that the table and `tier_overrides` resolve for the
  tier, and an entry whose CLI is missing as a known skip. It names the checks a real launch still
  runs (authority, backend, model and provider readiness, usage admission) and claims no runtime
  as chosen.
- **Exact, with `--bead <id>`.** For that Bead, each row is the same read-only decision `nogg
  route --role <role> --bead <id> --tier <tier>` makes, evaluated over the preset's entries instead
  of the installed routing file: it reserves nothing and changes nothing, and a refused row shows
  the refusal and its reasons. `--tier` narrows the rows to one tier.

`--bead` changes only what is printed, never the file `--write` writes. The preview adds no
dispatch behaviour and nothing in dispatch, loops or session wake changes.

With `--write` it writes the host-local routing path only when no routing file exists there, and
validates it with `route check`; an existing file is refused with a diff. The written file carries
a `"preset": "pi-first"` marker; `nogg route preset remove` deletes only a file that still matches
the preset exactly, so the way back is one command or a hand edit.

When Pi is not installed, routing skips it with the recorded missing-CLI reason and launches the
next entry, as `configurable-agent-routing` specifies. `init` and `update` write no routing file and
no file under `~/.pi`, `~/.codex` or `~/.claude`.

### Decision 5: The comparison is measured, not judged

`scripts/runtime-compare` reads only Nogging's own outputs and the host:

- session records (runtime, model, tier, start and end, resumes);
- the Pi delivery ledger and the Claude and Codex delivery outcomes (lost or duplicate
  deliveries, `unverified` counts);
- `nogg bead checks` (missing or stale evidence at hand-off);
- the token store (tokens per session including specialist children and cache);
- operator interventions: `session send`, `nudge` and `attach` without `--read-only` recorded in
  the session log;
- peak CPU and resident memory of the session's process tree, sampled from `/proc` every 5 s.

It prints one table per run and a JSON line per session. It never reads a transcript.

The live run uses three fixed small tasks at fixed base commits in a disposable scratch consumer,
each on Pi, Codex and Claude, plus the negative cases of TASK-PPR-003. Pi runs on the same model
as the other runtime where the Product Owner has registered that provider in Pi by then (the
`anthropic` row beside Claude, the `openai-codex` row beside Codex); otherwise the model
difference is recorded. Each runtime also runs one small planning session (`plan-begin` to
`plan-end` on a throwaway change in the scratch consumer), because the report is what a later
planning revision reads before planning moves to Pi. The report states numbers and observations;
equivalence of the runtimes is not claimed.

### Decision 6: File ownership

| File | Edited by |
| --- | --- |
| capability derivation and `session launch` in `scripts/nogg` | 001, after TASK-PIH-001 and TASK-PIH-007 |
| `nogg route` and `scripts/lib/agent_routing.py` | 002, after TASK-PIH-004 |
| the Console's Agents page and its reader | 001 |
| `scripts/runtime-compare` | 003 |
| Pi orchestrator selection, supervisor and adoption in `scripts/nogg`, `orchestrator.pi.toml`, the guard's orchestrator rule, `.pi/prompts/orchestrate.md` | 004, then 005 and 007 |
| the Pi orchestrator's trust preflight and configuration check | 005 |
| the Console conversation view, the `orchestrator.message` action and its `nogg api` reader | 006 |
| the Pi orchestrator checkpoint and resume path | 007 |

### Decision 7: Pi as the Orchestration Agent, after `dual-runtime-orchestrator`

Product Owner decision 3 of 2026-12-11. Pi becomes the third orchestrator runtime beside Claude
and Codex.

- **What it reuses.** From `dual-runtime-orchestrator`: the canonical selection and checkpoint
  state, `orchestrator start`, the generalized supervisor, adoption, stop and restart, and the
  per-runtime authority labels. From `pi-harness-parity`: the extension snapshot (its Decision
  13), exact resume (TASK-PIH-003), acknowledged delivery (TASK-PIH-006) and the provider
  selection (TASK-PIH-011).
- **Sequencing.** TASK-PPR-004 depends on TASK-DRO-007, so the dual-runtime implementation is
  integrated and its suites are green before Pi touches the same code. The Pi live acceptance,
  TASK-PPR-008, also depends on TASK-DRO-008: the two live runs never share the host at once, and
  the Pi run reuses its trusted-fixture preparation. The Pi implementation does not wait for the
  Happier live matrix, because Pi uses nothing of Happier. Neither edge waits on exact Happier
  resume either: the Product Owner decision of 2026-12-12 moved it out of TASK-DRO-001 into the
  later TASK-DRO-009, which follows TASK-DRO-008 and on which no Pi task depends. TASK-PPR-008 and
  the live run of TASK-DRO-009 do not use the host at the same time.
- **Unchanged.** The same orchestrate-only persona, explicit takeover and human sign-off. Claude
  keeps Remote Control and its floor-lifted exception, Codex keeps HOST-ACCESS with execpolicy.
  Pi receives none of Claude's exceptions.
- **Feature freeze.** Wake digests, keep-warm messages and loop sends reach a Pi orchestrator
  through the existing `session send` path, which for Pi is the acknowledged inbox of
  TASK-PIH-006. Nothing in dispatch, loops or session wake changes. If reaching the Pi
  orchestrator needs a change there, the Lead records a blocking discovery and the task waits
  until the Product Owner lifts the freeze.

### Decision 8: One Pi orchestrator, selected explicitly, with the command floor kept

- **Selection.** `orchestrator start --agent pi` selects Pi with native control; `--control
  happier` with Pi is refused before any change. The selection and the `(pi, native)` checkpoint
  live in the canonical selection state of `dual-runtime-orchestrator`. Starting the same healthy
  selection is idempotent; another selection while an orchestrator may be live is refused;
  switching is stop, verify that no owned process is left, then start.
- **Singleton.** The same canonical lock, systemd unit and fixed tmux session name as Claude and
  Codex; Pi runs on tmux only. A live session is adopted only when its record names the role
  `orchestrator`, the agent `pi`, the main checkout, the recorded Pi session ID and the process
  identity (PID and start time), and its readiness marker names the same Pi session ID. A
  recordless or mismatched singleton is reported as unknown and neither adopted nor killed.
- **Authority.** A new `.nogging/launch-profiles/orchestrator.pi.toml`: trusted authority (no
  restricted denies), the guard with the command floor kept (`floor_lifted: false`), no MCP, and
  the snapshot of Nogging's guard, lifecycle and context extensions. The orchestrator delegates
  by launching sessions, so it loads no specialists extension. The guard treats the
  `orchestrator` role like planning for `openspec/`: writable only while this session holds the
  fresh canonical planning lock and the read-only sentinel is absent, so `takeover plan` works
  through `plan-begin` and nothing else writes `openspec/`. `session list`, `orchestrator status`
  and `doctor` label it `HOST-ACCESS (command floor retained)`, never `FULL-ACCESS`. A Lead,
  planning or specialist session that selects this profile gets its own role's authority.
- **Model.** The `complex` Pi selection of `pi-harness-parity` Decision 19 (rows and provider
  order), recorded with its provider and source. An explicit `--model` or `--effort` on
  `orchestrator start` is accepted on Product Owner instruction and recorded.
- **Persona and entry point.** The shared orchestrator launch prompt reaches Pi through
  `--append-system-prompt`. A new `.pi/prompts/orchestrate.md` mirrors `/orchestrate`.
- **Takeover.** `takeover plan` runs the full planning sequence with the `Nogging-Writer:
  planning` trailer; `takeover code` claims one named Bead. Both stay under the guard and the
  floor; a floor denial is reported to the operator and never retried another way.

### Decision 9: The Pi orchestrator starts only on trust the operator gave

- **Recorded trust.** Start, cold `run`, full restart and cold service recovery check that Pi's
  trust store records the main checkout as trusted, read without change (the helper wired by
  TASK-PIH-009). Missing or unreadable trust refuses before any lock, selection change or spawn,
  naming the operator step: open `pi` once in the main checkout and run `/trust`. The Pi
  orchestrator never passes `--approve` and never answers a dialog.
- **Preflight** before spawn: `pi` 1.4.0 or newer, the Node that runs it 22.19.0 or newer, the
  `complex` selection resolved with a ready provider, and the extension snapshot written and
  hashed.
- **No configuration change.** The hashes of Pi's personal `settings.json`, its trust store and
  the project's `.pi/settings.json` are taken before start and checked again once the session
  reports ready. A difference stops only the owned runtime, records the difference and keeps the
  orchestrator from being reported healthy; the files are never restored over concurrent edits.
  Pi's `auth.json` is outside this check, because Pi refreshes OAuth credentials there by design.
- **Environment.** The child environment is the supervised Pi launch environment of TASK-PIH-001
  for the orchestrator role, without the calling session's own session identity, so a start from
  inside another session passes on neither its identity nor pending input.

### Decision 10: The Pi orchestrator's phone channel is the Console

Pi has no Remote Control and no Happier integration. The Console is already reachable from a
phone behind its one-time login (`nogg console login`, and the orchestrator's login link from
`nogging-console`). It becomes the Pi orchestrator's phone channel:

- **Read.** For a Pi orchestrator the session page shows a conversation view: the last 20 user and
  assistant text messages from its recorded Pi session file, each cut at 4 KiB, control
  characters removed. A tool call shows as one line naming the tool, never its input or output. A
  new `nogg api` reader serves it from the record's session file only, with schema and example.
- **Write.** A new named action, `orchestrator.message`, sends one message of at most 4,000
  characters to the Pi orchestrator through the Console's action frame: confirm first, the CSRF
  token, its own `Origin`, an idempotency key, one in flight. It runs `nogg session send` to the
  canonical orchestrator session only, so delivery is the acknowledged inbox, and reports
  `delivered (started)`, `delivered (queued)` or `unverified`, never retrying. It is refused when
  the orchestrator is not Pi, not running or not ready, and for a caller inside the
  orchestrator's own process tree, as the ticket actions are.
- **Audit.** The audit record names the action, the time, the outcome, and the message's length
  and SHA-256. The message text is never written to the audit, the Console log or the session
  events.
- **Scope.** Claude and Codex orchestrators keep their native remote control; the action exists
  only for Pi. It is the one Console route that sends text to a session; every other session page
  keeps no input control.

### Decision 11: The Pi orchestrator resumes exactly its own conversation

- **Checkpoint.** The `(pi, native)` checkpoint stores the Pi session ID, the session file and
  whether the conversation is established (an acknowledged message or a written session file).
- **Recovery.** A full restart, service recovery and a host reboot resume with the recorded ID
  under TASK-PIH-003's identity checks: the file's header carries the ID and the main checkout, no
  fork, no concurrent owner. `--continue` is never used.
- **Not yet established.** Pi writes the session file only after the first message. A recorded
  launch that never received one cold-starts again with the same ID; nothing is lost.
- **Lost or foreign.** An established conversation whose file is missing, empty, forked or owned
  elsewhere fails with a recovery instruction and keeps the checkpoint; no new conversation is
  started silently.
- **Adoption and switching.** `restart --supervisor-only` adopts the verified live Pi session and
  starts no second agent. Switching to Claude or Codex and back resumes each runtime's own
  conversation; nothing is translated between them.
- **Compaction.** Pi's own compaction keeps the conversation in the same file; the checkpoint does
  not change.

### Decision 12: Pi orchestrator acceptance

TASK-PPR-008 runs once on the delivery host after TASK-DRO-008, in a disposable packed scratch
consumer with a private tmux socket, after the operator has trusted the scratch main checkout in
Pi. It never uses the fleet socket, this repository's canonical planning lock, the live
Orchestration Agent or the shared Dolt server's lifecycle. It writes
`docs/acceptance/<date>-pi-orchestrator.md` with an empty `Signed-off-by:` line.

## Open Questions

The Product Owner answered OQ1, OQ2, OQ3 and OQ6 on 2026-12-11. OQ4 and OQ5 stand on their
recommendations.

- **OQ1: An OS sandbox for Pi.** *Decided no* (Product Owner, 2026-12-11): no bubblewrap,
  container or micro-VM, and no later change plans one. `isolation` reads `no` for Pi, and
  Decision 3 drops the isolation switch and documents the consequence.
- **OQ2: Pi as the Orchestration Agent.** *Decided: a goal.* Planned here as Decisions 7 to 12
  and TASK-PPR-004 to 008, sequenced after `dual-runtime-orchestrator` by explicit edges, with
  the Console as the phone channel and none of Claude's exceptions.
- **OQ3: Which roles go Pi-first in this repository.** *Decided: the recommendation stands.* The
  preset covers Lead and specialist; planning moves only after the comparison report, through a
  later planning revision that reads it. The comparison therefore includes a planning session
  per runtime (Decision 5).
- **OQ4: Further integration paths.** Pi's RPC mode, the Codex App Server and the Claude Agent SDK
  offer structured events. *Recommendation:* none now; evaluate one when a concrete need appears,
  and never attach a second reader to a pane session.
- **OQ5: New tools.** Web search, a browser or UI check, LSP and remote control. *Recommendation:*
  add each only after a named need and a package review; `web_fetch` is not search.
- **OQ6: Same-model comparison.** *Decided with the provider decision.* Pi reaches Anthropic and
  OpenAI models through its own providers once the Product Owner registers their credentials
  (`pi-harness-parity` Decision 19). The comparison runs Pi on the same model where a credential
  is registered by then, and records the model difference where not.

## Risks / Trade-offs

- **The contract can drift from reality.** It is derived from what launch resolves, and `none`
  is said where nothing enforces an answer.
- **No switch refuses a launch without isolation.** An operator who expected one has to route to
  Codex or isolate the host; the docs say so plainly (Decision 3).
- **A Pi orchestrator is a standing injection target too.** It keeps the command floor and the
  guard, needs operator-given trust, and is visible like every orchestrator; its HOST-ACCESS label
  never claims more.
- **The Console gains a route that sends text.** It is limited to one confirmed, audited action to
  the Pi orchestrator, behind the Console login, CSRF and origin checks, and never stores the text
  (Decision 10). Its task carries `[security]` and gets a review pass.
- **The frozen areas may not reach a Pi orchestrator.** If wake digests or loop sends need a
  change to reach Pi, that is a blocking discovery until the freeze lifts (Decision 7).
- **A small comparison is noisy.** Three tasks per runtime show gross differences, not fine
  ones; the report says so.

## Migration Plan

No data migration. The capability JSON is a superset of version 1. Rollback: revert the task's
commits; a written preset file stays until `route preset remove` or a hand edit. A Pi orchestrator
is switched back with `orchestrator stop`, then `orchestrator start --agent claude` (or `codex`),
which resumes that runtime's own checkpoint; the Pi checkpoint stays for a later switch back.
