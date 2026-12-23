# Design: t3-chat-orchestration

## Context

Part of epic SPEC-9nrk5 (Nogging 4.0 on T3 Code), brief on SPEC-9nrk5.1. The Product Owner works
mostly through one orchestrator chat in T3. That chat opens Planner and Lead chats, the Product
Owner can step into each of them, and T3 alone manages the chats. The roles and hand-offs are the
ones of today: the orchestrator plans and integrates nothing itself, a planner owns `openspec/`
under the planning lock, a Lead works one claimed Bead, review comes before merge, and the
Product Owner signs acceptance.

T3 0.1.17 is the version read (proposal *Why*). What was read in the binary's tool schemas is not
yet proven live; each such point is a check in TASK-TCO-004, and a failed check there is a
discovery on that Bead, never a silent workaround.

## Goals and non-goals

Goals: the orchestrator chat opens a planner chat and a Lead chat with Nogging's hand-off texts,
gets each result back without polling, and records it on the Bead; the Product Owner can write
into a running child; the write boundary, the command floor and the credential denies hold in
every Claude chat; one live proof; the gate before stages 3 and 4.

Non-goals: a Nogging session manager, watcher, timer or wake for T3 chats (T3 owns start, list,
stop, resume and history; feature freeze); removing any old code (stages 3 and 4); a T3 plugin or
MCP server; the specialist agents (TASK-LIS-005).

## Decisions

### Decision 1: The orchestrator opens both roles with `delegate_task`

Considered: `t3 thread start` from the orchestrator's shell, and the MCP tool `delegate_task`.

`delegate_task` is chosen for the planner and the Lead, because:

- its completion wakes the parent thread (Decision 2); `t3 thread start` has no return signal, and
  `--wait` would block the orchestrator's turn and exits 2 on a question;
- `isolation: "worktree"` gives each child its own checkout from the parent's commit, which the
  rerun already proved with `worktree adopt`;
- the child is an ordinary T3 thread the Product Owner can open and write into (Decision 3).

How a child is opened:

| Field | Planner child | Lead child |
| --- | --- | --- |
| `task` | the text of `nogg plan delegate <brief-bead> <planning-id> <description>` (Decision 6), unchanged | the text of `nogg bead delegate <id>`, unchanged |
| `title` | `Planner <planning-id>` | `Lead <bead-id>` |
| `role` | `design` | `implementation` |
| `isolation` | `worktree` | `worktree` |
| `mode` | `async` | `async` |
| `target` | Decision 4 | Decision 4 |

