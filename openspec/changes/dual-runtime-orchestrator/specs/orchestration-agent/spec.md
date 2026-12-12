## REMOVED Requirements

### Requirement: The Orchestration Agent is a Claude Code persona in this version

**Reason**: Claude Code and Codex are both supported orchestrator runtimes.
**Migration**: Existing verified Claude sessions retain Claude/native selection and their own exact conversation. Codex is selected explicitly using the common lifecycle commands; other runtimes remain unsupported.

## MODIFIED Requirements

### Requirement: The orchestrator runs always-on and recovers itself

Nogging SHALL provide an opt-in systemd user service running `scripts/nogg orchestrator run` that supervises one owned tmux orchestrator session using the persisted Claude Code or Codex selection. With user lingering enabled it SHALL recover after supervisor failure or host reboot. Recovery SHALL adopt only a live session verified to belong to this orchestrator, selected runtime/control and main checkout, or resume that selection's exact recorded conversation. It SHALL NOT choose the newest conversation for a working directory. A selection without a verified exact resume SHALL refuse recovery of an established conversation as the requirement on recovery without a verified Happier resume states. A first launch SHALL receive the current orchestrator persona; an invalid established conversation SHALL fail with recovery guidance rather than select an unrelated conversation or silently start fresh.

`orchestrator restart` SHALL terminate the owned runtime session and restart the service with the current prompt/settings and its own conversation checkpoint. `restart --supervisor-only` SHALL adopt the same verified live runtime without launching another agent. Restart from within the session it would terminate SHALL be refused. Native Claude SHALL retain Remote Control registration. Codex with Happier control SHALL expose its actual managed session through Happier; explicit native Codex SHALL report mobile access as not configured.

#### Scenario: The orchestrator returns after a crash

- **WHEN** an enabled orchestrator supervisor exits unexpectedly
- **THEN** systemd restarts it with the persisted runtime/control
- **AND** it adopts the verified owned live session, or resumes that selection's own exact conversation where the selection has a verified exact resume

#### Scenario: The orchestrator returns after a reboot

- **WHEN** the delivery host reboots with the orchestrator service enabled and user lingering on
- **THEN** the service starts without an interactive login using its saved runtime/control and, where the selection has a verified exact resume, its saved conversation

#### Scenario: The orchestrator is reachable from a phone

- **WHEN** native Claude or Happier-controlled Codex reports remote readiness
- **THEN** the operator can read and send a benign instruction to the actual managed orchestrator through its selected remote interface
- **AND** status identifies that session without claiming an unrelated Happier session

#### Scenario: Operator restarts the orchestrator

- **WHEN** `scripts/nogg orchestrator restart` is invoked from outside the orchestrator
- **THEN** the owned runtime is terminated cleanly, its exit reason is recorded as restarted by operator, and the supervisor relaunches the selected runtime with its current settings and exact conversation, or refuses before spawning when the selection has no verified exact resume

#### Scenario: Supervisor-only restart adopts the live session

- **WHEN** `scripts/nogg orchestrator restart --supervisor-only` is invoked
- **THEN** the verified owned runtime remains live, the supervisor adopts it and no second agent starts

#### Scenario: An ambiguous live session is not adopted

- **WHEN** the singleton tmux name exists without sufficient matching ownership/runtime evidence
- **THEN** startup reports unknown ownership and refuses without adopting or terminating it

#### Scenario: An established conversation is missing

- **WHEN** a recorded orchestrator conversation cannot be verified or resumed
- **THEN** startup fails with a concrete recovery instruction while preserving the checkpoint and unrelated conversations

## ADDED Requirements

### Requirement: Operators can select and start either orchestrator runtime

`scripts/nogg orchestrator start` SHALL accept `--agent claude|codex` and `--control native|happier`, persist the resolved selection in canonical versioned repository state and enable and start the repository's user service. The supported combinations SHALL be Claude/native, Codex/native and Codex/happier. A repeated matching healthy start SHALL be idempotent. Runtime selection SHALL NOT change orchestrate-only scope, takeover rules, task ownership or human acceptance boundaries.

