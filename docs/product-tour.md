# Product tour: one change through review

A short tour of one small change, from request to review decision, in plain text. It
uses the same example as [Your first change](first-change.md): a sample app that shows
nothing when a search finds no match, and the request to show "No results found".
Everything here can be read without images. To run the example yourself, start with the
[installation guide](installation.md).

For the same example on `develop`, [see the five stages](guide-diagrams.md#daily-workflow).
In [T3 Code](using-with-t3.md) you can open the Lead chat directly to ask about
a failing test. The session commands below are for the supervised route.

## The tour in reading order

Each step names what you see and what you decide. The same steps, with their
expected terminal output, are in [Your first change](first-change.md).

1. **The request.** You ask for the message "No results found" when a search has
   no matches. You agree one observable criterion: a search with no matches
   displays that message. *You decide* that the criterion says what you meant.
2. **The plan.** In `/plan` a planner turns the request into a change with one task,
   "Show a message for an empty search", and a check for the criterion. *You decide*
   whether to approve the plan; nothing runs before you do. The planner materializes
   the task into a Bead under the change epic.
3. **The task has an owner.** A Lead Agent claims the one Bead and works in its
   own worktree and branch. You watch it with `./scripts/nogg session list` and
   `session log <name> --follow`, and send guidance with `session send`.
4. **The check.** The Lead runs the check for the criterion and records the commits
   and the result on the Bead. You see the check outcome in the Bead's evidence note
   (`bd show <id>`) and the commits behind it.
5. **A failure, and your choice.** Suppose the check fails: the test still sees an
   empty page. The Bead stays open, or its note names the failing check, or the
   pull request shows red checks. *You decide* not to accept, and to tell the
   running Lead what is wrong with `./scripts/nogg session send <name> "<detail>"`.
   The full recovery is in [A check fails](first-change.md#a-check-fails).
6. **The review decision.** When the check passes you review the commits and the
   checks. *You decide* to accept or reject the result. Accepting a result does
   not sign the change's acceptance report, and agents never merge their own
   pull requests.

## Next

[Install Nogging](installation.md), then follow [Your first change](first-change.md).
