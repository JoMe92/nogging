## 1. Contract and preset

- [ ] TASK-PPR-001 [standard] [~700 loc] The CLI, the orchestrator and the Console read one versioned capability answer per agent that names what enforces each answer and whether any isolation exists, and a launch can be required to have isolation.
  Per design Decisions 2 and 3 and the `session-observability` requirements on runtime capabilities and required isolation.
  In scripts/nogg the capability derivation adds `schema_version: 2`, `enforced_by` per answer, the `isolation` answer and the `effective_authority` block for Claude, Codex and Pi, keeps every existing key and text row, and leaves Antigravity's answers as derived today. `session_isolation_required` (default `false`) makes `session launch` refuse before side effects an agent and profile whose isolation is not `yes`, the orchestrator role exempt and said; doctor prints the key and the agents it would refuse. A reader under scripts/lib/ and `nogg api capabilities` serve the answer for every agent with schema and example; the Console's Agents page shows the non-`yes` answers, isolation in words and the enforcing control.
  Docs: the contract in docs/agent-capabilities.md (from TASK-PIH-009), the key in docs/configuration.md, `capabilities` in docs/console-api.md, the Agents page in docs/console.md, a CHANGELOG.md line.
  Tests: small (Python, pure, fixture profiles): "Every answer names what enforces it" for Claude restricted and trusted, Codex restricted and trusted, Pi restricted and trusted; "Isolation is never claimed without an OS boundary" (Claude and Pi `no`, Codex workspace sandbox `yes`); version-1 keys unchanged; small (API, pure): the example satisfies its schema; small (Console, pure): the Agents line shows isolation in words; medium (temporary repository, stub runtimes): "Required isolation refuses Pi" before any record or backend session, Codex with a sandbox passes, the orchestrator role is exempt and said, doctor names the agents it would refuse.
  Check: scripts/session-guard.test.sh; new scripts/lib/console_api_capabilities_test.py; scripts/console-api.test.sh; console/test/cockpit.test.js; scripts/doctor-local-permissions.test.sh. Branch feat/pi-primary-runtime-capabilities.

- [ ] TASK-PPR-002 [standard] [~450 loc] Pi can be made the preferred runtime for Lead and specialist work with one reversible command, while an install without Pi and every personal runtime configuration stay untouched.
  Per design Decision 4 and the `primary-runtime` requirements on the preset, its return path and an install without Pi.
  New templates/agent-routing.pi-first.json. `nogg route preset pi-first` prints the file and the decision per role and tier; `--write` writes the host-local routing path only when none exists, validates it with `route check`, and refuses an existing file with a diff; the file carries the preset marker. `nogg route preset remove` deletes only a file that still matches the preset. bin/lib/manifest.js ships the template; `init` and `update` write no routing file and nothing under `~/.pi`, `~/.codex` or `~/.claude`.
  Docs: a new docs/pi-primary.md (prerequisites, the preset, what differs per runtime with a link to docs/agent-capabilities.md, the way back), its docs-site entry and index row, docs/using-with-pi.md, a CHANGELOG.md line.
  Tests: small (Python, pure): the preset passes `route check`, planning and orchestrator are not routed by it, "Removal takes back only the preset" (an edited file is kept and named); medium (temporary repository, stub runtimes, temporary HOME): "Without Pi the next runtime launches" (missing-CLI skip recorded), "An existing routing file is not overwritten", "Personal configuration is untouched" (file hashes under the temporary `~/.pi`, `~/.codex` and `~/.claude` unchanged by preset, init and update), the decision printout; large (packed install, one scenario): "An install without Pi is unchanged" (packed `init` and `update` on a PATH without `pi`, doctor passes, no routing file).
  Check: scripts/session-routing.test.sh; scripts/lib/agent_routing_test.py; scripts/cli.test.sh; scripts/docs-site.test.sh. Branch feat/pi-primary-runtime-preset.

## 2. Comparison

- [ ] TASK-PPR-003 [complex] [~350 loc: measurement collector and live comparison report] The same fixed small tasks run on Pi, Codex and Claude on the delivery host, and an unsigned report states the measured hand-offs, message losses and duplicates, resume times, interventions, tokens and host load, with the negative cases.
  Per design Decision 5 and the `primary-runtime` requirement on the runtime comparison.
  New scripts/runtime-compare: reads session records, the delivery outcomes and the Pi delivery ledger, `nogg bead checks`, the token store, the session log's operator inputs and the process tree's peak CPU and resident memory sampled every 5 s; prints one table per run and one JSON line per session; never reads a transcript.
  Live run in a disposable packed scratch consumer with a private tmux socket (never the fleet socket, the canonical planning lock, the shared Dolt server's lifecycle or the Orchestration Agent): three fixed small tasks at fixed base commits, each on Pi, Codex and Claude, the same model where a provider allows it and the difference recorded where not; negative cases: missing authority (a restricted push), an interruption after an edit then resume, a double start on one Bead, a stale specialist report after a hand-off, a missing provider key, an approval prompt; plus an install and update without Pi, unchanged personal configuration, the way back with `route preset remove`, and the existing tmux path.
  Write docs/acceptance/<date>-pi-primary-runtime.md from the template: numbers per runtime, observations, honest pass, fail or skipped per step, no claim of equivalence, an empty `Signed-off-by:` line. A failing step is a discovery on this Bead.
  Tests: small (Python, pure, fixture records, ledgers and a fake `/proc`): "Measures come only from Nogging's outputs" (no transcript path opened), peak CPU and memory from samples, lost and duplicate deliveries counted, specialist tokens included; the live run is manual.
  Check: new scripts/runtime-compare.test.sh; scripts/docs-site.test.sh. Branch test/pi-primary-runtime-comparison.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
003<-001; 003<-002.

Edges into other changes: 001<-PIH-001 and 001<-PIH-007 (the Pi derivation and the specialists
answer); 002<-PIH-004 (Pi tier entries the preset routes) and 002<-PIH-009 (the capability page it
links); 003<-PIH-010 and 003<-AWC-006 (parity and the work context proven live first).

- **First wave.** 001 and 002 start when their parity prerequisites are integrated.
- **Comparison last.** 003 follows everything it measures.
- **Other changes.** `configurable-agent-routing` is implemented; its open TASK-RTG-007 (this
  repository's own preference) and TASK-RTG-008 (live acceptance) need no edge. 002 does not set
  this repository's preference.

Every task has its own branch. Before allocating a dependent worktree, verify that every
prerequisite execution commit is integrated into `develop`; a closed Bead alone is not enough.

## Execution contract

- **Scope.** One Bead per Lead in its own worktree; read the task line, the design Decisions it
  names, Decision 1 and the named requirements. An edit outside Decision 6 is a discovery.
- **Tests.** Offline (Decision 1), except the one live run of 003. Run the task's `Check:` suites
  with `./scripts/nogg test changed` and `./scripts/nogg test commit`; the full suite is CI's job.
- **Freeze.** No feature in dispatch, loops, session wake or Antigravity; the orchestrator's
  reading of capabilities and the dispatcher are unchanged.
- **Commits.** Several coherent Conventional Commits within the commit range, each with the real
  Bead token; push and open the pull request where the authority allows, else commit and signal
  "branch committed, not pushed"; then `bd close`, `./scripts/nogg task-done`, and the evidence
  note with every commit SHA.
- **Never.** Agents never hand-edit OpenSpec, never write a personal runtime configuration, and
  never sign human acceptance. No prompt, fixture, doc, test output or evidence note contains an
  email address or a real API key; the owner is named only as Jonas or JoMe92.
