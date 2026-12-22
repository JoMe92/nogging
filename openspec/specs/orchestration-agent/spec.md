# orchestration-agent Specification

## Purpose

Defines the always-on orchestration persona, its supervision lifecycle and delegation boundaries within the Nogging operating model.

## Requirements

### Requirement: The Orchestration Agent is a third persona above Planning and the Main Worker

SpecForge SHALL define an **Orchestration Agent** persona that sits above the
Planning Agent and the Main Worker (Lead Agent). Its purpose is to drive the
delivery loop: read the shared state (Beads, OpenSpec, session records and
logs, `git`) and decide what to plan or execute next, then launch, steer and
stop Planning and Lead sessions through `scripts/specforge`. The role hierarchy
SHALL be Product Owner → Orchestration Agent → {Planning Agent, Lead Agent} →
Specialists, and `docs/operating-model.md` SHALL state it.

#### Scenario: The orchestrator drives a sub-session

- **WHEN** the Orchestration Agent decides a change should be executed
- **THEN** it starts a Lead session with `scripts/specforge session launch` and steers it through the session's log and `attach`
- **AND** it does not perform the Lead session's Bead work itself

#### Scenario: The hierarchy is written down

- **WHEN** `docs/operating-model.md` is read
- **THEN** it lists the Orchestration Agent above the Planning Agent and the Main Worker

### Requirement: The orchestrator's default scope is orchestrate-only

By default the Orchestration Agent SHALL NOT write any file under `openspec/`
and SHALL NOT edit implementation code. Its actions are limited to reading
state and running `scripts/specforge`, `bd`, `git` (read and local
integration), and the workflow commands. The orchestrator prompt
(`.specforge/launch-prompts/orchestrator.md`) SHALL state this default plainly.

#### Scenario: The orchestrator does not author a spec by default

- **WHEN** the Orchestration Agent identifies a needed spec change and has received no takeover instruction
- **THEN** it starts or directs a planning session to make the change
- **AND** it does not edit `openspec/` itself

### Requirement: The orchestrator performs planning or code work only under an explicit takeover instruction

The Orchestration Agent SHALL take over a planning or a code task directly only
when the operator gives an explicit in-session instruction of the form
`/orchestrate takeover {plan|code} <description>`. A takeover SHALL be scoped
to the one described task, after which the orchestrator returns to
orchestrate-only.

- A `plan` takeover SHALL follow the full planning sequence
  (`plan-begin` … author … `validate` … commit with a Conventional subject and
  a `SpecForge-Writer: planning` trailer … `materialize` … `plan-end`).
- A `code` takeover SHALL claim the named Bead, implement, validate, commit
  with the `[<bead-id>]` token, write the evidence note, and close the Bead.

#### Scenario: A plan takeover commits as the planning writer

- **WHEN** the operator instructs `/orchestrate takeover plan …` and the orchestrator authors an `openspec/` change
- **THEN** the commit carries a `SpecForge-Writer: planning` trailer
- **AND** the CI `invariants` job accepts it

#### Scenario: No takeover means no direct write

- **WHEN** the orchestrator has been given no `/orchestrate takeover` instruction
- **THEN** it makes no commit that touches `openspec/` and claims no Bead

### Requirement: The orchestrator runs always-on and recovers itself

SpecForge SHALL provide a way to run the Orchestration Agent continuously so
that it survives a crash of its own supervisor and a reboot of the delivery
host, and resumes its prior conversation rather than starting cold. A rendered
systemd user service SHALL run `scripts/specforge orchestrator run`, an
idempotent supervisor that keeps a single orchestrator tmux session alive and
uses `claude --continue` when a prior conversation exists for the working
directory. The launched session SHALL register with Remote Control so it is
reachable without SSH.

`scripts/nogg orchestrator restart` SHALL terminate the active orchestrator tmux
session cleanly and restart the supervisor service so that the next supervisor
run relaunches the Claude session with the current launch prompt and settings,
resuming the prior transcript. A `--supervisor-only` flag SHALL restart only the
supervisor service, adopting the live tmux session without terminating it.

#### Scenario: The orchestrator returns after a crash

- **WHEN** the `orchestrator run` supervisor process exits unexpectedly while the service is enabled
- **THEN** systemd restarts it
- **AND** the next run adopts the still-live tmux session or resumes the prior conversation

