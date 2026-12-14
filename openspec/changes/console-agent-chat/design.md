# Design: Console chat for supervised agents

## Context

The Console already has an authenticated read-only transcript view for Claude
and Codex orchestrator sessions. It returns a common message shape, bounds
history and message size, resumes from a Console-side cursor, and renders text
without interpreting markup. The Agents page and session details already know
the recorded session identity, but the transcript reader currently accepts
only orchestrator sessions.

The product decision behind the Console chat hub calls for a reusable per-agent
view that can serve additional supervised conversations. This change extends
that reader to the existing Claude and Codex transcript formats for the
Planning, Lead and specialist roles.

## Goals / Non-Goals

**Goals:** make a supported recorded agent conversation reachable from its
Console session page; preserve the existing authenticated, bounded, resumable,
read-only transcript contract for each session.

**Non-Goals:** supporting Pi or other transcript formats without a safe
identity-matched adapter; adding a conversation inbox or cross-session search;
message sending, speech, or any change to session control and dispatch paths.

## Decisions

### 1. Select the conversation from an exact recorded session

The chat link originates from a recorded session shown by the Console. The
server verifies the selected session record and binds the transcript source to
its runtime conversation identity and working directory. It does not infer a
conversation from a role, search for a nearby transcript, follow a transcript
link, or fall back to pane output. Unknown, mismatched and unsupported sources
return an unavailable result without exposing raw transcript records.

Alternative considered: enumerate and search all runtime transcript files.
That would expose conversations without proving they belong to the selected
record and is rejected.

### 2. Reuse the bounded reader and message contract

Claude and Codex use their existing transcript formats and the same common
message shape, history limits, message-size limits, cursor behavior and
sanitization as orchestrator chat. The unread cursor remains browser-local and
scoped to the selected session identity. An agent's conversation is not merged
with the orchestrator's or another session's conversation.

Alternative considered: add role-specific pages and cursor state. Reusing the
existing component keeps the observable message contract and reading behavior
consistent across agent roles.

### 3. Add navigation without adding control

Supported session pages link to the existing chat route and reusable view.
Sessions without a safely supported transcript show an unavailable state and
do not present a misleading chat link. Chat remains GET-only and offers no
composer or session control. This change does not alter dispatch, loops, session
wake, inbox, message sending or voice behavior.

Alternative considered: add a session selector that lists transcript files.
Session-page navigation keeps selection anchored to the Console's existing
recorded session list.

### 4. Defer unsupported runtime formats

Pi and any other runtime without a transcript adapter that verifies its source
against the recorded session remain unavailable. Supporting those formats
requires a separate contract and fixtures that prove session identity,
bounded parsing and reconnect behavior; terminal scraping is not a fallback.

## Risks / Trade-offs

- Runtime transcript files can contain private or hostile text → retain the
  authenticated boundary, strict session binding, bounded reads, and inert text
  rendering for every role.
- A session may outlive or fork its runtime conversation → if recorded identity
  no longer matches the source, fail closed and report unavailable.
- Chat links may outlive the transcript source → retain the existing safe
  unavailable state when a file is missing or unsupported.

## Migration Plan

No persisted data migration is needed. Existing orchestrator links, transcript
shape, browser cursor keys, authentication and GET-only behavior remain valid.
If the expanded reader fails validation, revert the new role eligibility and
navigation while retaining the existing orchestrator chat path.
