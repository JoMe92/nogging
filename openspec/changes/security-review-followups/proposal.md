# Close the follow-ups of the December 2026 security reviews

## Why

The security reviews of the pull requests merged or opened on 2026-12-12 approved
each one and recorded what they left open as discoveries on the Beads that built
them (SPEC-0ayh, SPEC-4w0b, SPEC-ez9o, SPEC-vu08, SPEC-86zp, SPEC-iclm, SPEC-ew0d,
SPEC-z4x3, SPEC-67nk). Each finding below was read again against the code on
`develop` and still holds. None is reachable by a stranger: the planner and
Console findings need the signed-in owner, the hook and redaction findings need
a local user or a crafted text. They are availability, integrity and exposure
gaps of a small size each, and no open change owns them.

- A staged OpenSpec file whose name holds non-ASCII bytes is not seen by the
  shipped pre-commit hook, so an execution commit can change `openspec/`.
- The log and command-line redaction rule backtracks cubically on one long run
  of name characters, and it does not treat `pass=` or `pwd=` as secret names.
  The Bead-note filter keeps a name such as `ops@beta` as a package tag.
- The planning chat has no server-wide turn cap, keeps streaming after the
  device is revoked, and its file reader does not refuse `.netrc`, `.npmrc` or
  `.ssh/`.
- A guided interview record can reach the private-state file limit and then
  refuse every change for good.
- Owner records are never pruned, are updated without a lock, and a failed
  create can leave a partial file.
- The conversation ledger (TASK-NCW-009) has a lock that two processes can both
  take over, an unbounded reply buffer, an unlocked fork and a replay that does
  not indent every Unicode line break.
- A free owner answer to a Codex Lead goes on a command line, where any local
  user can read it; the latest receipt shown can be an old one; a held lock file
  can be swept.
- The release comparison reads all of a tree listing before it limits it, and the
  dialog can describe commits it was not computed for.
- The docs-site cache check is a check-then-create sequence in a shared
  `XDG_CACHE_HOME`.

## What Changes

Nine small, separately reviewable security fixes, listed in `tasks.md`. Each
adds one red-first regression test. No feature is added: dispatch, loops, session
wake and Antigravity support stay under the feature freeze, and the one finding
that would be a wake feature (deduplicating an orchestrator wake item for an
answered question, SPEC-iclm) is left out.

## Capabilities

### New Capabilities

- `output-redaction`: the redaction of secrets in logs, command lines and Bead
  notes stays linear in the input and covers `pass` and `pwd` names.
- `planner-hardening`: the planner's chat admission, readers, interview,
  owner and conversation records hold their limits and fail closed.
- `delivery-hardening`: the owner's free answers stay off command lines, and the
  receipt and release comparison reads are bounded and truthful.

### Modified Capabilities

- `write-boundary`: adds the requirement that the shipped commit hook reads every
  staged path exactly.
- `docs-site`: adds the requirement that the build's cache check holds after the
  directory is created.

## Impact

`scripts/hooks/pre-commit`, `scripts/nogg` and `scripts/lib/loop_config.py`
(redaction and the note filter), `scripts/lib/planner_pi_readers.ts`,
`console/server/planner/` and `console/server/routes/planner.js`, the planner
conversation ledger once its pull request is merged, `scripts/lib/console_decision.py`,
`scripts/lib/console_receipts.py`, `scripts/lib/console_ticket_compare.py`,
`console/web/ticket-release.js`, `scripts/docs-site-build` and their tests. No
change to the planner's wire contract beyond new refusal codes, to Beads data,
or to any session, dispatch or loop behaviour.