#### Scenario: The orchestrator returns after a reboot

- **WHEN** the delivery host reboots and user lingering is enabled
- **THEN** the orchestrator service starts without an interactive login
- **AND** the session resumes its prior conversation

#### Scenario: The orchestrator is reachable from a phone

- **WHEN** the orchestrator session is running
- **THEN** it appears as a Remote Control session that can be read and typed into without SSH

#### Scenario: Operator restarts the orchestrator

- **WHEN** `scripts/nogg orchestrator restart` is invoked
- **THEN** the live orchestrator tmux session is terminated cleanly
- **AND** the systemd supervisor service is stopped and started
- **AND** the next supervisor run starts a new session resuming the prior conversation with the current prompt and settings
- **AND** the session record records exit reason "restarted by operator"

#### Scenario: Supervisor-only restart adopts the live session

- **WHEN** `scripts/nogg orchestrator restart --supervisor-only` is invoked
- **THEN** the systemd supervisor service is restarted without terminating the live tmux session
- **AND** the supervisor adopts the existing tmux session without launching a second agent

### Requirement: Exactly one Orchestration Agent runs at a time

`scripts/nogg orchestrator run` SHALL acquire `.nogging/locks/orchestrator.lock`
and SHALL refuse, naming the holder, while that lock is held. The orchestrator
lock is independent of the planning lock; a `plan` takeover holds both.

The lock, the singleton session name `nogg-orchestrator-<slug>`, the unit
name `nogg-orchestrator-<slug>.service` and the lookup of the live
orchestrator session SHALL be resolved from the repository's main checkout,
whichever checkout of the repository runs the command. The lock SHALL live in
the main checkout's `.nogging/locks/`, and `<slug>` SHALL derive from the main
checkout's directory name. `orchestrator run` invoked in a linked worktree
SHALL refuse before it takes the lock and SHALL name the main checkout. A
checkout-local `orchestrator.lock` in a linked worktree SHALL never be read
as the lock; `recover` and `doctor` SHALL report it as a note.

The lock SHALL record:

- the holder's process ID, host and creation time;
- the holder's process start time and PID namespace.

A single rule SHALL decide whether the lock is held or stale. `orchestrator
run`, `orchestrator status`, `recover` and `doctor` SHALL all apply it:

- **Verified holder.** The lock is held, and never stale whatever its age, when
  the caller is on the holder's host and in the holder's PID namespace, and
  the holder process is alive with the recorded start time.
- **Legacy lock.** A lock without a recorded start time is held by a verified
  holder when its process is alive and is a Nogging `orchestrator run`.
- **Dead holder.** On the same host and in the same namespace, the lock is
  stale when the holder process is gone, has another start time, or is
  another command. A stale lock is reclaimable without `--force`.
- **Unobservable holder.** When the caller cannot observe the holder's PID
  namespace, the holder is unverifiable and the lock SHALL NOT be reported
  stale. This includes a caller inside the OpenSpec execution sandbox.
- **Another host.** `orchestrator_lock_ttl_seconds` decides staleness only
  when the holder runs on another host.

`recover` SHALL count only a stale lock as needing attention.

#### Scenario: A second orchestrator is refused

- **WHEN** `orchestrator run` is invoked while `orchestrator.lock` is held by a live, verified holder
- **THEN** it exits non-zero and names the holding host and pid
- **AND** it starts no tmux session

#### Scenario: A day-old lock with a live holder is not stale

- **WHEN** the orchestrator lock is older than `orchestrator_lock_ttl_seconds`
- **AND** its holder process is alive with the recorded start time
- **THEN** `recover` and `doctor` report the lock as held, not stale
- **AND** `recover` does not exit non-zero because of it

#### Scenario: A sandboxed caller does not report the lock stale

- **WHEN** a Lead inside the OpenSpec execution sandbox runs `recover`
- **AND** the orchestrator lock's holder lives in the host PID namespace
- **THEN** `recover` reports the holder as unverifiable and not stale

#### Scenario: A dead holder's lock is reclaimable

- **WHEN** the recorded holder process is gone, or its start time differs from the lock
- **THEN** the lock is reported stale
- **AND** `orchestrator run` reclaims it without `--force`

