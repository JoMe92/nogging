# Design and implementation guide

## Context

The owner should be able to plan freely in German or English, see why work is
waiting and intervene from a phone without knowing a Bead ID. The Console stays
a dependency-free browser client and local Node server. Existing supervised
planning remains the sole OpenSpec writer. Use this change's task IDs to locate
the capability contract and the matching delivery slice in tasks.md.

## Goals / Non-Goals

A usable increment is an owner journey with its UI, enforcement, docs and tests.
The first useful release covers Pi conversations through separate handoff and
release. Queue interventions, alternative clients and acceptance follow. No new
terminal, unrestricted shell, remote multi-tenant identity service or second
source of truth for execution. No external provider is provisioned by this plan.

## Decisions

### 1. Information architecture and design system v2

Retain Nogging's green identity, local Poppins headings, system body, monospace
IDs and system/light/dark modes. Evolve css/tokens.css, base.css, components.css
and components.js in place. Add semantic canvas, raised surface, selection,
emphasis, priority, freshness and state roles. Reuse 4/8/12/16/24/32/48 spacing,
12/14/16/20/24/32 typography, compact and comfortable density and a shared
page gutter. Minimum targets stay 44 CSS px. Normal text contrast at least 4.5:1,
controls and visible focus at least 3:1. State has words and shape. Respect
reduced motion. View CSS owns layout. Keep the contract scan and #/design live.

Desktop at 1024 px and above uses a collapsible 216 px rail, fluid centre and
optional inspector. At 768–1023 use a drawer and one primary pane. Below 768
use Home, Planner, Inbox, Work, More at the bottom, one pane, safe areas and a
composer above the keyboard. Use content fit for long labels. Browser Back
restores the parent, filter, scroll and invoking focus. No page-wide horizontal
scroll at 320 px or 200% zoom. Tables, graph and code may scroll locally.

| Destination | Content and primary intent | Existing paths to preserve |
| --- | --- | --- |
| Overview | decisions, active work, next eligible feature, recent results | #/, #/cockpit and all Cockpit subroutes |
| Planner | chat history, New chat, draft and sources | new #/planner and #/planner/:id |
| Inbox | decisions first, informational items separately | new #/inbox, links to original facts |
| Features | owner tickets, technical tasks by filter, reviews | #/board, #/ticket/:id |
| Queue and Roadmap | projected starts, holds, change order, graph | #/roadmap, #/graph and node deep links |
| Agents | live sessions, evidence, output, intervention history | #/agents, #/overview, #/session/:name |
| Delivery, Usage, Settings | checks, quotas, models and automation policy | existing subroutes, login and hidden #/design |

Use one title, context, freshness and one prominent next action per page. Keep
Refresh secondary everywhere. Explain effects before acting. “Pause live updates”
never controls a worker. “Move to top” changes board rank only. “Approve for
development” names the revision and start scope. “Accept result” closes the
ticket only. A setting request states that it creates work. Prototype strings
are examples. Use the existing UI language consistently and centralise labels.

### 2. Chat and plan are separate from implementation

Desktop Planner has a conversation list, streamed discussion and revision pane.
Collapse history first. On mobile switch Chat / Plan / Sources without losing
unsent text. An empty chat offers Explore idea, Compare options, Plan feature or
Continue existing work. Explore, Design and Prepare are reversible views on the
same draft. The user can correct assumptions and leave unresolved questions.
An optional guided interview asks one material question at a time with a suggested
choice, tradeoffs, free text and Decide later. No default counts as an answer.

| State | Durable evidence | Allowed next step |
| --- | --- | --- |
| Chat or draft | local conversation, no task or planning lock | revise, branch, archive, discard |
| Reviewable | immutable revision, project reference, decisions, scope and checks | edit or confirm transfer |
| Transferring | request ID, revision digest and planning session | follow, wait for lock, recover |
| Planned | ticket, change, approved diff, reachable planning commit and mapped tasks | review differences and separately release |
| Released | exact plan SHA, granted scope, caps and priority | launch eligible work, hold future starts |
| Needs decision | reason, evidence, permitted responses, recipient | respond, defer, revise scope |
| In review | implementation commits, PR, CI, evidence and acceptance gaps | accept or send back |

