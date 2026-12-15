# Read discoveries once, validate one change on its own and make doctor read each source once

## Why

The fifth architecture review looked at the commands that every planning and
Lead session runs, not at the Console's reads, which the fourth round
(`architecture-improvements-4`) is still changing. All measurements were taken
on the delivery host (raspberrypi, 4 cores) on 2026-12-15 from develop
`130ed4db`, with the live tracker and state. Each finding is backed by a
measurement or by cited code:

- **Discovery review no longer works at this size.** Every planner runs
  `nogg discoveries` first. With 379 pending discoveries it takes 73 s, starts
  2,291 processes and prints 3,747 lines, 1.38 MB. For every discovery it reads
  the Bead again with `bd show`, although the one `bd list` it already makes
  returns every note. An agent's tool output is cut at about 50 KB, so a
  planner sees only the first few discoveries. 367 of them are closed and
  still wait for a review that no planner can do.
- **`nogg validate` cannot say whether one change is valid.** It is the whole
  `doctor` with task-format refusals turned on: 306 processes and 6.6 s, with
  host checks for tmux, herdr, systemd, Pi and loops. Today it fails with six
  tracker defects that belong to other changes, so every planner sees a
  failing gate whatever it wrote. Four Leads recorded this as a discovery
  (SPEC-7rwg, SPEC-dc5b, SPEC-rdrm and SPEC-slzj).
- **`doctor` and `recover` read the same sources several times.** One `doctor`
  call lists the tracker three times, asks Pi for its login state three times
  (0.34 s each), decodes the session records about nine times over and starts
  two `git` processes per change in `recover`'s check for materialized but
  uncommitted changes, plus one per change for the task map on `develop`.
  `recover` runs at the start of every session.

## What Changes

- `nogg discoveries` reads every discovery with its one tracker list. By
  default it prints the same header and then one short line per pending
  discovery. `--show <id>...` prints the full notes of the named discoveries,
  `--full` prints today's whole output, and `--change <name>` keeps only one
  change's discoveries. The `/discovery-review` and `/plan` prompts of every
  runtime read the index and then show the discoveries they review.
- `nogg validate <change>` checks one change: its task format, its lite score,
  its sizing and the mapping defects that would stop its `materialize`. It
  runs no host check, writes no file and passes whatever other changes hold.
  The planning prompts name the change, as `openspec validate` does. A bare
  `nogg validate` is unchanged.
- `doctor` and `recover` read the tracker, Pi's login state, the orchestrator
  status and the session records once per call, and check every change with a
  fixed number of `git` processes. They print the same lines as before.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workflow-commands`: `/discovery-review` lists an index first and shows
  notes on request; planning validation names its change.
- `beads-sync`: discovery review reads the tracker once and its default
  output stays bounded.
- `run-recovery`: `doctor` and `recover` read each source once per call with
  unchanged output.

## Impact

This change touches the `discoveries`, `validate`, `doctor` and `recover`
commands in `scripts/nogg`, the `/discovery-review` and `/plan` prompts for
Claude Code, Codex, Pi and Antigravity, the shipped planning skill and the
planning launch prompt. Docs: `AGENTS.md`, `README.md`,
`docs/operating-model.md`, `docs/commands.md` and `docs/architecture.md`.

It adds no feature to dispatch, loops, session wake or Antigravity; the
Antigravity skills only change the command they name. It changes no
`nogg api` output, no Console page and no session, lock or usage record. The
bare `nogg validate`, `doctor` and `audit` print what they print today. A
resident reader for the Console, Beads' telemetry, session-record retention
and the remaining fourth-round proposals stay proposals (see the design).