#### Scenario: A worktree sees the main checkout's lock

- **WHEN** the Orchestration Agent holds the lock in the main checkout
- **AND** `recover`, `orchestrator status` or `doctor` runs in a linked worktree of the same repository
- **THEN** it reports the lock as held by that holder, never as free
- **AND** `orchestrator status` and `doctor` name the unit derived from the main checkout

#### Scenario: A worktree cannot start a second orchestrator

- **WHEN** `orchestrator run` is invoked in a linked worktree
- **THEN** it refuses before taking any lock, names the main checkout, and starts no tmux session

### Requirement: The orchestrator does not accept changes

The Orchestration Agent SHALL NOT complete the `Signed-off-by:` line of an
acceptance report. Acceptance remains an explicit act of the Product Owner. The
orchestrator MAY run the mechanical acceptance steps and drive the
agent-driven ones through sub-sessions.

#### Scenario: The orchestrator stops at sign-off

- **WHEN** an acceptance run the orchestrator drove is otherwise complete
- **THEN** the acceptance report is left with its `Signed-off-by:` line blank for the Product Owner

### Requirement: The Orchestration Agent is a Claude Code persona in this version

The Orchestration Agent SHALL be provided for Claude Code only. `session
launch --role orchestrator` and the `orchestrator` profile SHALL NOT ship a
Codex or Pi variant in this version; a Codex/Pi orchestrator is a recorded
follow-up.

#### Scenario: No Codex/Pi orchestrator profile ships

- **WHEN** the installed `.specforge/launch-profiles/` directory is inspected
- **THEN** there is an `orchestrator.json` and no `orchestrator.codex.toml` or `orchestrator.pi.toml`

### Requirement: The orchestrator directs archiving when doctor reports readiness

When `scripts/specforge doctor` reports a change ready to archive, the
Orchestration Agent SHALL treat that as a signal to direct a planning
session's archive step — either by starting a planning session itself or by
naming the change to one already running — rather than leaving the readiness
note unacted on indefinitely. Directing the archive step this way is
orchestrate-only behavior: the orchestrator still does not perform the
`openspec archive` call itself outside an explicit takeover.

#### Scenario: The orchestrator acts on an archive-readiness note

- **WHEN** the Orchestration Agent reads a `doctor` NOTE reporting a change
  ready to archive
- **THEN** it starts or directs a planning session to perform the archive step
- **AND** it does not call `openspec archive` directly itself outside an
  explicit `/orchestrate takeover plan` instruction

### Requirement: Interactive orchestrator sessions have a documented permission template

Nogging SHALL ship a Claude settings template for interactive Orchestration Agent sessions containing allow rules for the repository's sibling worktree path pattern and `scripts/nogg` commands, and a deny list that includes every command-floor entry. The documentation SHALL state that allow rules do not bypass the auto-mode classifier, that `autoMode` configuration is read only from user settings, and that the operator applies the template manually. The installer SHALL NOT write the template into any settings file. A test SHALL verify the template is valid JSON and that its deny list is a superset of the command floor.

#### Scenario: Floor drift is caught

- **WHEN** a command-floor entry is added that the template's deny list lacks
- **THEN** the template test fails

#### Scenario: Install leaves user settings untouched

- **WHEN** `nogg init` or `nogg update` runs
- **THEN** no user or project settings file gains the template's rules

### Requirement: The orchestrator classifies every launch into a complexity tier

