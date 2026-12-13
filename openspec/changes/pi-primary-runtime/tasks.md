## 1. Contract and preset

- [x] TASK-PPR-001 [standard] [~600 loc] The CLI, the orchestrator and the Console read one versioned capability answer per agent that names what enforces each answer and whether any isolation exists, and the docs say plainly that missing isolation is reported, never enforced.
  Per design Decisions 2 and 3 and the `session-observability` requirements on runtime capabilities, the Console's capability answer and reported isolation.
  In scripts/nogg the capability derivation adds `schema_version: 2`, `enforced_by` per answer, the `isolation` answer and the `effective_authority` block for Claude, Codex and Pi, keeps every existing key and text row, and leaves Antigravity's answers as derived today. A reader under scripts/lib/ and `nogg api capabilities` serve the answer for every agent with schema and example; the Console's Agents page shows the non-`yes` answers, isolation in words and the enforcing control.
  Revision (design Decision 3, Product Owner decision of 2026-12-11: no OS sandbox for Pi): no isolation switch is added and no launch is refused for missing isolation. docs/agent-capabilities.md, docs/security-model.md and docs/pi-primary.md say that Pi and Claude run without OS isolation under every profile by decision, what limits them instead, and that an operator who needs OS isolation routes the role to Codex's restricted level or isolates the host in a VM or container of their own.
  Docs: the contract in docs/agent-capabilities.md (from TASK-PIH-009), `capabilities` in docs/console-api.md, the Agents page in docs/console.md, the consequence paragraph above, a CHANGELOG.md line.
  Tests: small (Python, pure, fixture profiles): "Every answer names what enforces it" for Claude restricted and trusted, Codex restricted and trusted, Pi restricted and trusted; "Isolation is never claimed without an OS boundary" (Claude and Pi `no`, Codex workspace sandbox `yes`); version-1 keys unchanged; small (API, pure): the example satisfies its schema; small (Console, pure): the Agents line shows isolation in words; medium (temporary repository, stub runtimes): "Missing isolation is reported, not enforced" (a restricted Pi Lead launches and its capabilities read isolation `no` with `none`).
  Check: scripts/session-guard.test.sh; new scripts/lib/console_api_capabilities_test.py; scripts/console-api.test.sh; console/test/cockpit.test.js; scripts/security-docs.test.sh. Branch feat/pi-primary-runtime-capabilities.

