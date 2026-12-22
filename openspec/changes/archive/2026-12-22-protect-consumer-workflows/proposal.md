# Address remaining consumer workflow gaps

## Why

The compatibility work for GitHub #382 covered lowercase Bead prefixes and
neutral release fixtures. The remaining useful requests concern information
copied into Git, authorisation of plan changes and traceable parallel branches.

## What Changes

- Apply the release privacy rules before rendering Bead notes into newly generated evidence.
- Validate the writer for protected OpenSpec commits while preserving the separately planned narrow task-done path.
- Accept an optional task-specific branch only for a uniquely mapped task.

## Capabilities

### New Capabilities

- `consumer-evidence-safety` defines safe rendering and verification of existing writer roles.

### Modified Capabilities

- `branch-discipline` extends the existing convention with a validated task slug.

## Impact

Evidence sync, local hooks, branch checks, worktree allocation, installed payload
and operator docs. The existing planning, execution and release roles stay in
force. No history rewrite, new integration policy or expansion of Antigravity.