The orchestrator chat runs in the main checkout. Before it delegates, `develop` is checked out
there and current (`git fetch` and a fast-forward), because the child's worktree starts from the
parent's commit. The child adopts its worktree first (`worktree adopt --plan <planning-id>
<description>` or `--bead <id>`), which renames T3's branch to the convention; it runs
`./scripts/nogg t3 setup` by hand when T3 skipped the setup script. The planner brief stays a Bead
(as SPEC-9nrk5.1 is): `plan delegate` reads its description and notes, so the brief has one home.
A Lead child claims its Bead itself, as today.

### Decision 2: The result comes back by T3's completion wake

The orchestrator delegates in `async` mode and ends its turn. When the child ends, T3 wakes the
orchestrator chat. The orchestrator then reads the result once with `task_status` (or
`t3_thread_read`), writes it to a file in its scratch space, and records it:
`./scripts/nogg bead return <id> --file <path>` for a Lead, `./scripts/nogg plan return
<brief-bead> --file <path>` for a planner, both from the main checkout. A refusal names the wrong
part; the orchestrator sends that reason to the child once with `t3_thread_send`, which starts a
new turn in the same thread and worktree.

When the child does not finish cleanly:

- **It asks a question.** The child asks in its own chat. The orchestrator answers with
  `t3_thread_send` only when the answer follows from the Product Owner's instructions; otherwise it
  tells the Product Owner in the orchestrator chat which child asks what, and the Product Owner
  answers there or in the child (Decision 3). Whether an `async` child's question wakes the parent
  is a check in TASK-TCO-004.
- **It fails or is interrupted** (`failed`, `interrupted`). The orchestrator reads its last
  messages, records a `progress:` line on the Bead (`nogg bead progress`) and tells the Product
  Owner. It resumes the same child with one `t3_thread_send`, so committed work in that worktree is
  kept; a second failure goes to the Product Owner. A stronger model for the retry is set with
  `t3 thread configure` (Decision 4), the rule of today that a retry goes one tier up.
- **It never returns.** Nogging adds no watcher or timer (feature freeze, and T3 says do not poll).
  On the Product Owner's question "status", the orchestrator reads `task_status` once per open
  child. It cancels a child with `task_cancel` only on the Product Owner's word, then records a
  `progress:` line; the worktree and commits stay for `nogg recover`.

### Decision 3: The Product Owner enters a running child

The Product Owner opens the child's chat in T3 and writes. T3 delivers the message as the child's
next turn without interrupting it, or as the answer to a pending question.

- **The child** treats the message as the Product Owner's instruction for its task. It records
  one line on its Bead, `progress: owner: <what was asked>`, and names the instruction under
  `Open points:` in its return, so the orchestrator learns it. The hard rules still hold: an owner
  message does not make a Lead write `openspec/`, nor a planner implement code.
- **The orchestrator** does not steer a child the Product Owner is talking to. It sends to a child
  only to answer a question (Decision 2), to pass on a refused return, or to relay an instruction
  the Product Owner gave in the orchestrator chat. On a conflict, the Product Owner's newest
  instruction wins and the orchestrator asks rather than guesses.

One line in each hand-off carries the child's rule (Decision 6). In the live proof, writing into a
running child is a marked owner step, done by the Product Owner in T3.

### Decision 4: Model, effort, permissions and guards in every chat

**Model and effort without Nogging's routing.** Every task keeps its tier tag (`[routine]`,
`[standard]`, `[complex]`); planning is `complex`. The orchestrator role (Decision 6) holds one
small table from tier to the `delegate_task` `target` (provider instance, model, `effort`
option), and the orchestrator copies the tier and the target into the Bead note. No `nogg route`,
`nogg models` or `routing=` line is used; those go in stage 4. The Product Owner changes a running
chat's model in T3 or with `t3 thread configure`. The table's values are owner question 2.

**Permissions.** The Product Owner opens the orchestrator chat in Full access with the default
interaction mode, so T3 runs the worktree setup script for its children. A child inherits that
mode (`runtimeMode` omitted); T3 refuses a mode above the parent's. A narrower child pauses for
approvals, which only a person can give.

**Guards in every chat.** TASK-TCO-001 puts the command floor and the credential read denies into
the tracked `.claude/settings.json` (and the installer merges them into a consumer's file), so
every Claude chat in T3 has:

| Guard | How it holds in a T3 chat |
| --- | --- |
| `openspec/` write | the `PreToolUse` hook (proven in the rerun), plus the pre-commit hook and `scripts/check-openspec-writes` in CI for shell writes |
| Command floor | tracked `Bash(...)` deny rules, the same list `scripts/floor-parity.test.sh` checks |
| Credentials | tracked `Read`/`Edit`/`Write` denies for `~/.t3/userdata/**`, the Nogging bytecode key and `.nogging/state/console/**`; the rule "never print a credential" stays in `AGENTS.md` |
| Branch and commit rules | the commit-msg, pre-commit and pre-push hooks, CI and branch protection, unchanged |

Limits, stated as they are: a deny rule is a prefix match on a Bash command and on a tool's path,
so a script the agent writes, or `cat` of a secret through Bash, is not seen; there is no OS fence
in a T3 chat (no `openspec/` mount fence, no network or filesystem sandbox); a thread id is an
environment claim. A Codex chat in T3 reads `.codex/rules/nogging.rules` only if T3's Codex
adapter loads the project's rules, which is a check in TASK-TCO-004; until it passes, planner and
Lead chats use the Claude provider (owner question 3).

**What no longer holds for the orchestrator chat**, compared with today's
`nogg-orchestrator-<slug>` session:

- no singleton lock: T3 does not stop a second orchestrator chat, so the role says one, and the
  Product Owner keeps to it;
- no systemd keep-alive and no `claude --continue` resume by Nogging: T3 keeps the chat and its
  history;
- no Remote Control registration: T3's own remote access (`t3 up`, `t3 pair`) replaces it;
- no `FULL-ACCESS` profile: the orchestrator chat has T3's Full access plus the tracked denies, so
  the floor now holds for it too, where today it is lifted;
- no session records, `session list`, usage attribution, dispatch digest, wake or keep-warm;
- no `/orchestrate takeover`: the orchestrator chat sits in the main checkout, where `plan-begin`
  refuses a thread owner, so a planning task is always a planner child, and a code task always a
  Lead child or the Product Owner in a chat of their own;
- the orchestrate-only rule (no `openspec/`, no code) rests on the role text and on the guards in
  the table, not on a profile.

### Decision 5: One planner, one writer per worktree, review, acceptance

- **Planning lock.** At most one planner child at a time. Before it opens one, the orchestrator
  runs `./scripts/nogg recover` and opens none while a planning lock is held. If two start anyway,
  `plan-begin` lets only the first thread own the lock, and the second reports the owner and stops.
  The Product Owner writing into the planner chat writes in the same thread, so the owner is
  unchanged.
- **One writer per worktree.** Each writing child has `isolation: "worktree"`; `shared` is never
  used for a writer. The orchestrator never edits a child's worktree. A resumed or redirected child
  is the same thread in the same worktree.
- **Review before merge**, as today: a Lead pushes its branch and opens a pull request where its
  credentials allow, otherwise it names the committed branch; it never merges. The orchestrator
  integrates into `develop` only after an independent review without a blocking finding and green
  CI. The reviewer is a separate child with `role: "review"`, or the pull-request review; who
  merges is owner question 5.
- **Acceptance.** The orchestrator may run mechanical acceptance steps through children, but it
  never fills the `Signed-off-by:` line.

### Decision 6: Short role texts, one home per rule

| Text | Home | Size |
| --- | --- | --- |
| Orchestrator in T3 | `templates/t3/roles/orchestrator.md`, installed to `.nogging/templates/t3/roles/orchestrator.md` | at most 60 lines, a row in `scripts/instruction-budget.test.sh` |
| Planner child | the output of `nogg plan delegate` | the size cap of `nogg bead context`, as for a Lead |
| Lead child | the output of `nogg bead delegate`, plus one owner-entry line | unchanged cap |

Each text states only its role's scope, its hand-off, its return and its stop condition, and
points to `AGENTS.md`, the planning skill and `docs/using-with-t3.md` for the rest. No hard rule is
copied. The orchestrator role holds: one orchestrator chat; orchestrate only; open children by
Decision 1; the tier table of Decision 4; wait for the wake, never poll; record returns by
Decision 2; questions to the Product Owner in chat text; Decision 3; Decision 5; never sign.

The Product Owner opens the orchestrator chat in T3 in the project folder, titled
`Orchestrator`, with a first message that names the role file (owner question 1). Nogging adds no
command that starts it.

`nogg plan delegate <brief-bead> <planning-id> <description>` prints, as prose under fixed
headings: the brief Bead's description and notes (within the cap), the planning id and description
for `worktree adopt --plan`, the rules (adopt first, `nogg t3 setup` by hand when needed,
`plan-begin` yourself, the planning sequence of the planning skill, owner questions as numbered
questions in the design, no push, `plan-end` before `worktree cleanup`), the owner-entry line and
the return format:

- `Change:` the change name;
- `Commits:` the planning commit SHAs only, nothing else on this line;
- `Beads:` the materialized Bead IDs only;
- `Open questions:` the numbered owner questions, or `none`.

`nogg plan return <brief-bead> --file <path>|-` refuses unless every heading is present, each
commit exists, carries the `Nogging-Writer: planning` trailer and is reachable from local
`develop`, each Bead exists and carries the change's `openspec:change:<change>` label, and the
text holds no JSON or key/value block. On success it appends the return as a `return:` note on the
brief Bead. It writes nothing on a refusal. It refuses a closed brief Bead.

### Decision 7: The live proof, and the gate before stages 3 and 4

TASK-TCO-004 runs on the delivery host, in the Product Owner's T3 (the one the Product Owner can
open), in a scratch consumer project registered there for the run and removed afterwards. Starting
T3 threads needs the Product Owner's permission on that Bead, as SPEC-loutv had. Steps: the
Product Owner opens the orchestrator chat; it opens a planner child, which plans a one-task change
and returns, and `plan return` accepts it; it opens a Lead child for the materialized Bead; the
Product Owner writes into the running Lead chat (**owner step**); the Lead records the owner line,
finishes, and returns; `bead return` accepts it; the review step and cleanup run. The checks of
Decisions 2 and 4 are recorded: a question in an `async` child wakes the parent or not; the child
shell carries its own `T3CODE_THREAD_ID`; the tracked denies refuse a floor command and a secret
read in a child; a Codex child loads the project's rules or not. The report
`docs/acceptance/<date>-t3-chat-orchestration.md` records each step as pass, fail, skipped or
unknown, marks the owner step, and leaves `Signed-off-by:` empty.

**Gate.** No Bead of stage 3 (loops, wake, dispatch, orchestrator command) or stage 4 (sessions,
backends, routing, usage) of SPEC-9nrk5 starts before that report is committed with every step
`pass` or a recorded owner decision for each other result. Every Bead those stages materialize
depends on TASK-TCO-004's Bead; the same gate is a note on the epic.

### Decision 8: Order and overlap with `lean-instruction-set`

- TASK-TCO-001 starts at once.
- TASK-TCO-002 waits for TASK-LIS-004 (SPEC-ppq41), because its hand-off points to the planning
  skill that TASK-LIS-004 shortens.
- TASK-TCO-003 waits for TASK-TCO-002 (the role names `plan delegate`), TASK-LIS-003 (SPEC-khbgt:
  the prompt limits and the rule that no prompt repeats `AGENTS.md`) and TASK-LIS-004 (the skill it
  points to).
- TASK-TCO-004 waits for TASK-TCO-001, TASK-TCO-002 and TASK-TCO-003.

`docs/using-with-t3.md` is also edited by TASK-T3R-010 (Console text); whichever lands second
rebases with `nogg worktree rebase`.

## Open owner decisions

Planning does not wait for these; each has a recommendation the tasks follow until the Product
Owner says otherwise.

1. **How the orchestrator chat is opened.** Recommendation: by hand in T3, in the project folder,
   title `Orchestrator`, Full access, first message "Follow
   `.nogging/templates/t3/roles/orchestrator.md`"; the docs also give the
   `t3 thread start . --title Orchestrator -` form. No Nogging command.
2. **Models per tier.** Recommendation, from today's table moved to the current models:
   `routine` Claude Sonnet 5.6 with `effort=low`, `standard` Claude Sonnet 5.6 with `effort=high`,
   `complex` (and every planner) Claude Opus 5.6 with `effort=high`; the orchestrator chat itself
   Claude Opus 5.6 with `effort=high`.
3. **Codex chats.** Recommendation: planner and Lead chats use the Claude provider until
   TASK-TCO-004 shows that a Codex chat in T3 loads `.codex/rules/nogging.rules`.
4. **Floor in the old orchestrator session.** The tracked denies also reach today's
   `nogg-orchestrator-<slug>` Claude session, whose floor is lifted on purpose. Recommendation:
   accept it until stage 3 removes that session; `docs/security-model.md` says so.
5. **Who merges into `develop` after review.** Recommendation: as today, the orchestrator
   integrates a reviewed branch with green CI, and the Product Owner merges a pull request that
   needs their judgement.
6. **A periodic status of open children.** Recommendation: none; the Product Owner asks
   "status". If wanted later, the shipped `progress-report` schedule template can name open
   children, as a separate change.

## Risks

- An `async` child's question may not wake the parent: the Product Owner then sees it in T3; the
  check in TASK-TCO-004 records it.
- A child's worktree starts from a stale `develop` if the main checkout was not updated: Decision 1
  makes the update a step, and `nogg worktree rebase` repairs it.
- Deny rules are prefix matches, not a sandbox: Decision 4 says so, and the commit hooks, CI and
  review stay the backstop.
- Two orchestrator chats: nothing mechanical stops them; the role text and the planning lock keep
  the damage to duplicate messages.
