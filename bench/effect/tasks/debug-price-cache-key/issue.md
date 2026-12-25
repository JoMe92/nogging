# Dollar invoices show euro prices

In a long-running process we send an invoice in euros and later one in dollars for the same
article. The dollar invoice carries the euro price: `invoice(loader, [("A", 1)], "USD")` gives
100 instead of 110 once an EUR invoice for `A` has been made. After a restart the first
invoice in each currency is right.

Fetching a price through the loader is slow, so the cache has to stay:

- A price fetched for a SKU and a currency is not fetched again for that same pair, in any later
  invoice, until `clear_cache()` is called.
- Different currencies never share a price.

Add a test for the bug under `tests/`. It has to fail on the current code, by failing an assertion
or raising in the test itself rather than by an import error, and pass with your fix.
