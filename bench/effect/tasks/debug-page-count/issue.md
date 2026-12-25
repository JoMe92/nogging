# The report says "Page 2 of 3" when there are only two pages

A report of 6 rows with 3 rows per page shows the header "Page 2 of 3" on its last page. Page 3
does not exist. With 7 rows it is right. The same happens whenever the number of rows is an exact
multiple of the page size.

What I need:

- The header counts the pages that exist: "Page 2 of 2" for 6 rows with 3 per page.
- Everything else that counts pages gives the same number. The CSV export writes one chunk per page,
  and today it ends with an empty chunk for 6 rows. It must give two chunks for 6 rows and 3 per
  page, and no empty chunk unless there are no rows at all.
- An empty list still has exactly one (empty) page, and a partial last page still counts.

Add a test for the bug under `tests/`. It has to fail on the current code, by failing an assertion
or raising in the test itself rather than by an import error, and pass with your fix.
