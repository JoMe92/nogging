---
description: Triage pending discoveries without entering a planning session.
---

# /discovery-review — triage pending discoveries

Show the operator every pending discovery and help them decide what to do with each. This is the
standalone triage view, **not** a planning session.

1. Run `scripts/nogg discoveries` and render its output **unchanged**: it already sorts blocking
   discoveries first, then open, then closed-but-unreviewed, one index line each (status, id, title,
   note line count). Do not re-sort, summarise or truncate it.
2. If it prints `no pending discoveries`, say so and stop.
3. Walk the operator through the discoveries one at a time, blocking first. Show their notes first
   with `scripts/nogg discoveries --show <bead-id> [<bead-id>...]` (ten IDs at most per call), also
   unchanged. For each, offer exactly three outcomes:
   - **Carry into a `/plan` session**: it needs an OpenSpec change. Note which one; the next `/plan`
     session picks it up in its discovery review. This command authors nothing.
   - **Acknowledge**: no spec change is needed. Run `scripts/nogg discoveries --ack <bead-id>
     [<bead-id>...]`, which writes the ledger `.nogging/state/acknowledged-discoveries.json` so it is
     no longer listed. If `--ack` is unavailable, treat it as *leave pending* and note the decision.
   - **Leave pending**: no decision yet; do nothing, it surfaces again next time.

## Boundaries

- Never acquire the planning lock (`plan-begin`) and never write under `openspec/`.
- The only state this command writes is that ledger, through `scripts/nogg discoveries --ack`.
