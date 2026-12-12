# Model selection

This page is for operators and Product Owners who want to know which model and
effort level Nogging picks for a session, and how to inspect or adjust that
choice. Nogging ships a researched rule table that maps a task's complexity **tier** to
a model, and where the runtime supports it an effort level, for each supported
agent runtime. The orchestrator classifies a task into a tier and looks the
answer up; it does not research models again at launch.

The table is data: `templates/model-selection.json` in the package, scaffolded
into a consumer as `.nogging/model-selection.json` only when that file is
absent, so local edits survive `update`. **The JSON is authoritative**; this
page mirrors it and records why each entry was chosen. A test asserts that the
shipped JSON and the table below agree. Only a planning session revises the
shipped table and bumps `table_version`; the orchestrator never edits it.

## Inspecting the table

```bash
scripts/nogg models                                   # the whole table
scripts/nogg models --agent codex --tier standard     # one lookup
scripts/nogg models --agent agy --tier complex --json # agy = antigravity
scripts/nogg models --agent pi                        # Pi rows, order and the provider in effect
scripts/nogg models check                             # validate; non-zero on error
```

`models` reads only the installed table and the project's `tier_overrides` (below). It performs no live model probe and
writes nothing. Only `--agent pi` asks Pi which provider credentials are ready
(`pi auth check --no-refresh`, see [Pi providers](#pi-providers)).

## Tiers

- **`routine`** — mechanical, fully specified, low blast radius: docs and text
  edits, renames, config tweaks, a one-file fix with an obvious test, archive
  steps, discovery triage, re-running checks.
- **`standard`** — a normal feature or bug Bead with a clear spec, multi-file
  work within one component, or a revision of an existing OpenSpec change. Use
  it when unsure between routine and standard.
- **`complex`** — ambiguous or cross-cutting work: planning a new capability,
  architecture, concurrency, locking, security or sandbox work, failure
  recovery, non-reproducible failures, acceptance runs, and any relaunch after
  a session failed or stalled on the same task.

Escalation: when unsure, choose the higher tier; a relaunch after failure
escalates one tier; quota never lowers a tier.

## The table

`table_version` 2026-12-12, `researched_at` 2026-10-19.

| Tier | Claude (`model` / `effort`) | Codex (`model` / `effort`) | Antigravity (`model`) | Pi (`provider` / `model` / `effort`) |
| --- | --- | --- | --- | --- |
| routine | `claude-sonnet-5-5` / `low` | `gpt-6-luna` / `low` | `gemini-3.8-flash-low` | `zai` / `glm-5.3-flash` / `low` |
| standard | `claude-sonnet-5-5` / `high` | `gpt-6-luna` / `medium` | `gemini-3.8-flash-medium` | `zai` / `glm-5.3-flash` / `medium` |
| complex | `claude-opus-5-5` / `xhigh` | `gpt-6.1-sol` / `low` | `gemini-3.8-flash-high` | `zai` / `glm-5.3` / `high` |

A Pi entry names a Pi provider ID beside its model, because Pi's model
namespace depends on the provider; its effort is a Pi thinking level. The Pi
column is the default row of each tier. Each Pi entry also carries rows for
further providers, which a project puts to use by ordering them (see
[Pi providers](#pi-providers)):

| Tier | `anthropic` (Claude models) | `openai-codex` (OpenAI GPT models) |
| --- | --- | --- |
| routine | `claude-sonnet-5-5` / `low` | `gpt-6-luna` / `low` |
| standard | `claude-sonnet-5-5` / `high` | `gpt-6-luna` / `medium` |
| complex | `claude-opus-5-5` / `xhigh` | `gpt-6.1-sol` / `low` |

## Schema and validation

- `schema` is `1`; `table_version` and `researched_at` are ISO dates.
- `tiers` has exactly `routine`, `standard` and `complex`, each with a one-line
  `summary` and a non-empty list of `examples`.
- `agents` has `claude`, `codex` and `antigravity`, and `pi`, each with an entry
  for every tier. Claude and Codex entries have `model` and `effort`;
  Antigravity entries have a `model` only, whose name carries the effort. An
  `effort` key on an Antigravity entry is rejected. Pi entries have `provider`
  (a Pi provider ID: lowercase letters, digits and `-`, such as `zai`), `model`
  and `effort`, and may have `providers`: further rows keyed by Pi provider ID,
  each with `model` and `effort`. A further row for the default row's provider
  is rejected.
- Claude effort is one of `low`, `medium`, `high`, `xhigh`, `max`. Codex effort
  is one of `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`,
  `ultra`. Pi effort is one of Pi's thinking levels: `off`, `minimal`, `low`,
  `medium`, `high`, `xhigh`, `max`.
- `pi` may be absent, because `update` never overwrites an installed table
  that predates it. Such a table stays valid for the other agents; a Pi lookup
  or a Pi `--tier` launch refuses and names the merge from the packaged
  `templates/model-selection.json`, and `doctor` notes the older
  `table_version`.
- Model strings are non-empty and contain no whitespace and no leading `-`.
- Unknown keys and duplicate keys are rejected. `models check` names every
  offending entry.

## Project overrides

A project can change the model, the effort or both of one tier and agent without
touching the researched table. The `tier_overrides` block lives in `.nogging/config.json`
(scaffolded as `"tier_overrides": {}`; `update` preserves it):

```json
{"tier_overrides": {"complex": {"codex": {"model": "gpt-6.1-sol", "effort": "medium"}}}}
```

Shape: `{"<tier>": {"<agent>": {"model": "<name>", "effort": "<level>"}}}`, with
`model`, `effort` or both and at least one. Only `claude`, `codex` and `pi`;
`antigravity` (effort is in the model name), `agy`, unknown tiers, unknown
keys and an empty entry are rejected by name. A Pi `model` or `effort` keeps the
tier's provider: `{"standard": {"pi": {"effort": "high"}}}` makes Pi think at `high`; a
Pi entry may also order providers and add rows (see [Pi providers](#pi-providers)). Levels are the same sets
`--effort` accepts. A model is 1 to 120 characters: a letter or digit, then
only letters, digits and `. _ : / @ + -`. An override replaces only the model or the
effort of the exact tier and agent it names; it never changes the table or its
`table_version`. Absent or `{}` means no overrides. `.nogging/config.json` is per
checkout, so an override applies to launches run from a checkout that carries it.

- **Precedence.** Model: explicit `--model` > project override > table > profile
  `model` > runtime default. Effort: explicit `--effort` > project override >
  table > profile > runtime default. `--tier complex --model gpt-6-luna` keeps
  the override effort; `--tier complex --effort low` keeps the override model.
- **Malformed block.** `session launch --tier` and `models` refuse, with the
  remedy `scripts/nogg models check`, before any worktree, trust, settings,
  record or tmux side effect. Nogging never silently substitutes another effort.
  A launch without `--tier` never reads the block.
- **Display.** `models` prints `model=claude-sonnet-5-5 (project; table
  claude-opus-5-5)` and `effort=low (project; table high)` for an overridden
  value and the usual form otherwise. Lookup JSON (`--agent` + `--tier`, and the
  filtered `entries`) gains `model_source` and `effort_source` (`table`,
  `project`, or null for the effort of Antigravity), `table_model` (only for an
  overridden model) and `table_effort`; the unfiltered JSON stays the shipped
  table. `models check` also prints the override count, an entry with both keys
  counting once. `nogg api routing` reports the same sources (see
  [the Console API](console-api.md)).
- **Doctor.** `doctor` adds two NOTEs, never failures: a malformed block (tier
  launches refuse until fixed) and an override equal to the installed table's
  value (it can be removed). Model-drift NOTEs are computed from the table
  alone and are unaffected by overrides.

## Launching with a tier

```bash
scripts/nogg session launch --role lead --bead SPEC-xxx --agent codex --tier standard
```

`session launch --tier <tier>` resolves the agent first (the usual `--agent` /
config resolution, `agy` normalized to `antigravity`) and then looks the entry
up in the installed table. Without `--tier`, launch behaves exactly as before.

Precedence, per field (highest first):

| Field | Order |
| --- | --- |
| Model | explicit `--model` > project override > table (the tier) > profile `model` > runtime default |
| Claude effort | explicit `--effort` > project override > table > profile `effort` > runtime default |
| Codex effort | explicit `--effort` > project override > table > profile `model_reasoning_effort` > runtime default |
| Pi effort (thinking level) | explicit `--effort` > project override > table > profile `thinking` > runtime default |
| Pi provider | explicit `--model <provider>/<model>` > a routing entry's `provider` > the tier's provider when the tier supplies the model (the first ready one of a project order) > profile `provider` > Pi's default |

An explicit `--model` or `--effort` over a tier is the orchestrator's documented
exception, used only on Product Owner instruction, not routine use.

- **Codex** receives the reasoning effort through `--effort <level>` (or from the
  tier table, falling back to the profile's `model_reasoning_effort`), forwarded
  via the wrapper's `--reasoning-effort` transport. Launch `--effort` validated
  against `CODEX_REASONING_EFFORTS` overrides the tier effort, and the explicit
  effort is recorded with `reasoning_effort_source` `launch`.
- **Antigravity** receives the tier model, whose name carries the thinking
  level, through the existing model forwarding.
- **Pi** receives the tier's provider, model and thinking level as separate
  arguments: `--provider zai --model glm-5.3 --thinking high`. The level travels
  as the wrapper's `--thinking`; a helper lacking the `pi-thinking` capability
  refuses the launch with an update remedy. An explicit `--model
  <provider>/<model>` sets both and reaches Pi as `--provider` and `--model`;
  a bare explicit `--model`, or a routing entry's own model without a
  `provider`, keeps the profile's provider. The record stores
  `requested_provider` beside `requested_model`, with
  `requested_provider_source` (`table`, `project`, `routing`, `launch` or
  `profile`) and `skipped_providers`, and the launch line names `provider=`
  and a `pi provider=<p> source=<s>` line (see [Pi providers](#pi-providers)).
- **Claude** receives the tier model through `--model` and the tier effort
  through the wrapper's `--effort`, which becomes Claude's native `--effort`.
  The effort is recorded with `reasoning_effort_source` `launch`. A helper
  lacking the `claude-effort-forwarding` capability refuses the launch with an
  update remedy instead of silently dropping the effort. An exact `--resume`
  reuses the recorded tier effort.
- **Refusals.** An unknown tier, a missing or invalid table, an unknown effort
  for the agent, or an agent with no table entry (an installed table predating
  Pi) and no routing entry refuses with a remedy before any worktree, trust,
  settings, record or tmux side effect.
- **No fallback.** A runtime that rejects a table model follows the normal
  failed-start path; Nogging never silently substitutes another model or
  effort.
- **Resume.** An exact-conversation `--resume` keeps the selection recorded for
  that conversation (for Pi also its provider) and never re-resolves against a
  changed table; a `--tier` that differs from the recorded one refuses.

**Provenance.** A new session record stores `selection_tier` (the tier, or
null). When `--tier X --model M --effort E` are passed together, the record keeps
`selection_tier` X and `selection_tier_effort` (the effective tier effort, for usage
attribution) with `selection_tier_effort_source` (`table` or `project`; null for
Antigravity or no tier) and `selection_tier_model_source` (`table` or `project`;
`route` when a routing entry supplied the model; null without a tier model), while `requested_model` is M and `reasoning_effort` is E, each with
source `launch`. `session list` appends `tier=<tier>` to the `MODEL` cell, for
example `gpt-6-luna effort=medium tier=standard`, or `effort=medium (project)
tier=complex` when the effort came from an override: `reasoning_effort_source`
gains the value `project`, used only when no explicit `--effort` was passed (an
explicit `--effort` stays `launch`, even if equal to the override). An exact
`--resume` keeps the recorded values and never re-reads `tier_overrides`. Legacy
records without `selection_tier_effort_source` or `selection_tier_model_source`
read as `table`. Legacy records and records
without a tier show nothing extra and are never rewritten.

## The orchestrator procedure

Before **every** `session launch` of any role (planning, lead, specialist), the
Orchestration Agent:

1. classifies the task into `routine`, `standard` or `complex` and writes a
   one-line reason to the Bead note or the operator update;
2. runs `scripts/nogg models --agent <agent> --tier <tier>` if it needs to see
   the entry;
3. launches with `--tier <tier>`.

It takes model and effort from the table, never from live research, and applies
the escalation rules: when unsure, the higher tier; a relaunch after a failed or
stalled attempt escalates one tier; quota never lowers a tier. The procedure is
stated in `.nogging/launch-prompts/orchestrator.md`, the `/orchestrate` command
and the *Orchestration* section of the [operating model](operating-model.md),
so a fresh orchestrator applies it without memory of earlier conversations. A Lead Agent that launches an
out-of-process specialist may pass `--tier` too, but is not required to.

### Routing and the tier

A launch without `--agent` is routed by the
[agent routing file](https://github.com/JoMe92/nogging/blob/develop/docs/configuration.md#agent_routing_file): the first entry
that passes the binary, authority, backend, model and usage checks runs, and
the launch prints one `routing=` line that names the entry and each skipped
one. Preview it without launching: `scripts/nogg route --role <role> --bead
<id> --tier <tier>`. Pass `--agent` only on Product Owner instruction, for an
exact `--resume`, or to use an allow-listed alternative model whose `note`
condition holds, together with `--tier`, `--model` and `--effort` so
attribution is preserved. After a provider runtime limit, relaunch at the same
tier with `--skip-agent <agent>`.

**Route precedence for model and effort.** An explicit `--model` or `--effort`
comes first. Next is the chosen routing entry's `models` selection for the
tier, which also overrides a project `tier_overrides` effort. Then come the
project `tier_overrides` effort, the table, the profile and the runtime
default. A `models` selection must satisfy the entry's `allow` list.

**Tier recording without a table.** An agent with no table entries (Pi in an
installed table that predates its rows) accepts `--tier` only on a launch
routed or pinned to a routing entry for it. The launch records `selection_tier` (so `session list` shows
`tier=<tier>` and usage is attributed to it) with a null tier effort; the
model comes from the entry, the profile or the runtime default. Without a
routing entry the launch refuses and the message names routing as the way to
record a tier for that agent.

Nothing mechanical can verify a classification, so the safeguard is
visibility: `tier=` in `session list` and the reason and `routing=` line in
the notes.

## Quota and tiers

Complexity decides the tier. Quota decides **when** a session runs and, among
agents whose same-tier entry fits, **which** agent runs it. The orchestrator
never lowers a tier to dodge a limit: on a usage-limit denial it waits for the
limiting reset, or launches the same tier on another agent. A resumed session
keeps its recorded agent, model and tier; switching model is not a limit
workaround. See the [usage limits guide](https://jome92.github.io/nogging/usage-limits/).

## Pi providers

Pi can run the models of any provider it supports. Each Pi tier entry has the
default `zai` row and rows for `anthropic` and `openai-codex` (the table above).
Without a project order a Pi launch uses the default row and checks no
credential, so nothing changes until a project orders the providers.

A project orders them per tier in `tier_overrides`, and may add or replace a
row for any provider ID Pi knows:

```json
{"tier_overrides": {
  "complex": {"pi": {"providers": ["anthropic", "zai"],
                     "rows": {"anthropic": {"model": "claude-opus-5-5", "effort": "high"}}}},
  "standard": {"pi": {"providers": ["openai-codex", "zai"]}},
  "routine": {"pi": {"providers": ["openai", "zai"],
                     "rows": {"openai": {"model": "gpt-6-luna", "effort": "low"}}}}}}
```

- **Order.** `providers` lists Pi provider IDs, at least one and each once.
  Every listed provider needs a row: the table's or the project's `rows`.
  A listed provider without a row is refused by `models check`, `validate` and
  a tier launch before any side effect.
- **Rows.** `rows.<provider>` is `{model, effort}`, both required; it adds a
  provider without a shipped row (`openai` with an API key, OpenRouter) or
  replaces the table's row whole.
- **Effort and model.** `pi.effort` applies to whichever row a launch uses. A
  plain `pi.model` is accepted only beside one listed provider or none; beside
  two or more it is refused, because it would pair one model with every
  provider.
- **The walk.** With two or more providers a Pi `--tier` launch, and a routed Pi
  entry without its own model, checks each in order with `pi auth check
  --provider <p>`, bounded to 10 s and never with `--credentials` (Pi may
  refresh an expired sign-in, as it would at start). The first `ready` one is
  used; every provider before it is recorded in `skipped_providers` with its
  state: `not_ready`, `invalid`, or `unknown` for a timeout or another answer.
  The launch line says so: `pi provider=zai source=project
  skipped=anthropic:not_ready`. One listed provider launches without a check.
- **No ready provider.** The launch refuses before any side effect, naming
  each provider, its state and the fix (`/login <provider>` in Pi, or the
  provider's key variable), never a value.
- **Explicit model.** `--model <provider>/<model>` sets both and skips the
  walk; the tier's effort still applies. A routing entry's `models` and `allow`
  items may name `provider` for Pi (refused for every other agent); a routed
  model with a `provider` skips the walk as well.
- **Visibility.** `nogg models --agent pi` prints per tier the order, every row
  with its source and the provider a launch would use now with its readiness.
  The `nogg api routing` models answer carries each Pi tier's `order` and
  `rows` and probes nothing.
- **Doctor.** For every provider a Pi tier may use (the default rows, the
  project order and rows, routed Pi entries) `doctor` runs `pi auth check
  --provider <p> --no-refresh`, bounded to 10 s, and prints a NOTE, never a
  failure, for one that is not ready: the provider, its state, the tiers that
  fall back meanwhile and the fix. Only the state word is read; nothing else Pi
  prints is shown. `PI_NOGG_AUTH_CHECK=0` turns off this check and the one of
  `nogg models --agent pi`; a launch's walk always checks.
- **Usage.** `nogg usage --agent pi` reads Z.ai only; another provider's usage
  is `unknown`, never borrowed from the Claude or Codex readers.

Nogging never stores, prints or passes a credential: registering a provider is
an operator step in Pi (see [Using Nogging with Pi](using-with-pi.md)). Nogging
ships no order; a consumer project sets its own.

## Drift

`scripts/nogg doctor` prints `NOTE model-selection: …` lines, never failures,
when a Codex table model is absent from the local Codex model catalog
(`models_cache.json`), when an Antigravity table model is absent from a bounded
`agy models` probe, or when the installed `table_version` is older than the
packaged one (`update` never overwrites `.nogging/model-selection.json`;
merge the new entries by hand). An unavailable source is reported as
unavailable, not as drift. Claude has no list command, so Claude entries are
only format-checked. Launch never probes live: a drifted entry is revised in a
planning session.

## Review

The table carries a `researched_at` date. `scripts/nogg doctor` prints one `NOTE
model-selection:` line when that date is more than `model_selection.review_after_days`
(default 42, set in `.nogging/config.json`) in the past, naming the date and the
age in days. A missing or unparsable date is reported as unknown, not as due. The note
never fails `doctor` and `doctor` never changes the table.

A review is a planning session task, not a launch-time probe:

1. Compare each table model with the vendors' current model lists and `scripts/nogg
   doctor`'s drift notes.
2. Change the table in a planning session. Update `researched_at` and `table_version`
   in `templates/model-selection.json` and in `.nogging/model-selection.json`.
3. Run `scripts/nogg models check`, and record the sources under *Sources* below.

## Rationale

The table was researched once and revised on 2026-10-19; the Pi entries were
added on 2026-12-12 (the `table_version` above). Most benchmark and price figures are vendor-reported or come from
aggregators, so treat them as directional.

**Claude.** Sonnet 5.5 is the workhorse: it leads Opus 5.5 on Terminal-Bench
4.0 (70.6% vs 66.4%) at half the price ($2 / $10 vs $4 / $20 per million input
/ output tokens). At `standard` it runs at Claude Code's own default `high`,
because its scores depend on effort; `medium` is the documented cheaper
alternative. `complex` uses Opus 5.5 for long-horizon and ambiguous work at
`xhigh`; `max` is excluded as a default because it reportedly scores below
`xhigh` on agentic coding benchmarks and costs 12–15% more. Haiku 5.5 (39.2%
Terminal-Bench) is too weak for unattended sessions that run tests, and Fable
5.1 costs about 2.5× Opus for parity. Full model IDs are pinned rather than
aliases, so the table does not drift silently.

**Codex.** `gpt-6-luna` is the table default. `medium`
is its `standard` effort and `low` is used only for `routine`: Luna's own
catalog default is medium and its coding score is much weaker than Sol's
(BenchLM about 51 vs 67), so lowering effort compounds that weakness on
anything beyond mechanical work. `complex` moves to `gpt-6.1-sol` (the
catalog's "latest workhorse"), rather than the costlier frontier
`gpt-6-astra`, at `low` effort to limit cost. Effort reaches Codex as its `model_reasoning_effort`.

**Antigravity.** Gemini 3.8 Flash is used at all three tiers: it beats 3.1 Pro
on the coding and agentic evidence (Google reports Terminal-bench 2.1 90.8% and
SWE-Bench Pro 61.6%) and offers all three thinking levels, whereas 3.1 Pro
offers only low/high in Antigravity. The third-party Claude and GPT models in
Antigravity are older and draw on a separate quota group, so they are excluded.

**Pi.** The default rows run on the `zai` provider (the Product Owner's
decision of 2026-12-11, change `pi-harness-parity`): GLM 5.3 Flash for
`routine` at `low` and `standard` at `medium`, which keeps the Lead preference
of this host, and GLM 5.3 for `complex` at `high`. Both IDs are in the model
catalog bundled with Pi 1.4.0 under `zai`. That catalog maps only `low`, `high`
and `max` for these models, so Pi itself raises `medium` to `high` (and `off`
or `minimal` to `low`); the table records the requested level, as for the
other runtimes. The `anthropic` and `openai-codex` rows mirror the native
Claude and Codex rows of the same tier, and every ID is in the same bundled
catalog under that provider.

This repository's own order (the Product Owner's decision of 2026-12-12) puts
OpenAI first for `routine` and `standard` and Anthropic first for `complex`.
OpenAI comes through the `openai-codex` provider, Pi's ChatGPT subscription
sign-in. The `openai` API provider is in no order and no row. `routine` and
`standard` order `openai-codex`, then `anthropic`, then `zai`. `complex` orders
`anthropic`, then `openai-codex`, then `zai`. Project rows replace the shipped
`openai-codex` rows: GPT-6.1 Terra is the default, at `low` for `routine` and
`medium` for `standard`, and GPT-6.2 Sol runs `complex` at `low` when the
Anthropic sign-in is not ready. These efforts are the shipped `openai-codex`
rows' efforts for each tier, which keeps the Codex cost policy for Sol. The
`complex` `anthropic` row stays at `high`, matching this repository's Claude
override; the other `anthropic` rows and every `zai` row are the table's.
GPT-6.3 Astra is in no tier. It runs only on an explicit `--tier complex
--model openai-codex/gpt-6.3-astra`, for very hard tasks. That launch names the
provider, so it skips the provider walk and takes the `complex` `openai-codex`
row's thinking level (`low`) unless `--effort` sets another.

## Sources

- Live probes at research time: `claude --help`, the Codex model catalog
  `~/.codex/models_cache.json` and `agy models`. The tool versions Nogging is
  validated with are in the [compatibility matrix](compatibility.md).
- Vendor pricing and benchmark pages, the Artificial Analysis Intelligence
  Index and the BenchLM coding row.
- The [usage limits guide](https://jome92.github.io/nogging/usage-limits/) for
  the Antigravity quota groups.
