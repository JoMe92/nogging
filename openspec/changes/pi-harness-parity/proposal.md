## Why

On 2026-12-11 the Product Owner asked for Pi to be used much more. Inside
Nogging, Pi should have the same functional scope as Claude Code and Codex
CLI. Where Pi lacks something, Nogging builds the missing harness parts
itself, mostly as Pi extensions. The analysis comes first: what in Claude
Code and Codex matters for Nogging, and what Pi still needs.

That analysis is the capability matrix in `design.md`. Pi already matches
Claude Code on the `openspec/` write guard, the command floor, the stop guard,
`session signal` and the workflow prompts. The gaps are elsewhere:

- **Authority.** A restricted Pi session can push, use `gh`, sync Dolt
  remotely and use MCP tools. Its only difference from trusted is the prompt.
  `--read-only` is silently dropped, so a "read-only" Pi session still has
  every tool.
- **Context.** Claude and Codex get Beads context at session start and after
  compaction (`bd prime`). Pi gets none. Claude also gets the path rules in
  `.claude/rules/`.
- **Resume.** Exact resume is refused for Pi, and no Pi session ID is
  recorded, although Pi 1.4.0 has an exact `--session-id`.
- **Model and effort.** Pi has no tier table entries, `--effort` is refused,
  and Pi's `--thinking` level is never used.
- **Token accounting.** Pi sessions report `unsupported_runtime`, although
  Pi's session file records usage for every response.
- **Input delivery.** A kickoff or message is typed blind into the pane, and
  "verification" is a fixed sleep. A recheck of a kickoff always refuses.
- **Specialists.** Pi has no in-process specialists. A Pi specialist session
  never receives its roster text.
- **Web access.** Pi has no web tool, and its guard refuses `curl` and
  `wget`.
- **Models.** Pi can talk to many providers, but Nogging selects none
  beyond a profile's fixed provider, so in practice Pi runs Z.ai GLM only.

## What Changes

- **Authority that means what it says.** The Pi guard gets the restricted
  denies of Claude's restricted profile: push, remote Git and Dolt sync,
  `gh`, `git config`, recursive `chmod`, and `curl`/`wget`. The launcher
  tells the guard the session's authority. `--read-only` gives Pi read-only
  tools. Restricted, read-only and restricted-loop sessions start with MCP
  off. `session capabilities` and the launch notice report this truthfully.
- **The same starting context.** A new always-loaded context extension runs
  `bd prime` at start, at resume and after compaction. It gives the model the
  rule text from `.claude/rules/` when a matching file is first touched. Pi's
  discovery of the shipped `.agents/skills` is verified, and the text that
  says Pi loads no skills is corrected.
- **Exact resume.** A cold Pi launch passes `--session-id <uuid>` and records
  it. `session launch --agent pi --resume <id>` resumes only an existing,
  recorded Pi session and refuses anything else before any side effect.
- **Tiers and thinking.** The model-selection table gets Pi entries.
  `--effort` maps to Pi's `--thinking`, and `.pi.toml` accepts `thinking`.
  `tier_overrides` and routing accept Pi, and `nogg models --agent pi` works.
- **Token accounting.** A Pi adapter reads the session's own file by its
  recorded ID. It also counts the usage of in-process specialists. The
  glm-usage footer learns the real Z.ai response shape (discovery SPEC-ykda).
- **Verified input.** `session kickoff`, `send` and `nudge` deliver to a Pi
  session through a private per-session inbox that the lifecycle extension
  reads. Each message is acknowledged once and never typed twice. Kickoff
  waits until the session reports it is ready.
- **In-process specialists.** A new extension gives a Pi Lead a `specialist`
  tool. It runs the six roster entries from `.claude/agents/` as bounded child
  Pi processes with mapped tools. Those children cannot commit or change
  Beads. An out-of-process Pi specialist session receives its roster text.
- **Web fetch.** An opt-in extension gives trusted sessions a bounded
  `web_fetch` tool that refuses private and loopback addresses.
- **Docs and diagnostics.** A published per-runtime capability page, doctor
  checks for Pi's prerequisites, the corrected Pi, compatibility, security
  and AGENTS pages, and an unsigned live acceptance report.
- **Every provider's models.** The model-selection table gets Pi rows for
  Anthropic and OpenAI beside the default Z.ai GLM row, a project can add a
  row for any provider Pi knows and order the providers per tier, and a
  launch takes the first provider whose credentials Pi reports ready.
  `doctor` names a provider whose credential is missing without ever
  showing one. Until a credential exists, GLM stays the default.