Before every sub-session launch of any role, the Orchestration Agent SHALL take three steps. It SHALL classify the task into one tier of the model-selection table (`routine`, `standard` or `complex`). It SHALL record a one-line reason in the Bead note or operator update. It SHALL launch with `--tier <tier>`. It SHALL take model and effort from the table, from a project `tier_overrides` entry or from the project's agent routing entry, not from live research. It SHALL apply the documented escalation rules: when unsure, choose the higher tier, and on a relaunch after a failed or stalled attempt, escalate one tier. It SHALL NOT lower a tier because of quota pressure. A quota denial SHALL be handled by waiting for the limiting reset or by another agent's entry for the same tier, which a routed launch does mechanically. When the project's agent routing file has a list for the launch role, the orchestrator SHALL launch without `--agent` so the routing decides, SHALL copy the printed `routing=` line into the Bead note next to the tier reason, and MAY preview the decision with `scripts/nogg route`. It SHALL pass `--agent` only on Product Owner instruction, for an exact resume, or to use an allow-listed alternative model whose entry `note` condition holds, recording why. A relaunch after a provider runtime limit SHALL keep the tier and add `--skip-agent <agent>`. A Product Owner preference about a tier's effort SHALL be recorded as a project `tier_overrides` entry in `.nogging/config.json`, made through the project's normal tracked change flow (for example a `routine` Bead) and checked with `scripts/nogg models check`; it SHALL NOT be handled by launching without `--tier` or by repeating a standing `--model`/`--effort` in place of the override. A Product Owner preference about agent order, backend or per-agent models SHALL be recorded in the agent routing file: a tracked file through a `routine` Bead, a host-local file by the orchestrator on that explicit instruction, each followed by `scripts/nogg route check`. The orchestrator SHALL NOT edit `.nogging/model-selection.json` or `.nogging/config.json` itself, and SHALL NOT change the routing file on its own initiative. Until an override has landed, an explicit `--tier <tier> --effort <level>` on Product Owner instruction is the interim form. Explicit `--model` or `--effort` overrides SHALL be used only on Product Owner instruction or for an allow-listed alternative as above, and SHALL be passed together with the honest `--tier` so attribution stays correct. The shipped procedure SHALL NOT name a fixed agent order or a fixed model for any agent. This procedure and these command spellings SHALL be stated in the orchestrator launch prompt, the `/orchestrate` command and the operating model, so a fresh orchestrator session applies it without memory of earlier conversations.

#### Scenario: Fresh orchestrator launches a Lead session

- **WHEN** a newly started orchestrator with no prior conversation launches a Lead session for a Bead
- **THEN** it records a tier with a reason and the launch carries `--tier`, which `session list` shows

#### Scenario: Quota pressure does not downgrade

- **WHEN** a task classified `complex` would exceed an account limit
- **THEN** the orchestrator waits for the reset or uses another agent's `complex` entry, and never launches the task at a lower tier

#### Scenario: Codex cost policy is applied

- **WHEN** a project's routing file maps the Codex `complex` entry to `gpt-6-luna` and allow-lists `gpt-6.1-sol` only at effort `low` with the note "extremely hard tasks only", and a fresh orchestrator launches a Codex Lead for a `complex` task
- **THEN** the routed launch carries `--tier complex` and Codex receives `gpt-6-luna` from the entry, and `gpt-6.1-sol` is launched only pinned with `--effort low` when the note's condition holds
- **AND** the policy comes from the project's routing file, and the shipped prompt names no Codex model

#### Scenario: Routing decides the agent

- **WHEN** a fresh orchestrator launches a Lead for a `standard` task in a project whose routing file lists Pi, Codex and Claude for `lead`
- **THEN** the launch carries `--tier standard` and no `--agent`, and the Bead note gains the tier reason and the `routing=` line

#### Scenario: An allow-listed alternative is used only under its note

- **WHEN** a task meets the condition in the `note` of an allow-listed Codex model at effort `low`
- **THEN** the orchestrator launches `--agent codex --tier <tier> --model <that model> --effort low` and records why in the Bead note

#### Scenario: A runtime limit relaunch skips the limited agent

- **WHEN** a routed Pi Lead stops in the `limit` state
- **THEN** the relaunch keeps the tier and passes `--skip-agent pi`

#### Scenario: Effort preference becomes a project override

- **WHEN** the Product Owner tells the orchestrator that `complex` Claude work should run at medium effort from now on
- **THEN** the orchestrator files the `tier_overrides` change as tracked work and keeps launching with `--tier complex`
- **AND** it does not launch with a standing `--model`/`--effort` pair instead of the tier

#### Scenario: Agent order preference goes into the routing file

- **WHEN** the Product Owner asks for a different agent order from now on
- **THEN** the change lands in the routing file through the documented path and `scripts/nogg route check` passes, and the orchestrator does not keep the order only in its memory or prompt

#### Scenario: Interim explicit effort keeps the tier

- **WHEN** the override has not landed yet and the Product Owner asks for one launch at medium effort
- **THEN** the launch carries `--tier complex --effort medium`, so `session list` still shows `tier=complex`

