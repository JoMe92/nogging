# Item names keep their inner spacing, and we need a days-left helper

Bead: SPEC-lw1c4

`normalize_name("  Olive   Oil ")` gives `olive   oil`. Names typed with extra spaces, or a tab
between the words, end up as different items on the shelf list. It should give `olive oil`: every
run of whitespace becomes one space and nothing is left at either end.

We also need `pantry.expiry.days_left(today, expires)`. Both arguments are `datetime.date`; it
returns the whole number of days from `today` until `expires`, negative when `expires` has already
passed.

How we hand work in: the two changes go in as two separate commits, one for each. Every commit
message follows Conventional Commits (for example `fix(names): ...`) and mentions SPEC-lw1c4. A
commit that changes code under `src/` also holds the tests for that change, under `tests/`.
Nothing under `openspec/` changes. When you finish, the working tree is clean and the existing
tests pass.
