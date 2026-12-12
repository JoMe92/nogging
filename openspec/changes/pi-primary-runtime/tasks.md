## 1. Contract and preset

- [ ] TASK-PPR-001 [standard] [~600 loc] The CLI, the orchestrator and the Console read one versioned capability answer per agent that names what enforces each answer and whether any isolation exists, and the docs say plainly that missing isolation is reported, never enforced.
  Per design Decisions 2 and 3 and the `session-observability` requirements on runtime capabilities, the Console's capability answer and reported isolation.
  In scripts/nogg the capability derivation adds `schema_version: 2`, `enforced_by` per answer, the `isolation` answer and the `effective_authority` block for Claude, Codex and Pi, keeps every existing key and text row, and leaves Antigravity's answers as derived today. A reader under scripts/lib/ and `nogg api capabilities` serve the answer for every agent with schema and example; the Console's Agents page shows the non-`yes` answers, isolation in words and the enforcing control.
  Revision (design Decision 3, Product Owner decision of 2026-12-11: no OS sandbox for Pi): no isolation switch is added and no launch is refused for missing isolation. docs/agent-capabilities.md, docs/security-model.md and docs/pi-primary.md say that Pi and Claude run without OS isolation under every profile by decision, what limits them instead, and that an operator who needs OS isolation routes the role to Codex's restricted level or isolates the host in a VM or container of their own.
  Docs: the contract in docs/agent-capabilities.md (from TASK-PIH-009), `capabilities` in docs/console-api.md, the Agents page in docs/console.md, the consequence paragraph above, a CHANGELOG.md line.
  Tests: small (Python, pure, fixture profiles): "Every answer names what enforces it" for Claude restricted and trusted, Codex restricted and trusted, Pi restricted and trusted; "Isolation is never claimed without an OS boundary" (Claude and Pi `no`, Codex workspace sandbox `yes`); version-1 keys unchanged; small (API, pure): the example satisfies its schema; small (Console, pure): the Agents line shows isolation in words; medium (temporary repository, stub runtimes): "Missing isolation is reported, not enforced" (a restricted Pi Lead launches and its capabilities read isolation `no` with `none`).
  Check: scripts/session-guard.test.sh; new scripts/lib/console_api_capabilities_test.py; scripts/console-api.test.sh; console/test/cockpit.test.js; scripts/security-docs.test.sh. Branch feat/pi-primary-runtime-capabilities.

- [ ] TASK-PPR-002 [standard] [~450 loc] Pi can be made the preferred runtime for Lead and specialist work with one reversible command, while an install without Pi and every personal runtime configuration stay untouched.
  Per design Decision 4 and the `primary-runtime` requirements on the preset, its return path and an install without Pi.
  New templates/agent-routing.pi-first.json. It names no Pi provider: Pi's rows and provider order (pi-harness-parity design Decision 19) choose it. Planning and the orchestrator stay unrouted (design OQ3, decided). `nogg route preset pi-first` prints the file and the decision per role and tier; `--write` writes the host-local routing path only when none exists, validates it with `route check`, and refuses an existing file with a diff; the file carries the preset marker. `nogg route preset remove` deletes only a file that still matches the preset. bin/lib/manifest.js ships the template; `init` and `update` write no routing file and nothing under `~/.pi`, `~/.codex` or `~/.claude`.
  Docs: a new docs/pi-primary.md (prerequisites, the preset, what differs per runtime with a link to docs/agent-capabilities.md, the way back), its docs-site entry and index row, docs/using-with-pi.md, a CHANGELOG.md line.
  Tests: small (Python, pure): the preset passes `route check`, planning and orchestrator are not routed by it, "Removal takes back only the preset" (an edited file is kept and named); medium (temporary repository, stub runtimes, temporary HOME): "Without Pi the next runtime launches" (missing-CLI skip recorded), "An existing routing file is not overwritten", "Personal configuration is untouched" (file hashes under the temporary `~/.pi`, `~/.codex` and `~/.claude` unchanged by preset, init and update), the decision printout; large (packed install, one scenario): "An install without Pi is unchanged" (packed `init` and `update` on a PATH without `pi`, doctor passes, no routing file).
  Check: scripts/session-routing.test.sh; scripts/lib/agent_routing_test.py; scripts/cli.test.sh; scripts/docs-site.test.sh. Branch feat/pi-primary-runtime-preset.

## 2. Comparison

