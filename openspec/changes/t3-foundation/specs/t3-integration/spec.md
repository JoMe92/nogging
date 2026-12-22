## ADDED Requirements

### Requirement: A Bead is handed to a delegate_task child as one text

`nogg bead delegate <id>` SHALL print the task text for a T3 `delegate_task` child: the
Bead ID, the task slice and the spec excerpt from `nogg bead context`, the rules a child
Lead follows (claim this Bead, a worktree adopted with `--bead`, no `openspec/` writes,
commits with the Bead token, staged tests, the evidence note, `task-done`) and the return
format. It SHALL be prose under fixed headings within the brief's size cap.

#### Scenario: The hand-off carries the slice and the excerpt

- **WHEN** `nogg bead delegate SPEC-abc` runs for an open Bead mapped to a task
- **THEN** the output names `SPEC-abc`, contains that task's line and the referenced requirement text, and ends with the four return headings

### Requirement: The hand-off return format is unambiguous

The return format of the hand-off SHALL say that the `Commits:` line holds the commit
SHAs only, nothing else on that line, and that the parent records the return with
`nogg bead return`, run from the main checkout or the Bead's worktree.

#### Scenario: The hand-off forbids prose on the Commits line

- **WHEN** the hand-off is printed
- **THEN** its return format says the `Commits:` line lists the commit SHAs only, nothing else on that line, and names where `nogg bead return` runs

### Requirement: Only an open mapped Bead is delegated

`nogg bead delegate` SHALL refuse a Bead that is closed or carries no task mapping,
naming the reason, and SHALL write nothing in every case.

#### Scenario: A closed Bead is not delegated

- **WHEN** the Bead is closed
- **THEN** the command refuses and prints no hand-off

### Requirement: A child's return is checked before it is recorded

`nogg bead return <id> --file <path>` (or `-` for standard input) SHALL accept a return
with the headings `Commits:`, `Tests:`, `Open points:` and `PR:`. It SHALL refuse when a
heading is missing, when a listed commit does not exist or its subject lacks the Bead
token, or when the text holds JSON or a key/value block. On success it SHALL append the
return to the Bead as a prose note headed `return:`; on refusal it SHALL name the
failing part and write nothing.

#### Scenario: A complete return is recorded

- **WHEN** the return lists two existing commits whose subjects carry `[SPEC-abc]`, the passing `commit` stage, "none" open points and `PR: #12`
- **THEN** the Bead gains one note headed `return:` with that text

#### Scenario: A wrong commit is refused

- **WHEN** a listed SHA does not exist or its subject names another Bead
- **THEN** the command refuses naming that SHA and the Bead notes are unchanged

### Requirement: Schedule prompts ship as templates

The package SHALL ship four prompt templates for T3 `schedule_task` under
`templates/t3/schedules/`: ready work, a progress report, issue triage and a security
review, installed under `.nogging/templates/t3/schedules/`. Each SHALL tell the agent to
read before acting, report in at most three sentences, never merge, never write
`openspec/`, and start planning or Lead work only through the documented flow.

#### Scenario: The templates are installed

- **WHEN** `init` runs
- **THEN** the four templates exist under `.nogging/templates/t3/schedules/` and each states the never-merge and no-`openspec/` rules

### Requirement: The docs explain Nogging with T3

`docs/using-with-t3.md` SHALL describe installing Nogging for T3, the `t3.json` setup, adopting a T3 worktree, planning in a thread with its owner rules and their limits, a
Lead as a delegated child with hand-off and return, the schedule templates, and what
still needs a Nogging session in 3.x. The docs site navigation and `README.md` SHALL
link it.

#### Scenario: The page is reachable

- **WHEN** the docs site link check runs
- **THEN** `docs/using-with-t3.md` is in the navigation and linked from `README.md` with no broken relative link

### Requirement: The T3 guide states the import step and where return runs

`docs/using-with-t3.md` SHALL name the one-time "Import from t3.json" step in the T3
project settings, say that the flow works without it because the agent runs
`./scripts/nogg t3 setup` by hand, and say that `nogg bead return` runs from the main
checkout or the Bead's worktree, not from a planning worktree.

#### Scenario: The page states the import and where return runs

- **WHEN** a reader follows `docs/using-with-t3.md`
- **THEN** it names the one-time import, says the flow works without it by running `./scripts/nogg t3 setup` by hand, and says where `nogg bead return` runs

### Requirement: The flow is accepted live in T3

A live run in T3 in a scratch consumer repository SHALL be recorded in
`docs/acceptance/<date>-t3-foundation.md` with pass, fail, skipped or unknown per step
and an empty `Signed-off-by:` line for the Product Owner. It SHALL cover install,
the one-time "Import from t3.json" as a documented step, planning as a T3-thread owner,
a second thread refused, a shell write caught at commit and in CI, `plan-end`, a
delegated Lead, `task-done`, a checked return, and cleanup.

#### Scenario: The report waits for the Product Owner

- **WHEN** the live run is finished
- **THEN** the report lists every step with its result and its `Signed-off-by:` line is empty
