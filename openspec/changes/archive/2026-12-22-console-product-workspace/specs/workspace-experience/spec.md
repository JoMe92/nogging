## ADDED Requirements

### Requirement: Establish the new visual language on the live reference page and login

The design reference and login SHALL use common tokens, typography, 44 px controls, contrast checks, visible focus, disabled and busy states and reduced-motion behaviour in both themes. Shared controls SHALL be discoverable without a production data connection.

#### Scenario: An owner changes theme or enables reduced motion

- **WHEN** an owner changes theme or enables reduced motion
- **THEN** the reference and login use the same legible controls without layout jumps or motion under reduced motion

### Requirement: Navigate the responsive workspace without losing context

The shell SHALL preserve all existing deep links and parent selection across mobile, tablet and desktop layouts. The first meaningful action SHALL be visible without scrolling past a stacked navigation menu at 360 × 800 with default text size.

#### Scenario: A phone user opens a ticket or session then goes Back

- **WHEN** a phone user opens a ticket or session then goes Back
- **THEN** Features or Agents stays selected and the original list position returns with controls reachable above the keyboard

### Requirement: See what needs attention and what is in development on Overview

Overview SHALL separate decisions, running work, next eligible work and recent results. Every section SHALL show freshness, a meaningful fallback and a link to the relevant object without starting work.

#### Scenario: A health source fails while work is running

- **WHEN** a health source fails while work is running
- **THEN** the last good data is dated, unknowns are labelled and accessible work still opens

### Requirement: Follow a feature from Board to detail with clear action labels

Features SHALL distinguish human requests from execution tasks, identify the current stage and explain the primary action and every unavailable transition. Existing board operations SHALL keep their semantics.

#### Scenario: A routine ticket and a planned feature are opened

- **WHEN** a routine ticket and a planned feature are opened
- **THEN** the owner sees which steps apply and moving a card cannot start work

### Requirement: Distinguish agent activity from display and settings controls

Agent and session views SHALL distinguish historical signals from current activity, and pausing display refresh from stopping a worker. Settings SHALL explain the request and its actual effect before confirmation.

#### Scenario: An owner pauses live updates in an active session

- **WHEN** an owner pauses live updates in an active session
- **THEN** the UI says the worker continues, and resuming fetches current evidence without sending worker input

### Requirement: Use the roadmap and dependency graph as two views of the same work

Roadmap and graph SHALL preserve selection and expose dependency reasons without requiring a pointer or colour perception. Changes to the chart alone SHALL never grant execution authority.

#### Scenario: An owner moves a change into a conflicting step with a keyboard

- **WHEN** an owner moves a change into a conflicting step with a keyboard
- **THEN** the reason names the conflicting change and no move or launch occurs
