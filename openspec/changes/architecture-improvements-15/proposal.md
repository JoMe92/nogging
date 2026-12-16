# Answer session hooks without compiling the CLI, keep one sturdy Console reader, move the `api` verbs out of `scripts/nogg` and let the operator name the push contact

## Why

The fifteenth architecture review looked at the CLI's speed on the
delivery host (a Raspberry Pi 5), at size and duplication in
`scripts/nogg` and `scripts/lib`, and at the Console server's robustness.
It verified the open discoveries SPEC-vzlh5, SPEC-kspti and SPEC-15roo
against develop `0a5fb152`. Measurements were taken on raspberrypi
(aarch64, 4 cores, Python 3.13.5, Node 22.23.2, Git 2.47.3) on 2026-12-16
at a load average between 0.2 and 1.6. Each finding is backed by a
reproduction or cited code:

- **Every lifecycle hook of a trusted session compiles the whole CLI.**
  Claude's `UserPromptSubmit`, `Notification`, `StopFailure` and
  `SessionEnd` hooks and every Pi lifecycle event run
  `scripts/nogg session emit` (`scripts/nogg:3781-3791`,
  `.pi/extensions/nogging-lifecycle.ts:681-700`, `:794-846`). Only a
  restricted caller may load cached code
  (`scripts/lib/nogg_launch.py:74-85`), and all 659 session records of
  December are trusted Leads and planners, so each hook compiles
  `scripts/nogg` from source: 0.83 s a call against 0.22 s for a
  restricted caller (median of five). Claude waits for
  `UserPromptSubmit` before it takes the prompt. The main checkout's event
  files hold 4,054 hook-written events; 376 to 938 events were written a
  day over the last six days.
- **The secret-redaction rule exists twice.** `scripts/nogg:3468-3518`
  and `:3967-3982` and its "kept in step" copy in
  `scripts/lib/loop_config.py:54-101` hold the same names, patterns and
  assignment scrubber; the copy's comment says the module "cannot import
  them", which stopped being true when `scripts/lib` modules began
  importing each other.
- **The Console runs two readers and a reader can still stop**
  (SPEC-vzlh5). `nogg console service run` makes one client for its own
  checks and `serve` makes a second (`console/bin/nogg-console.js:179`,
  `:218`); each starts a reader, and the running service holds two of
  them, 75.7 MB resident each. A one-shot command also starts one: a
  version check took 1.27-1.45 s through a fresh reader and 0.84-1.12 s
  without. The reader catches only `OSError`, `SyntaxError` and
  `ValueError` around its compiles (`scripts/lib/nogg_reader.py:96`,
  `:139`, `:142`, `:325`), but Python 3.13.5 raises `RecursionError`
  and `MemoryError` for a deeply nested source, which ends the reader.
  When a read's pipe closes while its child still runs, `finish` waits
  for the child without a deadline (`:178-181`, `:200-201`), so every
  other read stalls until the Console gives up on the reader. Its unit
  tests sit after the `__main__` guard (`scripts/lib/nogg_launch_test.py:912-916`).
- **Every `nogg` call compiles the `api` verbs.** Compiling
  `scripts/nogg` (18,478 lines) takes 0.62 s of a 0.83-0.90 s
  `nogg task-sizing`, 34 µs a line. An AST reach check finds 1,036 lines
  in 41 definitions that only `nogg api` reaches (`scripts/nogg:7366-8701`,
  `:9114-9332`), with the session classifier for the read copied twice
  (`:7580`, `:8527`).
- **Every call imports `dataclasses` for three classes.** The import
  costs 15.3 ms of a call's start (median of 15) and serves only three
  classes (`scripts/nogg:19`, `:1686`, `:1692`, `:3329`).
- **Every Console names the Nogging project as its push contact**
  (SPEC-kspti). The Web Push authorisation's contact is fixed
  (`console/server/notifications/push.js:24`, `:78`); a consumer host
  cannot name its own operator, as RFC 8292 intends.

## What Changes

- A supervised session's lifecycle hook that needs no stop check is
  answered from a small library module without compiling `scripts/nogg`,
  writing the same event line; the secret-redaction rule moves into one
  library module that `scripts/nogg`, the loop configuration and the hook
  path share.
- The Console runs one reader, only while it serves; a compile failure
  of any kind leaves that module to the child; a read whose output closed
  early waits for its child only until its deadline; the reader's unit
  tests run when the file runs directly.
- The `nogg api` verbs and the helpers only they reach move into a
  library module loaded only by `api`.
- `scripts/nogg` no longer imports `dataclasses` and imports four other
  standard modules only where used.
- `console.notifications_contact` names the push contact; any other value
  keeps today's default.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli-bootstrap`: the hook path skips the CLI compile; the Console keeps
  one reader that survives any compile failure and a read that closes its
  output early; the `api` verbs and `dataclasses` load only when used.
  Added by earlier architecture-improvements changes; the delta only adds
  requirements.
- `session-observability`: the event a hook writes is the same on either
  path; one secret-redaction rule.
- `console-notifications`: the operator can name the push contact. Added
  by `console-agentic-ux`; the delta only adds a requirement.

## Impact

`scripts/lib/nogg_launch.py`, `scripts/lib/nogg_reader.py`,
`scripts/lib/loop_config.py`, `scripts/nogg` (session emit, redaction,
the `api` verbs, start-up imports), two new `scripts/lib` modules (the
hook path with the redaction rule, the `api` verbs),
`console/bin/nogg-console.js`, `console/server/notifications/push.js`,
`console/server/routes/notifications.js`, `scripts/lib/console_api.py`.
Docs: `docs/architecture.md` (*The CLI launcher*), `docs/security-model.md`,
`docs/configuration.md`, `docs/console.md` (*Notifications*),
`docs/console-api.md` (`version`).

No event line, `nogg api` document other than the one added `version`
field, exit code, Console route or stored format changes. Under the
feature freeze nothing here is a dispatch, loop, session-wake or
Antigravity feature: the hook path writes exactly the events it writes
today, and the loop configuration only imports the rule it copies. No
Researcher role and no text-to-speech. The Console chat view files that
console-chat-ux-1 (TASK-CPX-001 to 008) is changing are not touched. The
live phone acceptances TASK-CAX-010, TASK-CCU-002 and TASK-CVS-004 stay
with the Product Owner and are not planned here.