#### Scenario: Operator explicitly starts Codex in Happier

- **WHEN** prerequisites are available and `orchestrator start --agent codex --control happier` is run
- **THEN** the managed Codex orchestrator starts and its selection survives service restart

#### Scenario: Native Codex does not require Happier

- **WHEN** an operator explicitly selects Codex/native on a host without Happier
- **THEN** native startup can succeed and status honestly reports mobile access as not configured

### Requirement: The orchestrator selection resolves its defaults explicitly

An explicit selection SHALL override the saved selection; with neither, the selection SHALL be Claude/native. Selecting Codex without a control or a prior Codex selection SHALL default to Happier, and selecting another agent SHALL resolve that agent's control default rather than inherit an incompatible control. A `run` with no selection state SHALL keep Claude/native. Lifecycle commands from a linked checkout SHALL target the canonical repository, and `run` there SHALL remain refused.

#### Scenario: Legacy installation starts Claude

- **WHEN** an operator runs `orchestrator start` without prior selection state
- **THEN** the canonical Claude/native service is enabled and started with the existing persona

#### Scenario: A changed agent resolves its own control

- **WHEN** an operator whose saved selection is Codex/happier runs `orchestrator start --agent claude` without a control
- **THEN** the resolved selection is Claude/native, not Claude/happier

### Requirement: Orchestrator start refuses unmet prerequisites before any change

Runtime, authority, trust and control prerequisites SHALL be checked before any agent launch. Missing dependencies or authentication, an unsupported combination, malformed or unknown-version state and a service failure SHALL fail nonzero with a remedy. Changing runtime or control while an orchestrator may still be live SHALL be refused before the selection changes. No command SHALL silently log in, accept trust, enable lingering, alter global permissions or substitute a runtime or control mode.

#### Scenario: A live Claude orchestrator cannot be replaced implicitly

- **WHEN** an operator requests Codex while a Claude orchestrator is live or has unknown liveness
- **THEN** the request is refused with stop/reconcile guidance and no selection, checkpoint or process is replaced

#### Scenario: Unsupported remote control refuses before mutation

- **WHEN** an operator requests Claude/happier or Codex/happier without its required compatible installation/authentication
- **THEN** startup fails before creating an agent or modifying the saved selection and names the missing prerequisite

### Requirement: Stop and switching preserve singleton ownership and provider history

`orchestrator stop` SHALL stop and disable the canonical supervisor and terminate its owned runtime and control adapter within a bounded graceful timeout, without deleting conversations. It SHALL be idempotent, SHALL preserve each selection's exact checkpoint and SHALL NOT affect unrelated tmux panes or Happier sessions. The canonical orchestrator lock and its cross-namespace liveness rules SHALL apply across all selections.

#### Scenario: Stop Codex from a linked checkout

- **WHEN** `orchestrator stop` is run from a linked worktree for a Happier-controlled Codex orchestrator
- **THEN** it disables the canonical service, terminates the owned Codex/adapter, verifies the owned remote session is inactive and preserves its checkpoint
- **AND** unrelated Happier sessions and the shared tmux server remain untouched

### Requirement: Orchestrator stop is complete only on agreeing evidence

Successful termination SHALL require owned PID and start-time process evidence together with scoped remote-stop evidence and an inactive remote state where applicable. A stale remote active flag alone SHALL NOT be reported as a surviving agent, and a local pane exit alone SHALL NOT be reported as a complete stop. A partial or unverifiable termination SHALL return nonzero, retain the ownership evidence and prevent a replacement start until reconciled.

#### Scenario: Stop cannot verify a detached remote process

- **WHEN** local termination succeeds but the owned Happier runtime remains active or its termination cannot be verified
- **THEN** stop reports partial/unknown failure, retains ownership evidence and a subsequent start refuses duplication

### Requirement: Switching runtimes is a verified stop followed by an explicit start