Do not infer success from a chat reply, a generated file or a closed Bead alone.
A release follows the existing ticket identity, release and review paths. Never
start an unapproved revision. Recheck the approved SHA against the actual worker
base before launch. The incident on SPEC-5s8m showed why a local commit alone
is insufficient. For explicitly local-only repositories use their configured base.

### 3. Transport, storage and authority

Browser → authenticated Console routes → console/server/nogg-client.js → fixed
scripts/nogg api readers or named ticket actions → repository-owned services.
No direct file, process or Git access from a browser. Reuse auth, origin check,
CSRF, one-use scoped grants, bounded JSON, timeouts, audit and response policy.
All mutations validate the exact schema and the caller again in nogg. Never
allow arbitrary commands, roles, paths, provider endpoints, profiles or shell
arguments. Add contracts under schemas/console-api/v1 and examples in docs.
The API stays read-only. Keep subscriptions shared and pause reads in hidden tabs.

Store chat records in the canonical private state directory under planner/ with
opaque IDs bound to the repository and an owner credential. The current login
does not identify a person. Require a separate opaque owner key issued at explicit
enrolment, stored as a hash on the host and in a secure HTTP-only cookie on the
client. Pair another device only through a single-use, short-lived owner grant.
No claiming an existing history on first login. Revoke devices and redact logs.
Offer export, archive, retention settings and explicit permanent deletion with a
preview of linked records. Formalised plans and audit evidence remain independent.
Keep private files 0600, directories 0700, reject traversal and symlinks. No raw
prompts, attachments, cookies or provider keys in Git, command lines or audit rows.

Persist ordered turns, event sequence, client request ID, parent revision and
exact provider session identity. Use atomic replace under a per-conversation
lock and bounded append-only events with snapshot recovery. Define reads for
conversations, messages since cursor, plan revisions, sources, queue and inbox.
On a cursor gap reload the authoritative snapshot. Bind each mutation to owner,
repository, object version, action and idempotency key. A repeat with identical
content returns the recorded outcome. A mismatch or stale revision requires a
fresh preview. A lost acknowledgement means unknown until reconciled.

### 4. Runtime boundary and research

Use a host-side adapter with start, prompt, event stream, cancel, capabilities
and exact resume. One owner per process. Pi first through a dedicated RPC child,
never attach a second reader to a supervised Pi inbox. Keep the Console process
free of SDK dependencies. Launch only from nogg with an allow-list of reviewed
read tools, no project extension auto-discovery, shell, writes, nested sessions
or arbitrary network. A prompt alone cannot enforce this. Run outside a writable
checkout, expose scoped project excerpts through typed readers and supply only
the selected provider credentials to the runtime. Decline unsafe configurations.
Claude Code and Codex adapters follow the same conformance suite. Never silently
switch model, bill another provider, expose the orchestrator thread or fall back
to the most recent conversation. Existing Pi operator routing is independent.

Project only is the default. Auto may use the web under a prior scoped opt-in.
Research runs an explicit bounded comparison. Deep research previews time,
query and cost ceilings before starting. Start with one configurable search
provider such as Brave via a server-side adapter. The local web-fetch extension
is trusted-only and cannot discover URLs. Reuse its policy in a narrow service
without upgrading chat privileges. Send minimal public queries, never repository
text or attachments by default. Check public destinations and redirects, MIME,
size, time and cumulative budget. Results are untrusted data. A source records
title, canonical URL or repo path and commit, access time, excerpt and supported
claim. Prefer primary sources, expose contradictions and separate inference.
Never invent citations, costs or successful retrieval. No paid calls in CI.

### 5. Formal handoff and skills

On confirmation freeze a versioned brief. Include owner-approved sections only,
selected evidence, non-goals, testable criteria, dependencies and unresolved
risks. Show exactly what leaves the private chat. Persist a transfer receipt
before creating or reusing one human ticket. Link the change using the existing
planner authority. Pass a reference to quoted data, never a shell or kickoff
assembled from user text. The formal planner alone allocates its dedicated
worktree from updated origin/develop, obtains plan-begin, reviews discoveries,
validates both ways, commits as planning before materialize, wires dependency
edges, integrates by fast-forward, calls plan-end and retires its worktree.
Return a review link to the owner. Never keep a planning lock while awaiting chat.
On failure resume from the last proven milestone, never duplicate tickets or
claims, steal locks, edit execution worktrees or force integration.