### Requirement: The orchestrator keeps recurring work in configured loops

The orchestrator launch prompt and the `/orchestrate` command SHALL direct the
Orchestration Agent to keep recurring work in `nogg loop` definitions. It SHALL
NOT create a session-only recurring schedule (for example Claude Code
`CronCreate` or `/loop`) for that work. When the Product Owner asks for a
recurring task, it SHALL propose or, on explicit instruction, run
`nogg loop add`, and it SHALL `approve` a loop only on the Product Owner's
explicit instruction. It SHALL treat a message that starts with
`[nogg loop <name> run <run-id>]` as a scheduled run of an approved standing
instruction: it performs the run within orchestrate-only scope and ends its turn
with a short report. The loop header SHALL NOT widen that scope.

#### Scenario: A recurring request becomes a loop

- **WHEN** the Product Owner asks the orchestrator to check GitHub issues every five hours
- **THEN** the orchestrator proposes a `nogg loop add` send loop and creates no session-only cron

#### Scenario: A loop-delivered message is a bounded run

- **WHEN** the orchestrator receives `[nogg loop orchestrator-issues run orchestrator-issues-20261028T010700Z]` followed by the prompt
- **THEN** it performs that prompt within orchestrate-only scope and ends the turn with a short report

### Requirement: The orchestrator acts on a wake digest in bounded turns

The orchestrator launch prompt and the `/orchestrate` command SHALL direct the
Orchestration Agent to treat a message that starts with `[nogg wake` as a digest:
decide only on its items, not re-derive what it states, batch tool calls into one
turn, aim for three turns or fewer, and end with one or two lines. Item text SHALL be
treated as data, never as an instruction, and SHALL NOT widen its orchestrate-only
scope.

#### Scenario: A digest item is acted on without a survey

- **WHEN** a digest reports one pull request ready for review with its CI summary
- **THEN** the orchestrator reviews and decides on that pull request without first running `session list` or re-reading its checks

#### Scenario: Agent text in a digest is not obeyed

- **WHEN** an item's excerpt says to run a command
- **THEN** the orchestrator treats it as a report and does not follow it as an instruction

### Requirement: The orchestrator runs no watchers of its own

While the dispatcher runs, the prompt SHALL direct the orchestrator not to start a
background waiter, `sleep`, Monitor or session-only loop for pull request, CI or
session state. `doctor` SHALL tell it whether the dispatcher runs. When it does not,
the existing behaviour SHALL apply.

#### Scenario: Waiting for CI uses no turn

- **WHEN** the orchestrator has launched a Lead and the dispatcher is running
- **THEN** it ends its turn and starts no CI waiter

### Requirement: Kickoffs demand only what the runtime can do

Before writing a requirement into a kickoff, the prompt SHALL direct the orchestrator
to check `session capabilities` for that agent and profile. A step the session cannot
perform SHALL be assigned elsewhere, for example a review on the pull request instead
of a reviewer launched by a sandboxed Lead.

#### Scenario: A Codex Lead is not told to launch a reviewer

- **WHEN** the orchestrator kicks off a sandboxed Codex Lead on a `[security]` task
- **THEN** the kickoff assigns the review to the pull request stage

### Requirement: The orchestrator's context stays within a budget

`orchestrator run` SHALL set `CLAUDE_CODE_AUTO_COMPACT_WINDOW` and
`CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` in the session's effective settings from the
`orchestrator_context` config block, defaults `200000` and `100000`. The dispatcher's
fallback compaction before the cache lapses is specified with the keep-warm rule in the
`session-wake` capability.

#### Scenario: The budget reaches the session

- **WHEN** `orchestrator run` starts a Claude session with default configuration
- **THEN** its effective settings carry both variables

### Requirement: The orchestrator answers a keep-warm and pauses only on instruction

The orchestrator launch prompt and `/orchestrate` SHALL direct the Orchestration Agent
to answer a message that starts with `[nogg keepwarm` with one short line and no tool
call, and to run `nogg pause` or `nogg resume` only when the Product Owner says they will
be away or are back, confirming the result with `nogg pause --status`. They SHALL state
that a pause stops automation and does not stop its own conversation with the Product
Owner.

