# Implementation map

## Shipping sequence

Use tasks.md for the test boundaries and design.md for direct dependencies.
A milestone is demonstrable when the listed tasks and their prerequisites have
landed on the worker base. These are review points, never automatic releases.

| Milestone | Demonstration | Exit condition |
| --- | --- | --- |
| M1 – workspace | NCW-001–006 | From a phone, find one blocked feature and distinguish live updates from worker control |
| M2 – private Pi planning | NCW-007–011, 014 | Open two chats, attach project evidence, answer a question and resume the right chat on another device with zero Beads created |
| M3 – research and revisions | NCW-015–019 | Compare evidence, amend a section, select a mockup and preview only the intended shared brief |
| M4 – formal work | NCW-020–022 | Repeat transfer safely and demonstrate separate approval against the actual integrated plan |
| M5 – owner intervention | NCW-023–025, 029 | Distinguish answered from resolved, return a scope change to planning and review evidence |
| M6 – authorised delivery | NCW-026–028 | Demonstrate priority, holds and two competing admissions using existing orchestration |
| M7 – portability | NCW-012–013, 030–032 | Verify alternate clients, accessible screens, packed upgrade and a paired phone |

## Screen contracts

| Screen | Default content | Primary interaction | Recovery |
| --- | --- | --- | --- |
| Home | Decisions above active work, then next and recently completed | Open the highest urgency decision, otherwise start a chat | Missing feed is named, last good content remains dated |
| Planner | Recent threads, messages, source chips and current draft | Send, stop generation, preview changes or move to review | Restore composer locally and offer exact resume or an explicit fork |
| Plan review | Goal, exclusions, choices, mockups, requirements, evidence, tests and dependency graph | Select sections, inspect shared preview, confirm transfer | Resolve outdated source, unanswered decision or scope gap in place |
| Feature | Plan revision, delivery stage, owner priority, dependent tasks, agent and PR links | Review plan or release approved work | Show unmet requirements and a route to repair |
| Inbox | What happened, who is waiting, since when, impact and safe alternatives | Answer, ask Planner, request rework or defer | Recipient changed, answer pending or transport unknown stays visible |
| Queue | Running, next permitted starts, waiting with reasons, unreleased | Review ordering and pause future starts | Compare old and current order before re-applying |
| Review | Acceptance criteria alongside latest evidence, changed files, CI and screenshots | Accept ticket or return with a reason | Incomplete evidence stays visible after reload |

Example phone flow at 360 CSS px with browser zoom at 100%.

    Nogging                         Inbox (2)
    Mobile notifications             Draft 4
    Chat             Plan             Sources

    Planner • Which devices need alerts?
    [Phone only]   [Phone and browser]
    [Decide later]
    Your answer…                       Send

    Home   Planner   Inbox   Work   More

Desktop uses the same content and action order. Enter sends unless composing
with an IME, Shift+Enter adds a line, Escape dismisses transient panels and
returns focus. Never submit approvals on Enter in the composer. Long transcripts
preserve the reading position. A jump-to-latest control appears for new activity.
Connection changes and tool activity use a polite live region, with no token
by token announcements. Banners carry one actionable recovery path.

## Module boundaries

- In console/web, keep the DOM helper and local assets. Introduce view modules
  for planner, inbox, reviews and queue. Reuse shared ticket evidence, freshness,
  live-state and confirmation components. Use pure reducers for turn, revision,
  admission and receipt transitions. Keep CTA and state labels in one vocabulary.
- In console/server, add named actions and read routes through existing registries.
  No new process runner. Validate payload and authority before launch. The
  response includes an opaque receipt, a state and a recovery hint. Stream through
  the existing authenticated service pattern with bounded per-owner subscriptions.
  The event stream is read-only. Cancel is an independent authorised action.
- In scripts/lib, separate planner store, adapter supervisor, research providers,
  draft validation, formal transfer and admission selection modules. scripts/nogg
  remains the command boundary. Use dependency injection for clocks, filesystem
  operations, provider calls, transport and live records. Keep adapters optional.
