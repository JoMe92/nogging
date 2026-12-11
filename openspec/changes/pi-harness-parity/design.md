## Context

The Product Owner (Jonas) asked for this on 2026-12-11, verbatim in German, in the
Orchestration Agent's session ("Logging" is a speech-to-text rendering of "Nogging"):

> "Ich starte jetzt noch einen Planer. Und zwar will ich jetzt ein neues Feature. Und zwar soll
> Pi stärker verwendet werden. Ich möchte, dass um Pi herum oder das Pi eben so konfiguriert
> wird, dass es denselben Funktionenumfang hat, den Claude Code und Codex CLI auch haben. Dazu
> muss aber erstmal analysiert werden, was in Claude Code und Codex CLI alles Relevantes für
> Logging drinsteckt und was Pi eben dafür alles braucht. Beziehungsweise was wir für Pi alles
> entwickeln müssen, damit wir das Harness-System selber entwickeln."

In English: Pi is to be used much more. Pi itself, or what Nogging builds around it, should
give the same functional scope that Claude Code and Codex CLI have. First analyse what in
Claude Code and Codex CLI matters for Nogging and what Pi needs for it, that is, what we must
build for Pi so that we develop the harness ourselves. The Orchestration Agent's kickoff added
the following:

- Step 1 is a capability matrix in this design.
- Step 2 plans the gaps as sized tasks.
- The feature freeze covers dispatch, loops, session wake and Antigravity, not Pi.
- A decision only the Product Owner can make goes here as an open question with a
  recommendation, and planning continues.

Facts were gathered on `develop` at `9a5df0a` against the installed
`@earendil-works/pi-coding-agent@1.4.0`, its CLI arguments, `dist/**/*.d.ts`, shipped `docs/`
and `examples/`, plus `scripts/nogg`, `scripts/session-launch`, `.pi/`, `.claude/`, `.codex/`
and the docs. The facts that shape the decisions, all checked in Pi's source:

- **CLI flags:**
  - `--session-id <id>` opens that exact session, or creates it if it is missing.
  - `--thinking off|minimal|low|medium|high|xhigh|max`.
  - `-t/--tools <list>` is an allowlist.
  - Also: `--no-mcp`, `--append-system-prompt` (repeatable), `--approve`,
    `--mode json|rpc`, `-p`, `--no-session`, `--offline`.
- **Session files:**
  - Location: `~/.pi/agent/sessions/--<cwd with / as ->--/<ISO time>_<id>.jsonl`, or under
    `PI_CODING_AGENT_SESSION_DIR`, `--session-dir` or the `sessionDir` setting.
  - Pi writes the file only after the first user or assistant message.
  - Every assistant message entry carries `provider`, `model`, `responseModel`,
    `thinkingLevel` and `usage {input, output, cacheRead, cacheWrite, reasoning?, totalTokens,
    cost}`.
- **Extension API:**
  - Events used here: `session_start` (with a reason), `session_compact`,
    `before_agent_start` (may inject a message or replace the system prompt), `tool_call`
    (block, or edit input in place), `tool_result`, `input`, `agent_settled`,
    `after_provider_response`.
  - API calls: `pi.sendUserMessage(text, {deliverAs: steer|followUp})`, `pi.registerTool`,
    `pi.exec`, `ctx.isIdle()`, `ctx.sessionManager.getSessionId()`.
- **Skills:** discovered from `.agents/skills` (cwd up to the Git root) and `.pi/skills`, only
  for a trusted project. A supervised launch's `--approve` counts as trust. `.claude/skills`
  is not discovered.
- **Context files:** each directory contributes one, the first of `AGENTS.override.md`,
  `AGENTS.md`, `CLAUDE.md`.
- **No built-ins for:** subagents, web tools, permission settings, OS sandbox. The examples
  `subagent/` (child `pi --mode json -p --no-session` processes), `file-trigger.ts`,
  `sandbox/` (bubblewrap via an npm package) and `gondolin/` (micro-VM) show how each could
  be built.
- **MCP is built in:** `.pi/mcp.json` and `~/.pi/agent/mcp.json`, tools named
  `mcp__<server>__<tool>`, switched off with `--no-mcp`.
- **Retry:** Pi retries rate-limit and 5xx errors, but never quota or billing errors.

## Capability matrix

This is Step 1 of the Product Owner request. Rows are what Nogging relies on, or would profit
from, in Claude Code and Codex. "Plan" names the task (`PIH-nnn`), a Decision, or an open
question (`OQ`).