- [ ] TASK-PPR-002 [standard] [~520 loc] Pi can be made the preferred runtime for Lead and specialist work with one reversible command, while an install without Pi and every personal runtime configuration stay untouched.
  Per design Decision 4 and the `primary-runtime` requirements on the preset, its preview, its return path and an install without Pi.
  New templates/agent-routing.pi-first.json. It names no Pi provider: Pi's rows and provider order (pi-harness-parity design Decision 19) choose it. Planning and the orchestrator stay unrouted (design OQ3, decided). `nogg route preset pi-first` prints the file and a preview per role and tier; `--write` writes the host-local routing path only when none exists, validates it with `route check`, and refuses an existing file with a diff; the file carries the preset marker. `nogg route preset remove` deletes only a file that still matches the preset. bin/lib/manifest.js ships the template; `init` and `update` write no routing file and nothing under `~/.pi`, `~/.codex` or `~/.claude`.
  Revision (design Decision 4, planning decision of 2026-12-12 on the discovery of this Bead): without `--bead` the preview is conditional: every row is labelled so, shows the entry order, the resolved model and provider and a missing CLI as a known skip, names the checks a real launch still runs (authority, backend, model and provider readiness, usage admission) and claims no runtime as chosen. `--bead <id>` (with optional `--tier`) prints for that Bead the read-only decision `nogg route` makes over the preset's entries instead of the installed routing file, reserving and changing nothing. `--bead` never changes the written file; no Bead state is invented and nothing in dispatch, loops or session wake changes.
  Docs: a new docs/pi-primary.md (prerequisites, the preset, the conditional preview and `--bead`, what differs per runtime with a link to docs/agent-capabilities.md, the way back), its docs-site entry and index row, docs/using-with-pi.md, a CHANGELOG.md line.
  Tests: small (Python, pure): the preset passes `route check`, planning and orchestrator are not routed by it, "Removal takes back only the preset" (an edited file is kept and named); medium (temporary repository, stub runtimes, temporary HOME): "Without Pi the next runtime launches" (missing-CLI skip recorded), "An existing routing file is not overwritten", "Personal configuration is untouched" (file hashes under the temporary `~/.pi`, `~/.codex` and `~/.claude` unchanged by preset, init and update), "The preview without a Bead is conditional" (each row labelled, the four remaining checks named, no chosen runtime, an entry with a missing CLI shown as a known skip), "A Bead gives the launch's own decision" (stub `bd` Bead and a usage fixture that denies Pi: the row matches `nogg route --role lead --bead <id> --tier standard` over the preset's entries, nothing reserved, no file written); large (packed install, one scenario): "An install without Pi is unchanged" (packed `init` and `update` on a PATH without `pi`, doctor passes, no routing file).
  Check: scripts/session-routing.test.sh; scripts/lib/agent_routing_test.py; scripts/cli.test.sh; scripts/docs-site.test.sh. Branch feat/pi-primary-runtime-preset.

## 2. Comparison

- [ ] TASK-PPR-003 [complex] [~350 loc: measurement collector and live comparison report] The same fixed small tasks run on Pi, Codex and Claude on the delivery host, and an unsigned report states the measured hand-offs, message losses and duplicates, resume times, interventions, tokens and host load, with the negative cases.
  Per design Decision 5 and the `primary-runtime` requirement on the runtime comparison.
  New scripts/runtime-compare: reads session records, the delivery outcomes and the Pi delivery ledger, `nogg bead checks`, the token store, the session log's operator inputs and the process tree's peak CPU and resident memory sampled every 5 s; prints one table per run and one JSON line per session; never reads a transcript.
  Live run in a disposable packed scratch consumer with a private tmux socket (never the fleet socket, the canonical planning lock, the shared Dolt server's lifecycle or the Orchestration Agent): three fixed small tasks at fixed base commits, each on Pi, Codex and Claude, Pi on the same model as the other runtime where the Product Owner has registered that provider in Pi by then (design OQ6) and the difference recorded where not; one small planning session per runtime (`plan-begin` to `plan-end` on a throwaway change in the scratch consumer) with its measures, for the later decision to move planning to Pi (design OQ3); negative cases: missing authority (a restricted push), an interruption after an edit then resume, a double start on one Bead, a stale specialist report after a hand-off, a missing provider key, an approval prompt; plus an install and update without Pi, unchanged personal configuration, the way back with `route preset remove`, and the existing tmux path.
  Write docs/acceptance/<date>-pi-primary-runtime.md from the template: numbers per runtime, observations, honest pass, fail or skipped per step, no claim of equivalence, an empty `Signed-off-by:` line. A failing step is a discovery on this Bead.
  Tests: small (Python, pure, fixture records, ledgers and a fake `/proc`): "Measures come only from Nogging's outputs" (no transcript path opened), peak CPU and memory from samples, lost and duplicate deliveries counted, specialist tokens included; the live run is manual.
  Check: new scripts/runtime-compare.test.sh; scripts/docs-site.test.sh. Branch test/pi-primary-runtime-comparison.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
003<-001; 003<-002.

Edges into other changes: 001<-PIH-001 and 001<-PIH-007; 002<-PIH-004 and 002<-PIH-009;
003<-PIH-010 and 003<-AWC-006. No task remaining in this change depends on any task moved to
`pi-orchestrator`.

- **First wave.** 001 and 002 start when their parity prerequisites are integrated.
- **Comparison last.** 003 follows everything it measures, including the three small planning
  sessions in the live comparison.
- **Other changes.** `configurable-agent-routing` is implemented; its open TASK-RTG-007 and
  TASK-RTG-008 need no edge. 002 does not set this repository's preference.

Every task has its own branch. Before allocating a dependent worktree, verify that every
prerequisite execution commit is integrated into `develop`; a closed Bead alone is not enough.

## Execution contract

- **Scope.** One Bead per Lead in its own worktree; read the task line, the design Decisions it
  names, Decision 1 and the named requirements. An edit outside Decision 6 is a discovery.
- **Tests.** Offline (Decision 1), except the live run of 003. Run the task's `Check:` suites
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
