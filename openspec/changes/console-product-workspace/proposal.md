# A personal planning and delivery workspace for Nogging

## Why

Today the Console can hand a ticket to a planner, but the owner cannot explore an
idea in a private conversation first. A blocked session has output but no answer
path. Board rank, priority and roadmap order imply different things. SPEC-v7z7
and the 12 December 2026 walkthrough found that the phone Cockpit menu ended
519 pixels down a 360 × 800 screen. The owner needs a clear path from idea to
review, with an understandable answer to what is happening and what needs them.

## What Changes

- Give the Console a responsive design system and navigation organised around owner tasks.
- Introduce persistent personal Planner chats, project and web research, editable
  plans and source-backed decisions. An unsubmitted idea can remain a chat forever.
- Transfer an approved revision to the established planning workflow. Keep execution
  behind a separate, version-bound release.
- Surface progress, priority and safe next actions. Let owners answer a specific
  blocker, give bounded steering, review evidence and request rework.
- Let the existing orchestrator consume authorised work through an operator-approved
  standing instruction. Keep the scheduling system unchanged.
- Ship reusable guidance for planning, research, accessible UI and review alongside
  runtime enforcement, upgrades, accessibility checks and recorded acceptance.

## Capabilities

### New Capabilities

- `workspace-experience` — navigation, design system, reading and reviewing work
- `planner-dialogue` — independent conversations, context and runtime adapters
- `planner-evidence` — sources, research budgets and planning skills
- `planner-transfer` — revisions, approval, formalisation and execution release
- `workspace-delivery` — queue, operational decisions and owner controls
- `workspace-readiness` — installation, recovery and release evidence

### Modified Capabilities

- `console-tickets` — extend the finite action and grant contracts for the new flows

## Impact

Console web and server, scripts/nogg and its library, API schemas, agent guidance,
installer and tests. Existing consumers keep their URLs, old tickets, approvals and
manual commands. No new dispatch, loop, wake or Antigravity feature. No automatic
grant, merge, signature or external search on upgrade. No change to this repository's
freeze. The new Planner client is separate from the Pi orchestrator work in PPR-006.