| Capability | Claude Code | Codex | Pi today | Gap and plan |
| --- | --- | --- | --- | --- |
| `openspec/` write boundary | `PreToolUse` hook plus a per-session `Edit/Write(openspec/**)` deny, plus the mount fence | Read-only root where the build has it, the mount fence, `pre-commit` | Guard `tool_call` on `write`/`edit` (role, lock, sentinel), plus the mount fence; `NOGG_OPENSPEC_FENCE` is agent-neutral | Parity; nothing to build. |
| Command floor | `FLOOR_DENY` merged into `permissions.deny` (fork bomb not expressible) | `.codex/rules/nogging.rules` execpolicy | Guard regexes, broader than the floor | Parity. MCP tools are outside the guard: PIH-001 (MCP off where Claude/Codex are restricted). |
| Restricted / trusted / full-access | `restricted.json` denies push, remote, Dolt sync, `gh`, `git config`, `chmod -R`, `curl`, `wget`, `WebFetch`; `trusted` bypasses prompts | OS sandbox: workspace-write, network off when restricted, approval policy | `.pi.toml` holds only provider and model; restricted equals trusted except the prompt; `session capabilities` says push "yes" when restricted | **Gap.** PIH-001: the guard enforces Claude's restricted denies by authority (Decision 2). No OS sandbox: decided no (OQ1, Decision 20). |
| Read-only launch (`--read-only`) | `--permission-mode plan` | Read-only sandbox | Flag silently dropped; the record says read-only anyway | **Bug.** PIH-001: read-only tool allowlist plus a guard deny. |
| Restricted loop sessions | `LOOP_DENY` | `--no-commands` plus read-only | Nothing | **Gap.** PIH-001: read-only tools, MCP off. |
| SessionStart Beads priming | `SessionStart` hook runs `bd prime --hook-json`, also after compaction | `.codex/hooks.json` runs `bd codex-hook` on SessionStart and compaction | Nothing | **Gap.** PIH-002: context extension (Decision 3). |
| Instruction files and path rules | `CLAUDE.md` imports `AGENTS.md`; `.claude/rules/*.md` with `paths:` globs | `AGENTS.md` natively; no path rules | `AGENTS.md` natively; no path rules | **Gap** (Claude-only today). PIH-002 reads `.claude/rules/` as the single source. |
| Skills | `.claude/skills/` (lean-ceremony skills) | `.agents/skills/**/SKILL.md` auto-loaded | Pi discovers `.agents/skills` when trusted; Nogging's docs and lean block say Pi loads none | **Docs drift plus unverified.** PIH-002 verifies discovery with a stub-free static check, and the live run confirms; the text is fixed. |
| Slash commands / prompts | `.claude/commands/{plan,discovery-review,sync-now,orchestrate}.md` | `.codex/prompts/*` via `codex-prompts-link` | `.pi/prompts/{plan,discovery-review,sync-now}.md` read from the repo | Parity (`/orchestrate` follows the orchestrator row). |
| Lifecycle events and stop guard | Settings hooks: UserPromptSubmit, Stop with `--guard`, StopFailure, Notification, SessionEnd | Rollout reader, plus an opt-in user-level Stop hook | `nogging-lifecycle.ts`: `agent_start`, `agent_settled`, `agent_before_settle` guard, `ui_prompt_*`, shutdown | Parity. |
| `session signal` | Per-session allow rule | Works in the sandbox | Works | Parity. |
| Input delivery (kickoff, send, nudge) | Pane typing checked against the composer box; typed ledger | `codex queue` plus a transcript check, composer classifier, startup-turn wait | Blind pane typing; "verification" is a fixed sleep; no readiness wait; kickoff recheck always refuses; nudge needs `--message` | **Gap.** PIH-006: private inbox read by the lifecycle extension, acknowledged, readiness reported (Decision 7). |
| Watch / state classification | Pane adapter, hooks, herdr | Pane adapter, rollout, herdr | Lifecycle events, plus herdr status; no pane adapter (`docs/session-wake.md` wrongly says "and the pane") | Parity through events; PIH-009 fixes the docs claim. A Pi pane adapter is not needed once events are reliable. |
| In-process specialists | Task tool over `.claude/agents/*.md` (6) | None (`multi_agent` untested) | None ("unknown" in capabilities) | **Gap.** PIH-007: `specialist` tool running bounded child Pi processes (Decision 8). |
| Out-of-process specialist instructions | n/a (in process) | The role label only; no roster text reaches the session | The role label only | **Gap.** PIH-007 for Pi. Codex is a recorded follow-up. |
| Exact resume | `--session-id` on a cold start, `--resume <id>` | `codex resume <thread>` from the recorded thread | Refused; no Pi session ID recorded; `--continue`/`--resume` silently dropped by the wrapper | **Gap.** PIH-003 with Pi's `--session-id` (Decision 4). |
| Model, effort, tier | Table, `--effort`, `tier_overrides`, routing efforts | Same; effort as `model_reasoning_effort` | `--provider`/`--model` only; `--effort` refused; no table entries; `--tier` only through a routed Pi entry; `--thinking` never used | **Gap.** PIH-004 (Decision 5); the values are OQ2. |
| Provider and model range | Anthropic models only | OpenAI models only | Any provider Pi supports, but Nogging selects none beyond a profile's fixed provider; in practice Z.ai GLM only | **Gap** (Product Owner decision of 2026-12-11). PIH-011: provider rows, an ordered fallback by credential readiness, a doctor credential check (Decision 19). |
| Token accounting | Transcript adapter | Rollout adapter | `unsupported_runtime`, although the session file has per-message usage | **Gap.** PIH-005 (Decision 6). |
| Quota / usage gate | Statusline cache | Rollout rate limits | Z.ai snapshot and probe only; the glm-usage footer still rejects the real `CREDIT_LIMIT` response (SPEC-ykda) | Z.ai is enough for this host; PIH-005 fixes the footer. Other providers stay unknown (Non-goal). |
| Statusline / footer | Opt-in usage statusline | None | glm-usage footer (opt-in) | Parity. |
| MCP | Operator MCP servers load; Nogging uses none | Restricted loops refuse an enabled MCP server | Built-in MCP loads from `.pi/mcp.json` and the personal config; the wrapper never passes `--no-mcp`; MCP tool names bypass the guard's matchers | **Gap.** PIH-001: `--no-mcp` for restricted, read-only and loop sessions; trusted keeps the operator's MCP like Claude (OQ5). |
| Web fetch | `WebFetch` (denied when restricted) | Not wired | None; `curl`/`wget` are floored | **Gap.** PIH-008: opt-in `web_fetch` for trusted sessions (Decision 9). |
| Web search | `WebSearch` (a hosted Anthropic service) | `web_search` exists, not wired | None | OQ3: no provider without an account and key; not in this change. |
| OS sandbox (network, filesystem) | None beyond the mount fence | bwrap/Landlock sandbox per command | None; `bwrap` is not installed on the delivery host | **Decided: none** (Product Owner, 2026-12-11; OQ1, Decision 20). Restricted Pi reaches Claude's level (denies plus fence), not Codex's, and the docs say so. |
| Remote Control / phone | `--remote-control` (orchestrator only) | Not found (Happier is planned in `dual-runtime-orchestrator`) | Not found | Not in this change. `pi-primary-runtime` gives a Pi Orchestration Agent its phone channel through the Console. |
| Orchestrator role | Only allowed runtime | Refused; `dual-runtime-orchestrator` plans it | Refused | Planned in `pi-primary-runtime` (TASK-PPR-004 to 008), after `dual-runtime-orchestrator` (OQ4, decided). |
| Planning session | Supported, write guard | Needs an explicit profile (sandbox reaches no Dolt) | Supported; the launch warning wrongly promises approval prompts | PIH-001 fixes the warning text. No other gap. |
| Console / API | Models and usage rows | Models and usage rows | Usage row only; no models row; settings requests refuse Pi | PIH-004 adds the models row. Settings requests for Pi are a follow-up (`console-settings-and-polish` owns that code). |
| Doctor | Hook and settings checks | Binary, prompt link, Stop hook, sandbox | Binary and guard only; no lifecycle, Node 22.19, Pi version or provider-readiness check; the specified untrusted-guard NOTE is unwired (`pi_project_trusted` has no caller) | **Gap.** PIH-009 (Decision 10). |

## Goals / Non-Goals

**Goals:**

- Every row marked "Gap" or "Bug" above is closed by a task, or answered by a decided open
  question.
- A Pi session can run the models of any provider Pi supports, Anthropic Claude and OpenAI
  Codex/GPT included, as soon as the Product Owner has registered that provider's credentials
  in Pi; Z.ai GLM stays the default until then (Decision 19).
- A Pi Lead can run a whole Bead under Nogging, and a Pi planner a whole planning session, with
  the same evidence and controls as a Claude or Codex session: restricted authority,
  read-only, priming, resume, tiers, token accounting, verified kickoff, in-process
  specialists.