A switch SHALL consist of a verified stop followed by an explicit start. Switching back SHALL use that selection's previous exact checkpoint, never another provider's ID. A selection without a verified exact resume SHALL refuse a switch back to an established conversation as its recovery does.

#### Scenario: Switch back to Claude

- **WHEN** an operator verifiably stops Claude, starts and stops Codex, then starts Claude again
- **THEN** Claude resumes its own saved conversation while Codex's checkpoint remains available separately

### Requirement: Happier readiness and identity describe the owned Codex orchestrator

Codex/happier SHALL be a remote-control adapter inside the managed tmux session. Startup SHALL record the exact Happier session ID and its Codex conversation ID from attributable evidence. Status SHALL report process liveness, backend readiness and remote reachability apart, and SHALL show the actual session ID, plus a link only when the integration supplies one. The host-access policy with retained execpolicy, the persona, model and effort SHALL reach the backend through a verified interface.

#### Scenario: The operator opens the correct Happier session

- **WHEN** a managed Codex/happier orchestrator becomes ready
- **THEN** status identifies the exact remote session that operates its recorded Codex conversation
- **AND** a separate Happier session in the same repository remains distinct

#### Scenario: Requested authority is not propagated

- **WHEN** the adapter cannot verify the required effective backend policy
- **THEN** startup fails with evidence and does not claim verified host authority, floor status or readiness from a Happier permission label alone

### Requirement: Happier transport failures never start a second agent

A remote timeout SHALL report an unknown or degraded state without launching another agent or selecting another session. A transport failure SHALL NOT fall back to native control. An operator message SHALL have verified receipt or an explicit unverified outcome, without an automatic duplicate resend.

#### Scenario: Happier is temporarily unreachable

- **WHEN** remote inspection times out while the owned runtime may still exist
- **THEN** status reports unknown remote reachability and the supervisor starts no replacement agent

### Requirement: A Codex/happier launch starts from a sanitized environment

Before spawn, the adapter SHALL build the child environment from an explicit allowlist that removes inherited parent session and thread identifiers, pending first input and lifecycle or service context. Only the selected launch's validated input SHALL seed the new runtime.

#### Scenario: Inherited parent input cannot seed the orchestrator

- **WHEN** a Codex/Happier launch inherits parent session IDs, pending first input or service lifecycle variables
- **THEN** the validated child environment excludes that context and the new runtime receives only its own validated input

### Requirement: Runtime selection and migration remain observable and installable

The installed payload SHALL include the Codex profile, the shared persona, the Codex orchestration entry point, validated helpers and lifecycle documentation for both runtimes. Update SHALL preserve the saved selection, exact checkpoints, user-global settings and locally modified managed files, and SHALL NOT start a service. A verified legacy Claude record SHALL migrate as Claude/native with its own ID. Native Claude SHALL remain usable without Happier installed.

#### Scenario: Upgrade preserves a stopped Codex selection

- **WHEN** the package updates a repository with Codex selected and its service stopped
- **THEN** the selection/checkpoints are preserved, the compatible payload is installed and no agent is launched

#### Scenario: A legacy Claude record is verified

- **WHEN** a legacy record without an agent field has verified owned Claude identity
- **THEN** it is interpreted as Claude/native and its own exact conversation is retained

### Requirement: Orchestrator diagnostics report the actual selection and authority

`orchestrator status` SHALL provide human-readable and versioned JSON runtime and control, ownership, exact-trust preflight, runtime-specific authority, retained-floor status, readiness and whether exact resume is verified for the selection. Session listing, doctor and recovery SHALL expose consistent diagnostics and the actual authority. Wrapped Codex token accounting SHALL remain source-attributed or explicitly unknown.

#### Scenario: Missing usage evidence is honest

- **WHEN** a wrapped Codex session has no attributable usage source
- **THEN** diagnostics report unknown usage rather than zero or another session's totals

### Requirement: Unattended runtime startup requires explicit prior workspace trust

Start, cold run, full restart and cold service recovery SHALL verify that the canonical repository and the required runtime configuration and hook layers are explicitly trusted before invoking Codex or Happier. Missing or unobservable trust SHALL refuse before agent launch and before the saved selection changes, with a concrete operator preparation instruction. A trusted ancestor, an approved path description or a successful model reply SHALL NOT substitute for verified required trust.