Ship concise planner interview, evidence review, handoff and UX review guidance
through existing per-runtime entry points backed by a single versioned source.
Reuse openspec-explore/propose and the current planning sequence, keep changes
to managed files upgrade-safe, avoid overwriting user skills. Record which
skills ran. Test outputs and refusal behaviour with fixtures. No skill or page
can grant a tool, change authority or release work by itself.

### 6. Queue and autonomous work

Use existing release metadata and ticket APIs. A board move stays cosmetic.
The queue consumes a separately confirmed, versioned snapshot of selected
roadmap steps and per-feature owner overrides. Until adoption the existing
roadmap remains intent. After adoption show the active revision, diff to the
latest proposed order and the actual next eligible item. An override may adjust
order among independent eligible peers only. No hidden priority number.

Each selection first excludes unreleased or stale plans, held items, unmet
dependencies, recorded parallel conflicts, missing evidence and live owners.
Prefer the earliest eligible adopted step then explicit queue position, P0–P4,
oldest release and stable ID. A blocked item cannot starve independent work
permitted by the adopted parallel groups. Show the first failing predicate and
the next action. Re-evaluate the exact revision, usage gates, start window with
time zone, repository capacity, owner budget and prior receipts under the same
launch lock as manual release. Account for all live Leads. Deny automatic starts
on unknown required data. Pause affects future starts only. Failed or uncertain
birth consumes its slot until reconciled. A dry run performs no writes.

Manual is the default. Authorising an individual release and enrolling its exact
revision for automatic starts are distinct. Use the existing orchestrator's
approved standing instruction and an operator-owned, bounded queue command that
only selects already enrolled work. Keep browser grants independent of the
orchestrator. Existing ticket writes retain their caller restrictions. A standing
instruction is never a browser token or a transfer of full access. A single
authorised call rechecks scope and launches via existing supervised Lead paths.
No new scheduler, loop mode, timer, dispatch decision, wake type or background
model polling. Show 'awaiting operator setup' where no existing approved run
is available. Never create or approve a loop on behalf of the user. Changes
to frozen subsystems require a future owner decision after the baseline.
No automatic PR merge or acceptance signature. Use existing checks and reviews.

### 7. Decisions, feedback and recovery

Build Inbox from existing attention facts plus private response receipts. Deduplicate
by originating object, instance and observation. Retain the report when a later
turn merely started. Distinguish actionable decisions, informational history,
queued, received, unknown, resolved and superseded. Display source, age, risk,
recommendation, affected work and exact next action. Defer changes visibility
only. A stale response never reaches a replacement worker. For a live eligible
Lead allow only a reviewed answer to a current question or bounded steering for
the same task via verified delivery. No arbitrary session send, key injection,
tool grant or forwarding raw logs. Preserve unknown delivery for reconciliation.
Escalate specifications to a draft, CI failures to evidence and access problems
to operator instructions. Stop requires confirmation, preserves dirty work and
is distinct from pausing starts. Do not silently resume an ended worker.

PPR-006 (SPEC-n13e) targets the Pi orchestrator only. Share rendering and receipt
conventions without depending on its implementation or broadening its authority.
CON-009 (SPEC-yxro) has outstanding live acceptance. Keep its reports intact.
The new evidence is independent. Check current contracts again at kickoff.
The unresolved console base archives require archive ordering, not a bypass of
validation. Apply this delta after nogging-console, console-tickets,
console-board-actions, console-settings-and-polish and console-flow-and-graph
have supplied their effective contracts. Preserve scenarios and review any
intervening action additions at archive time.

## Rollout, evidence and rollback

