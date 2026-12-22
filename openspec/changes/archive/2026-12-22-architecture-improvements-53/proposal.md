# Console Bead id rule in one module

## Why

The rule for what a Bead id may be is the identifier the Console chat hub's waiting list, its session page and every answer, intervention, diff and ticket action carry, and it is written twenty times as the same regex. Seven copies sit on the server (`console/server/action-body.js`, `routes/ticket.js`, `routes/diff.js`, `actions/automation.js`, `automation-rules.js`, `planner/transfer.js`, `planner/context-route.js`) and thirteen in the page (`router.js`, `waiting-model.js`, `session-intervention.js`, `cockpit-model.js`, `diff-reader.js`, `usage-model.js`, `ticket-results.js`, `workspace-review.js`, `ticket-review.js`, `ticket-sendback.js`, `diff-comments.js`, `discoveries-model.js`, `ticket-create.js`). If one copy drifts, the page offers a link or a button the server refuses, or the server accepts an id the page never builds, in code that guards what an owner may answer.

## What changes

Move the rule into one small module that the server and the page both import, and have the twenty sites use it. Every id accepted or refused, every route matched, every status, code and message stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to which ids are valid, to the Python copies in `scripts/lib` (a different language), to the other identifier rules (session name, change name, model name, the 32-hex opaque ids), to authorization, grants, tokens or the audit; no new feature; no dispatch, loop or session-wake changes.
