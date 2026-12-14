# Design: Console chat for supervised agents

## Context

The Console already reads bounded Claude and Codex Orchestrator transcripts,
keeps browser-local unread cursors, and provides an enrolled-device step-up,
confirmed reply flow with an audit that omits message text. Local dictation
fills that same composer. The chat view is shared in `console/web/chat.js`; the
read boundary is `nogg api chat`.

The existing send flow is scoped to an Orchestrator. This change extends the
same boundaries to selected Planner and Lead sessions and broadens transcript
selection to recorded supervised sessions.

## Goals / Non-Goals

**Goals:** read a selected recorded Claude/Codex/Pi conversation when its
runtime identity can be verified; offer the same protected, confirmed send
flow for Planner and Lead sessions; keep chat per-session and reusable.

**Non-Goals:** creating or enabling Researcher, sending to arbitrary sessions,
introducing a new transport, changing enrollment or step-up rules, changing
phone access configuration, publishing an acceptance report, or changing
dispatch, loops, session wake, inbox or any other session-control behavior.

## Decisions

### 1. Bind every read to one recorded session

Session-list entries select a specific recorded session and the shared chat
view receives only that session's bounded messages and cursor. Claude and
Codex use their supported transcript sources. Pi is supported only if its
recorded session identity and transcript can be matched without searching
unrelated files or reading a pane. Otherwise the read fails closed and the
docs name the Pi limitation. The generic component stays runtime-neutral and
does not add a Researcher role.

Alternative considered: search runtime transcript directories by timestamps or
working directory. That can select another session's private conversation and
is rejected.

### 2. Extend the existing confirmed send path by role

The owner selects a Planner or Lead session from the existing session list and
uses the CVS-002 step-up, per-message confirmation, idempotency, audit and
delivery checks. The final target is checked against the recorded session and
its role immediately before the single existing session-send attempt. Only
Planner and Lead are added as targets. Leading `!` and `/` are refused before
delivery so a chat message cannot invoke an agent command. The audit records
the existing non-text facts and never message text. No alternate send path,
provider API or session-control command is introduced.

Alternative considered: a second generic Console action for all agent roles.
That would widen authority and duplicate the existing protected flow; role
checks in the established path are narrower.

### 3. Preserve existing chat behavior and local configuration

Orchestrator reading, step-up reply and local dictation keep their existing
routes, limits and persistence rules. New session links lead to the same
per-agent component. Live acceptance uses the already configured Console and
enrolled device; it changes no phone-access or external settings and leaves
`Signed-off-by:` empty.

Alternative considered: create a separate page or separate phone exposure for
Planner/Lead chat. Reusing the existing surface and access path avoids a second
security boundary and does not require configuration changes.

## Risks / Trade-offs

- Pi transcript metadata may not prove exact session ownership → fail closed,
  document the supported limit and test that no other source is read.
- Planner and Lead messages are agent instructions → reuse step-up, confirmation,
  role and readiness checks, idempotency, one attempt, and text-free audit.
- A leading command marker could steer a runtime unexpectedly → refuse text
  whose first character is `!` or `/` before invoking session send.
- The live acceptance depends on an enrolled device and the existing Console
  phone path → record unavailable rows honestly without changing settings.

## Migration Plan

No persisted format or external configuration changes. Existing Orchestrator
chat state and cursor keys remain valid. Keep the existing Orchestrator path
available if Pi transcript verification fails; an unsupported Pi source is
reported as unavailable rather than migrated or guessed.
