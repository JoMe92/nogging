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

## Goals / Non-Goals

**Goals:**

- One versioned answer per agent and authority that the CLI, the orchestrator and the Console
  read alike, which never claims isolation where none exists.
- Pi can be made the preferred runtime per role with one documented, reversible step, without a
  forced provider and without touching an install that has no Pi.
- Measured, comparable numbers for Pi, Codex and Claude on the delivery host before the Product
  Owner moves more roles to Pi.

**Non-Goals:**

- An OS sandbox for Pi or any runtime (OQ1).
- A Pi Orchestration Agent or a phone channel for it (OQ2).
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

### Decision 3: Isolation can be required

`session_isolation_required` in `.nogging/config.json` (default `false`). When `true`, `session
launch` refuses before side effects for an agent and profile whose `isolation` answer is not
`yes`, naming the agent, the profile and the reason; the orchestrator role is exempt and says so,
because its floor is lifted by design. `doctor` prints the key and, when set, which configured
agents would be refused. The research's whole-process sandbox for Pi is OQ1; until it exists, a
Pi launch under this key is refused, which is the honest result.

### Decision 4: The Pi-first preset

`nogg route preset pi-first [--write]` builds a routing file from `templates/agent-routing.pi-first.json`:

- roles `lead` and `specialist`: Pi on the configured default backend, then Codex, then Claude,
  each with the tiers of the model-selection table and no provider fixed beyond what the table
  and `tier_overrides` say;
- role `planning`: unchanged (OQ3);
- no orchestrator entry: the orchestrator is not routed.

Without `--write` it prints the file and what `nogg route` would decide for each role and tier.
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
each on Pi, Codex and Claude, with the same model where a provider allows it and the model
difference recorded where not, plus the negative cases of TASK-PPR-003. The report states numbers
and observations; equivalence of the runtimes is not claimed.

### Decision 6: File ownership

| File | Edited by |
| --- | --- |
| capability derivation and `session launch` in `scripts/nogg` | 001, after TASK-PIH-001 and TASK-PIH-007 |
| `nogg route` and `scripts/lib/agent_routing.py` | 002, after TASK-PIH-004 |
| the Console's Agents page and its reader | 001 |
| `scripts/runtime-compare` | 003 |

## Open Questions

These need the Product Owner. Planning proceeds on each recommendation.

- **OQ1: An OS sandbox for Pi.** The research asks to isolate the whole process tree with minimal
  access for the model provider, local Beads and Dolt and the evidence store, on Linux x86_64 and
  aarch64, without passing host credentials wholesale. Bubblewrap is not installed on the
  delivery host and needs `sudo`; a container or micro-VM is the alternative.
  *Recommendation:* decide the mechanism first; a separate change then plans it. Until then
  `isolation` reads `no` for Pi and `session_isolation_required` refuses Pi.
- **OQ2: Pi as the Orchestration Agent.** `dual-runtime-orchestrator` (Claude and Codex, not yet
  executed) introduces the runtime seam. *Recommendation:* no Pi orchestrator until that change
  lands; then a follow-up decides singleton, trust, remote access and exact resume for Pi, with
  the Console as the phone channel, and transfers none of Claude's exceptions.
- **OQ3: Which roles go Pi-first in this repository.** Today Leads go to Pi first and planning
  stays on Claude (the Product Owner's standing preference). *Recommendation:* the preset covers
  Lead and specialist; move planning only after the comparison report.
- **OQ4: Further integration paths.** Pi's RPC mode, the Codex App Server and the Claude Agent SDK
  offer structured events. *Recommendation:* none now; evaluate one when a concrete need appears,
  and never attach a second reader to a pane session.
- **OQ5: New tools.** Web search, a browser or UI check, LSP and remote control. *Recommendation:*
  add each only after a named need and a package review; `web_fetch` is not search.
- **OQ6: Same-model comparison.** Pi can reach Anthropic and OpenAI models only with keys in its
  own auth store. *Recommendation:* run with what the host has and record model differences,
  unless the Product Owner provides keys.

## Risks / Trade-offs

- **The contract can drift from reality.** It is derived from what launch resolves, and `none`
  is said where nothing enforces an answer.
- **Requiring isolation blocks Pi today.** That is the point of the key and is documented.
- **A small comparison is noisy.** Three tasks per runtime show gross differences, not fine
  ones; the report says so.

## Migration Plan

No data migration. The capability JSON is a superset of version 1. Rollback: revert the task's
commits; a written preset file stays until `route preset remove` or a hand edit.
