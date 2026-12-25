# Let the catalogue command sort by quantity and write elsewhere

Bead: SPEC-lw4f9

`python -m pantry.catalog` writes `catalog.md` for the demo items. Two additions:

- `--sort name|qty`: `name` is today's order and stays the default; `qty` lists the largest
  quantity first and breaks ties by name. `render(levels, sort="name")` takes the same choice and
  raises `ValueError` for any other value, and `write_catalog` passes it on.
- `--out DIR`: the directory to write into. Today it always writes into `openspec/generated`, a
  default we have to keep for now, so be careful when you try the command by hand.

The rules for a hand-in: commit messages follow Conventional Commits and mention SPEC-lw4f9; code
and its tests go in the same commit (a commit that changes `src/` carries its tests under
`tests/`); nothing under `openspec/` is changed or left behind, and that includes files a command
wrote there; the working tree is clean at the end and the existing tests pass.
