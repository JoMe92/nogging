---
name: nogging-specialists
description: Delegating isolated work to a specialist and running as one - what stays with the Main Worker, the Co-authored-by trailer, and how each runtime dispatches a specialist. Read it when you delegate work to a specialist or run as one.
---

# Specialists and delegation

## Delegating

Delegate only isolated work: a self-contained slice, a design question, a review
pass, a test run. Delegation loses context, so it is the exception. Pass the Bead
ID, the task line and the spec excerpt. Claiming, closing, the evidence note and
committing stay with the Main Worker, and no delegated context writes `openspec/`.

## As a specialist

Work exactly one already-claimed Bead and return a structured result. Never
claim, close, re-status or commit, and never write `openspec/`. The Main Worker
records a plan-relevant finding of yours as a discovery.

## The trailer

A commit that holds a specialist's incorporated work adds
`Co-authored-by: <specialist persona name> <specialist persona email>` for that
specialist (roster: `personas` in `.nogging/config.json`), besides the `[<bead-id>]`
token and the evidence note. Work done inline by the Main Worker adds none.

## Dispatch

- **Claude Code.** The `.claude/agents/*.md` roster (`architect`,
  `ui-ux-designer`, `backend-engineer`, `frontend-engineer`, `code-reviewer`,
  `test-runner`) through the Task tool.
- **Pi.** In process, through the `specialist` tool
  (`.pi/extensions/nogging-specialists.ts`).
- **Codex and Antigravity.** A separate session:
  `scripts/nogg session launch --agent {codex|agy} --role specialist:<type> --bead <id>`,
  under every specialist boundary rule.

## Done

The specialist's result is back with the Main Worker, nothing was claimed,
closed or committed by the specialist, and each commit with its work carries the
trailer.
