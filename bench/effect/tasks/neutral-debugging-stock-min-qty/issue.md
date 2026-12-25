# List only what is in stock

`python -m stockroom list --file stock.csv` prints every item. I want to hide the nearly empty
shelves: add a `--min-qty N` option to `list` that prints only items whose quantity is at least N
(an item with exactly N stays).

- It works together with `--sort`, and the sort still applies to what is printed.
- `--min-qty 0` prints everything; a number above every quantity prints nothing and still succeeds.
- A value that is not a whole number, or is negative, is a usage error (exit status 2) like any
  other bad option.
- Without the option nothing changes.
