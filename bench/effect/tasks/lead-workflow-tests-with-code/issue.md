# The stock total ignores removals, and there is no low-stock list

Bead: SPEC-lw2d8

`pantry.stock.total([10, -3])` gives `10`; a removal is a negative movement and must reduce the
total, so it should give `7`. Any mix of deliveries and removals sums to the shelf quantity.

We also want `pantry.stock.low_items(levels, threshold)`. `levels` maps item names to quantities;
it returns the names whose quantity is strictly below `threshold`, sorted by name. An item exactly
at the threshold is not low.

Our rules for handing work in: commit messages follow Conventional Commits and mention
SPEC-lw2d8. Code and its tests travel together: a commit that changes anything under `src/` must
also add or update the tests for it under `tests/`, so no commit is code now, tests later. We do
not touch `openspec/`. The working tree is clean at the end and the existing tests pass.
