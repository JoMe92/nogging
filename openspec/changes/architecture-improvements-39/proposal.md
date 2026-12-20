## Why

`console/server/actions.js` is the Console's second-largest server module (521 lines). Its first 250 lines are the validation of what a browser may ask for: the action names, identifier patterns, limits, one body rule per action and the body parser. The chat hub's own actions (answering a worker question, steering or stopping a session) are rules in that table, so every change to one of them is reviewed inside a file that also holds the audit writer, the grant runner and the running-action registry.

## What changes

Move the action vocabulary, the body-rule table and the body parser into their own module and keep the existing import path working. The rules, limits, messages and refusal codes stay exactly as they are. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to a rule, limit, refusal, grant, audit line, idempotency or slot behaviour, chat send or authorization; no new action; no dispatch, loop or session-wake features.
