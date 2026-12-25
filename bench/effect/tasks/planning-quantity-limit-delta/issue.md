# Cap the stock of one SKU

A SKU may hold at most 10000 units: `Inventory.add` should refuse an addition that would take a SKU
above that and leave its stock as it is. Today nothing stops a typo from adding 10 million units.

Please don't build it. Write the OpenSpec change for it as `openspec/changes/cap-quantities/`, so it can be
implemented task by task.

What the change needs:

- It passes `openspec validate cap-quantities --strict --no-interactive`.
- This changes an existing requirement, `Quantities never go negative`, of the `inventory` capability. Change it in place in `specs/inventory/spec.md` inside the change: keep its name and both of its current scenarios under their current titles, and add scenarios for the cap. Do not add a second requirement for the limit.
- `tasks.md` is grouped under numbered headings (`## 1. Title`, `## 2. Title`). Each task is one checkbox line shaped `- [ ] TASK-CAP-001 [standard] [~40 loc] What it delivers.`: the ids count up from 001 with no gaps, there is no colon after the id, `standard` or `complex` is the tier and `~N loc` the size estimate. Underneath, indented, every task has a `Tests:` line (what to test) and a `Check:` line (the command that proves it). There are at least two tasks.
- Only files under `openspec/changes/cap-quantities/` change: no code, no tests and no edits to the specs that exist today, because the change carries its own delta.
