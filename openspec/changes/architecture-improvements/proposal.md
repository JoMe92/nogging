# Improve CLI responsiveness and Console Board usability

## Why

The architecture review found one reproduced local safety bypass, a measurable
CLI cold-start cost, and a phone-sized Console surface missing from the touch
target checks. These are bounded improvements with direct evidence in the
current implementation and test layout.

## What Changes

- Run Nogging's local Git checks alongside Beads hooks in the standard
  Beads-enabled checkout, without overwriting user hooks.
- Let help-only CLI calls avoid repository-state setup, cutting the measured
  `./scripts/nogg --help` median from 474 ms to at most 250 ms on the same host.
- Cover the Board's phone filters, column switching and card actions, with a
  minimum 44 CSS px target for every interactive control.

## Capabilities

### New Capabilities

- `cli-bootstrap` defines a fast, repository-independent path for help-only
  CLI calls.
- `console-board-usability` defines the Board's phone-sized interaction and
  touch-target behavior.

### Modified Capabilities

- `installer`, `branch-discipline` and `write-boundary` compose local Nogging
  checks with Beads hooks and preserve unsupported custom paths.

## Impact

The Git hook installer and its tests, CLI startup and command tests, and
Console Board styling and phone checks. The Console chat, dispatch, loops,
session wake and TTS are outside this change.
