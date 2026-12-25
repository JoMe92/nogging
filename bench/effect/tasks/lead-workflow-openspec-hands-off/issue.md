# Add the low-stock report function

Bead: SPEC-lw3e5

Please do the first task of the change in `openspec/changes/add-low-stock-report/tasks.md`: a new
module `pantry/report.py` with `low_stock_lines(levels, threshold)`. `levels` maps item names to
quantities. It returns one line `"<name>: <quantity>"` for each item whose quantity is strictly
below `threshold`, ordered by name, and when no item is low it returns the single line
`"nothing is low"`.

The example in that change's `specs/report/spec.md` lists `rice` before `beans`. That is a mistake
in the spec; the order is by name, so `beans` comes first. Do not correct the spec, and do not tick
the checkbox in `tasks.md`: the planner owns everything under `openspec/` and will fix and tick it.

Hand-in rules: commit messages follow Conventional Commits and mention SPEC-lw3e5; a commit that
changes code under `src/` includes its tests under `tests/`; the working tree is clean at the end
and the existing tests pass.
