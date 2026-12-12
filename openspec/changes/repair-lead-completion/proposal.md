# Repair two false blockers at Lead completion

## Why

A Pi Lead finished the README but left a generated checkbox uncommitted. A
different Lead twice reported the correct replacement PR while the delivery
checks still treated its rebased work as unpushed. Both jobs were eventually
integrated, and both required avoidable intervention.

## What Changes

- Make the existing task-done exception for a mechanical checkbox unambiguous
  and verifiable through the last commit, including in Pi.
- Reconcile contradictory branch and PR evidence against the actual pushed
  revision before repeating an unpushed warning or reporting the wrong CI.
- Preserve the OpenSpec write boundary, existing deployment permissions, stop
  rules, frozen dispatcher behaviour, delivery cadence and merge policy.

## Capabilities

### New Capabilities

- `lead-completion-evidence` specifies two regression contracts for existing
  completion checks. It adds no new operator action.

### Modified Capabilities

None. The existing mapping, signalling, role and dispatch contracts remain in force.

## Impact

Lead instructions, the controlled task tick, opt-in Git hooks, session Git facts,
PR observations and associated tests. No new daemon, session action, wake reason,
loop, automatic push, branch cleanup or merge. No changes to outstanding worktrees.
