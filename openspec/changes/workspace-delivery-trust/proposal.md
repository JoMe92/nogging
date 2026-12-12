# Trust the Console when deciding what to do next

## Why

A reopened task can still look complete. One closed Bead can turn an incompletely
mapped change green. An automated task tick can read like a scope change. An
operator may be looking at an older service than the one they just installed.
Those observations make it hard to decide whether to wait, intervene or accept.

## What Changes

- Correct progress for exact change and task pairs, including missing and duplicate mappings.
- Explain the difference between progress and changes to plan content while preserving every approval check.
- Identify which CLI, service and page actually supplied a view.
- Once workspace Reviews exist, give each acceptance criterion inspectable evidence.
- Keep the follow-up options and their decision gates in roadmap.md. Only tasks.md defines work.

## Capabilities

### New Capabilities

- `workspace-delivery-trust` covers the meaning, provenance and limits of delivery facts across existing Console surfaces.

### Modified Capabilities

None. The existing ticket release protocol, workspace consent and sign-off requirements still apply.

## Impact

Read models, ticket confirmation copy, Roadmap, diagnostics, Reviews, operator docs and tests.
No authority extension, automatic repair, new background service, change to scheduling or publishing.
