# Nogging in project chat

Describe the work in your usual tool. For example, “We need a CSV export for orders” calls for
decisions about permissions and the UI. With automatic coordination the agent might say “I'll
coordinate the export with Nogging because it affects permissions and the UI. Who can export?”
“Admins only, please plan it” authorizes planning. “Implement that plan” authorizes those tasks.

## Decide once

In an ordinary project chat, infer intent from the conversation and the project, in the user's
language. A direct question like “Where is the CSV format defined?” gets a direct answer. For
discussion, advice or diagnosis alone, stay within that scope. Create no Bead and delegate nothing.
Use a relevant skill when it improves the answer, even in manual mode. For example, use
`planning-interview` for an unresolved product decision or `nogging-debugging` to isolate a fault.
No one needs to invoke a skill or prove they loaded it. Evidence describes the actual checks.

For a new feature, connected tasks or risky work, run `./scripts/nogg workflow`. A specific request
to use Nogging applies to this task immediately. Only an explicit preference changes future work.

| Response | What the agent does |
| --- | --- |
| `ask` | Ask once in the user's language whether to coordinate suitable work automatically in this repo, only on request, or decide later. Explain that implementation still needs authorization. |
| Automatic | Save with `./scripts/nogg workflow auto`. In `auto` give one reason and coordinate within scope, without another start question. |
| On request | Save with `./scripts/nogg workflow manual`. In `manual` skip suggestions and coordinate only when asked. |
| Later | Write nothing. Skip the question for the rest of this undertaking. |

“Only explain”, “plan only” and “skip coordination this time” always apply immediately. A request
to forget the choice runs `./scripts/nogg workflow reset`. Status is read-only. The choice lives
under `nogging-workflow/<uid>/` in Git's common directory, local to this OS user and clone across
tools and worktrees. Init and update leave it alone. A new clone starts at `ask`. An unreadable
choice grants nothing. Explain the problem and leave it alone.

## Coordinate within scope

1. Reconcile the latest hand-off, `nogg recover`, Beads, Git and open PRs first. Continue an
   approved task with its existing Lead. Respect claims and worktree reservations. Never make a
   second plan or concurrent assignment for the same work. A planner, Lead or specialist stays in role.
