## Why

The Product Owner's goal of 2026-12-11 is Pi as Nogging's primary coding agent, with Claude Code
and Codex CLI still selectable, also on a machine without Pi. `pi-harness-parity` closes the
controls Pi lacks, and `agent-work-context` gives every runtime the same grip on a Bead. Three
things are still missing before Pi can be made primary with confidence, all from the research
hand-off of the same day (development cuts 1 and 7):

- **No shared statement of what a runtime can do.** `nogg session capabilities` answers six yes,
  no or unknown questions, but not which control enforces an answer (a permission profile, a
  guard, an OS sandbox or nothing), whether any isolation exists, or the effective authority.
  The Console cannot read it at all, and nothing refuses a launch that would run without
  isolation where isolation is required.
- **No supported way to prefer Pi.** The routing file of `configurable-agent-routing` can put Pi
  first, but every operator writes it by hand, and nothing shows that an install without Pi, or
  a later return to Claude or Codex, stays untouched.
- **No evidence that Pi is ready.** Nobody has run the same small tasks on Pi, Codex and Claude
  and measured hand-offs, lost or duplicate messages, resume time, interventions, tokens and
  load on the delivery host.

The Product Owner answered the design's open questions the same day:

- No OS sandbox for Pi, so no isolation switch either.
- Pi shall become available as the Orchestration Agent, after `dual-runtime-orchestrator`.
- Lead and specialist go Pi-first now; planning follows after the comparison report.
- Pi shall be able to use every provider's models; `pi-harness-parity` plans that, and the
  comparison uses it.

## What Changes

- **A versioned capability contract.** `nogg session capabilities --json` answers with
  `schema_version: 2`: each answer names the control that enforces it, a new `isolation` answer
  states whether an OS boundary exists, and an `effective_authority` block names the profile,
  read-only state, command floor and `openspec/` fence. The text output keeps its rows. `nogg
  api capabilities` serves the same data for every agent, and the Console's Agents page shows it.
  Missing isolation is reported, never enforced: the docs say that Pi and Claude run without OS
  isolation by decision and how an operator gets it if needed.
- **A Pi-first preset.** `nogg route preset pi-first` prints a routing file that puts Pi first and
  Codex, then Claude, behind it for the Lead and specialist roles; `--write` writes it to the
  host-local routing path only when no routing file exists there, and `nogg route preset remove`
  takes back only a file the preset wrote. A new docs page says how to make Pi primary, what
  differs per runtime and how to go back. An install or update without Pi is unchanged, and no
  personal configuration of Pi, Codex or Claude is written.
- **A runtime comparison on the delivery host.** A small collector reads session records, the
  delivery ledger, the token store, check evidence and process load, and a live run of the same
  fixed small tasks on Pi, Codex and Claude, with negative cases, is recorded in an unsigned
  report. Pi runs on the same model as Claude or Codex where the Product Owner has registered
  that provider in Pi, and each runtime also runs one small planning session. Its numbers inform
  when planning moves to Pi; they decide nothing by themselves.
- **Pi as the Orchestration Agent.** After `dual-runtime-orchestrator`, `orchestrator start
  --agent pi` runs the one Orchestration Agent on Pi: the same singleton, a profile that keeps
  the command floor, start only on trust the operator gave, the phone channel through the
  Console (read its conversation, send it a confirmed message), and exact resume of its own
  conversation after a crash, a restart or a reboot. An unsigned live acceptance closes it.

Not in this change: an OS sandbox for Pi (decided no), Happier or another remote-control service
for Pi, Console messaging for a Claude or Codex orchestrator, Pi's RPC mode, the Codex App Server or
the Claude Agent SDK as adapters, web search, and any change to dispatch, loops, session wake or
Antigravity. The design's open questions say why.

## Capabilities

### New Capabilities

- `primary-runtime`: the Pi-first routing preset, its return path, an install without Pi, and
  the runtime comparison.

### Modified Capabilities

- `session-observability`: runtime capabilities become a versioned contract with enforcing
  controls, isolation and effective authority, served to the Console; missing isolation is
  reported and not enforced.
- `orchestration-agent`: Pi becomes a selectable orchestrator runtime with its singleton, trust,
  phone access and exact resume.
- `launch-profiles`: a Pi orchestrator profile that keeps the command floor.
- `console` (specified by the open change `nogging-console`): a conversation view and one
  confirmed message action for a Pi orchestrator.

## Impact

- **Changed code:** the capability derivation and `session launch` in `scripts/nogg`, `nogg route`
  in `scripts/nogg` and `scripts/lib/agent_routing.py`, a `nogg api capabilities` reader under
  `scripts/lib/`, the Console's Agents page, `bin/lib/manifest.js`; the orchestrator selection,
  supervisor, adoption, trust preflight and resume in `scripts/nogg`, the Pi guard's
  orchestrator rule, the Console's session page and action table.
- **New code:** a template routing preset under `templates/`, a comparison collector under
  `scripts/`, `.nogging/launch-profiles/orchestrator.pi.toml`, `.pi/prompts/orchestrate.md`, a
  `nogg api` conversation reader and the `orchestrator.message` Console action.
- **Docs:** a new `docs/pi-primary.md`, `docs/agent-capabilities.md` (from TASK-PIH-009),
  `docs/configuration.md`, `docs/console-api.md`, `docs/console.md`, `docs/using-with-pi.md`,
  `docs/security-model.md`, `docs/operating-model.md` *Orchestration*, `CHANGELOG.md`, and two
  unsigned acceptance reports.
- **Behaviour for existing users:** none until they opt in: no routing file is written without
  `--write`, the capability JSON keeps every existing key, and the orchestrator stays on its
  selected runtime until an operator runs `orchestrator start --agent pi`.
