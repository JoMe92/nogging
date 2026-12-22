# Three proven gaps from security reviews: the operator lock path, a masked import error, an unchecked conversation ID

## Why

The sixty-second architecture review (standing order of 2026-12-15) read the three discoveries the security reviews of the last change left open (`SPEC-veznc`, `SPEC-h2adk`, `SPEC-vi3wc`) against develop `140a13d8` (2026-12-22) and checked every other open architecture discovery against the code: `SPEC-0erwg` (the start hook), `SPEC-0q88k` (the `$` anchors) and `SPEC-nukpr` (an unchecked session name) are already fixed (`scripts/nogg:2263-2275`, `scripts/lib/console_ids.py:15-16`, `scripts/lib/session_emit.py:151`). Three gaps are proven:

- **The orchestrator lock decides who is the operator, and no test reads it.** `require_host_operator` (`scripts/nogg:6392`) trusts the host PID namespace of a live `orchestrator.lock` only when that file is a regular file of this user that nobody else may write (`:6397-6403`). `scripts/lib/caller_authority_test.py` sets `ORCHESTRATOR_LOCKS` to an empty directory (`HostOperatorTests.setUp`), so a lock that is group-writable, planted, stale or unreadable and wrongly trusted would fail no test. `calling_session_record` refuses a caller whose `NOGG_SESSION_NAME` differs from the record its process ancestry proves (`:6346-6348`); no test reaches that line.
- **A broken module is reported as a missing one.** Seven loaders turn any `ImportError` into "is not installed beside scripts/nogg; reinstall Nogging" (`scripts/nogg:6585`, `:6601`, `:6821`, `:6898`, `:7008`, `:13777`, `:13949`), while the loaders of `token_usage_cli`, `bead_cli`, `discoveries_cli`, `console_planner_cli` and `orchestrator_cli` already check that the missing module is their own (`exc.name`). A module that is present but fails on its own import (a missing dependency, a renamed name) sends an operator to reinstall a file that is there, and `recover` and `doctor` are two of the seven.
- **A conversation ID reaches a glob and a path unchecked.** `orchestrator_conversation` (`scripts/lib/orchestrator_cli.py:686`) puts its ID into `glob(f"*/{conversation_id}.jsonl")` (`:702`), `glob(f"*/*/*/rollout-*-{conversation_id}.jsonl")` (`:707`) and, for Claude, the transcript path (`:694`, from `claude_transcript_path` at `:681`). The resume decision checks the checkpoint's ID first (`orchestrator_recovery.checkpoint_problem`, `:62-72`), but `happier_readiness` (`:284`), `happier_send` (`:316`) and `orchestrator_note_checkpoint` (`:764`) pass an ID read straight from a session record. A record whose ID holds `*` or `..` makes the lookup match, report as `foreign` or open another file's first line.

## What changes

1. Small tests pin the lock trust path and the session-name mismatch (tests only).
2. The seven loaders refuse as "not installed" only when the missing module is the one they load; any other import error reaches the caller as it is.
3. A conversation ID that is not a canonical UUID is `corrupt` before any glob or path is built.

Every refusal and message of a working install stays as it is.

## Non-goals

No dispatch, loop, session-wake, Researcher, voice or routing work. The three loaders that return `None` for a missing module (`worktree_cli`, `ceremony_cli`, `testing_cli`, `scripts/nogg:648`, `:2104`, `:2114`) stay: a bare copy of `nogg` is meant to run without them, and propagating their import errors would stop every command at start. `usage_source` (`scripts/nogg:6165`) joins a recorded ID into a path but reads no directory and takes its record from the host. The three tasks are below the configured 400 to 1000 production lines (about 0, 30 and 15) because each is one independent security fix; their tests are 60 to 120 lines each.
