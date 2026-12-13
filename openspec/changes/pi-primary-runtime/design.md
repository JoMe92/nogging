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

**Product Owner decisions** (2026-12-11 and 2026-12-13). The 2026-12-11 decisions answer this
design's open questions and those of `pi-harness-parity`; the later orchestration decision takes
precedence over earlier text:

1. No OS sandbox for Pi: bubblewrap and micro-VM are dropped (OQ1). Decision 3 drops the
   isolation switch and states the consequence.
2. Pi shall be able to use every provider's models, Anthropic Claude and OpenAI Codex/GPT
   included. `pi-harness-parity` Decision 19 plans it (TASK-PIH-011); the comparison here runs
   Pi on the same model as Claude or Codex where the credential is registered (OQ6).
3. Pi as an Orchestration Agent is deferred until the Nogging Console supports the Product
   Owner's fully remote work. Tasks PPR-004 to PPR-008 move to `pi-orchestrator`.
4. Lead and specialist go Pi-first; planning moves after the comparison report (OQ3).

## Goals / Non-Goals

**Goals:**

- One versioned answer per agent and authority that the CLI, the orchestrator and the Console
  read alike, which never claims isolation where none exists.
- Pi can be made the preferred runtime per role with one documented, reversible step, without a
  forced provider and without touching an install that has no Pi.
- Measured, comparable numbers for Pi, Codex and Claude on the delivery host before the Product
  Owner moves more roles to Pi, planning included.

**Non-Goals:**

- An OS sandbox for Pi or any runtime: decided no (OQ1).
- A remote-control service for Pi such as Happier; the Console is its phone channel.
- Console messaging for a Claude or Codex orchestrator; they keep their native remote control.
- Moving planning to Pi in this change (OQ3).
- Pi as an Orchestration Agent in this change; see the Product Owner's 2026-12-13 deferral and
  `pi-orchestrator`.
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

### Decision 7: Pi orchestrator work is deferred

The Product Owner's decision of 2026-12-13 keeps the Orchestration Agent on Claude Code until
the Nogging Console works well enough for the Product Owner to work fully remote through it.
TASK-PPR-004 through TASK-PPR-008 and their existing requirements move to the separate
`pi-orchestrator` change. This change has no implementation or acceptance dependency on those
tasks. The deferred change retains the trust, command-floor, Console message, exact-resume and
identity requirements; they are not discarded.

## Open Questions

The Product Owner answered OQ1, OQ3 and OQ6 on 2026-12-11. OQ2 was deferred on
2026-12-13. OQ4 and OQ5 stand on their recommendations.

- **OQ1: An OS sandbox for Pi.** *Decided no* (Product Owner, 2026-12-11): no bubblewrap,
  container or micro-VM, and no later change plans one. `isolation` reads `no` for Pi, and
  Decision 3 drops the isolation switch and documents the consequence.
- **OQ2: Pi as the Orchestration Agent.** *Deferred by the Product Owner on 2026-12-13.* Claude
  Code remains the Orchestration Agent runtime until the Nogging Console supports the Product
  Owner's fully remote work. The tasks move to `pi-orchestrator` and are deferred there.
- **OQ3: Which roles go Pi-first in this repository.** *Decided: the recommendation stands.* The
  preset covers Lead and specialist; planning moves only after the comparison report, through a
  later planning revision that reads it. The comparison therefore includes a planning session
  per runtime (Decision 5).
- **OQ4: Further integration paths.** Pi's RPC mode, the Codex App Server and the Claude Agent SDK
  offer structured events. *Recommendation:* none now; evaluate one when a concrete need appears,
  and never attach a second reader to a pane session.
- **OQ5: New tools.** The Product Owner has named Pi web search and public-repository analysis as a
  separate planning scope in `pi-planner-research`. A browser or UI check, LSP and remote control
  remain out of scope; `web_fetch` is not search.
- **OQ6: Same-model comparison.** *Decided with the provider decision.* Pi reaches Anthropic and
  OpenAI models through its own providers once the Product Owner registers their credentials
  (`pi-harness-parity` Decision 19). The comparison runs Pi on the same model where a credential
  is registered by then, and records the model difference where not.

## Risks / Trade-offs

- **The contract can drift from reality.** It is derived from what launch resolves, and `none`
  is said where nothing enforces an answer.
- **No switch refuses a launch without isolation.** An operator who expected one has to route to
  Codex or isolate the host; the docs say so plainly (Decision 3).
- **A small comparison is noisy.** Three tasks per runtime show gross differences, not fine
  ones; the report says so.

## Migration Plan

No data migration. The capability JSON is a superset of version 1. Rollback: revert the task's
commits; a written preset file stays until `route preset remove` or a hand edit. Pi orchestrator
work is specified and deferred separately in `pi-orchestrator`.
