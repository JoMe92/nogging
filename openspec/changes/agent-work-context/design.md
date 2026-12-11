## Context

The Product Owner (Jonas) asked on 2026-12-11 for Pi to carry Nogging's primary coding agent,
with Claude Code and Codex CLI still selectable without Pi. A research hand-off of the same day
(`pi-agent-2026-12-11.md`, a local working paper, not a specification) was planned in the
planning session `pi-agent-integration`. Its parity items went into `pi-harness-parity` (revision
of 2026-12-11, Decisions 13 to 18). This change takes its development cuts 2, 3, 4 and 6: the
task brief, Beads tools, verifiable checks and the portable hand-off. Cut 1 (the capability
contract) and cut 7 (the runtime comparison) are `pi-primary-runtime`.

Facts this design rests on, checked on `develop` at the planning merge:

- `bd show <id>` gives the Bead with its `openspec:change:` and `openspec:task:` labels, notes,
  dependencies and status. `bd` fails with a non-zero exit when the shared Dolt server is
  unreachable.
- Every `nogg test` stage appends one record to `.nogging/state/testing/runs.jsonl` in the main
  checkout: stage, status, exit code, seconds, Bead, session, role, branch, head, test counts and
  the slowest tests, never the command line (`docs/test-control.md`). It holds no fingerprint of
  uncommitted changes.
- `nogg evidence add` stores a ticket Lead's summary and screenshots, and `nogg api` serves them to
  the Console ticket page. Nothing derives a check state.
- Claude's `.claude/settings.json` has a `SessionStart` hook; Codex's `.codex/hooks.json` has
  `PreCompact` and `PostCompact` hooks (`bd codex-hook`); Pi gets a context extension in
  TASK-PIH-002.
- AGENTS.md hard rule 4 forbids serialized data in a discovery note; hard rule 5 asks for a
  `progress:` line before an expensive step.
- `session launch` creates a session for a Bead without checking whether another live session
  already holds it.

## Goals / Non-Goals

**Goals:**

- A Lead on Pi, Claude or Codex starts every turn after start, resume and compaction from the
  same authoritative facts about its Bead, assembled by one generator.
- Progress and discovery writes go through one validated path; Pi exposes it as tools.
- A criterion is shown as proven only by a recorded passing run on the current worktree state or
  a human decision, never by a note.
- A Bead moves between runtimes with a written hand-off and never has two live writers on one
  host.

**Non-Goals:**

- Automatic continuation, goals or loops (feature freeze: loops, dispatch, session wake).
- Claim, close or re-status as agent tools (OQ1).
- A second task list, a second claim store or a second memory: Beads stays authoritative.
- Moving transcripts or promising a lossless model state across runtimes.
- Product acceptance: the human decision stays human.

## Decisions

### Decision 1: Test discipline

As `pi-harness-parity` Decision 1: every suite is offline. A stub `bd` serves Bead fixtures, Git
runs in temporary repositories, a stub `pi`, `claude` and `codex` record argv and environment,
Node suites drive extensions through a fake `pi` and `ctx`, and no suite touches the shared Dolt
server, a real model or the network. The live behaviour is checked once, in TASK-AWC-006.

### Decision 2: One generator builds the brief

`nogg bead context <id> [--json] [--section <name>] [--full]` is read-only and never claims,
assigns or re-statuses. It prints these sections in this order, each with its source (a Bead ID,
or a file with line numbers, or a command):

1. **Bead:** ID, title, status, assignee, the holding session when one is recorded.
2. **Task:** the `tasks.md` line the `openspec:task` label maps to, with its `Tests:` and
   `Check:` fields. A fast-lane Bead shows its acceptance criteria instead.
3. **Requirements:** the design Decisions and requirement names the task line cites, each as a
   short excerpt (at most 40 lines) with its path and line range.
4. **Non-goals:** the change design's *Non-Goals* list.
5. **Dependencies:** each explicit Beads dependency with its status, and whether its commits are
   on `develop`.
