---
name: nogging-discovery-review
description: Triage pending discoveries without entering a planning session.
---

# /discovery-review — triage pending discoveries

The standalone triage view of every pending discovery. It is **not** a planning
session.

1. Run `scripts/nogg discoveries` and render its output **unchanged**: it already
   sorts blocking, then open, then closed-but-unreviewed discoveries, one index
   line each. If it prints `no pending discoveries`, say so and stop.
2. Walk the operator through them one at a time, blocking first. Show their notes
   with `scripts/nogg discoveries --show <bead-id> [<bead-id>...]`, at most ten
   IDs per call, unchanged.
3. Offer exactly three outcomes for each:
   - **Carry into a `/plan` session**: it needs an OpenSpec change. Note which;
     the next `/plan` picks it up. Author nothing here.
   - **Acknowledge**: no spec change is needed.
     `scripts/nogg discoveries --ack <bead-id> [<bead-id>...]` writes the ledger
     `.nogging/state/acknowledged-discoveries.json`. Without `--ack` (an older
     `scripts/nogg`), leave it pending and note the decision here.
   - **Leave pending**: do nothing; it surfaces again next time.

## Limits

- Never run `scripts/nogg plan-begin`, and never create or change a file under
  `openspec/`.
- The only state written is the acknowledgement ledger, through `--ack`.

**Done**: every discovery shown has an outcome, or the operator stopped.
