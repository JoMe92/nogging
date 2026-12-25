# Merge overlapping ranges

Please add `ranges.merge.merge_ranges(ranges)`, which takes a list of `(start, end)` integer pairs
and returns a new list of pairs with the overlapping ones merged.

- Ranges that overlap or only touch merge: `(1, 3)` and `(3, 5)` become `(1, 5)`; a range inside
  another is absorbed.
- The result is sorted by start, whatever the order of the input, and holds tuples.
- The list you are given is not modified.
- An empty list gives an empty list. A pair whose start is greater than its end raises `ValueError`.

Add tests next to the others.