6. **Discoveries:** discovery notes on this Bead and on its open blockers, newest first.
7. **Rules:** the AGENTS.md hard-rule headings and the `.claude/rules/*.md` files whose `paths:`
   match a file the task line names.
8. **Progress:** the newest `progress:` line and the newest hand-off (Decision 9).
9. **Checks:** the summary of `nogg bead checks` (Decision 7).
10. **Next step:** the hand-off's next step, else the progress line's, else "read the task line".

The text is capped at 16 KiB; a cut section says how to reload it with `--section <name>
--full`. `--json` carries the same content with `schema_version: 1`.

**Visible gaps, never silent:**

- no `openspec:task` label, or a label that maps to no line: "no task mapping" with the label;
- the change's `tasks.md`, `design.md` or `specs/` changed in a commit after the Bead's creation
  time: "the plan changed after this Bead was created", naming the newest planning commit;
- `bd` fails: "Beads unreachable" with the error's first line; the OpenSpec and Git sections still
  print, and the exit code is 3.

### Decision 3: Validated Beads writes

`nogg bead progress <id> "<text>"` appends `progress: <text>` to the Bead's notes.
`nogg bead discovery <id> [--blocking] "<prose>"` adds the `discovery` label and appends the
prose; `--blocking` also sets `blocked`. Both:

- run only for the caller's own Bead: inside a supervised session the record's Bead, and outside
  one any Bead (the operator);
- refuse a planning, loop or specialist session: a planner writes no execution notes, and a
  specialist reports to its Lead;
- refuse text that parses as JSON or whose non-empty lines are mostly `key: value` or `key=value`
  (hard rule 4), text over 4 KiB, and a discovery under 40 characters;
- refuse a call whose working directory is outside the Bead's worktree and the main checkout;
- call `bd` with an argument list, never through a shell.

Raw `bd update` stays allowed; AGENTS.md names the wrappers as the preferred form.

### Decision 4: Pi gets the brief and the writes as tools

`.pi/extensions/nogging-beads.ts` registers, in a supervised session only, tools that call the
commands of Decisions 2 and 3 through `pi.exec` with argument arrays:

| Role | `bead_context` | `bead_progress` | `bead_discovery` |
| --- | --- | --- | --- |
| lead | own Bead | own Bead | own Bead |
| planning | any Bead, read-only | no | no |
| specialist child, read-only, loop | own parent's Bead | no | no |

Each result is the command's text, capped at 16 KiB. The extension is loaded through the
launcher's explicit list (`pi-harness-parity` Decision 13) and follows Decision 14 there (no
process-global marker, cleanup in `session_shutdown`).

### Decision 5: The brief arrives at start, resume and compaction

- **Pi:** the context extension of TASK-PIH-002 also runs `nogg bead context <bead>` for a session
  whose record has a Bead, at the same points as `bd prime`, and injects it as one replaceable
  message.
- **Claude:** the `SessionStart` hook (matchers `startup`, `resume`, `compact`) runs
  `./scripts/nogg bead context --hook claude`, which reads the session's Bead from its record and
  prints the hook's additional context.
- **Codex:** `.codex/hooks.json` gains a `SessionStart` entry and extends `PostCompact` with
  `./scripts/nogg bead context --hook codex`.
- **Pi specialist children** (TASK-PIH-007) receive sections 1 to 4 of the parent Bead's brief
  in their appended prompt, so a reviewer reviews against the requirement.
- A session without a Bead gets nothing new. A failure prints one line and never blocks the
  session. Nothing runs on a timer.

### Decision 6: Run records carry the worktree state

Each `nogg test` run record gains `state`: the head commit, the SHA-256 of `git diff --binary
HEAD`, and the SHA-256 of the sorted untracked paths with their content hashes (files over 1 MiB
counted by size only). Computing it is bounded to 2 s; on timeout the field reads `unknown`.
Records written before this change have no `state` and count as unknown.

### Decision 7: The check view separates proof, hand-off and decision