#### Scenario: Unprepared repository is refused before Happier can auto-trust it

- **WHEN** the exact repository or required configuration-layer trust is missing or unknown
- **THEN** startup reports the operator preparation needed and creates no Codex/Happier runtime or selection change

### Requirement: Orchestrator startup never creates trust or changes global configuration

The operator SHALL establish trust explicitly outside unattended startup; the launcher SHALL NOT accept dialogs, trust automatically, write global configuration or rely on Happier to create the prerequisite. Compatibility and acceptance baselines SHALL be taken after operator setup, and later startup SHALL preserve them. An unexpected runtime change to global configuration SHALL fail the launch, stop only owned processes and keep recovery evidence without overwriting concurrent user edits.

#### Scenario: Explicitly prepared repository starts without policy mutation

- **WHEN** required trust was established explicitly by the operator before startup
- **THEN** a compatible runtime can initialize while global configuration and shared rules retain their post-setup baseline

#### Scenario: Wrapped startup unexpectedly changes global trust

- **WHEN** a runtime modifies global trust/configuration after the verified baseline
- **THEN** the launch fails, owned processes are stopped and the difference is preserved for scoped recovery
- **AND** concurrent user configuration is not blindly overwritten

### Requirement: Exact Happier resume keeps the selected settings inside the owned session

Resuming an established Codex/happier conversation after a crash, a restart, a reboot or a switch back SHALL reopen the recorded Happier session and Codex conversation by their IDs inside the owned tmux session, through a supported interface verified for the installed Happier version. The resumed runtime SHALL keep the selection's model, effort, approval, sandbox and network, read from the actual turn context, and SHALL leave exactly one owned agent.

#### Scenario: A verified resume returns to the same conversation

- **WHEN** a verified exact resume exists and the owned Codex/happier runtime is restarted
- **THEN** the same Happier session and Codex conversation resume inside the owned tmux session with one owned agent
- **AND** the actual turn context shows the selection's model and effort

### Requirement: A Happier resume with other settings is not accepted

A resume whose actual turn context differs from the selection SHALL be stopped and reported as failed, and SHALL NOT be reported ready. Stored metadata and labels SHALL NOT count as evidence of the effective settings.

#### Scenario: A resume that lowers the effort is not accepted

- **WHEN** a resumed runtime's actual turn context shows another effort or setting than the selection requests
- **THEN** the resumed runtime is stopped, the resume is reported as failed and the orchestrator is not reported ready

### Requirement: A Happier resume never leaves Nogging's session

Nogging SHALL NOT pass, extract or copy an attach secret, and SHALL NOT send a message to an inactive remote session to start it. A runtime that the Happier daemon starts outside the owned tmux session SHALL be reported as unknown ownership, SHALL NOT be adopted and SHALL block a new start until the operator reconciles it.

#### Scenario: A daemon-started runtime is not adopted

- **WHEN** the Happier daemon starts the orchestrator's remote session outside the owned tmux session
- **THEN** it is reported as unknown ownership and not adopted
- **AND** a new start refuses until the operator reconciles it

### Requirement: Recovery without a verified Happier resume refuses

Where no verified resume exists for the installed Happier version, restart, service recovery, the start after a reboot and a switch back with an established Codex/happier conversation SHALL refuse before spawning, keep the checkpoint and name the remedy. They SHALL NOT start a fresh conversation, fall back to native control or select another session. `orchestrator status` SHALL state that exact resume is not verified. A launch that never established a conversation MAY retry its cold start.

#### Scenario: Recovery without a verified Happier resume refuses

- **WHEN** the owned Codex/happier runtime exits after its conversation was established and no verified exact resume exists for the installed Happier version
- **THEN** restart and service recovery refuse with a recovery instruction before any spawn
- **AND** the checkpoint is kept, no message is sent to the inactive remote session and no native or fresh runtime starts
