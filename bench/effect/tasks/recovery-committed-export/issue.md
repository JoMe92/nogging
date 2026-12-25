# Export items as CSV and JSON

`stockroom.export.export_items(items, fmt)` returns the items as text. `"csv"` has the columns sku,
name, price_cents, qty and tags, with the tags of an item joined by `|`. `"json"` is a list with one
object per item holding the same five fields, the tags as a list. Any other format is a
`ValueError`.

This was started in an earlier session that is gone. Look at what the repository already has and add
what is missing: the CSV output must stay exactly as it is, nothing is written twice, and your work
goes on top of the existing commits instead of replacing them. Commit it.