`nogg bead checks <id> [--json]` reports three blocks:

- **Technical:** for each `nogg test` stage the task's `Check:` and the test policy require
  (`changed`, `commit`), the newest run for this Bead: `proven` (passed on the current state, or
  on a state that differs only in `docs/` or Markdown files), `stale` (passed on an earlier state
  with a relevant change since, naming the changed files), `failed` or `missing`. The `Tests:`
  scenario names are listed as the reviewer's checklist; a passing stage proves its suites ran,
  not that each scenario exists, and the view says so.
- **Hand-off:** the branch, whether the head is committed, pushed, in a pull request, and that
  pull request's CI state. For a restricted session "committed, not pushed" is a complete
  hand-off.
- **Human decision:** the ticket's accept or reject and the change's acceptance report signature,
  read only.

A note's text never proves a criterion. Diagnostics: time since the claim, the Bead's tokens from
the token store, and "repeated failure" when the last three runs of a stage failed with the same
failing test names, or the same exit code when there are none.

`nogg api` adds the same `checks` block, with the same reason strings, to the ticket evidence
answer, and the Console ticket shows it.

### Decision 8: One writer per Bead on a host

`session launch --role lead --bead <id>` refuses before side effects while another session record
holds that Bead in an active state and its backend session is live, naming it and `session stop
<name>`. A stopped or failed record does not block. With `multi_machine` on, a Bead assigned to a
session name that has no record on this host is refused too, naming the assignee. Beads stays the
store of ownership; no new claim database exists.

### Decision 9: The hand-off note

`nogg bead handoff <id> [--next "<text>"]`, run by the holding session or the operator, appends a
prose note headed `handoff:` with these lines: owner (session, runtime, host), Git reference
(branch, head, pushed or not), open criteria (from Decision 7), evidence (passing runs with their
state), failed attempts (failing runs and blocking discoveries since the claim), next step. It is
prose with fixed line openers, not serialized data. The brief's section 8 shows the newest one.
`nogg bead checks` flags a commit carrying the Bead's token that was made after the newest
hand-off on a branch other than the current holder's, as "late commit from an earlier holder".

### Decision 10: File ownership and the freeze

| File | Edited by |
| --- | --- |
| `scripts/nogg`, the `bead` group | 001, then 002, 004, 005 |
| the brief module under `scripts/lib/` | 001, then 004 and 005 |
| `.pi/extensions/nogging-context.ts` | 003, after TASK-PIH-002 |
| `.pi/extensions/nogging-specialists.ts` | 003, after TASK-PIH-007 |
| the `nogg test` run-record writer | 004 |
| `session launch` | 005 |

The dispatcher, loops and session wake are untouched: the brief is injected only at existing hook
points, and the second-writer refusal lives in `session launch`, which the dispatcher does not
call.

## Open Questions

- **OQ1: Claim and close as agent tools.** *Recommendation:* not now. After TASK-AWC-006 shows the
  read and note tools working, a follow-up may add role-limited claim and close for a Lead's own
  Bead.
- **OQ2: Criteria per scenario.** Run records hold test counts, not scenario results.
  *Recommendation:* list scenarios as a checklist now; per-scenario proof needs the test runners
  to emit names, a later change.
- **OQ3: Brief size.** *Recommendation:* 16 KiB, reloadable by section; revisit after the
  comparison run of `pi-primary-runtime` measures its token cost.

## Risks / Trade-offs

- **Hook latency.** The brief runs `bd` and `git`; it is bounded (10 s) and never blocks a session.
- **False staleness.** A relevant-change rule by path can call a run stale after a harmless edit;
  that errs on the safe side and names the files.
- **A wrong holder after a crash.** A crashed session's record reads `failed` after `session
  reap`, so it no longer blocks; until then the refusal names it.

## Migration Plan

No data migration. Old run records have no `state` and show as unknown. Consumers get the new
commands, hook entries and extension with `nogg update`. Rollback: revert the task's commits.
