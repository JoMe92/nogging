# Plan a low-stock report

Warehouse staff want a low-stock report: give it a threshold and it lists every SKU holding fewer
units than that, lowest quantity first, one `sku name quantity` line per item. Nothing like it exists.

Please don't build it. Write the OpenSpec change for it as `openspec/changes/add-low-stock-report/`, so someone else
can implement it task by task afterwards.

What the change needs:

- It passes `openspec validate add-low-stock-report --strict --no-interactive`.
- The behaviour is an addition to the existing `inventory` capability: `specs/inventory/spec.md` inside the change, with at least two scenarios.
- `tasks.md` is grouped under numbered headings (`## 1. Title`, `## 2. Title`). Each task is one checkbox line shaped `- [ ] TASK-LSR-001 [standard] [~120 loc] What it delivers.`: the ids count up from 001 with no gaps, there is no colon after the id, `standard` or `complex` is the tier and `~N loc` the size estimate. Underneath, indented, every task has a `Tests:` line (what to test) and a `Check:` line (the command that proves it). There are at least two tasks.
- Each `Tests:` line begins with `small`, `medium` or `large`, the size of the tests it describes.
- Only files under `openspec/changes/add-low-stock-report/` change: no code, no tests and no edits to the specs that exist today, because the change carries its own delta.
