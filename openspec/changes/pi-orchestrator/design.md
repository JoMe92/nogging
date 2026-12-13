## Context

This change holds the Pi Orchestration Agent work deferred from `pi-primary-runtime`. The Product
Owner's 2026-12-13 decision is recorded below. The five original task IDs and Bead mappings are
preserved so existing work history remains continuous.

## Goals / Non-Goals

**Goals:** preserve the complete Pi orchestrator scope, trust boundary, identity checks, Console
phone channel, exact resume contract and live acceptance for when the Product Owner resumes it.

**Non-Goals:** changing the current Orchestration Agent runtime before the Product Owner lifts
the deferral; changing dispatch, loops, session wake or Antigravity; changing personal Pi settings
or signing the acceptance report.

## Decisions

### Decision 1: Product Owner deferral and sequencing

The Product Owner decision of 2026-12-13 keeps the Orchestration Agent on Claude Code until
the Nogging Console works well enough for the Product Owner to work fully remote through it.
These tasks remain deferred until the Product Owner lifts that condition. When resumed, they
follow the dual-runtime-orchestrator implementation and retain the authority, identity, Console
message and exact-resume requirements below.

### Decision 2: Pi as an Orchestration Agent after `dual-runtime-orchestrator`

The implementation reuses the canonical orchestrator selection, checkpoint, supervisor,
adoption, stop and restart from `dual-runtime-orchestrator`, and the Pi extension snapshot, exact
resume, acknowledged delivery and provider selection from `pi-harness-parity`.

- **What it reuses.** From `dual-runtime-orchestrator`: the canonical selection and checkpoint
  state, `orchestrator start`, the generalized supervisor, adoption, stop and restart, and the
  per-runtime authority labels. From `pi-harness-parity`: the extension snapshot (its Decision
  13), exact resume (TASK-PIH-003), acknowledged delivery (TASK-PIH-006) and the provider
  selection (TASK-PIH-011).
- **Sequencing.** TASK-PPR-004 depends on TASK-DRO-007, so the dual-runtime implementation is
  integrated and its suites are green before Pi touches the same code. The Pi live acceptance,
  TASK-PPR-008, also depends on TASK-DRO-008: the two live runs never share the host at once, and
  the Pi run reuses its trusted-fixture preparation. The Pi implementation does not wait for the
  Happier live matrix, because Pi uses nothing of Happier. Neither edge waits on exact Happier
  resume either: the Product Owner decision of 2026-12-12 moved it out of TASK-DRO-001 into the
  later TASK-DRO-009, which follows TASK-DRO-008 and on which no Pi task depends. TASK-PPR-008 and
  the live run of TASK-DRO-009 do not use the host at the same time.
- **Unchanged.** The same orchestrate-only persona, explicit takeover and human sign-off. Claude
  keeps Remote Control and its floor-lifted exception, Codex keeps HOST-ACCESS with execpolicy.
  Pi receives none of Claude's exceptions.
- **Feature freeze.** Wake digests, keep-warm messages and loop sends reach a Pi orchestrator
  through the existing `session send` path, which for Pi is the acknowledged inbox of
  TASK-PIH-006. Nothing in dispatch, loops or session wake changes. If reaching the Pi
  orchestrator needs a change there, the Lead records a blocking discovery and the task waits
  until the Product Owner lifts the freeze.

### Decision 3: One Pi orchestrator, selected explicitly, with the command floor kept

- **Selection.** `orchestrator start --agent pi` selects Pi with native control; `--control
  happier` with Pi is refused before any change. The selection and the `(pi, native)` checkpoint
  live in the canonical selection state of `dual-runtime-orchestrator`. Starting the same healthy
  selection is idempotent; another selection while an orchestrator may be live is refused;
  switching is stop, verify that no owned process is left, then start.
- **Singleton.** The same canonical lock, systemd unit and fixed tmux session name as Claude and
  Codex; Pi runs on tmux only. A live session is adopted only when its record names the role
  `orchestrator`, the agent `pi`, the main checkout, the recorded Pi session ID and the process
  identity (PID and start time), and its readiness marker names the same Pi session ID. A
  recordless or mismatched singleton is reported as unknown and neither adopted nor killed.
- **Authority.** A new `.nogging/launch-profiles/orchestrator.pi.toml`: trusted authority (no
  restricted denies), the guard with the command floor kept (`floor_lifted: false`), no MCP, and
  the snapshot of Nogging's guard, lifecycle and context extensions. The orchestrator delegates
  by launching sessions, so it loads no specialists extension. The guard treats the
  `orchestrator` role like planning for `openspec/`: writable only while this session holds the
  fresh canonical planning lock and the read-only sentinel is absent, so `takeover plan` works
  through `plan-begin` and nothing else writes `openspec/`. `session list`, `orchestrator status`
  and `doctor` label it `HOST-ACCESS (command floor retained)`, never `FULL-ACCESS`. A Lead,
  planning or specialist session that selects this profile gets its own role's authority.
- **Model.** The `complex` Pi selection of `pi-harness-parity` Decision 19 (rows and provider
  order), recorded with its provider and source. An explicit `--model` or `--effort` on
  `orchestrator start` is accepted on Product Owner instruction and recorded.
- **Persona and entry point.** The shared orchestrator launch prompt reaches Pi through
  `--append-system-prompt`. A new `.pi/prompts/orchestrate.md` mirrors `/orchestrate`.
