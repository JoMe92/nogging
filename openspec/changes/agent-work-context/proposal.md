## Why

On 2026-12-11 the Product Owner asked for Pi to carry Nogging's primary coding agent, with Claude
Code and Codex CLI still selectable. `pi-harness-parity` gives Pi the controls Claude and Codex
have. It does not give any runtime a better grip on the work itself, and the research hand-off of
the same day (development cuts 2, 3, 4 and 6) names four gaps that every runtime shares:

- **No task brief.** A Lead assembles its context by hand: `bd show`, one line of `tasks.md`, a
  spec excerpt, the dependencies, the discoveries, the last progress note. After a compaction or a
  restart it does it again, or it forgets. Pi gets `bd prime` only (TASK-PIH-002).
- **Raw Beads writes.** A progress breadcrumb or a discovery is a hand-typed `bd update` that nobody
  checks: wrong Bead, serialized data instead of prose, a planning session writing execution notes.
- **"Done" is a claim.** `nogg test` leaves a run record with the branch head, but nothing ties a
  passing run to the worktree state it tested, says when an edit made it stale, or separates
  technical criteria from the hand-off and the human decision.
- **A tool switch loses the state.** Moving a Bead from Pi to Codex or Claude means reading the old
  transcript or starting over, and nothing stops a second writer while the first is still alive.

## What Changes

- **A task brief for every runtime.** `nogg bead context <id>` assembles, read-only, what a Lead
  needs: the Bead, its task line, the requirements and design Decisions it names, the change's
  non-goals, its dependencies and their state, discoveries, the rules that apply, the last
  progress note, the check state and the next step. Each part names its source; details are
  reloaded with `--section`. A missing task mapping, a plan changed after the Bead was created and
  an unreachable Beads database are said in the brief. It never claims anything.
- **Validated Beads writes.** `nogg bead progress` and `nogg bead discovery` wrap `bd update` with
  checks: the caller's own Bead, prose only, bounded length. A Pi extension offers the brief, the
  progress note and the discovery as tools, limited by role. Claude and Codex use the same
  commands from their shell.
- **The brief arrives by itself.** A session with a Bead receives the brief at start, at resume
  and after compaction: Pi through its context extension, Claude through its SessionStart hook,
  Codex through its hooks. The text comes from one generator, so all three see the same facts.
- **Checks are evidence with a state.** Every `nogg test` run record also holds a fingerprint of
  the worktree state it tested. `nogg bead checks <id>` shows the task's technical criteria, which
  are proven by a passing run on the current state, which are stale after a relevant edit, and
  which are missing; it keeps the hand-off and the human decision apart, and flags repeated
  identical failures. The Console's ticket shows the same view with the same reasons.
- **A hand-off that survives a tool switch.** `nogg bead handoff <id>` writes a prose hand-off
  note: owner, Git reference, open criteria, evidence, failed attempts and next step. A new Lead
  launch on a Bead refuses while another session still holds it, and the next brief carries the
  last hand-off. No transcript moves between runtimes.

Not in this change: automatic continuation of a Bead (the feature freeze covers loops, dispatch and
session wake), claim and close as agent tools (a later change, once these are proven), a second
task list or a second memory store (Beads stays the only store of work state), and any change to
the dispatcher.

## Capabilities

### New Capabilities

- `agent-work-context`: the task brief, validated progress and discovery writes, the Pi Beads
  tools, the brief at start and after compaction, the check evidence view and the hand-off.

### Modified Capabilities

- `test-control`: a run record also holds the fingerprint of the worktree state it tested.

## Impact

- **New code:** a brief and evidence module under `scripts/lib/`, the `nogg bead` command group in
  `scripts/nogg`, `.pi/extensions/nogging-beads.ts`.
- **Changed code:** the run-record writer of `nogg test`, `.pi/extensions/nogging-context.ts`
  (after TASK-PIH-002), the Claude SessionStart hook entry in `.claude/settings.json`,
  `.codex/hooks.json`, `scripts/nogg` `session launch` (the second-writer refusal), the ticket
  evidence reader of `nogg api` and the Console ticket page, `bin/lib/manifest.js`.
- **Docs:** a new `docs/work-context.md`, `docs/running-work-in-sessions.md`, `docs/test-control.md`,
  `docs/console.md`, `docs/console-api.md`, AGENTS.md hard rules 4 and 5 (the wrappers as the
  preferred form; raw `bd` stays valid), `templates/agents-block*.md`, `CHANGELOG.md`.
- **Behaviour for existing users:** nothing changes until a session has a Bead; raw `bd update`
  stays allowed; the only refusal is a second Lead launch on a Bead another live session holds,
  which names the holder and `session stop`.
