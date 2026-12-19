# Console chat sender classification boundary

## Why

`scripts/lib/console_api_chat.py` is 889 lines and mixes bounded transcript reading, runtime adapters and sender classification. The Console chat hub relies on the sender as a trust signal; isolating the existing classification makes that rule easier to review without changing the product.

## What changes

Move the existing sender and paste-wrapper classification into one small server-side module, retain the current callable seams and installed behavior, and cover the boundary with tests. The behavior remains unchanged; no spec delta is needed.

## Non-goals

No new send, authorization, identity, receipt, UI, transcript or session-wake behavior; no change to the inline image, source-time or question modules extracted in prior rounds.

## Impact

The server-side chat reader, its tests, and the installer/package payload are affected. A security review is required before merge because sender labels are a trust signal and paste identifiers are parsed.
