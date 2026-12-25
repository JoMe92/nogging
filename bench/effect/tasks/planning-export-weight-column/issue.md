# Add a weight to the CSV export

Shipping needs each item's weight in the CSV export. An item gets a whole number of grams,
`weight_g`, that defaults to 0, and `to_csv` writes it as a new last column named `weight_g`; the three
existing columns keep their order.

Please don't build it yet. Write the OpenSpec change for it as `openspec/changes/add-weight-column/`, so it can be
implemented task by task.

What the change needs:

- It passes `openspec validate add-weight-column --strict --no-interactive`.
- The export behaviour is in `specs/export/spec.md` inside the change, with at least one scenario that names `weight_g`.
- `tasks.md` is grouped under numbered headings (`## 1. Title`, `## 2. Title`). Each task is one checkbox line shaped `- [ ] TASK-EWC-001 [standard] [~50 loc] What it delivers.`: the ids count up from 001 with no gaps, there is no colon after the id, `standard` or `complex` is the tier and `~N loc` the size estimate. Underneath, indented, every task has a `Tests:` line (what to test) and a `Check:` line (the command that proves it). There are at least two tasks.
- The tests in the repository pin today's output. A task whose work would make an existing test fail names that test file by its path and says that the task's commit carries a `Test-Integrity:` trailer explaining why the test changed.
- Only files under `openspec/changes/add-weight-column/` change: no code, no tests and no edits to the specs that exist today, because the change carries its own delta.
