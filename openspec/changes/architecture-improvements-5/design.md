# Design

## Context

The fourth review (`architecture-improvements-4`) is still running:
TASK-AIF-001 is closed, TASK-AIF-002 (the launcher's caches) is in progress
and TASK-AIF-003 (moving the `worktree` and `pr` commands) is open. Its
proposals wait for evidence that does not exist yet:

- Session-record retention waits for a read of 0.2 s or 2,000 records. Today
  there are 943 records and one read takes 0.12 s.
- Fast-stage regressions wait for seven days of named-suite records, which
  started on 2026-12-15.
- The slow shell suites wait for TASK-AIF-002.

This round therefore looked at the commands that every planning and Lead
session runs: `discoveries`, `validate`, `doctor` and `recover`. It measured on
the delivery host (raspberrypi, 4 cores, load 1.5 to 4.9) on 2026-12-15 from
develop `130ed4db`, with the live tracker and state. Process counts come from
`strace -f -e trace=execve`, counting only successful starts. Profiles come
from `cProfile`, which slows a call down, so its seconds are only compared
with each other.

## Evidence and priority

1. **Discovery review no longer works at this size.**
   - `nogg discoveries` took 72.9 s. It printed 3,747 lines, 1,382,087 bytes,
     for 379 pending discoveries, of which 8 are blocked and 367 closed.
   - It started 2,291 processes. `pending_discoveries` makes one `bd list`
     with every status (`scripts/nogg:1967-1985`). Then `discoveries` calls
     `issue_note` for each discovery (`:1986-1991`, called at `:2007`), which
     runs `bd show` once per Bead: 377 `bd show` calls. Each of them starts
     four `git` processes and one `bd send-metrics` process.
   - The `bd list --json` result already holds each Bead's `notes`. For the 15
     longest notes, up to 19,014 characters, the note from the list equals the
     note from `bd show`. The list call alone takes 0.22 s.
   - `bd` leaves the `notes` field out when a note is empty: 39 of 1,057
     Beads have none, and `bd show` gives no note for them either.
   - `scripts/nogg.test.sh:119-193` and
     `scripts/discovery-acknowledgements.test.sh:119` check note text in the
     default output. Their stub lists carry no `notes` field.
   - Agent runtimes cut a tool's output at about 50 KB. A planner therefore
     sees the first few of 379 discoveries. 367 closed discoveries wait for a
     review. The acknowledgement ledger works; the review that would fill it
     cannot be done.
   - Every runtime's `/plan` and `/discovery-review` prompt tells the agent to
     run the command and to render its output unchanged:
     `.claude/commands/{plan,discovery-review}.md`,
     `.codex/prompts/{plan,discovery-review}.md`,
     `.pi/prompts/{plan,discovery-review}.md`, the Antigravity skills
     `templates/antigravity/skills/nogging-{plan,discovery-review}/SKILL.md`,
     `templates/skills/nogging-planning/SKILL.md` and
     `.nogging/launch-prompts/planning.md`.
   - With each title cut to 100 characters, one line per discovery takes about
     56 KB for the 379 discoveries.
   - `nogg api discoveries` already reads the list once
     (`scripts/lib/console_api_discoveries.py`). `scripts/console-api.test.sh`
     compares its counts with the header line of `nogg discoveries`.
2. **`nogg validate` cannot say whether one change is valid.**
   - `validate`, `doctor` and `audit` all run `doctor()`
     (`scripts/nogg:20954-20957`); `validate` only turns on the task-format
     and lite-spec refusals (`:19599`, `refuse_task_format`).
   - One call started 306 processes and took 6.6 s, the median of three. It
     checks the tools, the helper contracts, tmux, herdr, systemd, Pi's login
     state and providers, loops, dispatch, the dashboard, CI and the usage
     import.
   - It exits 1 today with six tracker defects that belong to other changes:
     incomplete labels on SPEC-h3v7w, SPEC-sbt4, SPEC-z5lx.1 and SPEC-zhds, two
     Beads mapping TASK-CVS-005, and a checked task without a closed Bead.
   - Four Leads recorded that `nogg validate` fails for defects outside their
     task: SPEC-7rwg, SPEC-dc5b, SPEC-rdrm and SPEC-slzj.
   - `materialize` already decides which defects matter for one change: it
     runs the mapping audit and the scoped mapping gate
     (`scripts/nogg:2765-2770`), which refuses repository-wide defects and
     those of its target; the rest it reports and skips. Planners
     write the change name for `openspec validate` but cannot write it for
     `nogg validate`.
3. **`doctor` and `recover` read the same sources several times.**
   - Medians of three interleaved calls: `doctor` 6.55 s, `recover` 2.53 s.
     `doctor` started 306 processes and `recover` 180. There are 41 live
     changes.
   - In one profiled `doctor` call:

     | Read | Calls | Profiled time (s) |
     | --- | --- | --- |
     | the tracker list (`beads`) | 3 | 0.68 |
     | Pi's login state (`pi_auth_state`) | 3 | 1.02 |
     | the mapping audit (`mapping_audit`) | 2 | 0.97 |
     | Bead owners (`bead_owners`) | 3 | 0.62 |
     | orchestrator target and live session | 3 and 3 | 0.54 and 0.51 |
     | session records (`session_records`) | 25, decoding 8,559 records | 1.39 |
     | `recover_scan`, 83 processes | 1 | 2.67 |

   - The session-record reader keeps each file's text for the call but
     decodes it again for every caller (`scripts/nogg:5147-5207`), so 943
     records are decoded about nine times.
   - `recover_scan` checks each change with mapped Beads with one
     `git status` and one `git log` (`scripts/nogg:18884-18897`): 82
     processes for 41 changes.
   - Reading the task map at `develop` (`task_map_at_ref`, `:1317`) runs one
     `git show` per change: 42 processes.
   - The two mapping audits differ only by the fallback reference that
     `recover` passes. Both read the same tracker list.
4. **Seen, not acted on in this change.**
   - Every `bd` call starts `bd send-metrics`. `bd config list` shows
     `metrics.disabled = false` and an endpoint at
     `gastownhall-eventsapi.com`; `bd` reads `BD_DISABLE_METRICS`. Nogging's
     security model mentions Beads' telemetry only for the Console's unit.
   - The usage import has 1,684 spooled batches; the oldest has waited 58 days.
     The store is 1.6 GB and was never compacted. `nogg token-usage collect
     --drain` exists (SPEC-hexjv).

## Goals and non-goals

Goals:

- A planner can read every pending discovery's summary within one tool output
  and open the notes it needs.
- A planner can validate its own change and get a pass or a failure that is
  about that change.
- `doctor` and `recover` start fewer processes and read each source once,
  with the same output.

Non-goals:

- No new feature for dispatch, loops, session wake or Antigravity.
- No change to what a bare `nogg validate`, `doctor`, `audit` or `recover`
  prints, or to their exit codes.
- No change to `nogg api discoveries` or any other `nogg api` verb.
- No change to how discoveries are recorded, acknowledged or ordered. The
  note stays prose and is never parsed.
- No repair of the six tracker defects. They belong to the changes they name.
- No change to the worktree and pull request code that TASK-AIF-003 moves.
- No wall-clock assertion in CI. Speed targets are host measurements in the
  Bead note.

## Decisions

### 1. Discoveries: one read, a bounded index, notes on request

- `nogg discoveries` takes each note from its one `bd list` result. A
  missing `notes` field on one entry means an empty note, as `bd` writes it,
  shown as today's `(no human-readable note recorded)`. Only when no entry of
  the list carries a `notes` field does it read each Bead again, so an older
  `bd` still shows notes.
- The note checks of `scripts/nogg.test.sh` and
  `scripts/discovery-acknowledgements.test.sh` move to `--full` or `--show`,
  which print notes. They keep every assertion, so they need no
  `Test-Integrity:` trailer.
- The default output keeps the two header lines byte for byte: the count line
  and the line about closed discoveries. Then it prints one line per pending
  discovery, in today's order: blocked first, then open, then closed.
  - Each line holds the status, the Bead ID, the title cut to 100 characters
    with an ellipsis where it was cut, the `(closed — awaiting review)`
    marker, and the note's line count.
  - The note itself is not printed and not read for meaning.
  - A last line names `--show <id>...` and `--full`.
- `nogg discoveries --show <id> [<id>...]` prints, for each named Bead in the
  given order, today's block: the status line and the whole note, indented as
  today. It shows an acknowledged discovery too, so a reviewer can look again.
  - An ID that is not a discovery-labelled Bead is named on standard error,
    the other blocks are still printed, and the command exits 1.
- `--full` prints today's output byte for byte, from the one read.
- `--change <name>` keeps the discoveries labelled `openspec:change:<name>`,
  for the index and for `--full`. The count line then names the change.
- `--ack` is unchanged. Combining `--ack` with `--show`, `--full` or
  `--change` is a usage error.
- The prompts change to: run `nogg discoveries`, render the index unchanged,
  then run `--show` for the discoveries under review, at most ten IDs per
  call, blocked ones first. `/plan` may add `--change <name>` when it revises
  an existing change. The acknowledgement step stays as it is.
- Targets on the delivery host with the live tracker, medians of five calls:
  - default output: at most 3 s, from 72.9 s, and at most 64 KB, from
    1.38 MB;
  - `--full`: at most 3 s with today's bytes;
  - one `bd` call for the default, `--full` and `--change` outputs.

### 2. `nogg validate <change>` validates one change

- With a change name, `validate` reports what decides whether that change can
  be materialized and worked:
  - the task-format findings of its tasks: refusals as `FAIL`, the rest as
    `NOTE`, the same text as today;
  - its lite-spec score and refusals, when it is a lite change;
  - its task-sizing and task-ID-format NOTEs;
  - every mapping defect that `materialize <change>` would refuse:
    repository-wide defects and those scoped to this change. The scoped
    mapping gate decides this, so `validate <change>` and `materialize` cannot
    disagree.
- It prints one line with the number of mapping defects it left out because
  they belong to other changes, and names `nogg validate` for the list.
- It exits 0 when nothing about the change fails, whatever other changes
  hold, and 1 otherwise.
- A name that is not a live change is refused with a message that names it,
  and the exit code is 2. An archived change counts as not live.
- It runs no host check: no tools, helper contracts, tmux, herdr, systemd,
  Pi, loops, dispatch, dashboard, CI or usage check. It writes no file; in
  particular it does not bootstrap the OpenSpec sentinel.
- A bare `nogg validate` stays exactly as it is.
- The planning prompts and docs name the change:
  `./scripts/nogg validate <change>` beside
  `openspec validate <change> --strict --no-interactive`. That covers the
  `/plan` prompts of every runtime, the shipped planning skills, the planning
  launch prompt, `AGENTS.md` *Planning only*, `README.md`,
  `docs/operating-model.md` and `docs/commands.md`. The archive step of
  `/plan` keeps the bare `validate`, because it checks the merged specs of the
  whole repository.
- Targets on the delivery host, medians of five calls: at most 1.5 s, from
  6.6 s, and at most 12 processes.

### 3. `doctor` and `recover` read each source once per call

- Within one call these reads are made once and shared by every check that
  needs them:
  - the tracker list;
  - Pi's login state;
  - the orchestrator status and its live session;
  - the Bead owners;
  - the session records, enumerated once and passed to the checks that need
    them, instead of 25 enumerations. A caller that changes a record works
    on its own copy, so no other caller sees the change.
- The two mapping audits keep their different fallback references and share
  the tracker list.
- `recover`'s check for materialized but uncommitted changes uses at most two
  `git` processes for all changes together, not two per change.
- The task map at a reference is read with a fixed number of `git`
  processes for all changes, for example one listing and one batch read.
- The shared values live only for the call. Nothing is cached across calls,
  and a write in the same call is never hidden: a read that follows a write
  of its source reads again.
- The worktree diagnostics that TASK-AIF-003 moves keep their own reads and
  are not edited here. This task starts after TASK-AIF-003, so it measures on
  a base that already has the moved code and the launcher's caches.
- Proof: golden snapshots of the output and exit code of `doctor`, `validate`,
  `audit` and `recover` are committed first. They run in a temporary repository
  with several changes, stub `bd`, stub Pi and stub session records. The
  change passes them unedited.
- Targets on the delivery host, medians of five interleaved calls on the same
  base before and after:
  - `doctor`: at most 4.6 s, from 6.55 s, and at most 190 processes, from
    306;
  - `recover`: at most 1.9 s, from 2.53 s, and at most 90 processes, from
    180.

## Proposals that need more evidence before becoming tasks

- **A resident reader for the Console.** Each Console refresh starts a
  `nogg api` process. After TASK-AIF-002 the fourth round expects 12.9 s of
  CLI time per watched minute. Measure that first. A long-lived reader would
  change how the Console runs the CLI and needs its own design.
- **Beads' telemetry.** One `bd send-metrics` process follows every `bd`
  call: 362 of the 2,291 processes of one `nogg discoveries` call. Beads sends
  the events to a third-party endpoint by default. Whether Nogging turns this
  off for its own calls with `BD_DISABLE_METRICS`, or only documents it, is a
  decision for the Product Owner. Measure its cost per call first.
- **Session-record retention.** 943 records and 0.12 s per read; the fourth
  round's thresholds still hold.
- **Canonical-state probes, fast-stage regressions, `nogg test report` and
  the slow shell suites.** Unchanged from the fourth round, which names when
  to revisit each.
- **Outside this change.**
  - The six tracker defects that `nogg validate` reports belong to the
    changes they name.
  - The 367 closed discoveries need a review, which Decision 1 makes
    possible.
  - The usage-import backlog needs the operator's `nogg token-usage collect
    --drain` and `nogg token-usage compact`.

## Rollout and recovery

- Decision 1 changes only what `nogg discoveries` prints. `--full` gives the
  old output.
- Decision 2 adds an argument. The bare command is unchanged, so every
  existing caller keeps its result.
- Decision 3 keeps the output, proved by golden snapshots committed before
  the change. Reverting its commits restores the old reads.