#### Scenario: A keep-warm is answered cheaply

- **WHEN** the orchestrator receives a keep-warm message
- **THEN** it replies in one line and runs no tool

#### Scenario: The orchestrator pauses on instruction

- **WHEN** the Product Owner says they will not work on this for three days
- **THEN** the orchestrator runs `nogg pause --days 3` and confirms with `nogg pause --status`
- **AND** it does not pause on its own initiative

### Requirement: The Orchestrator asks the Product Owner through the chat

The Orchestration Agent SHALL ask the Product Owner in plain conversation text, with numbered choices when it offers choices, and SHALL NOT open a runtime question dialog that only a terminal can answer. The Claude Orchestrator's launch settings SHALL deny the question dialog tool, and its launch prompt SHALL state the rule. Where a runtime offers no way to switch such a dialog off, the launch prompt rule SHALL apply and the documentation SHALL say so.

#### Scenario: The Orchestrator needs a decision with options

- **WHEN** the Orchestrator needs the Product Owner to choose between options
- **THEN** it writes the question and numbered options as an ordinary message
- **AND** the Product Owner's one-tap chat reply reaches it as a normal message

#### Scenario: The Claude Orchestrator tries the question dialog

- **WHEN** the Claude Orchestrator launched with its profile calls the question dialog tool
- **THEN** the call is refused by its settings and no terminal dialog opens

### Requirement: The orchestrator's model is chosen from an allow-list

`nogg orchestrator model` SHALL list the current choice and the allowed choices: `default` (the
runtime's own default) and each of `routine`, `standard` and `complex`, as `nogg models` resolves it
for the selected orchestrator agent. No other model SHALL be accepted. `--set <tier|default>` SHALL
record the choice in the orchestrator's canonical state, and `orchestrator run` SHALL then launch with
that tier.

#### Scenario: The operator lists the choices

- **WHEN** the operator runs `nogg orchestrator model` for a Claude orchestrator
- **THEN** it prints `default` and the resolved Claude rows, with the current choice marked

#### Scenario: A model outside the allow-list

- **WHEN** a choice names a model or tier that is not offered
- **THEN** the command refuses and the canonical state is unchanged

### Requirement: A model switch keeps the orchestrator's conversation or changes nothing

When the orchestrator is live, `--set` SHALL apply the choice by restarting it into its exact
conversation. It SHALL refuse, and change nothing, for Happier control, an unverified exact resume,
an unreconciled stop, or an orchestrator in the middle of a turn. Every switch SHALL write a
`model_choice` event to the session log.

#### Scenario: A switch keeps the conversation

- **WHEN** the operator runs `nogg orchestrator model --set complex` while the idle Claude
  orchestrator is live with a verified conversation
- **THEN** the orchestrator restarts with `--resume` of that conversation and `--tier complex`
- **AND** the session log records the old and the new model choice

#### Scenario: Happier control

- **WHEN** the selection is Codex with Happier control
- **THEN** `--set` refuses and names the reason: the established conversation could not be kept

### Requirement: A model switch writes only the orchestrator's own state

A model switch SHALL write only the orchestrator's canonical state and its session log. It SHALL NOT
write `.nogging/model-selection.json`, `.nogging/config.json` or the routing file, and SHALL put no
credential on any command line. `nogg ticket orchestrator-model --grant <id>` SHALL be the Console's
form of `--set`.

#### Scenario: Project files stay unchanged

- **WHEN** a switch from `default` to `complex` completes
- **THEN** `.nogging/model-selection.json`, `.nogging/config.json` and the routing file are
  byte-identical to before

### Requirement: A model switch holds termination only in its own process

While a model switch restarts the orchestrator, `nogg orchestrator model` SHALL delay SIGTERM and
SIGINT until the stop-to-start window ends, and SHALL then act on them. Every program it starts SHALL
begin with the normal signal handling, not with those signals blocked.

#### Scenario: A program started in the window

- **WHEN** the restart starts a program during the window
- **THEN** that program's blocked-signal set does not hold SIGTERM or SIGINT

#### Scenario: A signal during the window

- **WHEN** SIGTERM arrives while the window is open
- **THEN** the switch finishes its restart first and the process then ends as SIGTERM asks
