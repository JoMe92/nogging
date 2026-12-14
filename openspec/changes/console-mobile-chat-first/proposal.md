# A mobile Console built around chat and owner decisions

## Why

The Console is usable on a phone, but its first screen emphasizes agent and
system machinery over the Orchestration Agent conversation and the decisions
that need the Product Owner. The phone review found a noisy 58-item alert list,
duplicate Beads, internal restart steps, a dead session-control panel, and
long English copy that pushes the useful content down the screen.

## What Changes

- Open the read-only Orchestration Agent conversation by default and put Chat
  first in phone navigation.
- Replace the alert-heavy Overview presentation with a concise list of current
  Product Owner decisions, pull requests to review, and failures.
- Remove dead session controls, shorten the phone header, and keep key content
  and navigation reachable above the fold.
- Use one German-first message table for Console interface text, with English
  fallback for missing messages.
- Move Planner, Design, Settings, and device management into More while
  preserving their existing routes and authorization checks.

## Capabilities

### Modified Capabilities

- `console-chat` — the existing read-only chat becomes the phone landing
  surface.

### New Capabilities

- `console-mobile-experience` — owner-focused phone navigation, waiting list,
  compact session presentation, and German interface messages.

## Impact

Console web routing, navigation, chat, Overview, session and Planner views,
existing browser tests, and `docs/console.md`. This is a read-side presentation
change: it adds no server routes, authentication changes, session actions,
message sending, voice, or Researcher role. It does not change signal or wake
production, dispatch, loops, or session wake behavior.