- In bin/lib/manifest.js and the package lists, register each asset when its slice
  lands. Ship API fixtures, docs, example settings with no credentials, tests and
  upgrade instructions. Check service filesystem confinement from the current
  Console hardening work before enabling storage on installed hosts.

## Records and command boundaries

| Record | Minimum fields | Conflict or retry rule |
| --- | --- | --- |
| Chat | schema, repo, owner, chat, revision, client, model, opaque session ref, timestamps | Verify owner and repo on every read, attach, export and stream |
| Turn | chat, sequence, request, author, type, text ref, tool summary, usage, status | Unique client request per chat, single active turn, cancel preserves partial text |
| Evidence | source, origin, observed time, digest, access scope, excerpt, claim | Compare digests on refresh, mark missing or changed |
| Revision | ID, parent, base SHA, decision IDs, sections, scope, source IDs, questions | Compare-and-swap on parent, immutable prior content |
| Transfer | request, frozen revision digest, target, ticket, change, planner, checkpoints, plan SHA | A retry resumes the recorded milestone, never requests a second planner blindly |
| Enrolment | repo, ticket, plan SHA, allowed task IDs, policy version, timing, actor grant, revoked time | Recheck eligibility just before launch and invalidate on plan replacement |
| Response | issue key, instance, observation ID, action digest, attempt, transport evidence, resolution | A new observation requires a new preview, unknown sends await reconciliation |

Use short opaque IDs and bounded pagination. New read operations live behind
`nogg api` and return sanitised projections. Never return credential hashes,
raw provider frames, hidden reasoning, absolute host paths or secret material.
A named action accepts only its own fields. Bind approval to the hash of the
canonical validated payload. Reject before effects on absent privilege, invalid
schema, stale version, excessive body or exhausted budget. Return machine-readable
reasons and owner-facing next steps. Rejected requests do not create orphan files.

Keep existing JSON size limits. Use bounded, numbered chunks within the context
action for attachments, with owner-bound upload ID, length ceiling, content digest,
expiry and atomic finalisation. Reject gaps and conflicting duplicates. Preview
type, size, sensitivity and model compatibility before sending. Initial limits
are 10 attachments and 5 MiB each, 16 KiB per user message, and 20 source excerpts
per transfer. Split long text into typed bounded records when needed. Make all
limits visible and test immediately below and above each boundary.

## Skill delivery and quality

| Guide | Trigger | Required output | Refusal or recovery |
| --- | --- | --- | --- |
| Planning interview | New idea, unclear goal, change of direction | Goal, exclusions, user story, unresolved decisions and assumptions | Do not imply consent or open a task |
| Research | Comparison, evidence request, conflicting claims | Claim with source and date, limitations, confidence rationale | Report provider or budget failures and keep local options |
| Handoff | Explicit Prepare request | Shared brief, dependency closure, test and risk matrix, freeze check | Stop for missing decision, changed base or private content |
| UI review | Any Console journey change | Component inventory, action effects, responsive and accessibility evidence | Reject custom visual drift and ambiguous action names |

Extend existing skills only where the trigger matches. Keep the four guides
small and load them on demand through the runtime-appropriate command or skill
mechanism. Do not copy entire prompts into AGENTS.md. Test one positive,
ambiguous, hostile and unavailable-tool fixture for each guide. Keep a versioned
expected decision for each fixture so reviews can distinguish an improvement
from a prompt regression. No new runtime or provider permissions flow from a skill.

## Release gates

1. A private draft cannot be read from a second login without pairing. A hostile
   document cannot invoke any tool or release. Logs contain IDs, not user text.
2. Transfer and launch retries do not duplicate work. A busy planning lock leaves
   the draft intact. Backlog choices cause zero automatic starts.
3. Repeated inbox delivery cannot answer a replacement worker. Resolution requires
   new evidence. New-start pause does not stop existing work.
4. Evidence includes a real paired-device path after synthetic tests. Keep disabled
   capabilities visibly disabled until the matching gate passes. Record exact
   build and environment, deviations, rollback rehearsal and unresolved findings.
