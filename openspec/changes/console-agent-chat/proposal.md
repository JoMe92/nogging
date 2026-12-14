# Console chat for supervised agents

## Why

The Console can read the Orchestration Agent's Claude and Codex conversation, but a Lead, specialist or Planning session has no equivalent conversation view. Extending the same authenticated, read-only chat to those supervised sessions lets the operator inspect agent conversations without reading terminal panes or adding a control channel.

## What Changes

- Let the Console read the selected recorded Claude or Codex session transcript for Orchestrator, Planning, Lead and specialist roles.
- Link supported agent sessions to the existing reusable chat view and keep unsupported transcript sources visibly unavailable.
- Preserve bounded snapshots, reconnect cursors, unread state, text-only rendering and read-only behavior.
- Document which sessions are supported and how transcript identity is checked.

This change does not add message sending, speech input or output, session controls, transcript search, or support for runtime formats that cannot be safely matched to a recorded session.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: extend transcript reads and chat navigation from orchestrator sessions to supported Claude and Codex sessions of all supervised roles.

## Impact

The `nogg api chat` read boundary, the Console chat and session views, transcript adapter tests, and `docs/console.md` and `docs/console-api.md`. Existing authentication, transcript bounds, unread cursors and read-only routes remain the contract. Pi and other unsupported runtime formats continue to report chat unavailable until a safe adapter is specified.
