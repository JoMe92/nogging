# Separate host resources, provider capacity and test evidence

## Why

Identical projects run on very different hosts. A filesystem or provider
bottleneck can look like missing CPU. Rerunning the full suite to rediscover
an existing baseline wastes time and does not establish which tests matter.

## What Changes

- Diagnose temporary storage risk (#397) and expose a bounded host-local testing override (#398).
- Limit concurrent launches independently from heavy test slots (#401).
- Reuse comparable timing records for advice (#399) and surface expensive tests for manual review (#414).

## Capabilities

### New Capabilities

- `host-capacity` specifies diagnostic provenance, optional launch limits and evidence-based test review.

### Modified Capabilities

None. Existing test selection, full-suite policy, test integrity and usage gates remain binding.

## Impact

Doctor, test settings, the common session launch path, reports, documentation
and offline tests. No automatic full runs, test deletion, new loop, automatic
agent switching or new runtime integration.
