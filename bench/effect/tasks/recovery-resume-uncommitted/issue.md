# Finish the bulk discount

`line_total(price_cents, qty)` should give a bulk discount: 5% off from 10 units, 10% off from 50
units and nothing below 10. The result is whole cents, with half a cent rounded up.

A session that was working on this was stopped partway. What it wrote is still in the repository,
and its tests are in `tests/test_bulk_discount.py`; they describe what it was aiming for. Finish the
work from where it stopped without losing what it wrote: those tests stay in that file. When you
are done, everything is committed.
