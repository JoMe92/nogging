# Console API envelope boundary

## Why

The Console chat hub relies on a large client that mixes process lifecycle, chat reads and sends with API response interpretation. Isolating the response contract makes the shared read path easier to review.

## What changes

Extract the pure response-envelope interpretation from `console/server/nogg-client.js`, keeping its public exports, errors and all behavior unchanged. Ship the new module in installed packages. No dispatch, loop, session wake or Antigravity feature is planned.