- **Revision of 2026-12-11, before any task was claimed** (design Decisions
  13 to 18, from the Product Owner's research hand-off checked against Pi
  1.4.0): a supervised Pi loads only the extensions Nogging lists, its own
  from a read-only launch snapshot; every extension survives `/reload`; the
  session file is recorded and its identity checked before a resume, with
  Pi's project `sessionDir` and herdr's own restore handled; an
  acknowledgement means accepted, not done, and a crash never causes a
  resend; token accounting counts every billed entry once, forks included;
  writing specialists run one at a time and a review names its Git state.

- **Product Owner decisions of 2026-12-11** (design Decisions 19 and 20,
  before any task was claimed): no OS sandbox for Pi, now or later, and the
  docs say so; Pi may use every provider's models, Claude and GPT included,
  as soon as their credentials are registered; Pi becomes an Orchestration
  Agent in `pi-primary-runtime`, after `dual-runtime-orchestrator`; Lead and
  specialist go Pi-first, planning after the comparison report.

Out of scope: an OS sandbox for restricted Pi (decided no), a Pi
Orchestration Agent and its phone channel (planned in `pi-primary-runtime`),
and web search (open question with a recommendation).
No feature is added to the frozen areas (dispatch, loops, session wake,
Antigravity). The input-delivery work changes only the Pi transport behind
`session kickoff|send|nudge`. The dispatcher's decisions and code are
untouched.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `pi-onboarding`: authority levels that restrict, launch flags for
  read-only and MCP, the context extension, specialists, web fetch, doctor
  prerequisites and provider credentials, the written delegation path, and
  the statement that no OS sandbox is planned.
- `agent-neutral-launch`: Pi's restricted level gains real denies, and Pi
  joins exact resume.
- `model-selection`: Pi has table entries, with rows for several providers
  and an ordered fallback by credential readiness, and resolves tiers like
  Claude and Codex.
- `launch-profiles`: Pi accepts an effort that becomes its thinking level.
- `token-accounting`: Pi usage is collected from the exact session file.
- `session-observability`: Pi input delivery is acknowledged by the session's
  own extension, and readiness is reported.
- `specialist-agents`: the roster runs in process on Pi.

## Impact

- **New files:**
  - `.pi/extensions/nogging-context.ts` and
    `.pi/extensions/nogging-specialists.ts`
  - `.pi/nogging/extensions/web-fetch/`
  - a Pi token-usage adapter beside the Claude and Codex adapters
  - `docs/agent-capabilities.md`
  - an acceptance report
- **Changed code:**
  - `.pi/extensions/nogging-guard.ts` and
    `.pi/extensions/nogging-lifecycle.ts`
  - `.pi/nogging/extensions/glm-usage/quota.ts`
  - `scripts/session-launch` (the Pi branch)
  - `scripts/nogg` (launch, resume, kickoff, send, nudge, capabilities,
    models, doctor)
  - `scripts/lib/tier_overrides.py`, `scripts/lib/agent_routing.py` and the
    token-usage modules
  - `.nogging/model-selection.json` and `templates/model-selection.json`
  - `.nogging/launch-profiles/*.pi.toml`
  - `.nogging/launch-prompts/orchestrator.md`
  - `templates/agents-block*.md`
  - `bin/lib/manifest.js`
- **Docs:**
  - `docs/using-with-pi.md`, `docs/security-model.md`,
    `docs/model-selection.md`, `docs/token-usage.md`,
    `docs/compatibility.md`, `docs/configuration.md`, `docs/commands.md`,
    `docs/session-wake.md` (the Pi pane claim only)
  - `AGENTS.md` *Tool notes*
  - `CHANGELOG.md`

**Behaviour for existing users:**

- A restricted Pi session can no longer push. That is the intent, and it
  matches the restricted level of Claude and Codex.
- `--full-access` Pi Leads keep pushing as today.
- Without a Pi table entry in use, a launch is unchanged apart from the
  recorded session ID and the restricted denies.
- A consumer whose `pi` is older than 1.4.0 gets a doctor NOTE, and Pi
  resume refuses there.
- Without a Pi provider order in `tier_overrides`, every Pi launch stays on
  the default Z.ai row. This repository sets an order, so its Pi launches
  move to Claude or GPT models by themselves once the Product Owner
  registers those credentials, and fall back to GLM until then.
