# Reconcile Git hooks with Beads

## Why

Nogging installs its local commit, push and rebase checks in `.git/hooks`, but
Beads configures Git to read `.beads/hooks`. Git runs only the configured hook
directory, so a normal Beads-enabled checkout can silently skip Nogging's local
checks. CI catches some violations after a pull request opens, but it does not
provide the local planning-writer and OpenSpec checks. The architecture guide
records this as an open boundary gap.

## What Changes

- Compose Nogging checks with the Beads-managed hooks when `.beads/hooks` is
  Git's active hook directory.
- Preserve Beads and user hook behavior, fail closed when composition cannot be
  made safely, and keep repeated installation idempotent.
- Retain the existing warning for unsupported custom hook paths and explain
  which checks remain active there.
- Add real-Git regression coverage and update installer, branch-discipline and
  architecture guidance.

## Capabilities

### Modified Capabilities

- `installer`: installs the supported Beads hook composition and diagnoses
  unsupported hook paths.
- `branch-discipline`: local Nogging hooks run from the active Beads hook path
  and preserve existing hooks.
- `write-boundary`: the planning-writer checks remain effective when Beads
  configures `core.hooksPath`.

## Impact

The installer hook setup, hook scripts, focused Git integration tests and
operator documentation. No change to Beads itself, CI policy, task ownership,
or the OpenSpec write permissions.