- Each new harness part is plain TypeScript with Node built-ins, loaded without a build step,
  and tested offline with Node's test runner. This follows the `.pi/nogging/` conventions.
- Claude and Codex behaviour is unchanged by this change.

**Non-Goals:**

- An OS-level network or filesystem sandbox for Pi: decided no, with no follow-up change
  (OQ1, Decision 20).
- A Pi Orchestration Agent in this change: `pi-primary-runtime` plans it after
  `dual-runtime-orchestrator` (OQ4). Keep-warm for Pi stays as session wake decides it.
- Web search (OQ3).
- Quota observation for Pi providers other than Z.ai.
- Console settings requests for Pi.
- Codex out-of-process specialist instructions.
- Any feature in dispatch, loops, session wake or Antigravity. PIH-001's loop row only
  narrows a Pi loop session's authority at launch; the loop scheduler is untouched.
- Porting `/orchestrate` to Pi here; `pi-primary-runtime` does it with the Pi orchestrator.

## Decisions

### Decision 1: Test discipline

Every suite stays offline:

- No real `pi`, model, network, Dolt, `bd`, shared tmux or herdr server.
- A stub `pi` records its argv and environment.
- Extensions are tested with `node --test` and type stripping, driven through a fake `pi` and
  `ctx`.
- Temporary `HOME`, `XDG_CACHE_HOME`, `PI_CODING_AGENT_DIR` and `PI_CODING_AGENT_SESSION_DIR`.
- Session files come from redacted fixtures with no prompt text and no key.

Like the existing guard and lifecycle tests, a suite that needs Node type stripping:

- prints a distinct SKIP line when Node cannot strip types;
- fails under `CI=true`, as `floor-parity.test.sh` does.

The live behaviour is checked once, by hand, in PIH-010.

### Decision 2: Pi authority is enforced by the guard, keyed by the launcher

- **Authority value.** `scripts/session-launch` exports `NOGG_SESSION_AUTHORITY` (`restricted`
  or `trusted`) and `NOGG_SESSION_READ_ONLY` (`1` or unset) into the Pi process, from the
  resolved profile and flag. These are the same names the Antigravity path already uses for
  authority.
- **Restricted denies.** When the authority is `restricted`, or when a supervised session
  (`NOGG_SESSION_NAME` set) carries no authority value, the guard denies the shell commands of
  the Bash denies in `.nogging/launch-profiles/restricted.json`. The missing-value case fails
  closed. The list:
  - `git push`, `git remote`, `git config`;
  - `bd sync`, `bd dolt push|pull|clone`;
  - `dolt push|pull|remote`;
  - `gh`, `chmod -R`;
  - plus the floor entries already present.
- **Spellings.** Matching uses the same tokenizer as the floor: command position after `;`,
  `&&`, `||`, `|`, `$(`, `env`, `command` and similar.
- **Refusal text.** A denial names the allowed way forward, for example "restricted: commit
  locally and signal done with branch committed, not pushed", per the
  every-refusal-names-what-is-allowed rule.
- **Single source of truth.** `scripts/floor-parity.test.sh` reads the restricted Bash denies
  from `restricted.json` and proves the guard refuses each, so the two lists cannot drift.
- **Trusted** keeps today's behaviour. A Pi `--full-access` Lead still pushes.
- **Standalone Pi** (`NOGG_SESSION_NAME` unset) keeps today's floor-plus-boundary behaviour. This
  is the same as a standalone Claude in the repository: its tracked `.claude/settings.json`
  carries no restricted denies, because those live in the launch profile. The write boundary
  still treats standalone Pi as an execution role.
- **Read-only** passes `--tools read,grep,find,ls` and `--no-mcp`. The guard also denies
  `bash`, `write` and `edit` when `NOGG_SESSION_READ_ONLY=1`, as defence in depth.
- **MCP off.** Restricted and restricted-loop launches pass `--no-mcp`. A restricted loop
  session also gets the read-only tool set, matching Codex's `--no-commands` plus read-only.
- **Capabilities.** `session capabilities --agent pi` derives its answers from this policy:
  - restricted: push "no", open pull request "no", reach Dolt "yes, local server; remote sync
    denied";
  - trusted: unchanged.
- **Launch warning.** For Pi it no longer promises approval prompts.
- **What this is not.** These are guard rules, not an OS boundary. They cover Pi's `bash` tool,
  not a process that the agent starts in some other way. That is the same class of guarantee
  as Claude's restricted level, plus the mount fence. It is said plainly in
  `docs/security-model.md`.

### Decision 3: One context extension primes every Pi session

`.pi/extensions/nogging-context.ts`:

- **Loading.** It loads in every trusted Pi session: auto-discovered in a trusted project, and
  passed with `--extension` by the launcher. A process-global symbol makes a double load a
  no-op, as in the lifecycle extension. It is inert in a child of another runtime
  (`NOGG_SESSION_AGENT` set and not `pi`) and in a specialist child.
- **Beads priming:**
  - When the cwd is inside a Beads workspace and `bd` is on `PATH`, it runs `bd prime` with a
    10 s timeout and a 32 KiB output cap.
  - It runs on `session_start` with reason `startup` or `resume`, and again after
    `session_compact`.
  - The output is injected once through `before_agent_start` as a custom message, marked so a
    later prime replaces rather than stacks.
  - Any failure, timeout or missing `bd` injects nothing and never blocks the session. This
    matches Claude's SessionStart hook, which is advisory.
- **Path rules:**
  - It reads `.claude/rules/*.md` from the checkout root. Frontmatter `paths:` takes a glob
    list; a rule without `paths:` applies to the whole repository and is primed with Beads.
  - On the first `read`, `edit` or `write` `tool_call` whose normalized path matches a rule's
    globs, the rule's body is appended to that tool's result once per session. It is appended
    again after compaction.
  - Paths are normalized from the checkout root, as the guard does.
- **Skills.** Pi already discovers `.agents/skills` in a trusted project, and every supervised
  launch is trusted for its run. The installer already ships the lean-ceremony skills there.
  PIH-002 adds a static check that every shipped skill has a valid `SKILL.md` frontmatter that
  Pi accepts (name pattern, description present). It replaces the "Pi loads no skills" text in
  `templates/agents-block-lean.md` and `docs/using-with-pi.md`. Live discovery is confirmed in
  PIH-010.

### Decision 4: Exact resume uses Pi's own session ID

**Cold launch:**

- `session launch --agent pi` generates a UUID and passes `--session-id <uuid>`.
- It records `pi_session_id` and `requested_provider` in the session record.
- It accepts `--session-id` only when the installed `pi --help` lists it. Otherwise it refuses
  before side effects with "Pi 1.4.0 or newer is needed". The check reads `--help` only, like
  `codex_resume_options`.

**Resume** (`--resume <id>` for Pi):