Feature flags default off for new runtime, research, handoff and automation
capabilities. Enable in order on a scratch install, one internal owner, then
a project opt-in. The old shell remains selectable during migration. Feature
flags are enforced server-side. Existing work keeps its original grant. On
rollback stop new admissions, drain or explicitly cancel active requests,
keep versioned receipts, export drafts and restore the old shell. Older
readers must fail closed on newer data. Never replay a launch on downgrade.
Ship migrations, docs, manifest and CLI discovery in the slice introducing
each asset. Every action needs refusal, expiry, retry and redaction tests.
Use generated examples, local fixtures and stub providers. Real-device and
provider acceptance is explicit and unsigned until the owner signs.

## Risks and open decisions

A shared browser profile cannot prove two different people. Require explicit
device pairing. Model costs may be unavailable. Report unknown and refuse
cost-bounded automation without reliable metering. A verified send cannot prove
resolution. Distinguish the facts. Search provider selection and actual limits
are operator configuration. A text-only runtime can decline image input with a
clear fallback. UX references are patterns, never asset dependencies.

## Research basis

- Codex clarification and review https://developers.openai.com/blog/run-long-horizon-tasks-with-codex
- Claude collaborative planning https://code.claude.com/docs/en/claude-code-on-the-web
- Cursor diagrams and selected work https://cursor.com/changelog/2-2
- Kiro requirements and acceptance https://kiro.dev/docs/specs/
- Linear delegation https://linear.app/docs/automations
- GitHub intervention https://docs.github.com/en/copilot/concepts/agent-capabilities/choosing-and-delegating-agent-work/agent-management
- Pi adapters https://docs.pi.dev/latest/rpc and https://docs.pi.dev/latest/extensions
- Search adapter https://api-dashboard.search.brave.com/documentation/services/web-search

## Implementation dependencies

Direct edges below are authoritative. Independent slices can run concurrently.
Integrate prerequisites into the actual worker base before dependent work starts.
Use separate modules for each flow and make small additive registrations in shared
routers and manifests. Each slice owns its feature flag, documentation, UI, tests
and CLI or schema changes where applicable. Review overlapping files before launch.

| Task | Requires |
| --- | --- |
| TASK-NCW-001 | None |
| TASK-NCW-002 | TASK-NCW-001 |
| TASK-NCW-003 | TASK-NCW-002 |
| TASK-NCW-004 | TASK-NCW-002 |
| TASK-NCW-005 | TASK-NCW-002 |
| TASK-NCW-006 | TASK-NCW-002 |
| TASK-NCW-007 | TASK-NCW-002 |
| TASK-NCW-008 | TASK-NCW-007 |
| TASK-NCW-009 | TASK-NCW-008 |
| TASK-NCW-010 | TASK-NCW-009 |
| TASK-NCW-011 | TASK-NCW-009 |
| TASK-NCW-012 | TASK-NCW-009, TASK-NCW-011 |
| TASK-NCW-013 | TASK-NCW-012 |
| TASK-NCW-014 | TASK-NCW-010 |
| TASK-NCW-015 | TASK-NCW-014 |
| TASK-NCW-016 | TASK-NCW-015, TASK-NCW-011 |
| TASK-NCW-017 | TASK-NCW-011, TASK-NCW-014 |
| TASK-NCW-018 | TASK-NCW-017 |
| TASK-NCW-019 | TASK-NCW-017, TASK-NCW-016 |
| TASK-NCW-020 | TASK-NCW-019, TASK-NCW-004 |
| TASK-NCW-021 | TASK-NCW-020 |
| TASK-NCW-022 | TASK-NCW-021 |
| TASK-NCW-023 | TASK-NCW-003, TASK-NCW-005 |
| TASK-NCW-024 | TASK-NCW-023, TASK-NCW-007 |
| TASK-NCW-025 | TASK-NCW-024, TASK-NCW-017 |
| TASK-NCW-026 | TASK-NCW-004, TASK-NCW-006, TASK-NCW-003 |
| TASK-NCW-027 | TASK-NCW-026, TASK-NCW-022 |
| TASK-NCW-028 | TASK-NCW-027 |
| TASK-NCW-029 | TASK-NCW-004, TASK-NCW-023, TASK-NCW-022 |
| TASK-NCW-030 | TASK-NCW-018, TASK-NCW-025, TASK-NCW-028, TASK-NCW-029 |
| TASK-NCW-031 | TASK-NCW-030, TASK-NCW-013 |
| TASK-NCW-032 | TASK-NCW-031 |
