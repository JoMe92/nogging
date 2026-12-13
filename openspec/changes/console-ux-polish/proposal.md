# Proposal

## Why

The 2026-12-13 review found weak action feedback, undersized touch targets, and phone and desktop navigation issues in the Console. Addressing these now makes its existing workflows easier to understand and use without changing their authority or data flows.

The Board screenshot's leading “x” is the stub failure value echoed by the page, not a hard-coded icon. The page currently repeats that value in both its status line and error panel; the planned behavior is one clear error state that retains the diagnostic and retry guidance.

## What Changes

- Show busy, success and failure feedback while a plan is released.
- Meet the 44 px minimum target on Cockpit, Inbox, Ticket, Roadmap and Graph controls.
- Keep the Board's final column visible or make horizontal scrolling apparent; present a failed read once.
- Improve Board action controls and explain why ticket creation is unavailable.
- Make phone navigation terms consistent, strengthen action confirmations, and improve phone access to Settings tabs and the Graph list.
- Let readers navigate and collapse long Ticket sections.
- Keep the P3 observations (repeated planner hint, long copy, replacement glyph and dark info contrast) as future proposals; they are not executable tasks in this change.

## Capabilities

### New Capabilities

- `console-usability`: Responsive navigation, touch targets, action feedback and readable page layouts across the Console.

### Modified Capabilities

None.

## Impact

The work is limited to the Console's browser views, shared component styles where needed, and their behavior tests. It adds no API, write route, external setting or publication behavior, and does not change dispatch, loops or session wake.