- `<id>` must be a UUID, because Nogging only ever creates UUID sessions.
- The session file must exist. It is looked up under the effective session root:
  - `PI_CODING_AGENT_SESSION_DIR`, else the `sessionDir` key of
    `${PI_CODING_AGENT_DIR:-~/.pi/agent}/settings.json`, else `<agent dir>/sessions`;
  - by the glob `*/*_<id>.jsonl`, at most one match;
  - never by recency.
- A missing file refuses before side effects. Pi's `--session-id` would otherwise silently
  create a new empty session. The refusal says "this session has no recorded messages, launch
  it cold".
- The resumed launch passes the same authority, extensions and `--append-system-prompt` as a
  cold launch. The system prompt is rebuilt by Pi on every start; no message is re-sent.
- It records the same `pi_session_id`, and it restores the recorded model selection as the
  Claude and Codex resumes do (see Decision 5).

**Never by recency:** `--continue` stays refused for Pi.

**Shared resolver:** the session-file resolver is one function, shared with the token adapter
of Decision 6.

### Decision 5: Pi joins the model-selection table; effort means thinking

- **Table.** `.nogging/model-selection.json` and `templates/model-selection.json` gain
  `agents.pi.<tier> = {provider, model, effort}`.
- **Effort vocabulary.** Pi's effort values are its thinking levels: `off`, `minimal`, `low`,
  `medium`, `high`, `xhigh`, `max`.
- **Launch.** `session launch --agent pi` accepts `--effort` and forwards it as `--thinking`.
  `.pi.toml` accepts `thinking`.
- **Precedence** is the existing rule: explicit `--model`/`--effort` > project
  `tier_overrides` > table > profile > runtime default.
- **Validation.**
  - `tier_overrides` and the routing file accept `pi` with the same validation, using Pi's
    level list.
  - The table validator checks that each Pi entry names a provider and a model in the
    `provider/model` form Pi accepts.
  - Nothing probes live model lists.
- **`nogg models --agent pi`** prints the entries.
- **Records.** A `--tier` launch on Pi records `selection_tier`, `selection_tier_effort` and
  their sources like Claude and Codex.
- **Console.** The models row of `nogg api` includes Pi, because it is built from the table's
  agents.
- **Routing.** A routed Pi entry with its own model keeps working; its effort, when present, is
  validated as a thinking level.
- **Orchestrator guidance.** `.nogging/launch-prompts/orchestrator.md`, `docs/model-selection.md`
  and `docs/operating-model.md` replace "Pi has no table: launch Pi without --tier" with the
  same tier rule as the other runtimes.
- **Values.** The initial values are OQ2's recommendation.
- **Reconciliation note for archive.** The `model-selection` requirement "Session launch
  resolves a tier mechanically from the table" says that a tier for an agent without table
  entries, "including Pi", refuses. It is also modified by the open change
  `configurable-agent-routing`, so this change adds a requirement instead of modifying it.
  Whoever archives the later of the two changes removes the words "including Pi" there. The
  same applies to the `launch-profiles` scenario "Pi and Antigravity still refuse", which
  becomes "Antigravity still refuses".

### Decision 6: Pi token accounting reads the exact session file

- **Adapter.** A Pi adapter beside the Claude and Codex adapters in
  `scripts/lib/token_usage_adapters.py` resolves the file through the Decision 4 resolver from
  the record's `pi_session_id`. It never globs by recency.
- **What it counts.** Each `message` entry with an assistant `usage`, identified by session ID
  plus entry ID, so a re-read never counts twice:
  - input and output from `input`/`output`;
  - cache read and write from `cacheRead`/`cacheWrite`;
  - thinking from `reasoning` when present, else unknown;
  - provider total from `totalTokens`;
  - the model from `responseModel`, else `model`, and the provider.
- **Semantics.** Pi's `input` excludes cache reads, as its own `totalTokens` arithmetic shows.
  The adapter records that semantics as evidence and never adds a subset twice. Cost is not
  stored, because the token store has no cost field.
- **Segments.** A resume continues the same file. The adapter splits segments by the record's
  launch times, as the other runtimes do.
- **Specialist usage.** An entry for a `specialist` tool result whose `details.nogging_usage`
  holds the child's summed usage (Decision 8 defines the shape) is counted once under the
  parent session as specialist usage of the same Bead, identified by the tool call ID.
- **Tier attribution.** Pi gets tier attribution now that it has table entries.
- **Footer fix (discovery SPEC-ykda).** `.pi/nogging/extensions/glm-usage/quota.ts` accepts
  `CREDIT_LIMIT` token windows, including the 5-hour window without `nextResetTime`, using the
  redacted fixture `credit-limit-windows.json` that the Python parser already uses.

### Decision 7: Pi input goes through a private inbox the lifecycle extension acknowledges

Typing into a TUI pane cannot be verified for Pi. Pi has no queue command and no composer that
Nogging can read. Pi does let an extension submit a user message.

**The inbox:**

- A directory, `<canonical state>/sessions/<name>.pi-inbox/`, mode 0700.
- `nogg` writes each message as `<seq>-<nonce>.msg.json`: mode 0600, temp file then rename,
  at most 64 KiB. The content is `{id, text, deliver: "prompt"|"followUp"}`.

**The lifecycle extension, in a supervised Pi session only:**

1. **Ready marker.** On `session_start` in TUI mode it writes `ready.json` with its pid and Pi
   session ID, and removes it on shutdown.
2. **Watching.** It watches the inbox with `fs.watch`, plus a 1 s poll as a fallback.
3. **Taking a message.** It takes only regular files owned by its own uid, not group- or
   world-writable, opened with no-follow and within the size cap. It renames each to
   `.taken` before delivery, so two readers cannot both take it.
4. **Delivering.** It calls `pi.sendUserMessage(text, {deliverAs: "followUp"})` while a run is
   active, and plain `sendUserMessage(text)` when idle.
5. **Acknowledging.** It writes `<id>.ack.json` with the delivery mode and time, then removes
   the message.

Anything malformed is moved to `<id>.rejected.json` with a reason and is never delivered.

**`session kickoff|send|nudge` on a Pi session that has a ready marker:**

- writes the message and waits up to the existing delivery bound for the ack;
- reports `delivered` with the ack;
- on timeout, withdraws the message if it is still untaken and reports `unverified` without
  typing anything.

A taken message without an ack is reported as `taken, no acknowledgement`; it is never sent
twice.

**Kickoff:**

- waits, bounded, for `ready.json` before it writes, like Codex's startup-turn wait;
- an earlier kickoff can be rechecked through its ack instead of always refusing.

**Nudge for Pi** sends its `--message` through the inbox. A bare nudge with no message keeps
today's refusal, because Pi has no pending composer text.

