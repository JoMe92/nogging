# Project

## Purpose

<!-- One or two sentences on what this project is for. Nogging does not
     manage this text after the first install — edit it freely. -->

## Conventions

- Stable task IDs use `TASK-<AREA>-<NNN>`.
- OpenSpec is written only in planning sessions.
- A task has one Bead mapping via namespaced labels; a change has one epic.
- A task block is its row `- [ ] TASK-<AREA>-<NNN> [<tier>] [~N loc] <behaviour>`, then
  indented `Tests:`, `Check:` and an optional `Depends on: <TASK ID or Bead ID>, ….` line.
  `materialize` turns the block into the Bead's description, acceptance, spec id, design
  pointer and `tier:` label, and `Depends on:` into `blocks` edges.
- Change lifecycle: `open`, `done`, `archived`.
