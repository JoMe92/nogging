---
name: nogging-specialists
description: Asking the code reviewer, the one Nogging specialist, and running as one - what stays with the Lead, the Co-authored-by trailer, and how each runtime dispatches a specialist. Read it when you ask for a review or run as a specialist.
---

# The code reviewer

## Asking for a review

The Lead implements, designs and tests its claimed Bead itself. The one
specialist is the code reviewer: hand it the diff with the Bead ID, the task
line and the spec excerpt, and it returns findings ranked by severity. Claiming,
closing, the evidence note and committing stay with the Lead, and no delegated
context writes `openspec/`.

## As a specialist

Work exactly one already-claimed Bead and return a structured result. Never
claim, close, re-status or commit, and never write `openspec/`. The Lead
records a plan-relevant finding of yours as a discovery.

## The trailer

A commit that holds a specialist's incorporated work adds
`Co-authored-by: <specialist persona name> <specialist persona email>` for that
specialist (roster: `personas` in `.nogging/config.json`). The stock code
reviewer edits nothing, so a commit after a review adds no trailer.

## Dispatch

- **Claude Code.** `.claude/agents/code-reviewer.md` through the Task tool.
- **Pi.** In process, through the `specialist` tool
  (`.pi/extensions/nogging-specialists.ts`), which offers only `code-reviewer`.
- **Codex and Antigravity.** A separate session:
  `scripts/nogg session launch --agent {codex|agy} --role specialist:<type> --bead <id>`,
  under every specialist boundary rule.

## Done

The review is back with the Lead, nothing was claimed, closed or committed by
the specialist, and a commit that holds a specialist's edits, never a review's
findings, carries the trailer.