**Fallback.** Without a ready marker (an older payload, or the lifecycle extension missing),
the existing pane path runs unchanged and still says `unverified`.

**Security** (the task is tagged `[security]`):

- The inbox is a new input channel into an agent. It sits in the owner-only canonical state
  directory.
- It adds no capability: any process that can write there runs as the same user and could
  already type into the tmux pane.
- The extension never follows symlinks and never reads outside its own session's inbox.
- Message text never reaches the log, the events file or an excerpt.

**Feature freeze.** This changes only how the existing commands reach a Pi session. The
dispatcher calls `session nudge` exactly as before. No event type is added to the session-wake
stream, and nothing in dispatch, loops or session wake changes.

### Decision 8: In-process specialists are bounded child Pi processes

`.pi/extensions/nogging-specialists.ts`:

- **Loading.** It loads in every trusted Pi session (auto-discovery, plus the launcher's
  `--extension`), with a double-load guard. It is inert in a specialist child.
- **The tool.** It registers one tool, `specialist`, with parameters `{type, task}`.

**Roster:**

- The single source is `.claude/agents/<type>.md`, the same six files Claude uses. Frontmatter
  supplies `name`, `description` and `tools`; the body is the specialist's instructions.
- Tools are mapped as follows:
  - `Read` → `read`;
  - `Grep` → `grep`;
  - `Glob` → `find`, `ls`;
  - `Bash` → `bash`;
  - `Edit` → `edit`;
  - `Write` → `write`.
- An unknown tool name makes that roster entry unavailable, with the reason in the tool's
  description. It fails closed.

**Child process:**

```
pi --mode json -p --no-session --approve --no-mcp
   --extension <guard> --tools <mapped>
   --provider <parent provider> --model <parent model> --thinking <parent level>
   --append-system-prompt <roster body plus a fixed boundary preamble>
   <task>
```

- **Environment:**
  - `NOGG_SESSION_NAME` is removed, so lifecycle, inbox and context stay inert in the child.
  - `NOGG_SESSION_ROLE=specialist:<type>`.
  - `NOGG_SPECIALIST_OF=<parent session name>`.
  - The parent's `NOGG_SESSION_AUTHORITY` is kept.
- **The boundary preamble** repeats the five specialist rules: one Bead, no `openspec/`, no
  claim, close or commit, a structured result, and discoveries reported up.
- **Guard enforcement in the child.** When the role starts with `specialist:`, the guard
  additionally denies:
  - `git commit`, `git push`, `git merge`, `git rebase`, `git reset`, `git tag`;
  - every `bd` subcommand except `show`, `list`, `ready`, `search`;
  - every `nogg` subcommand except `test`, `run-quiet`, `validate`, `doctor`, `recover`.

  So the roster rule "never claims, closes or commits" is enforced, not only stated.

**Bounds:**

- at most two specialist children at once per session;
- a wall time of 30 minutes, configurable as `pi_specialists.timeout_seconds`;
- abort of the parent tool call kills the child;
- the final text is capped at 64 KiB;
- stderr is never returned beyond a 2 KiB tail.

**Result.** The tool returns the child's final assistant text. Its `details.nogging_usage`
holds `{provider, model, input, output, cacheRead, cacheWrite, reasoning?, totalTokens}`,
summed from the child's `message_end` events. Decision 6 counts it.

**Out-of-process specialists.** `session launch --agent pi --role specialist:<type>` appends
the same roster body to the launch prompt, so an out-of-process Pi specialist gets its
instructions too.

**Capabilities.** `session capabilities --agent pi` reports in-process specialists "yes" with
the count, derived from the extension and the roster files.

**Docs:**

- AGENTS.md *Tool notes*: Pi now delegates in process; Codex and Antigravity do not.
- `docs/using-with-pi.md` *Specialists*.
- `CLAUDE.md` is not touched; its section is Claude-only.

### Decision 9: Web fetch is an opt-in extension for trusted sessions

`.pi/nogging/extensions/web-fetch/` follows the `.pi/nogging/` conventions and is enabled with
`pi_extensions`. It registers `web_fetch` `{url, max_chars?}`, with these rules:

- **Schemes and redirects.** `http` and `https` only. Each redirect hop is re-checked, at most
  five.
- **Address checks.**
  - The host is resolved, and the request connects to the resolved address, so DNS rebinding
    cannot swap it.
  - Loopback, private (RFC 1918), link-local, CGNAT, unique-local IPv6, multicast,
    unspecified and cloud-metadata addresses are refused.
- **Limits.** 20 s overall, a 2 MiB body cap, `max_chars` default 50 000.
- **Content handling.** `text/html` is reduced to readable text: scripts, styles and tags
  removed, entities decoded. Other `text/*` and JSON are returned as they are; any other type
  is refused.
- **No credentials.** No cookies, no authorization header, no proxy credentials from the
  environment.

Under restricted authority, read-only, or a loop role, the extension registers nothing,
matching Claude's restricted `WebFetch` deny. This repository enables it in its tracked
`.nogging/config.json` in the same task (OQ5).

### Decision 10: Doctor checks Pi's prerequisites; one capability page

**Doctor NOTEs, never failures, when `pi` is on `PATH`:**

- the Node that runs `pi` is older than 22.19.0;
- `pi` is older than 1.4.0;
- the lifecycle, context or specialists extension is missing;
- a provider credential that is not ready: this check is Decision 19's, which runs it for every
  provider a Pi tier may use instead of only the provider in use (PIH-011 owns it).

The specified untrusted-guard NOTE (`pi-onboarding`) has no caller today. It is restored
through the currently unused `pi_project_trusted` helper, which reads Pi's `trust.json`
without changing it.

**`docs/agent-capabilities.md`** is a docs-site page, linked from `docs/compatibility.md` and
the docs index. It is the public form of the matrix above, after this change: one row per
capability, a column per runtime (Claude Code, Codex, Pi, Antigravity), and what enforces it.

**Drift fixed in the same task:**

- `docs/compatibility.md` names Pi 1.4.0;
- `docs/session-wake.md` no longer says Pi is read from the pane;
- the herdr backend comment no longer calls the Pi live run pending;
- AGENTS.md *Tool notes* for Pi summarizes the new parity in two lines and points to the
  page.

### Decision 11: File ownership and parallel work

These files are shared:

| File | Edited by |
| --- | --- |
| Pi branch of `scripts/session-launch` | 001, 002, 003, 004, 007 |
| The guard | 001, 007 |
| The lifecycle extension | 006, then 003 (the session file in the readiness marker) |
| The session record and launch | 001, 003, 004, 011 |
| The model-selection table, `tier_overrides` and routing validation for Pi | 004, then 011 |
| Pi checks in `doctor` | 011 (provider credentials), then 009 (the rest) |

Each edit is small and local, and the dependency edges below order the overlapping ones. A Lead
rebases onto `develop` with `nogg worktree rebase` and keeps both sides.