- **Takeover.** `takeover plan` runs the full planning sequence with the `Nogging-Writer:
  planning` trailer; `takeover code` claims one named Bead. Both stay under the guard and the
  floor; a floor denial is reported to the operator and never retried another way.

### Decision 4: The Pi orchestrator starts only on trust the operator gave

- **Recorded trust.** Start, cold `run`, full restart and cold service recovery check that Pi's
  trust store records the main checkout as trusted, read without change (the helper wired by
  TASK-PIH-009). Missing or unreadable trust refuses before any lock, selection change or spawn,
  naming the operator step: open `pi` once in the main checkout and run `/trust`. The Pi
  orchestrator never passes `--approve` and never answers a dialog.
- **Preflight** before spawn: `pi` 1.4.0 or newer, the Node that runs it 22.19.0 or newer, the
  `complex` selection resolved with a ready provider, and the extension snapshot written and
  hashed.
- **No configuration change.** The hashes of Pi's personal `settings.json`, its trust store and
  the project's `.pi/settings.json` are taken before start and checked again once the session
  reports ready. A difference stops only the owned runtime, records the difference and keeps the
  orchestrator from being reported healthy; the files are never restored over concurrent edits.
  Pi's `auth.json` is outside this check, because Pi refreshes OAuth credentials there by design.
- **Environment.** The child environment is the supervised Pi launch environment of TASK-PIH-001
  for the orchestrator role, without the calling session's own session identity, so a start from
  inside another session passes on neither its identity nor pending input.

### Decision 5: The Pi orchestrator's phone channel is the Console

Pi has no Remote Control and no Happier integration. The Console is already reachable from a
phone behind its one-time login (`nogg console login`, and the orchestrator's login link from
`nogging-console`). It becomes the Pi orchestrator's phone channel:

- **Read.** For a Pi orchestrator the session page shows a conversation view: the last 20 user and
  assistant text messages from its recorded Pi session file, each cut at 4 KiB, control
  characters removed. A tool call shows as one line naming the tool, never its input or output. A
  new `nogg api` reader serves it from the record's session file only, with schema and example.
- **Write.** A new named action, `orchestrator.message`, sends one message of at most 4,000
  characters to the Pi orchestrator through the Console's action frame: confirm first, the CSRF
  token, its own `Origin`, an idempotency key, one in flight. It runs `nogg session send` to the
  canonical orchestrator session only, so delivery is the acknowledged inbox, and reports
  `delivered (started)`, `delivered (queued)` or `unverified`, never retrying. It is refused when
  the orchestrator is not Pi, not running or not ready, and for a caller inside the
  orchestrator's own process tree, as the ticket actions are.
- **Audit.** The audit record names the action, the time, the outcome, and the message's length
  and SHA-256. The message text is never written to the audit, the Console log or the session
  events.
- **Scope.** Claude and Codex orchestrators keep their native remote control; the action exists
  only for Pi. It is the one Console route that sends text to a session; every other session page
  keeps no input control.

### Decision 6: The Pi orchestrator resumes exactly its own conversation

- **Checkpoint.** The `(pi, native)` checkpoint stores the Pi session ID, the session file and
  whether the conversation is established (an acknowledged message or a written session file).
- **Recovery.** A full restart, service recovery and a host reboot resume with the recorded ID
  under TASK-PIH-003's identity checks: the file's header carries the ID and the main checkout, no
  fork, no concurrent owner. `--continue` is never used.
- **Not yet established.** Pi writes the session file only after the first message. A recorded
  launch that never received one cold-starts again with the same ID; nothing is lost.
- **Lost or foreign.** An established conversation whose file is missing, empty, forked or owned
  elsewhere fails with a recovery instruction and keeps the checkpoint; no new conversation is
  started silently.
- **Adoption and switching.** `restart --supervisor-only` adopts the verified live Pi session and
  starts no second agent. Switching to Claude or Codex and back resumes each runtime's own
  conversation; nothing is translated between them.
- **Compaction.** Pi's own compaction keeps the conversation in the same file; the checkpoint does
  not change.

### Decision 7: Pi orchestrator acceptance

TASK-PPR-008 runs once on the delivery host after TASK-DRO-008, in a disposable packed scratch
consumer with a private tmux socket, after the operator has trusted the scratch main checkout in
Pi. It never uses the fleet socket, this repository's canonical planning lock, the live
Orchestration Agent or the shared Dolt server's lifecycle. It writes
`docs/acceptance/<date>-pi-orchestrator.md` with an empty `Signed-off-by:` line.

## Open Questions

None. The Product Owner owns the decision to lift the deferral after the Console supports fully
remote work.

## Risks / Trade-offs

- **The Console may not yet support full remote work.** Keep every task deferred until the Product
  Owner decides the Console is ready.
- **The Pi orchestrator is a standing injection target.** Keep operator-given trust, the command
  floor, the verified session identity and the `HOST-ACCESS` label required by the specs.
- **The Console sends text to a session.** Preserve confirmation, CSRF, origin, idempotency and
  audit rules; never store the message text.
- **The frozen areas may not reach a Pi orchestrator.** A needed change in dispatch, loops or
  session wake is a blocking discovery until the freeze is lifted.

## Migration Plan

No implementation or data migration occurs while deferred. When resumed, implement after the
required dual-runtime orchestrator work is integrated. Rollback uses the existing runtime's own
checkpoint; no transcript is translated.
