# Design

## Context

The Console already has shared components and a 44 px target token, plus separate views for the Cockpit, Inbox, Board, Roadmap, Ticket, Settings and Graph. The review found that several links and action results do not consistently use those shared behaviors. See `proposal.md` for the review findings and scope.

The error screenshot was captured with a stub `nogg`: its literal `x` failure value is echoed by the Board, rather than drawn as an icon. The Board currently places the same failure in both its status line and error panel. The usability change keeps meaningful diagnostic text and retry guidance while showing the failure once.

## Goals / Non-Goals

**Goals:**

- Reuse the Console's existing design tokens and components for feedback, targets and controls.
- Keep phone navigation and actions usable at narrow viewports and by keyboard.
- Keep existing Console routes, action permissions, API contracts and state transitions intact.
- Make the Ticket and Graph easier to navigate without removing their existing content or diagram.

**Non-Goals:**

- No changes to dispatch, loops, session wake, agent launch behavior, API schemas, action authority, or external settings.
- No P3 copy, glyph or color changes in this plan; those stay future proposals.
- No automated publication or real host acceptance as part of these tasks.

## Decisions

### Reuse existing shared controls and state patterns

Busy, success, error, button, row and focus states use existing shared components and tokens. Page-specific CSS remains for layout. This keeps the 44 px target and visible focus behavior consistent. A local page style or a new component dependency is unnecessary for these focused view changes.

### Keep the Board diagnostic, remove duplicated presentation

The screenshot's `x` is data from the stub, not an application marker. The Board error task tests with a representative failure value and verifies one readable presentation with the existing retry and diagnostic guidance. It does not filter real error text or invent a new error API.

### Preserve page content while adding phone navigation

Settings retains its existing routes and shows sub-page tabs as direct phone controls. The Ticket's section navigation points to the existing content, and collapse controls hide and restore sections without changing their data. The Graph list uses the current graph data and filters; switching views does not issue another request or discard the selected node.

### Serialize overlapping view edits

Each task owns its view and leaf behavior tests. Tasks that touch the same source view have explicit Beads edges: release feedback before the shared Ticket touch-target work; Board layout before Board error and Board card/form controls; touch-target work before Inbox confirmations, Ticket sections and the Graph list. Other tasks may run independently. Task-list order alone does not block work.

The dependency contract (`A <- B` means A depends on B) is:

`002 <- 001; 004 <- 003; 005 <- 004; 007 <- 002; 009 <- 001,002; 010 <- 002`.

## Risks / Trade-offs

- [More visible controls can make small screens feel crowded] → Keep existing navigation destinations and use the shared spacing and horizontal tab treatment; verify at the reviewed 390 px viewport.
- [Collapsing a Ticket section can hide information from assistive technology] → Use native disclosure behavior or equivalent keyboard-operable controls with an exposed expanded state.
- [A generic Board error could hide useful diagnostic detail] → Keep the actual diagnostic in the single error presentation with the existing command hint.

## Migration Plan

No persisted data, API or configuration changes. The UI changes take effect with the Console update and can be reverted with the corresponding code commit.
