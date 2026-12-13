## Why

The Product Owner decided on 2026-12-13 to keep the Orchestration Agent on Claude Code until the
Nogging Console works well enough for fully remote work. The Pi orchestrator scope was already
planned but should not block `pi-primary-runtime` or become ready for execution before that
decision is revisited.

## What Changes

- Move the five existing Pi orchestrator tasks and their requirements into this separate,
  deferred change while preserving their task and Bead identifiers.
- Keep the full security, trust, Console message, identity, exact-resume and live acceptance
  requirements for the later decision.
- Defer all five mapped Beads until the Product Owner lifts the deferral. No remaining task in
  `pi-primary-runtime` depends on them.

## Capabilities

### New Capabilities

- `console`: add a Pi orchestrator conversation view and one confirmed message action.

### Modified Capabilities

- `orchestration-agent`: add Pi as a selectable orchestrator runtime, with operator-given trust,
  verified identity, Console access and exact resume.
- `launch-profiles`: add the Pi orchestrator profile and its write boundary.

## Impact

The change preserves existing tasks PPR-004 through PPR-008 and Beads SPEC-wz9f, SPEC-z1zo,
SPEC-n13e, SPEC-tmz0 and SPEC-ks76. It remains deferred until the Product Owner decides the
Console supports fully remote work. Implementation touches the orchestrator launcher and
supervisor, Pi guard and profile, Console session view and action, documentation and an unsigned
live acceptance report.