`CHANGELOG.md` gets one line per task under [Unreleased]; conflicts there are resolved by
keeping both lines.

A needed edit to another task's file outside these edges is a discovery, not an edit.

### Decision 12: Acceptance

PIH-010 runs once on the delivery host:

- real `pi` 1.4.0 or newer, the real Z.ai provider, and the Anthropic or OpenAI provider only
  if the Product Owner has registered its credentials by then (otherwise those steps are
  recorded as skipped with the reason);
- a disposable packed scratch consumer and a private tmux socket;
- never the fleet socket, the canonical planning lock or the Orchestration Agent.

It writes `docs/acceptance/<date>-pi-harness-parity.md` from the template with every step's
result and an empty `Signed-off-by:`. Only the Product Owner signs.

### Revision of 2026-12-11 (planning session `pi-agent-integration`)

The Product Owner's research hand-off of 2026-12-11 (`pi-agent-2026-12-11.md`, a local working
paper, not a specification) was checked against the installed Pi 1.4.0 documentation (`cli.md`,
`mcp.md`, `security.md`, `settings.md`, `sessions.md`, `session-format.md`, `extensions.md`) and
herdr 0.9.5 before any task of this change was claimed. Six facts contradict or extend Decisions
2 to 8. Decisions 13 to 18 below take precedence over the earlier text where they differ; the
affected task lines say so. The follow-up changes `agent-work-context` and `pi-primary-runtime`
carry the work that goes beyond parity.

Verified facts:

- `--no-mcp` disables only the built-in MCP support; "an extension that replaces the built-in MCP
  support" stays active. `--tools` does not remove MCP tools unless an entry starts with `mcp__`,
  and `codemode` scripts reach MCP tools independently of the active tool set.
- `-ne`/`--no-extensions` disables discovered, configured and built-in extensions; explicit `-e`
  paths still load. Today a supervised Pi loads every user-level extension and package as well:
  on the delivery host that is herdr's `herdr-agent-state.ts` (integration v9) and the package
  `npm:pi-glm-usage`.
- Project trust loads `.pi/extensions` from the working folder. A supervised launch passes
  `--approve`, so a Lead's own, writable worktree supplies the guard that restricts it.
- `/reload` replaces the extension runtime. Code that keeps a process-global "already loaded"
  marker registers nothing in the new runtime, so the guard, lifecycle and context handlers of
  Decisions 3, 7 and 8 would silently vanish after a reload.
- Pi resolves the session directory as `--session-dir` > `PI_CODING_AGENT_SESSION_DIR` > the
  `sessionDir` setting, and the project's `.pi/settings.json` `sessionDir` is read even before
  trust and resolves relative to the working directory. Decision 4's resolver reads only the
  global setting.
- A session file is a tree of `id`/`parentId` entries. Besides assistant messages, `usage`
  entries (for example `kind: "cache_warm"`), `compaction` and `branch_summary` entries carry
  usage that counts toward the session total; unknown `kind` values are normal usage. A `/fork`
  or `/clone` writes a new file whose header names `parentSession`.

### Decision 13: A supervised Pi loads a controlled set of extensions

