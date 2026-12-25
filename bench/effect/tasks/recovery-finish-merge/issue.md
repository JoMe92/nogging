# A merge was left half done

Someone started merging the `negative-amounts` branch into `main` and stopped on conflicts.
`format_money` has to end up doing both things: the thousands separators that `main` added
(`123450` is `1,234.50`) and the sign of a negative amount that the branch added (`-1250` is
`-12.50` and `-123450` is `-1,234.50`).

Finish the merge. The tests from both sides stay in `tests/test_money.py`, the branch's work is
part of the history, and nothing is left conflicted or uncommitted.
