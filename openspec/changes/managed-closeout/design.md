# Design

## Decision 1. The parent owns a small child's lifetime

Mark a one-shot review, check or lookup at launch. Never infer intent from elapsed time or a
short answer. Preserve the result on the Bead before retirement. The CLI judges a fresh child
snapshot and explicit evidence of handoff. The host performs the action and the parent records
the outcome, including a refusal. A T3 parent uses its own tools on one direct child, never a
private database. For other hosts preserve the same rule and the existing named session cleanup.
A failure or an unknown fact keeps the child visible. No mass archive or automatic session stop.

## Decision 2. A merge and the backlog use the same checks

Preview by default. From the main checkout an operator or orchestrator can apply the same
decision to one branch after integration. The backlog requires a separate deliberate action.
Use the advertised develop tip on origin, require it locally, and use ancestry of exact refs.
A squash or rebase without ancestry needs manual inspection. Never assume a branch is safe
because its PR closed. Require an explicit switch for origin deletion and guard it with the
expected remote tip. A missing remote branch is normal. Leave partial failures visible and
recoverable. Include legacy branches only on explicit request. Protect long-lived refs, work
held by another owner, ambiguous records and unregistered directories. Leave T3 worktrees to T3
even after archive. Reuse existing identity, session, mount and checkout guards.

## Decision 3. Delivery

Ship the same commands and guidance in the installed payload. Test against temporary
repositories, including a bare origin, and synthetic child facts. Do not disturb live sessions,
remove historical work or change repository settings during rollout.
