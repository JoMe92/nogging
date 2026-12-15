# Repair usage evidence, close an authority gap and make slow paths measurable

## Why

The second architecture review followed up on the three proposals that the
first round (`architecture-improvements`) left for more evidence. It also
checked the hot read paths of the Console and the authority checks of the CLI.
It found six bounded improvements, each backed by a measurement on the delivery
host or by cited code:

- **Usage evidence stopped importing on 2026-10-17.** The local usage store's
  newest usage fact is from 2026-10-17T21:29Z. The collector has 1,630 spooled
  batches pending since then, holding about 51,600 usage facts, which is 2.6
  times the 19,721 facts in the store. `nogg token-usage status` and the
  Console Usage page do not show these facts.
- **The Usage read will break once that backlog imports.** `nogg api usage`
  scans every fact table on every Console refresh. It takes a median of 3.2 s
  today, against a Dolt bound of 6 s.
- **An unproven caller can act as the operator.** Inside the OpenSpec fence,
  process ancestry cannot prove a session. Without `NOGG_SESSION_NAME`, the
  caller is then treated as an operator shell for loop management, pause and
  resume, and remote usage sync.
- **Failing staged test runs never say what failed.** None of the 430 failed
  staged test runs since 2026-12-08 names a failed suite. The `changed` stage's
  median rose from 0.9 s to 20.6 s over that week, and the records cannot say
  why.
- **The ticket read model keeps growing in one file.** The Roadmap read runs one
  `git log` per open change, 38 calls per refresh.
- **The CLI's main function still defines every command family.** No module
  outside `scripts/nogg` builds a parser yet, and the help cache follows only
  `scripts/nogg`.

## What Changes

- Usage reads load only the facts a report window needs. The Usage verb stays
  within its bound as the store grows.
- Spooled usage facts import again, and one stuck batch no longer holds up the
  batches behind it. A stalled import is shown with its age in
  `nogg token-usage status` and `doctor`.
- A caller that cannot be proven and runs in a PID namespace other than the
  host's is never treated as the operator. This holds whether or not a session
  name is set.
- Every staged test run records the suites that failed and how long each suite
  took. `nogg test report` lists the suites that fail most often.
- The ticket detail moves into its own module, and a golden test proves the
  output is unchanged. The Roadmap read takes the change history from one pass.
- The ceremony command family moves out of `scripts/nogg`, with `--help` output
  and exit codes byte-identical. The help cache also follows the moved module.

## Capabilities

### New Capabilities

- `caller-authority`: operator-only commands require a caller that is provably
  outside every supervised session and sandbox.
- `cli-modules`: a command family moved out of the main CLI keeps its usage,
  exit codes and cached help exact.

### Modified Capabilities

- `token-accounting`: spooled facts keep importing, and a stalled import is
  visible.
- `console-observability`: usage and roadmap reads stay bounded, and the ticket
  read output stays identical.
- `test-control`: every staged run names its failed suites, and the report ranks
  them.

## Impact

This change touches the token-usage collector, store readers and status, the
Usage and Roadmap API verbs, and caller identification for loop, pause and
usage-sync commands. It also touches `scripts/test` and the stage
configuration, the ticket read-model modules, and the ceremony commands with the
CLI launcher's help cache.

It adds no feature to dispatch, loops, session wake or Antigravity. The
authority fix is a bug fix that narrows existing behaviour. It does not touch
the Console chat changes (`console-chat-copyable-commands`, `console-chat-ux`),
TTS or a Researcher role. The ticket read model overlaps files that
`console-product-workspace` also changes; that overlap is recorded as a Roadmap
conflict.
