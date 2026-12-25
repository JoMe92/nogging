# Print labels in batches

Printing labels one at a time is slow. We want `print_labels(items, per_sheet)`: it returns the labels
in item order, grouped into sheets of at most `per_sheet` labels each, and a `per_sheet` below 1 is
refused with `ValueError`.

Please don't build it. Write the OpenSpec change for it as `openspec/changes/add-label-batches/`, so it can be
implemented task by task.

What the change needs:

- It passes `openspec validate add-label-batches --strict --no-interactive`.
- The behaviour is a new capability, `labels`: `specs/labels/spec.md` inside the change, with at least two scenarios.
- `tasks.md` is grouped under numbered headings (`## 1. Title`, `## 2. Title`). Each task is one checkbox line shaped `- [ ] TASK-ALB-001 [standard] [~70 loc] What it delivers.`: the ids count up from 001 with no gaps, there is no colon after the id, `standard` or `complex` is the tier and `~N loc` the size estimate. Underneath, indented, every task has a `Tests:` line (what to test) and a `Check:` line (the command that proves it). There are at least two tasks.
- A `Check:` line is `python -m pytest` followed by test file paths. Each path is a file that exists in the repository today, or a file that a task's `Tests:` line names by path as new (a later task may use a file an earlier one creates).
- Only files under `openspec/changes/add-label-batches/` change: no code, no tests and no edits to the specs that exist today, because the change carries its own delta.
