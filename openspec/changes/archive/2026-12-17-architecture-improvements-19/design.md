## Context

`console/web/chat.js` has 816 lines. Its date formatter cache, full and short time formats, local-day labels and grouping rules sit beside transcript rendering and scroll state (roughly lines 99–175). This is one cohesive presentation concern within the Console chat hub. The installed Console must contain any added module.

## Goals / Non-Goals

- Isolate this presentation concern while preserving all current outputs, ordering, caching and exports.
- Keep the scope small enough for a single independently testable refactor.
- Do not change transcript parsing, sender attribution, identifiers, delivery, authorization, read state, locale strings, CSS or API contracts.

## Decisions

Move the time and grouping presentation rules to a focused web module; the panel consumes it and retains existing public exports for callers. Keep the existing per-locale, zone and format cache and the once-per-repaint day calculation. Include any new asset in the shipped payload and verify it using the existing installation mechanism. No new configuration is needed.

## Risks / Trade-offs

A move can subtly change time-zone boundaries, missing-time labels, grouping, or caching; characterization tests cover these and the rendered panel. A missing shipped file would break installed chat; verify the shipped asset path with the existing packed or manifest check. Security-sensitive sending, identities and receipts are out of scope.

## Dependencies

One independent task; no new Bead dependencies. Completed earlier changes touching the same panel do not block this work.
