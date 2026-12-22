# The rebase journal, four ticket reads and the Tailscale refusals

## Why

The sixty-fourth architecture review (planning id arch69, standing order of 2026-12-15) archived `architecture-improvement-bootstrap` (2 of 2 tasks done, both Beads closed) and read the review notes of the last closed Beads, the largest files of `scripts/` and `console/`, and the Console coverage (`node --test --experimental-test-coverage`, 2 212 tests passing) against develop `22a5f585`. Four gaps are proven:

- **A rebase that finishes but fails its check crashes and leaves a wrong journal.** `scripts/lib/worktree_cli.py:451` binds `tmp` only inside `if mode == "start":`; the post-rebase verification (`:513-514`) uses it for every mode. Reproduced in a scratch repository: a code conflict, resolved and staged, an untracked file left in the worktree, then `nogg worktree rebase --continue` prints `nogg: cannot access local variable 'tmp' where it is not associated with a value`, leaves the journal at `"phase": "paused"` and never names the journal or the backup ref the message was written to name. The journal is also rewritten in place at `:480`, `:486` and `:490` (the other three writes go through a temporary file and `os.replace`, `:452`, `:498`, `:513`); a kill between the truncate and the write leaves an empty journal, and `--continue` and `--abort` then say "no paused Nogging rebase" while Git is still mid-rebase. No test reaches `verification-failed` or `recovery-required` (`grep` of `scripts/worktree-rebase*.test.sh`).
- **Four ticket reads are one handler.** `console/server/routes/ticket.js:29-62`, `diff.js:28-59`, `work-record.js:25-54` and `plan.js:32-61` differ only in the id rule, the source verb, five sentences and the error mapping. Eleven refusal lines never run in the suite: the unavailable source and the busy answer of `ticket.js:37-39,46-48`, `diff.js:36-46`, `plan.js:40-50`, and the unavailable source, HEAD and unmapped error of `work-record.js:33-39,49-50`.
- **The Tailscale Serve gate has refusals no test reaches.** `console/server/tailscale-serve.js` decides whether the Console is exposed beyond the host. Not covered: four "unrecognized format" refusals of the status reader (`:28-29`, `:35-36`, `:42-43`, `:46-47`), the unreachable CLI (`:73-74`), the operator without a terminal (`:99-100`), the loopback-first refusal (`:119-120`), a Funnel status that cannot be read when asking for the state (`:174-176`: reported as public), and the disable path (`:193-195`, `:211-212`).
- **Four routes' fail-closed answers have no test.** `routes/csrf.js:16-18`, `routes/chat-unread.js:15-17,26-27`, `routes/chat-send.js:52-53` and `routes/session-control.js:30-31,49-50` answer 503 or "not ready" when their state is missing; none runs.

## What changes

1. The rebase journal is written whole through one helper, and a `--continue` that fails its check reports the failure and records `verification-failed` as `start` does.
2. The four ticket reads are built by one helper, with every path, status, header and sentence unchanged, after a table test pins them.
3. Tests show the refusals of the Tailscale Serve gate.
4. Tests show the fail-closed answers of the four routes.

## Not planned

- `session.js` and `evidence.js` share the in-flight bound but not the shape (one route serves four reads; the other has a bound of 2); they stay.
- `session_backend_herdr.py:198,269` rewrite the server receipt in place. A broken receipt is refused with a message that names the way out ("choose an unused session_herdr_session"), so nothing is lost; left alone.
- `nogg_usage.py:1569` runs the user's own previous statusline command with `shell=True` by design (the command is the user's, never a request value).
- The open discoveries (live acceptances, the loop send bug `SPEC-jlj1`, `SPEC-9pvs`, the PO decision of `SPEC-6vqr7`) are acceptances, freeze work or Product Owner decisions. None was acknowledged here.
- Dispatch, loops, session wake, Researcher, speech, routing and the five open stage-2 Product Owner decisions are not touched.
