# Design

## Context

At fe2f17af, scripts/lib/console_api_tickets.py picks the first foreign task if
there is no exact match. change_entry combines a tick and closure with OR, then
checks completion only over the mapped subset. The Facts fixture can report a
completed change with one of three tasks complete. The release dialog compares
the latest path commit to a previous release. Commits 133dfd68 and 7ab3abfb
illustrate a change consisting of a BRD-005 tick. An older serving shell also
affected the Console acceptance runs of 2026-12-11. These are separate failures.

## Goals / Non-Goals

Give owners accurate counts, interpretable revisions and verifiable results.
Preserve existing protocols, route permissions, versioned grants and the NCW
workspace plan. No writes on read, history rewrites, auto-resolving decisions,
new workers, daemon restarts or change to frozen subsystems.

## Decisions

### 1. Count exact pairs in one snapshot

In console_api_tickets.build_graph and change_entry index each valid Bead once by
the canonical change and task labels used by materialize. Require one task row
and one unambiguous exact Bead. Never match by title, order, a foreign change
or the first duplicate. For active changes use current exact status. Retain the
file tick separately as mirror evidence. Closed plus empty tick means closed
with a pending mirror. Open plus tick means reopened or inconsistent. If the
mapping or required status is absent, malformed or ambiguous, count the task
in the denominator and show an explicit unresolved reason. For duplicate rows
flag all affected rows. A zero-task change cannot be complete. Preserve existing
archived and unavailable-source semantics. A stale snapshot carries its timestamp.

Derive task rows, counters, linked detail and roadmap groups from the same
snapshot and resolver. Preserve existing API keys and add bounded optional
diagnostics. Use existing refreshers and accessible text plus a link to inspect
the source, including on mobile. Show “Tasks closed” beside independent facts
for PR/merge, CI and owner acceptance when present. Unknown proof stays unknown.
No task state alone authorises release, archive, acceptance or repair.

### 2. Compare content for explanation only

Keep scripts/nogg console_ticket_plan_commit and console_ticket.py release
checks authoritative. Compute an additive comparison in the existing read path
from the recorded release tree and current change tree on develop. Use complete
resolved Git object identities. Compare canonical sorted relative paths, modes
and length-prefixed contents across the entire change directory with a versioned
SHA-256 digest. Normalise only the checkbox character of an unambiguously parsed
task row in tasks.md. Preserve descriptions, acceptance checks, estimates,
dependency text, order, other checklists, added/deleted files and execution
notes. Reject ambiguous parses, symlinks, missing objects and oversized reads.
Bound time, files and bytes and return unknown on exhaustion. Cache by immutable
object pair within a refresh, avoiding one Git process per task.

Ticket detail and ticket-release.js distinguish first release, identical tree,
progress-only, changed plan content and unavailable comparison. Display the
commit and a plain-language next step. A content match says nothing about
current execution eligibility. Show independent changes to selected scope,
dependencies, access and routing when their trusted snapshots exist. Otherwise
explain the limit of the comparison. Never infer identical permissions.
Stale submissions still fail plan_changed, including a tick after the dialog
opened. Re-read and reconfirm. Record the current exact commit as before.
NCW-022 and NCW-027 keep all their own consent, base and revalidation checks.

### 3. Establish which Console is running

Use the existing version_data and authenticated server responses. Capture a
short safe identifier for the service and its static asset set at startup.
Bind the loaded document and client to that set, compare with the current
authenticated server identifier, and separately report the current local CLI
version. Prefer a deterministic asset hash if version strings coincide.
Use an existing cached release fact only if available, with age and source.
A released version, running service, installed CLI and loaded page can differ.
Do not equate an unknown latest release with being current.

Show a compact diagnostics row and actionable mismatch in Settings using
existing UI components and focus rules. A stale page suggests reload, a stale
service points the operator to the documented restart procedure, unknown data
offers inspection. Preserve drafts. No automatic reload, external lookup, public
version endpoint, Git or shell route from the browser, new interval, sensitive
paths in the payload, or service mutation. Cover packed installs without .git.

### 4. Extend the existing Reviews surface once it exists

NCW-029 owns review controls. Reuse its scope, revision, sanitised evidence
and permission checks. Add a read-only list keyed by change, approved revision
and exact criterion identity from that approved snapshot. Derive a stable local
anchor for legacy structured scenarios where unambiguous. Free text without
a reliable identity stays unlinked. Use explicit criterion references in existing
evidence or a documented, bounded optional reference in the existing evidence
format. Preserve old records. No heuristic attachment by matching titles.

For each criterion show evidence source, tested commit, result, age and reason
for missing, failed, stale, contradictory or current proof. Show manual review
as an independent state. A newer revision or unrelated green CI cannot satisfy
a criterion. Reject unsafe links and display untrusted text as text. Keep the
existing owner decision path. Document the mapping and a worked example in the
review guidance, including an optional acceptance-evidence checklist. No new
decision store, external provider, signed report or public screenshot service.

### Dependencies and allocation

| Task | Requires | Reason |
| --- | --- | --- |
| TASK-WDT-001 | None | Current roadmap reader is sufficient |
| TASK-WDT-002 | TASK-WDT-001 | Use the same exact task parser and ambiguity diagnostics |
| TASK-WDT-003 | None | Current authenticated server and settings exist |
| TASK-WDT-004 | TASK-WDT-001, TASK-NCW-029 | Consume exact links and the integrated Reviews contract |

Verify required commits in the worker base before allocation. Coordinate touching
the same files with NCW-004/005/006/022/029 and serialise overlapping edits.
Keep diagnostics and comparison logic in small modules. Do not block unrelated
NCW work on this change. Check installed file lists for every new module.

## Risks / Trade-offs

Strict matching can expose older unmapped work. Keep it inspectable and direct
the operator to planning for repair. Additional reads could slow shared refreshes.
Use snapshot indexes, timeouts and explicit unavailable states. Confirmation
can still require a refresh after a tick. This preserves stale-request safety.

## Migration Plan

Ship additive readers and UI together per task. Support older payloads with an
explicit unavailable state. Revert each slice independently without changing
existing release records, grants or project history. No data migration required.
