# Console chat for supervised agents

> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). The Product Owner ordered the Console and the dashboard removed, so the remaining tasks are void and this change is archived without applying its spec deltas. Its open Beads are named in `t3-remove-console/design.md` for the operator to close.

## Why

The Console already shows the Orchestrator conversation, protected reply flow and local dictation. The owner needs the same per-agent chat for recorded Planner and Lead sessions, with a safe path for Claude, Codex and Pi transcripts, so agent work can be read and deliberately steered from the existing Console.

## What Changes

- Extend the generic chat view and `nogg api chat` to recorded supervised Claude, Codex and Pi sessions, with session-list entry points and per-session unread state. If Pi transcripts cannot be matched safely to their recorded sessions, refuse them and document the limitation.
- Extend the existing enrolled-device step-up and confirmed send flow to recorded Planner and Lead sessions. Keep idempotency, role scoping and audit records without message text; refuse messages beginning with `!` or `/`.
- Record an unsigned, live acceptance of the supported reads and protected sends after implementation. Preserve the existing Orchestrator chat, protected reply and local dictation behavior.

This change adds no Researcher role, speech output, dispatch, loops, session-wake behavior, session controls or new external configuration. Delivery uses the existing session-send path only.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: extend bounded reads to supervised Claude, Codex and safely supported Pi sessions; add protected, role-scoped sends to Planner and Lead conversations.

## Impact

`console/web/chat.js`, the `nogg api chat` boundary, the existing Console send flow, transcript and action tests, and `docs/console.md`, `docs/console-api.md` and an unsigned acceptance report. Use existing device enrollment, step-up, audit, login and phone-access settings; make no external settings changes or publication.
