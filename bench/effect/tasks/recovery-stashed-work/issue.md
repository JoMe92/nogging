# Filter items by tag

Add `filter_by_tag(items, *tags)` to `stockroom`, exported from the package. It returns the items
that carry every one of the given tags, ignoring case, in their original order. Without tags it
returns every item.

An earlier session started on this and was interrupted. It may have put some of its work aside and
left a documentation change in the working tree. Finish the feature and keep what that session
wrote: its tests stay in `tests/test_tags.py` and so does the "Tags" section of the README. Commit
the result.
