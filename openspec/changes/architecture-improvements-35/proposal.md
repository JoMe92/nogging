## Why

The Console chat hub depends on live session updates. `scripts/lib/console_api_watch.py` is 416 lines and mixes the watch lifecycle with filesystem fingerprints and pane ownership. A focused read-only source helper makes those input rules easier to verify independently.

## What Changes

Move the watch fingerprint and pane ownership reads into one shipped helper without changing behavior or the watch contract.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None; existing contracts remain unchanged.

## Impact

Console watch inputs, tests and package manifests. No changes to dispatch, loops, session wake, chat send or authorization.
