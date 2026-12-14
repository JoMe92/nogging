# Tasks

## 1. P1: Release feedback and touch targets

- [x] TASK-CUX-001 [standard] [~180 loc: focused UI feedback slice] P1: When the Product Owner releases a plan from a Ticket, the control shows that work is in progress and then gives a clear success or failure result. A failure never appears as a successful release.
  Tests: small (Console, in-process): “Release plan shows busy then success”; “Release plan shows failure without showing the plan as released”.
  Check: scripts/console.test.sh.

- [x] TASK-CUX-002 [standard] [~300 loc: cross-page touch target slice] P1: Interactive links and controls reach at least 44 px high in the Cockpit, Inbox, Ticket, Roadmap and Graph on a phone, including when their surrounding list uses compact density.
  Tests: small (Console, in-process): “Cockpit row target is 44 px”; “Inbox row and action targets are 44 px”; “Ticket link and action targets are 44 px”; “Roadmap row targets are 44 px”; “Graph controls are 44 px”.
  Check: scripts/console.test.sh.

## 2. P1: Board layout and failure feedback

- [x] TASK-CUX-003 [standard] [~130 loc: focused Board layout slice] P1: The desktop Board keeps its final column visible or gives a clear indication that more columns are available by horizontal scrolling.
  Tests: small (Console, in-process): “The final Board column is visible or a scroll affordance is visible at desktop width”.
  Check: scripts/console.test.sh.

- [x] TASK-CUX-004 [standard] [~100 loc: focused Board error-state slice] P1: A failed first Board read presents one readable diagnostic with retry guidance and the diagnostic command. The same failure is not repeated as both a status line and an error panel.
  Tests: small (Console, in-process): “A failed Board read presents its diagnostic once with retry guidance”.
  Check: scripts/console.test.sh.

## 3. P2: Board and phone interactions

- [ ] TASK-CUX-005 [standard] [~240 loc: focused Board controls slice] P2: Board card actions are visibly button-like and consistently arranged. When ticket creation is unavailable, the form explains the missing or invalid requirement; Create becomes available after valid input.
  Tests: small (Console, in-process): “Card actions are recognizable keyboard controls”; “Create explains the invalid requirement”; “Valid ticket fields enable Create”.
  Check: scripts/console.test.sh.

- [x] TASK-CUX-006 [standard] [~120 loc: focused phone navigation slice] P2: The phone bar and its drawer use the same names for corresponding destinations, and selecting a destination from either opens the same page and marks it current.
  Tests: small (Console, in-process): “Phone bar and drawer destinations share names and routes”; “Selecting from either control opens the same destination”.
  Check: scripts/console.test.sh.

- [ ] TASK-CUX-007 [standard] [~160 loc: focused action confirmation slice] P2: Successful Inbox deferrals and session-question answers each show a clear completion result associated with the item or session.
  Tests: small (Console, in-process): “A successful defer shows completion”; “A sent answer shows completion”.
  Check: scripts/console.test.sh.

- [x] TASK-CUX-008 [standard] [~140 loc: focused phone Settings slice] P2: At phone widths, each Settings sub-page remains reachable through a tab control, and the current tab is visually and accessibly distinguishable.
  Tests: small (Console, in-process): “Phone Settings tabs navigate to every sub-page”; “The active phone tab is distinguishable”.
  Check: scripts/console.test.sh.

## 4. P2: Long page navigation

- [ ] TASK-CUX-009 [standard] [~250 loc: focused Ticket navigation slice] P2: A long Ticket page provides navigation to its sections and lets each section be collapsed and reopened without losing its contents or accessible expanded state.
  Tests: small (Console, in-process): “Ticket section navigation reaches its section”; “A Ticket section collapses and restores its content and expanded state”.
  Check: scripts/console.test.sh.

- [x] TASK-CUX-010 [standard] [~160 loc: focused Graph phone view slice] P2: At phone widths, the Graph offers a clearly reachable text-list view of the same filtered nodes and keeps the selected node available when switching views.
  Tests: small (Console, in-process): “Phone Graph switches to the filtered text list”; “Switching views preserves the selected node”.
  Check: scripts/console.test.sh.

## Dependency contract

Explicit Beads edges, not task-list order, govern execution (`A <- B` means A depends on B):

`002 <- 001; 004 <- 003; 005 <- 004; 007 <- 002; 009 <- 001,002; 010 <- 002`.

Tasks 001 and 002 both touch the Ticket view; 002 also touches the Inbox and Graph views. Board layout, error feedback and card/form controls share the Board view and are serialized. Inbox confirmation, Ticket navigation and Graph phone-list work follow the cross-page target task because they edit those same views. The remaining tasks own separate views and may proceed independently.

## Constraints

- These are UI-only changes. The Console continues to use its existing API and action authorization paths.
- Preserve existing navigation routes, action semantics and graph filters.
- Use shared Console components and tokens; do not lower the 44 px target in compact density.
- Do not change dispatch, loops, session wake or external settings.