- **Explicit list.** Every supervised Pi launch, and every specialist child of Decision 8, passes
  `--no-extensions` and then one `-e` per extension it means to load:
  - Nogging's own extensions (guard, lifecycle, context, specialists), from a launch snapshot;
  - the extensions enabled in `pi_extensions`;
  - herdr's Pi integration, only when the session runs on the herdr backend and `herdr
    integration status` reports it installed. Its path is the one herdr reports.
- **Snapshot.** The launcher copies Nogging's own extension files from the checkout that runs
  `scripts/nogg` (the main checkout for an orchestrated launch) into the session's state
  directory, owner-only and read-only, records each file's SHA-256 in the session record, and
  loads them from there. A Lead that edits `.pi/extensions/` in its worktree changes nothing for
  its own running or reloaded session.
- **Nothing else loads.** User-level and project extensions, packages, and replacement MCP
  extensions are not loaded. Built-in MCP stays governed by `--no-mcp` (Decision 2). A trusted
  session that should keep an operator's MCP servers loads `builtin:mcp` explicitly.
- **Honest limits.** This is not an OS boundary: same-user files stay writable. `session
  capabilities` and `docs/security-model.md` say which control enforces each answer.
- **Standalone Pi** (no `NOGG_SESSION_NAME`) is unchanged.

### Decision 14: Extensions survive `/reload` and runtime replacement

- No Nogging extension keeps a process-global "already loaded" marker. Duplicate loading is
  prevented by Decision 13 (each extension is passed once) and, within one runtime, by
  registering on `session_start`.
- Every watcher, timer, child process and open file is closed in an idempotent
  `session_shutdown` handler, which Pi runs before reload and session replacement.
- After a reload, exactly one inbox watcher, one priming and one guard are active, and no child
  of the old runtime survives.

### Decision 15: The session file is identified, not searched

- **Recorded path.** On `session_start` the lifecycle extension writes the Pi session ID and the
  real session file path into the readiness marker of Decision 7. The launcher records them as
  `pi_session_id` and `pi_session_file`. Resume and token accounting use the recorded path.
- **Fallback resolver.** Only for a record without `pi_session_file`, the resolver follows Pi's
  precedence: the recorded `--session-dir`, else `PI_CODING_AGENT_SESSION_DIR` of the launch
  environment, else the project `.pi/settings.json` `sessionDir` resolved from the record's
  working directory, else the global setting, else `<agent dir>/sessions`. It looks up by ID,
  never by recency.
- **Identity checks before resume.** The file's header must carry the recorded ID and a `cwd`
  whose real path equals the record's working directory. Resume refuses before side effects:
  - no file, an empty file, or two files with the ID;
  - a different `cwd` or worktree root;
  - a header naming `parentSession` when the record did not launch a fork;
  - a concurrent owner: another active record with the same `pi_session_id`, a live readiness
    marker of another process, or a herdr pane whose agent state reports the same session ID.
- **Identity after open.** Kickoff and send for a resumed session first check that the new
  readiness marker names the recorded session ID; a mismatch stops the session and reports it.
- **herdr native restore.** Nogging never resumes a Pi session that herdr has already restored
  into a live pane (the concurrent-owner rule), and a herdr-restored pane is not adopted as a
  Nogging session on the strength of its pane ID. A pane or process ID never stands in for the
  Pi session ID. The live acceptance records whether herdr 0.9.5 restores Nogging's Pi panes.

### Decision 16: Delivery is acknowledged acceptance, never completion

- **What an acknowledgement means.** The extension acknowledges when Pi accepted the message,
  with `started` (it began a run) or `queued` (a follow-up behind a running turn). The command
  reports `delivered (started)` or `delivered (queued)`. Neither means the work is done.
- **Stale readiness.** A readiness marker counts only when its process is alive with the
  recorded start time, its Pi session ID equals the record's, and it was written after the
  session's last launch. A marker left by a crash is ignored and reported.
- **Exactly once at the receiver.** The extension keeps a ledger of delivered message IDs in the
  inbox. A message it took but did not acknowledge before a crash is reported as
  `delivery unknown` after restart and never delivered again.
- **Abort.** When the operator aborts a run, queued follow-ups may still run; the delivery report
  for a queued message says so.
- **One reader.** Pi's RPC mode is not used for a session that runs in a pane: there is never a
  second reader of the same session.

### Decision 17: Pi token accounting counts every billed entry once

- Every entry with a `usage` object counts once by session ID and entry ID: assistant messages,
  `usage` entries of any `kind`, and the usage of `compaction` and `branch_summary` entries.
  Entries on abandoned branches count too: they were billed.
- A file whose header names `parentSession` does not count an entry whose ID the parent file
  already holds.
- An unparseable last line is skipped and read on the next collection; collection stays
  idempotent.
- Unknown counters, providers or prices stay unknown, never zero; quota windows are not usage.

### Decision 18: Specialist children write one at a time and name what they reviewed

- At most one writing specialist (`backend-engineer`, `frontend-engineer`, `test-runner`) runs at
  a time in a worktree; read-only roster entries (`architect`, `code-reviewer`,
  `ui-ux-designer`) may run beside it up to the cap of two.
- A read-only parent (`--read-only` or a restricted loop) offers only the read-only roster
  entries.
- The tool result names the commit and a hash of the worktree state the child started from, so a
  review is tied to a concrete Git state.
- The child is started with `--no-extensions` and the guard snapshot of Decision 13.

### Product Owner decisions of 2026-12-11 (planning session `pi-po-decisions`)

The Product Owner answered this design's open questions on 2026-12-11, before any task of this
change was claimed. Decisions 19 and 20 take precedence over earlier text where they differ;
the affected task lines say so.

1. No OS sandbox for Pi: bubblewrap and micro-VM are dropped (OQ1, Decision 20).
2. Pi shall be able to use all models, Anthropic Claude and OpenAI Codex/GPT included, through
   Pi's own providers, not only Z.ai GLM. The Product Owner still registers the provider
   access; the plan works as soon as the credentials exist, with GLM as the default until then
   (Decision 19).
3. Pi shall become available as the Orchestration Agent, sequenced after
   `dual-runtime-orchestrator` (OQ4; planned in `pi-primary-runtime`).
4. Roles: Lead and specialist go Pi-first; planning follows after the comparison report of
   `pi-primary-runtime` (its OQ3, recommendation accepted).

Facts checked on the delivery host against Pi 1.4.0 for Decision 19:

- Pi's bundled catalog lists `claude-opus-5-5` and `claude-sonnet-5-5` under the provider
  `anthropic`, `gpt-6-luna` and `gpt-6.1-sol` under `openai-codex` (and `openai`), and
  `glm-5.3-flash` and `glm-5.3` under `zai`.
- `pi auth check --provider <p>` prints `ready`, `not_ready` or `invalid` and exits 0, 1 or 2.
  It emits a credential only with `--credentials`, and refreshes an expired OAuth credential
  unless `--no-refresh` is given. On the delivery host today `zai` is `ready`; `anthropic` and
  `openai-codex` are `not_ready`.
- Pi takes a credential from its `auth.json` (written by `/login`, for an API key or a
  subscription sign-in) or from the provider's environment variable, in that order after a
  runtime `--api-key`.

### Decision 19: Pi runs any provider's models; GLM stays the default until credentials exist

- **Provider rows.** Each Pi tier entry of the model-selection table keeps its default row
  `{provider, model, effort}` (OQ2, provider `zai`) and gains `providers`: further rows keyed by
  Pi provider ID. The shipped rows mirror the native runtimes' rows of the same tier:

  | Tier | `zai` (default) | `anthropic` | `openai-codex` |
  | --- | --- | --- | --- |
  | `routine` | `glm-5.3-flash`, `low` | `claude-sonnet-5-5`, `low` | `gpt-6-luna`, `low` |
  | `standard` | `glm-5.3-flash`, `medium` | `claude-sonnet-5-5`, `high` | `gpt-6-luna`, `medium` |
  | `complex` | `glm-5.3`, `high` | `claude-opus-5-5`, `xhigh` | `gpt-6.1-sol`, `low` |

  PIH-011 confirms every model ID offline against Pi's bundled catalog; a missing ID is a
  blocking discovery.
- **Any provider.** `tier_overrides.<tier>.pi.rows.<provider>` adds or replaces a row `{model,
  effort}` for any provider ID Pi knows, so a provider without a shipped row (for example
  `openai` with an API key, or OpenRouter) needs no table change.
- **Order.** `tier_overrides.<tier>.pi.providers` is an ordered list of provider IDs for that
  tier, each with a row. A listed provider without a row is refused by `models check`, `validate`
  and a launch before any side effect. `tier_overrides.<tier>.pi.effort` applies to the chosen
  row; a plain `model` override is accepted only when one provider is listed or none is.
  Without an order, only the default row is used, with no credential check: today's launches do
  not change.
- **The walk.** With two or more providers listed, a Pi `--tier` launch, a routed Pi entry and
  the Pi orchestrator's model selection check each provider in order with `pi auth check
  --provider <p>`: bounded to 10 s, never with `--credentials`, refresh allowed as Pi itself
  would at start. The first `ready` provider is used. The others are recorded as skipped with
  their state: `not_ready`, `invalid`, or `unknown` for a timeout or an unrecognised answer.
  The launch line and the record name the provider in effect and its source (`table`, `project`,
  `routing` or `launch`). When no listed provider is ready the launch refuses before side
  effects, naming each provider, its state and the fix (`/login <provider>` in Pi, or the
  provider's key variable), never a value.
- **Explicit model.** `--model <provider>/<model>` for Pi sets both and skips the walk; a bare
  `--model` keeps the resolved provider. A routed Pi entry's `models` and `allow` items may name
  `provider`; `provider` is refused for every other agent.
- **Doctor.** For every provider a Pi tier may use (the default rows, a project order and rows,
  routed Pi entries), `doctor` runs `pi auth check --provider <p> --no-refresh`, bounded to
  10 s, and prints a NOTE, never a failure, for one that is not `ready`: the provider, its state,
  the tiers that fall back meanwhile, and the fix. No credential ever appears in its output. This
  replaces Decision 10's single provider-in-use check.
- **Visibility.** `nogg models --agent pi` prints per tier the order, each row and the provider a
  launch would use now, with its readiness. The `nogg api` models answer carries the rows and
  the order, without a readiness probe.
- **Usage.** Token accounting already records the provider per entry (Decision 6). `nogg usage
  --agent pi` keeps reading Z.ai only; for another provider the answer is `unknown`, never
  borrowed from the Claude or Codex readers.
- **This repository.** PIH-011 sets this repository's tracked order from OQ6's recommendation,
  so the switch happens by itself once the Product Owner registers a credential. Until then
  every launch falls back to `zai` and says so. Nogging ships no order to consumers.
- **Credentials.** Nogging never stores, prints or passes a credential. Registering a provider
  is the Product Owner's step in Pi (`/login <provider>` or the key variable).

### Decision 20: No OS sandbox for Pi, and the consequence is stated

- No bubblewrap, micro-VM, container or other OS boundary is built for Pi, now or in a planned
  follow-up. Restricted Pi stays at Claude's restricted level: the command floor, the guard's
  restricted denies, the `openspec/` write boundary, the mount fence and the extension snapshot
  of Decision 13.
- `session capabilities`, `docs/agent-capabilities.md`, `docs/security-model.md` and
  `docs/using-with-pi.md` say that Pi runs without OS isolation under every profile, that this
  is a decision and not a pending item, and that an operator who needs OS isolation uses Codex's
  restricted level or runs the whole host inside a VM or container of their own.
- Nothing in this change refuses Pi for missing isolation. `pi-primary-runtime` drops its
  planned isolation switch for the same reason.
- The `.pi.toml` header comments stop pointing to a future sandbox.

## Open Questions

The Product Owner answered OQ1, OQ2 (by extending it) and OQ4 on 2026-12-11; see *Product Owner
decisions of 2026-12-11* above. OQ3 and OQ5 stand on their recommendations, and OQ6 is new with
the provider decision.

- **OQ1: OS sandbox for restricted Pi.** *Decided no* (Product Owner, 2026-12-11). Neither
  bubblewrap nor Pi's micro-VM example is adopted, and no follow-up change plans one. With
  Decision 2, restricted Pi reaches Claude's restricted level: denies, plus the mount fence,
  plus the write guard. Decision 20 states the consequence.
- **OQ2: Pi table values.** *Accepted as the default rows, and extended by Decision 19* (the
  Product Owner wants every provider's models, not only GLM). The default rows, all on the
  provider `zai`:
  - `routine`: `glm-5.3-flash`, thinking `low`;
  - `standard`: `glm-5.3-flash`, thinking `medium`;
  - `complex`: `glm-5.3`, thinking `high`.

  This keeps today's Lead preference (GLM 5.3 Flash) for routine and standard work. A project
  changes any of it with `tier_overrides`. PIH-004 confirms both model IDs against Pi's bundled
  catalog offline; a missing ID is a blocking discovery.
- **OQ3: Web search.** Claude's `WebSearch` is a hosted service with no Pi counterpart. Every
  search API needs an account and a key. *Recommendation:* only `web_fetch` now. A planner that
  needs search runs on Claude. Search becomes a follow-up once the Product Owner names a
  provider; its key would live in Pi's own auth store.
- **OQ4: Pi as the Orchestration Agent.** *Decided: a goal* (Product Owner, 2026-12-11). Not in
  this change: `pi-primary-runtime` plans Pi as a third orchestrator runtime, sequenced after
  `dual-runtime-orchestrator` by explicit Beads edges, with its own tasks for the singleton,
  trust, phone access through the Console and exact resume. It builds on this change's resume
  (PIH-003), delivery (PIH-006) and provider selection (PIH-011).
- **OQ5: Defaults for MCP and web fetch.** *Recommendation:*
  - MCP stays available to trusted Pi sessions, as for Claude, and is off for restricted,
    read-only and loop sessions.
  - `web_fetch` is opt-in for consumers and enabled in this repository's tracked config.
  - The specialists and context extensions are always on, like Claude's agents and
    SessionStart hook.
- **OQ6: Provider order for this repository.** *Recommendation* (applied by PIH-011, changed
  by the Product Owner through a `routine` Bead):
  - `complex`: `anthropic`, then `zai`, with the `anthropic` row at thinking `high`, matching the
    standing Claude override that keeps Opus at effort `high`;
  - `standard`: `openai-codex`, then `zai` (`gpt-6-luna`, `medium`, the Product Owner's Codex
    default);
  - `routine`: `zai` only.

  `gpt-6.1-sol` is not ordered, which keeps the Codex cost policy (Sol only for extremely hard
  tasks, on explicit choice).

## Risks / Trade-offs

- **Guard denies are not a sandbox.** A restricted Pi agent that writes a script and runs it
  through `node -e` could still reach the network. The Product Owner accepted this and decided
  against an OS sandbox (Decision 20); the docs say so, and name Codex's restricted level or an
  operator-provided VM or container around the whole host as the way to get OS isolation.
- **A fallback provider changes the model.** With a provider order set, a launch whose first
  provider has no ready credential runs on the next one. The launch line, the record and
  `nogg models --agent pi` say so, and `doctor` names the missing credential (Decision 19).
- **Provider terms and shared limits.** Which credential the Product Owner registers in Pi (an
  API key or a subscription sign-in that Pi offers) is their choice and must be allowed by that
  provider's terms. A Pi session on a subscription that Claude Code or Codex also use draws on
  the same limits, and Nogging's Claude and Codex usage readers do not see Pi's share.
- **A restricted Pi Lead can no longer push.** Anyone who relied on that today must launch with
  `--full-access` or `--profile trusted`, as for Claude. The CHANGELOG and the refusal text say
  so.
- **Pi moves fast.** Every new behaviour depends on Pi 1.4.0 flags and events. Doctor notes an
  older Pi, launch refuses resume and read-only on one, and the live run records the version.
- **Specialist children cost tokens and time.** The concurrency cap and wall time bound them,
  and their usage is counted (Decision 6).
- **The inbox adds an input path.** It adds no authority (Decision 7). The extension's
  no-follow, owner and size checks are covered by tests.
- **The archive reconciliation in Decision 5** must not be forgotten. It is repeated in the
  tasks' dependency contract.

## Migration Plan

- **No data migration.**
- **Existing records.** A record without `pi_session_id` cannot be resumed, as today.
- **Existing consumers** get the new extensions with `nogg update`.
- **No new top-level config key is needed.** `pi_specialists.timeout_seconds` is optional,
  `pi_extensions` gains an optional `web-fetch`, and a Pi `tier_overrides` entry gains the
  optional `providers` and `rows` keys (Decision 19). Without them every Pi launch keeps the
  default `zai` row.
- **Rollback.** Revert the task's commits. Nothing persistent outside the repository is
  written, apart from Pi's own session files, which Pi writes anyway.
