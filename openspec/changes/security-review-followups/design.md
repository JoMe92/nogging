# Design: close the follow-ups of the December 2026 security reviews

## Context

Each task fixes one confirmed finding in code that already exists on `develop`,
except TASK-SRF-006, whose code is the conversation ledger of TASK-NCW-009
(pull request #663, not yet merged). Findings that the reviews called nits
(wording, a test-only comment) ride with the task that owns the file. A finding
the reviews did not confirm is not planned (see *Not planned*).

## Decision 1: one change, nine independent tasks

The findings share no code path and no capability, so they are not one feature.
They share a source (the review notes) and a rule (a security fix is reviewed on
its own), so they live in one small change with separate tasks, each marked
`[security]`. A task below the Bead range states why in its tag.

## Decision 2: fail closed where the choice is between a leak and a false alarm

- A bare dist-tag word after `@` (`ops@beta`, `jo@rc`) is kept only on a scoped
  package name (`@scope/name@beta`); a numeric version (`pkg@1.2.3`) stays kept.
  A false redaction in a Bead note costs a word; a kept mail address costs a
  private identity.
- The planner reader's deny list names whole credential files and directories
  (`.netrc`, `.npmrc`, `.ssh/`, and the same family: `.pgpass`, `.git-credentials`,
  `.docker/config.json`, `.aws/`, `.kube/config`, `.gnupg/`), not a pattern per
  tool, so a reader never needs to guess whether a file holds a credential.
- A Codex Lead's free answer is not placed on a command line at all. `codex queue`
  takes its message only as an argument, so free answers to a Codex Lead use the
  verified pane path, and where no such path exists the Console shows the answer
  control read-only with the reason. Typed options chosen from the question keep
  the queue path: they are text the agent wrote, not the owner's words.

## Decision 3: the owner cookie keeps the login cookie's rule

`design.md` of `console-product-workspace` §3 asks for a secure cookie. The
Console serves plain HTTP on a loopback or tailnet address, where a `Secure`
cookie is dropped by the browser, and `docs/security-model.md` already records
this for the login cookie. The owner cookie keeps `HttpOnly`, `SameSite=Strict`
and its path scope, with no `Secure` attribute, exactly like the login cookie.
This decision ratifies that reading; no task changes the cookie. If the Console
ever serves TLS itself, both cookies gain `Secure` together.

## Decision 4: one bounded lock for planner state

Two Console processes may share one state folder. TASK-SRF-004 gives the planner
store one bounded lock helper with these properties: a lock that looks stale is
taken over by exactly one process (the claim is one atomic step, never a delete
after a check), a wait is bounded, and it never blocks the server's event loop.
TASK-SRF-004 uses it for the owner record; TASK-SRF-006 uses it for the
conversation ledger and the fork, so the two do not carry two lock designs.

## Decision 5: an interview record keeps headroom

The private-state file limit is 64 KiB. Asking a question and revising an answer
are refused before the record passes 48 KiB, with a named conflict, and each
question keeps only its latest few revisions. The 16 KiB of headroom is what mode
changes, skips and reopening need, so the owner can always move on.

## Carry-forward for TASK-NCW-010

The ledger's deletion preview names the formal records it keeps from a draft's
`links`, but nothing sets `links` yet, so that claim is never exercised
(SPEC-4w0b finding 7). TASK-NCW-010, the first task that attaches formal records,
must set them and test that a deletion keeps them. This is recorded as a note on
its Bead (SPEC-rvu2) because its task text is already materialized.

## Not planned

- A wake-queue dedupe for an answered question (SPEC-iclm): a wake feature, frozen.
- Per-provider agent directories for the planner's Pi child (SPEC-ez9o): the
  model has no tool that reads outside the repository, so it is not reachable
  from a prompt; a stricter isolation is a feature decision.
- The 15 KiB versus 16 KiB planner message limit (SPEC-ez9o) and the NCW-007
  naming of grants (SPEC-z4x3): specification wording, not a security gap.
- The two flaky tests (`startup-progress`, `session-console-confinement`) and the
  real-systemd verification of the Console unit (SPEC-vu08, SPEC-86zp, SPEC-h2xp):
  not security findings or not plannable work; the verification is an operator step.
- NCW-024 and NCW-009 findings the reviews marked as already fixed.

## Allocation

| Task | Files it owns | Starts after |
| --- | --- | --- |
| TASK-SRF-001 | `scripts/hooks/pre-commit` | none |
| TASK-SRF-002 | redaction and note filter in `scripts/nogg`, `scripts/lib/loop_config.py` | none |
| TASK-SRF-003 | `console/server/planner/chat*.js`, `scripts/lib/planner_pi_readers.ts` | none |
| TASK-SRF-004 | `console/server/planner/owner.js`, `store.js` | none |
| TASK-SRF-005 | `console/server/planner/interview.js` | none |
| TASK-SRF-006 | the conversation ledger and its route | SRF-003, SRF-004, and the merge of PR #663 |
| TASK-SRF-007 | `scripts/docs-site-build` and its test | none |
| TASK-SRF-008 | receipt and answer code in `scripts/nogg`, `console_decision.py`, `console_receipts.py` | SRF-002 |
| TASK-SRF-009 | `console_ticket_compare.py`, `ticket-release.js` | none |

SRF-008 follows SRF-002 because both edit `scripts/nogg`. SRF-006 follows
SRF-003 because both edit the chat route, and SRF-004 for the lock helper.
Documentation edits to `docs/console.md` are separate paragraphs.

## Risks

- A deny-list entry can refuse a file a planner legitimately quotes (a project's
  own `.npmrc` without credentials). The refusal text names the rule; widening
  later is cheaper than a leaked token.
- Bounding the redaction rule must not let a long name through unredacted: a name
  run over the bound is redacted whole, not skipped.