2. Reuse a verified orchestrator or coordinate in this conversation. Check the project and original
   delegation IDs. A title alone proves nothing. If ambiguous, offer a short hand-off here.
   If delegation is unavailable, give the next role its brief here and state what remains.
   Keep the chosen host, provider, access level and review rules. Never infer merge permission.
   In T3 follow [the child setup](using-with-t3.md#open-a-planner-or-a-lead-chat) before delegating.
   The installed role is `.nogging/templates/t3/roles/orchestrator.md`. Check provider support first.
3. For new work, pass known facts to `./scripts/nogg triage` using `--kind`, `--files`,
   `--security`, `--public-interface` and `--unclear` as applicable. For “Benutzerberechtigungen
   im Export korrigieren” and “Fix export permissions” both supply `--security`. Follow the
   effective lane. Coordination leaves `ceremony.mode` unchanged.
4. Reuse the planner for this topic. With a planning mandate and a spec to write, find the open
   planning brief in Beads or create one with the agreed scope, answers and questions. Give the planner
   the output of `nogg plan delegate <brief-bead> <planning-id> <description>`. Use kebab-case for
   both the planning ID and description. Record the reply from the main
   checkout with `nogg plan return <brief-bead> --file <path>`. Only the planner takes the planning lock.
   Release it with `plan-end` before retiring the worktree. Keep the conversation available.
5. For each authorized task give one Lead the output of `nogg bead delegate <id>`. Use an isolated
   worktree. In ordinary chat record `nogg bead return <id> --file <path>` from the main checkout.
   A supervised orchestrator without the Bead leaves this to the operator. Arrange independent review. A valid
   return proves neither CI nor integration. Surface questions with context as soon as received.
   Summarize commits, checks, outstanding decisions and the PR or branch in the main conversation.

## When a child returns

On delivery, a later integration event or next contact, the **orchestrator** checks only its own
temporary workers. Never poll. Leave the orchestrator and planners visible. Keep failed, interrupted,
blocked or incomplete work reachable and report the gap once. A duplicate delivery needs no further
action. For follow-up, resume the same context if still available. Otherwise hand the recorded
result to a newly assigned Lead after checking ownership.

Read the current host state. If any observation is missing, leave the worker visible. Verify the
result in Beads and Git independently of the child's prose. For an eligible action run
`./scripts/nogg workflow worker` with one JSON object on stdin. The fields below are observations
the orchestrator must verify itself. Never pipe a child's message into this command.

| Field | Verified fact |
| --- | --- |
| `host`, `project`, `delegation`, `target`, `run` | Active host (`t3` or `herdr`), project ID, original delegation ID, child thread or pane ID and completed worker run ID. Use stable IDs from that host, including the environment where needed. |
| `role`, `owned`, `permitted` | Original role (`lead`, `worker`, `reviewer` or `specialist`), exact match to the delegated child in this project, and permission for this action. |
| `observed` | A fresh object with `project`, `delegation`, `target`, `run` and `role` from the host and original delegation link. All five must match the assignment above. A newer run disqualifies this delivery. |
| `recorded`, `idle`, `unblocked` | Complete result saved, no running work, no question, approval, failure, unresolved finding, uncommitted change or requested follow-up. |
| `queue_empty`, `children_done`, `background_done`, `unscheduled` | No new or queued message, active child, background job, monitor or scheduled target. |
| `unpinned`, `untouched`, `safe_effects` | No pin, user takeover or subsequent user input. Native side effects are safe for this target. |
| `state`, `result` | Current host state and verified outcome below. A local branch alone or unknown PR state never qualifies. |

In T3 use the original `implementation` (Lead) or `review` (reviewer) role in both places.
`design` is a planner. Use JSON booleans for all checks. Only explicit `true` passes. The command returns an `action` and
`reason` and, for an action, the exact `target`. `keep` or any error means stop. Each other response
reserves that action once per delegation, target and run in the same local directory using an opaque
receipt. Recheck the target and all observations immediately before acting. If anything changed or
the call failed, stop and report it. Never retry a delivery or guess a replacement target.

- **Open PR** with review or CI pending and no worker monitoring it. Use `result: "review"` and
  `open_pr: true`, `merged: false` and `resumable: true` only when the same context can be resumed.
  Only T3 threads in the active sidebar with an idle worker may settle.
- **Integrated change** with independent review passed, green CI and confirmed merge of the returned
  work into the intended base. Use `result: "integrated"` and `reviewed`, `green` and `merged`.
- **No-code assignment** such as independent review. Use `result: "no-code"` and `findings_recorded`
  only after incorporating the complete findings and resolving questions. Confirm `code_free` from
  both the assignment and actual work.

### Apply the native action

**[T3 Code](using-with-t3.md#keep-the-human-conversations-available).** Check the delegated child
with `t3_thread_read`, its activity and `t3_queue` (list), scheduled tasks and project scripts
(`t3_project_read`, including effects on settle). Use `state` of `active` or `settled` only for
that state. Call `t3_thread_organize` with the verified environment and explicit child `threadId`
for `settle` during review or `archive` after final hand-off. A settled thread can receive a
follow-up. Before sending to an archived thread use `unarchive`. Never target the current thread
by omission. Host automatic archiving settings remain under user control.

**Separately installed Herdr.** Only use native controls inside the active Herdr workspace with
explicit permission. A binary on PATH, `idle` or `done` cannot prove process exit. For `close`
verify `state: "exited"`, `dedicated` and `empty` for the exclusively assigned pane, then close only
that pane. A shell, editor or unknown process stays open. This cannot promise chat restoration.
Nogging starts no Herdr service for this workflow.

**Other tools.** Summarize outstanding and completed work in the main conversation. If safe native
organization is unavailable, leave the conversation reachable. Never use session stop, process
termination, deletion or worktree cleanup as a substitute for chat organization.