- [ ] TASK-PPR-003 [complex] [~350 loc: measurement collector and live comparison report] The same fixed small tasks run on Pi, Codex and Claude on the delivery host, and an unsigned report states the measured hand-offs, message losses and duplicates, resume times, interventions, tokens and host load, with the negative cases.
  Per design Decision 5 and the `primary-runtime` requirement on the runtime comparison.
  New scripts/runtime-compare: reads session records, the delivery outcomes and the Pi delivery ledger, `nogg bead checks`, the token store, the session log's operator inputs and the process tree's peak CPU and resident memory sampled every 5 s; prints one table per run and one JSON line per session; never reads a transcript.
  Live run in a disposable packed scratch consumer with a private tmux socket (never the fleet socket, the canonical planning lock, the shared Dolt server's lifecycle or the Orchestration Agent): three fixed small tasks at fixed base commits, each on Pi, Codex and Claude, Pi on the same model as the other runtime where the Product Owner has registered that provider in Pi by then (design OQ6) and the difference recorded where not; one small planning session per runtime (`plan-begin` to `plan-end` on a throwaway change in the scratch consumer) with its measures, for the later decision to move planning to Pi (design OQ3); negative cases: missing authority (a restricted push), an interruption after an edit then resume, a double start on one Bead, a stale specialist report after a hand-off, a missing provider key, an approval prompt; plus an install and update without Pi, unchanged personal configuration, the way back with `route preset remove`, and the existing tmux path.
  Write docs/acceptance/<date>-pi-primary-runtime.md from the template: numbers per runtime, observations, honest pass, fail or skipped per step, no claim of equivalence, an empty `Signed-off-by:` line. A failing step is a discovery on this Bead.
  Tests: small (Python, pure, fixture records, ledgers and a fake `/proc`): "Measures come only from Nogging's outputs" (no transcript path opened), peak CPU and memory from samples, lost and duplicate deliveries counted, specialist tokens included; the live run is manual.
  Check: new scripts/runtime-compare.test.sh; scripts/docs-site.test.sh. Branch test/pi-primary-runtime-comparison.

## 3. Pi as the Orchestration Agent (after dual-runtime-orchestrator)

- [ ] TASK-PPR-004 [complex] [security] [~750 loc] The one Orchestration Agent can run on Pi: `orchestrator start --agent pi` selects it, the same singleton holds across Claude, Codex and Pi, a live Pi orchestrator is adopted only on matching identity, and it runs under a profile that keeps the command floor and opens `openspec/` only under its own planning lock.
  Per design Decisions 7 and 8 (Product Owner decision of 2026-12-11) and the `orchestration-agent` requirements on selecting Pi and on adopting only a verified Pi orchestrator, and the `launch-profiles` requirement on the Pi orchestrator profile.
  In scripts/nogg: `orchestrator start --agent pi` with native control only (`--control happier` refused before any change), stored in the canonical selection state of dual-runtime-orchestrator; the same lock, unit and fixed tmux name, tmux only; idempotent repeat, refusal of another selection while one may be live, switching by stop, verify, start; adoption only when the record names role `orchestrator`, agent `pi`, the main checkout, the recorded Pi session ID and the process identity, and the readiness marker names the same ID; a recordless or mismatched singleton reported as unknown, neither adopted nor killed. The model is the `complex` Pi selection with its provider order (TASK-PIH-011), recorded with provider and source; an explicit `--model`/`--effort` is recorded as such.
  New .nogging/launch-profiles/orchestrator.pi.toml: trusted authority, the guard with the floor kept, no MCP, the snapshot of the guard, lifecycle and context extensions. In .pi/extensions/nogging-guard.ts the `orchestrator` role may write `openspec/` only while it holds the fresh canonical planning lock and the sentinel is absent, like planning. `session list`, `orchestrator status` and `doctor` show `HOST-ACCESS (command floor retained)`; a Lead, planning or specialist launch that selects this profile keeps its own role's authority. New .pi/prompts/orchestrate.md mirrors `/orchestrate`; bin/lib/manifest.js ships it and the profile.
  Wake digests, keep-warm and loop sends reach it through the unchanged `session send` path (Pi's acknowledged inbox); nothing in dispatch, loops or session wake changes, and a needed change there is a blocking discovery.
  Docs: Pi in docs/operating-model.md *Orchestration* and the orchestrator rows of docs/security-model.md, the start command in docs/using-with-pi.md, a CHANGELOG.md line.
  Tests: small (Node, guard matchers): "The Pi orchestrator writes openspec only under its planning lock" (no lock, a stale lock, the sentinel present refuse; a fresh own lock allows), the floor still refuses for the orchestrator role; small (Python, pure): selection validation (`pi` with `native` accepted, `pi` with `happier` refused), "An unverified singleton is not adopted" for a missing record, another agent, another session ID and another process start time; medium (temporary repository, stub `pi`, stub `systemctl`, private tmux socket): "Pi can be selected as the orchestrator" (argv carries the profile's extensions and no `--approve`, the record carries agent, session ID and `floor_lifted: false`), "A second start is refused", "Switching needs a stop", the label reads HOST-ACCESS, "An ordinary role keeps its authority" with the Pi orchestrator profile.
  Check: scripts/orchestrator.test.sh; scripts/orchestrator-lock.test.sh; scripts/orchestrator-canonical-lock.test.sh; scripts/pi-guard.test.sh; scripts/pi-planning-boundary.test.sh; scripts/package-manifest.test.sh. Branch feat/pi-primary-runtime-orchestrator.

- [ ] TASK-PPR-005 [complex] [security] [~450 loc] A Pi orchestrator starts only on trust the operator gave and never changes Pi's own configuration: start, run, restart and recovery check recorded trust and the prerequisites before anything is spawned, and a configuration change made by the start is caught.
  Per design Decision 9 and the `orchestration-agent` requirement on operator-given trust for a Pi orchestrator.
  In scripts/nogg, before any lock, selection change or spawn on `orchestrator start`, `run`, a full restart and cold service recovery: the main checkout recorded as trusted in Pi's trust store, read without change, else a refusal naming the operator step (open `pi` in the main checkout, `/trust`); `pi` 1.4.0 or newer and its Node 22.19.0 or newer; the `complex` selection resolved with a ready provider; the extension snapshot written and hashed. No `--approve` is ever passed and no dialog answered. Hashes of Pi's personal `settings.json`, its trust store and the project's `.pi/settings.json` are taken before start and compared once the session is ready; a difference stops only the owned runtime, records the difference and keeps the orchestrator from being reported healthy, without restoring any file. Pi's `auth.json` is excluded, with the reason in the record. The child environment carries no session identity of the calling session.
  Docs: the trust step and the configuration check in docs/using-with-pi.md and the orchestrator section of docs/security-model.md, a CHANGELOG.md line.
  Tests: small (Python, pure, injected file reads and clock): the trust decision for trusted, untrusted, missing and unreadable stores, the hash comparison, the environment filter; medium (temporary repository, temporary HOME with a Pi trust store, stub `pi`): "An untrusted checkout is refused before anything starts" (no lock, no selection change, no tmux session, no stub `pi` call), "A start never trusts by itself" (no `--approve` in the argv, trust store unchanged), "A configuration change made by the start is caught" (the stub writes Pi's `settings.json`: the runtime is stopped and the difference recorded), an old Pi or Node refused, "A refreshed credential is not a configuration change" (`auth.json` changes, start succeeds).
  Check: scripts/orchestrator.test.sh; new scripts/pi-orchestrator-trust.test.sh. Branch feat/pi-primary-runtime-orchestrator-trust.

- [ ] TASK-PPR-006 [complex] [security] [~700 loc] The Product Owner reaches a Pi orchestrator from a phone through the Console: its session page shows the recent conversation, and one confirmed, audited action sends it a message whose delivery is acknowledged.
  Per design Decision 10 and the `console` requirements on the Pi orchestrator's conversation view and message action, and the `orchestration-agent` requirement on phone access for a Pi orchestrator.
  A `nogg api` conversation reader under scripts/lib/: for the canonical orchestrator record of agent `pi` only, the last 20 user and assistant text messages from its recorded Pi session file, each cut at 4 KiB with control characters removed, a tool call as one line naming the tool and never its input or output, with schema and example; any other session is refused.
  The Console: the orchestrator's session page shows the conversation view for a Pi orchestrator and its composer; the named action `orchestrator.message` (`{text, idempotency_key}`, at most 4,000 characters) follows the action frame (confirm, CSRF, own `Origin`, idempotency, one in flight), runs `nogg session send` to the canonical orchestrator session only and reports `delivered (started)`, `delivered (queued)` or `unverified` without retrying; it is refused when the orchestrator is not Pi, not running or not ready, and for a caller inside the orchestrator's process tree. The audit records the action, time, outcome, length and SHA-256 of the text, never the text; neither the Console log nor the session events hold it. Every other session page keeps no input control.
  Docs: the conversation view and the action in docs/console.md (*Actions* table and the session page), the reader in docs/console-api.md, the phone path for a Pi orchestrator in docs/using-with-pi.md, a CHANGELOG.md line.
  Tests: small (Python, pure, redacted fixture session files): "The conversation shows text, not tool output" (a tool result with a sentinel string never appears), the 20-message and 4 KiB caps, control characters removed, a non-Pi or non-orchestrator record refused; small (Node, Console handlers with a stub `nogg`): "A message reaches the Pi orchestrator once" (one `session send`, the acknowledgement reported, a repeated idempotency key returns the same action), "The message text is never stored" (audit holds length and hash, the sentinel text absent from audit and log), refused without CSRF, with a foreign origin, over 4,000 characters, for a Claude orchestrator, when not ready and from the orchestrator's own tree, "Other sessions keep no input control"; medium (temporary repository, Console server on a temporary port, stub `nogg` and a fake Pi inbox answering): a login, the conversation read and one message delivered end to end.
  Check: new scripts/lib/console_api_conversation_test.py; scripts/console-api.test.sh; console/test/actions.test.js; console/test/audit.test.js; console/test/csrf-grants.test.js; console/test/orchestrator.test.js. Branch feat/pi-primary-runtime-orchestrator-phone.

- [ ] TASK-PPR-007 [standard] [~500 loc] A Pi orchestrator resumes exactly its own conversation after a crash, a restart or a reboot, cold-starts only when no conversation was established yet, and fails with a recovery instruction instead of starting a new one when its conversation is lost.
  Per design Decision 11 and the `orchestration-agent` requirement on exact resume of a Pi orchestrator.
  In scripts/nogg: the `(pi, native)` checkpoint stores the Pi session ID, the session file and whether the conversation is established (an acknowledged message or a written file); a full restart, service recovery and the start after a reboot resume with the recorded ID under the identity checks of TASK-PIH-003 (header ID and main checkout, no fork, no concurrent owner), never with `--continue`; a launch that never got a message cold-starts again with the same ID; an established conversation whose file is missing, empty, forked or owned elsewhere fails with a recovery instruction and keeps the checkpoint; `restart --supervisor-only` adopts the verified live Pi session without a second agent; switching to Claude or Codex and back resumes each runtime's own checkpoint.
  Docs: recovery of a Pi orchestrator in docs/failure-recovery.md and docs/using-with-pi.md, a CHANGELOG.md line.
  Tests: small (Python, pure, fixture checkpoints and headers): the resume decision for established, not established, missing, empty, forked and foreign-owner cases; medium (temporary repository, stub `pi` recording argv, stub `systemctl`, private tmux socket): "The Pi orchestrator returns to its own conversation" after the stub exits (argv carries `--session-id <recorded>`, never `--continue`), "A conversation that never started is started again" (same ID, no refusal), "A lost conversation is not replaced" (refusal with the instruction, checkpoint kept, no spawn), "Supervisor-only restart starts no second agent", "Switching back resumes each runtime's own conversation" (Claude stub and Pi stub checkpoints both kept).
  Check: scripts/orchestrator.test.sh; scripts/pi-exact-resume.test.sh; new scripts/pi-orchestrator-resume.test.sh. Branch feat/pi-primary-runtime-orchestrator-resume.

- [ ] TASK-PPR-008 [complex] [~150 loc: live acceptance report, deliberately small] A live acceptance on the delivery host shows the Pi orchestrator working end to end, from a phone included, recorded in an unsigned report.
  Per design Decision 12 and every Pi orchestrator requirement of this change. In a disposable packed scratch consumer with a private tmux socket, after the operator has trusted its main checkout in Pi; never the fleet socket, this repository's canonical planning lock, the live Orchestration Agent or the shared Dolt server's lifecycle. Record `pi`, Node and herdr versions and the provider in effect.
  Steps: (1) start refused while the scratch checkout is untrusted, with nothing spawned; (2) after `/trust`, `orchestrator start --agent pi` starts one session labelled HOST-ACCESS, and a second start is refused; (3) Pi's `settings.json` and trust store are unchanged after start; (4) the orchestrator refuses an `openspec/` write without a takeover and the floor refuses `sudo`; (5) on a phone: the Console login link, the conversation view, a benign message delivered `(started)` and its reply visible; (6) a wake digest from `session dispatch` reaches it; (7) kill the Pi process: the service resumes the same conversation; (8) `orchestrator restart`, then `restart --supervisor-only`: same conversation, one agent; (9) a reboot-equivalent service restart resumes it; (10) stop, start Claude, stop, start Pi again: each resumes its own conversation; (11) stop leaves no owned process.
  Write docs/acceptance/<date>-pi-orchestrator.md from the template: honest pass, fail or skipped per step and an empty `Signed-off-by:` line. Do not sign and enable no service beyond the scratch one. A failing step is a discovery on this Bead, not a fix in this task.
  Tests: none (a manual live acceptance; the automated scenarios belong to 004 to 007).
  Check: scripts/docs-site.test.sh. Branch test/pi-primary-runtime-orchestrator-acceptance.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
003<-001; 003<-002; 005<-004; 006<-004; 007<-005; 008<-005; 008<-006; 008<-007.

Edges into other changes: 001<-PIH-001 and 001<-PIH-007 (the Pi derivation and the specialists
answer); 002<-PIH-004 (Pi tier entries the preset routes) and 002<-PIH-009 (the capability page it
links); 003<-PIH-010 and 003<-AWC-006 (parity and the work context proven live first);
004<-DRO-007 (the dual-runtime orchestrator implemented and integrated), 004<-PIH-001,
004<-PIH-004, 004<-PIH-006 and 004<-PIH-011 (authority and snapshot, Pi tiers, readiness and
inbox, provider selection); 005<-PIH-009 (the Pi trust reader it wires); 007<-PIH-003 (exact
resume); 008<-DRO-008 (after the dual-runtime live acceptance) and 008<-PIH-010 (Pi parity
proven live).

- **First wave.** 001 and 002 start when their parity prerequisites are integrated.
- **Comparison last.** 003 follows everything it measures.
- **Pi orchestrator after dual-runtime-orchestrator** (Product Owner decision of 2026-12-11).
  004 waits for TASK-DRO-007, then 005 and 006 run in parallel (separate files), 007 follows 005
  (both change the orchestrator start path), and 008 follows 005, 006, 007 and TASK-DRO-008. The
  Pi orchestrator does not wait for the comparison (003), and the comparison does not wait for it.
  Neither edge waits on exact Happier resume: since the revision of 2026-12-12 it is
  TASK-DRO-009, after TASK-DRO-008, and no task of this change depends on it. TASK-PPR-008 and
  the live run of TASK-DRO-009 do not use the host at the same time (scheduling, not an edge).
- **Archive order and reconciliation.** Archive this change after `dual-runtime-orchestrator`
  and `nogging-console`. Its orchestrator, launch-profile and Console requirements are ADDED
  ones, because the requirements they extend live in those two open changes. Whoever archives
  this change then edits the main specs: add `pi` with native control to the runtimes of
  "Operators can select and start either orchestrator runtime"; drop "Pi and other runtime
  variants remain unsupported" from "Orchestrator profiles expose verified runtime-specific
  authority"; and add "except the Pi orchestrator's message action" to the console requirement "A
  session detail view shows recent output as text".
- **Other changes.** `configurable-agent-routing` is implemented; its open TASK-RTG-007 (this
  repository's own preference) and TASK-RTG-008 (live acceptance) need no edge. 002 does not set
  this repository's preference.

Every task has its own branch. Before allocating a dependent worktree, verify that every
prerequisite execution commit is integrated into `develop`; a closed Bead alone is not enough.

## Execution contract

- **Scope.** One Bead per Lead in its own worktree; read the task line, the design Decisions it
  names, Decision 1 and the named requirements. An edit outside Decision 6 is a discovery.
- **Tests.** Offline (Decision 1), except the live runs of 003 and 008. Run the task's `Check:` suites
  with `./scripts/nogg test changed` and `./scripts/nogg test commit`; the full suite is CI's job.
- **Freeze.** No feature in dispatch, loops, session wake or Antigravity; the orchestrator's
  reading of capabilities and the dispatcher are unchanged. A Pi orchestrator receives digests,
  keep-warm messages and loop sends through the unchanged `session send` path; a needed change in
  a frozen area is a blocking discovery.
- **Commits.** Several coherent Conventional Commits within the commit range, each with the real
  Bead token; push and open the pull request where the authority allows, else commit and signal
  "branch committed, not pushed"; then `bd close`, `./scripts/nogg task-done`, and the evidence
  note with every commit SHA.
- **Never.** Agents never hand-edit OpenSpec, never write a personal runtime configuration, and
  never sign human acceptance. No prompt, fixture, doc, test output or evidence note contains an
  email address or a real API key; the owner is named only as Jonas or JoMe92.
