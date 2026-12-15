# Design

## Context

`scripts/install-hooks` currently copies Nogging's hooks to `.git/hooks`.
Beads' normal initialization sets `core.hooksPath` to `.beads/hooks`, whose
`pre-commit` hook invokes `bd hooks run pre-commit`. Git therefore bypasses the
Nogging copies. A closed discovery on SPEC-7ec reproduced a Bead-less commit
passing under that configuration; `docs/architecture.md` and
`docs/installation.md` describe the limitation. The active Beads hook directory
also contains other Beads-managed hooks, so replacing it would break behavior.

## Goals and non-goals

Make the standard Beads-enabled checkout run both Beads and Nogging hooks on
every relevant Git operation. Keep hook installation repeatable, preserve
existing behavior, and refuse ambiguous ownership rather than overwriting
unmanaged hooks.

This change does not alter Beads, rewrite arbitrary custom hook directories,
change CI enforcement, or claim that local hooks are a security boundary
against deliberate bypasses such as `git -c core.hooksPath=/dev/null`.

## Decisions

### 1. Compose only the supported Beads hook path

When `core.hooksPath` resolves to this checkout's `.beads/hooks`, install a
small, owned dispatcher for Nogging's `pre-commit`, `commit-msg`, `pre-push`
and `pre-rebase` checks in that active directory. For an existing Beads hook,
preserve and invoke the Beads behavior exactly once before the corresponding
Nogging check. A nonzero result from either hook stops the operation and is
returned to Git. Hooks with no existing Beads behavior invoke only Nogging.

Mark the dispatcher and any saved original hook with an explicit ownership
format. Reinstallation updates only Nogging-owned files, never nests another
dispatcher, and never replaces an unrecognized file. If an existing hook cannot
be safely identified or preserved, stop with an actionable diagnostic and
leave the active hook files and Git configuration unchanged.

### 2. Keep custom hook paths untouched

For a different configured hook path, do not write to that directory or change
`core.hooksPath`. Preserve the existing warning and state that Nogging's local
Git hooks are not active there. The documented CI and tool-level checks remain
the available safeguards. This bounds writes to a path Nogging can identify
and prevents an installer from modifying arbitrary user configuration.

### 3. Verify behavior through Git

Use temporary repositories with `core.hooksPath` set to `.beads/hooks` and a
stub `bd` executable at the process boundary. Exercise actual commits and
push-hook input so the tests prove which hooks Git runs. Cover preservation,
execution order, refusal propagation, idempotent reinstallation, unsupported
custom paths and an ambiguous existing hook. Do not start Dolt or contact a
remote.

## Rollout and recovery

`scripts/install-hooks` remains the repair command. A safe install can be
repeated after Beads initialization or after updating Nogging. On refusal, the
diagnostic names the active hook and asks the operator to inspect it; the
installer does not delete files, rewrite `core.hooksPath` or attempt recovery
automatically. Documentation describes how to inspect the configured path and
rerun installation after resolving the conflict.
