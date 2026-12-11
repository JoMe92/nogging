## 1. CI workflow (first, ready now; needs a token with the workflow scope)

- [ ] TASK-TSL-013 [standard] [~120 loc: below the range on purpose; one workflow file plus its test and two doc paragraphs, kept apart because it cannot be pushed without the workflow scope] A pull request runs CI once, in one required job plus the small `invariants` job, superseded runs are cancelled, and dependency findings are advisory.
  Per design Decision 9 and the modified release-distribution and acceptance requirements. Depends on nothing; start at once. In `.github/workflows/nogging-validate.yml`:
  - `on:` becomes `pull_request` plus `push` limited to `main` and `develop`; add `concurrency:` grouped by workflow and ref with `cancel-in-progress: true`;
  - one required job `checks` (Node 22, runner Python, `fetch-depth: 0`, `timeout-minutes: 15`) runs in series `npm ci`, `node bin/cli.js --help`, `npx openspec validate --all`, `scripts/test`, `scripts/acceptance.sh --mechanical` and `scripts/ci-security-gates.sh` `secrets`, `links` and `package`; `scripts/ci-security-gates.sh dependencies` runs last with `continue-on-error: true`;
  - `invariants` keeps its name and steps, runs on pull requests only with `timeout-minutes: 5`, adds `scripts/check-test-integrity "origin/${GITHUB_BASE_REF}" --enforce`, and takes the dependency review action as a step with `continue-on-error: true`;
  - `compatibility-oldest` runs only on a push to `main`: Node 18, Python 3.9, `npm ci`, `scripts/cli.test.sh`, `scripts/nogg.test.sh`;
  - the `compatibility` matrix and the `script-tests`, `installer`, `validate`, `acceptance`, `public-release-gates` and `dependency-review` jobs are removed; permissions stay `contents: read` and every action stays pinned.

  Update `workflow-security.test.sh` for the new jobs, the concurrency block, the advisory steps and the absent matrix. In `docs/compatibility.md`'s evidence policy, say that pull requests run the newest supported Node and Python, pushes to `main` the oldest pair, and the middle versions are not run in CI. In `CONTRIBUTING.md`'s CI section, name `checks` and `invariants` as the required checks and the dependency steps as advisory. The Lead must not push the branch without the workflow scope; on a refused push, signal blocked with the exact error so that the Product Owner can run `gh auth refresh -s workflow` or push it. List the new required check names for branch protection in the PR description.
  Tests: medium "One run per pull-request push" (the trigger and the concurrency block), "A dependency advisory does not fail the build" (both dependency steps advisory), "CI runs the mechanical subset" in `checks`, "The oldest supported runtimes are tested on main", plus the existing permissions and pin checks, all in `workflow-security.test.sh`.
  Check: scripts/workflow-security.test.sh. Branch chore/test-slimming-workflow.

## 2. Remove what repeats other tests (parallel, after SPEC-uo7q is integrated)

- [x] TASK-TSL-001 [standard] [~30 loc: test removal; production lines near zero (the `--exhaustive` flag goes), about 700 test lines change] No test file reruns another suite, isolation is proven once at the shared helper, and `scripts/test --exhaustive` is gone.
  Per design Decisions 2 (rule 1), 3, 5 and 6 and the modified test-isolation requirements. Owns `direct-planning-isolation.test.sh`, `direct-guard-isolation.test.sh`, `fixture-backend-pin.test.sh`, `installed-diagnostics.test.sh`, `test-environment.test.sh`, `scripts/lib/test-exhaustive.sh`, `scripts/test`, the `full` stage line in `.nogging/config.json`, `CONTRIBUTING.md`'s exhaustive paragraph and `docs/releasing.md` step 1. `direct-planning-isolation`: drop the three `agents-boundary` reruns, the `acceptance` rerun and the forced plan-begin rerun. Keep one `nogg.test.sh --boundary-only` run under the combined poisoned context with the listening broker sentinel (zero contacts), plus the execution-role refusal and the planning allow. Delete `direct-guard-isolation.test.sh`, and move its nested-cleanup idempotency case into `test-environment.test.sh`. `fixture-backend-pin`: drop the scratch checkout and the canary reruns. Keep the `copy_host_config` unit checks and the static guard. `installed-diagnostics`: drop the `scripts/test --only <shipped>` pass. Keep `init`, the installed docs link check, the helper diagnostics and the `doctor` FAIL without a traceback. When no `exhaustive_tests` caller is left, remove the helper, the flag, its usage text, and the `--exhaustive` in the `full` stage, `CONTRIBUTING.md` and `docs/releasing.md`. Measure before and after (Decision 3). Every removing commit carries `Test-Integrity:`.
  Tests: medium "Direct execution under a supervised session" (one poisoned `--boundary-only` run, sentinel zero contacts), "A fixture deliberately tests execution denial", "Host config selects herdr" through the static guard and helper checks, "A new suite copies the host config raw"; small "Shared cleanup is nested or has no matching variables" in `test-environment.test.sh`.
  Check: scripts/direct-planning-isolation.test.sh; scripts/fixture-backend-pin.test.sh; scripts/installed-diagnostics.test.sh; scripts/test-environment.test.sh; scripts/selftest-scope.test.sh. Branch test/test-slimming.

- [x] TASK-TSL-002 [standard] [~0 loc: test removal; about 2,100 test lines, above the test budget because most are whole-file deletions that need no line review] An installed copy is tested along one packed path in `cli.test.sh`, and no other test builds a package to rerun repository checks.
  Per design Decisions 2 (rule 2), 4 and 5. Owns `cli.test.sh`, `package-manifest.test.sh`, `session-herdr.test.sh`, `session-codex-receipt.test.sh` and the deleted files. Delete `packed-usage-gate`, `packed-antigravity-usage`, `packed-test-control`, `packed-dashboard`, `session-delivery-integration`, `release-smoke-test` and `release-artifacts` (all `.test.sh`). Fold into the packed block of `cli.test.sh`, then delete the source file:
  - from `session-payload-install`: user hook, `.agents/hooks.json` and skill preservation;
  - from `installer-file-mode`: the exec-bit sweep after `init` and the legacy update creating the recorder executable, run against the existing tarball;
  - from `release-lifecycle`: the legacy `.specforge/` to `.nogging/` migration only.

  Move `packed-dashboard`'s comparison of the docs assets with `scripts/dashboard` into `package-manifest`, without packing. In `cli.test.sh`, drop:
  - the packed "session wake" block;
  - the per-line systemd checks beyond one per unit plus `systemd-analyze`;
  - the second copy of the installed file list;
  - the consumer-runner checks beyond one phase;
  - the second orchestrator `init`.

  In `session-herdr`, drop the "packed install carries the suite" block. In `session-codex-receipt`, drop the `init`/`update` scratch install. Measure before and after.
  Tests: medium the kept packed path in `cli.test.sh`: pack, init, file list and require validation, manifest, update with a local edit, `--force`, `doctor` WARN, remove, plus the three folded cases; the dashboard asset comparison in `package-manifest`; the kept herdr and Codex receipt cases.
  Check: scripts/cli.test.sh; scripts/package-manifest.test.sh; scripts/session-herdr.test.sh; scripts/session-codex-receipt.test.sh. Branch perf/test-slimming.

- [x] TASK-TSL-003 [standard] [~0 loc: test removal; about 2,000 test lines, above the test budget because they are whole-file deletions] Suites that never run in CI and repeat checks made elsewhere are gone, and the one unwired Python test that guards the integrity rule runs.
  Per design Decision 2 (rule 3). Owns the deleted files and `check-test-integrity.test.sh`. Delete:
  - `packed-model-selection.test.sh`, `packed-session-launch.test.sh` and `loop-launch.test.sh` (skip in CI without user namespaces);
  - `packed-token-usage.test.sh` (skips without Dolt);
  - `session-liveness-acceptance.test.sh` (skips without user namespaces);
  - `scripts/lib/testing_ci_test.py`, which no wrapper runs and `doctor-ci-check.test.sh` covers end to end.

  Wire `scripts/lib/testing_diff_test.py` into `check-test-integrity.test.sh`, so the per-language skip and assertion detection is tested. Keep `openspec-sandbox`, `pi-live-guard` and `token-usage-sync-cli`: they guard K1 or K5 on a real host. Make sure each prints why it skips. Note in the Bead which host run, if any, still exercised the deleted suites.
  Tests: small the wired `testing_diff_test.py` cases run inside `check-test-integrity.test.sh` and fail it on a failure; medium the existing integrity cases.
  Check: scripts/check-test-integrity.test.sh; scripts/openspec-sandbox.test.sh; scripts/doctor-ci-check.test.sh. Branch chore/test-slimming-never-run.

## 3. Cut to the keep list (parallel, after SPEC-uo7q is integrated)

- [x] TASK-TSL-004 [standard] [~0 loc: test removal; about 2,000 test lines] Model, effort, tier and routing keep their in-process unit tests, the injection-safe model argument per agent and the routing and usage refusals; the other launch suites go.
  Per design Decisions 2 (rule 5) and 11: not a main flow. Owns `session-effort`, `session-tier`, `session-tier-overrides`, `session-models`, `session-model-forwarding`, `session-model-record`, `session-routing`, `session-usage-collection`, `model-selection`, `model-selection-overrides` and `model-selection-drift` (all `.test.sh`).
  - Delete `session-tier`, `session-tier-overrides`, `session-models`, `session-model-record`, `session-usage-collection`, `model-selection-overrides` and `model-selection-drift`.
  - `session-effort`: keep only the in-process selection and validation block.
  - `session-model-forwarding`: keep the metacharacter end-to-end per agent (injection safety), the stale-helper refusal once and the wrapper fail-closed.
  - `session-routing`: keep binary missing, authority, model not allowed, unrouted and the quota exit 75; `lib/agent_routing_test.py` keeps the variants.
  - `model-selection`: keep "the shipped table is valid" and "an invalid table is refused".

  Measure before and after.
  Tests: small the selection, validation and routing unit blocks unchanged; medium the metacharacter model passed verbatim per agent, "stale helper refused", the routing refusals, the quota exit 75.
  Check: scripts/session-effort.test.sh; scripts/session-model-forwarding.test.sh; scripts/session-routing.test.sh; scripts/model-selection.test.sh; scripts/agent-routing.test.sh. Branch refactor/test-slimming.

- [x] TASK-TSL-005 [standard] [~0 loc: test removal; about 1,800 test lines] Prompt delivery keeps one end-to-end suite each for send, Codex queueing and kickoff, and its variant and detail files go.
  Per design Decisions 2 (rules 4 and 5) and 11. Owns `session-submit-policy`, `session-codex-queue-delivery`, `session-kickoff-delivery`, `session-observability`, `session-input-ready`, `session-nudge-clear`, `session-nudge-placeholder`, `session-nudge-agents`, `session-codex-startup-turn`, `session-composer-clip`, `session-paste-placeholder`, `session-codex-queue-busy`, `session-codex-paste-placeholder` and `session-delivery-docs` (all `.test.sh`).
  - Fold into `session-submit-policy` one clipped-suffix accepted and "a pre-existing placeholder is foreign", and into `session-codex-queue-delivery` one busy refusal followed by one queued send. Then delete `session-composer-clip`, `session-paste-placeholder`, `session-codex-queue-busy`, `session-codex-paste-placeholder`, `session-delivery-docs`, `session-nudge-placeholder`, `session-nudge-agents` and `session-codex-startup-turn`.
  - `session-submit-policy`: one Enter, one owned retry, foreign text refused, a placeholder-only composer executes nothing.
  - `session-codex-queue-delivery`: busy refuses then queues once, accepted-but-unverified fails, no requeue.
  - `session-kickoff-delivery`: tmux only; kickoff is idempotent and a crash leaves it pending.
  - `session-observability`: the Auto-update-failed regression, one fixture per state and `watch --once`.
  - `session-input-ready`: one hung read cut off, one bad timing value.
  - `session-nudge-clear`: one tmux clear case.

  Measure before and after.
  Tests: medium "one Enter, one owned retry, foreign text refused"; "Codex busy refuses, then queues once"; "kickoff is idempotent and a crash leaves it pending"; one fixture per observability state; one hung read cut off.
  Check: scripts/session-submit-policy.test.sh; scripts/session-codex-queue-delivery.test.sh; scripts/session-kickoff-delivery.test.sh; scripts/session-observability.test.sh; scripts/session-input-ready.test.sh; scripts/session-nudge-clear.test.sh. Branch fix/test-slimming.

- [x] TASK-TSL-006 [standard] [~0 loc: test removal; about 1,000 test lines] Session launch and stop keep their safety cases, and logging, recording, hooks and herdr detail keep one case each.
  Per design Decisions 1 (K2, K3, K5), 2 (rule 5) and 11. Owns `session.test.sh`, `session-guard`, `session-signals`, `session-hooks`, `session-log-writer`, `session-pty-recorder`, `session-launch-agent-binary`, `session-herdr-root-pane` and `session-backend-herdr` (all `.test.sh`).
  - `session.test.sh`: keep the lifecycle, rollback, collision, stop and kill escalation, cleanup, reap, secret redaction, profile floor, orchestrator rules, dependency refusals and startup failures; three of the twelve contract defects (missing launch, stale version, sandbox), one profile-mismatch reject, one Codex and one Pi mapping; drop the log-writer rotation scenario.
  - `session-guard`: drop its second run of `session_signals_test.py`, cut the capability matrix to four calls, drop the stop-guard edge cases and the hook wiring assert. Keep the completion-check gaps, the bounded continue, the cross-session stop refusal, the Bead ownership refusals and the sandboxed launch refusal.
  - `session-signals`: one signal written and read, plus its unit file.
  - Delete `session-launch-agent-binary`.
  - `session-hooks`: the install and one malformed refusal.
  - `session-log-writer`: one UTF-8 split and one rotation.
  - `session-pty-recorder`: one record and replay.
  - `session-herdr-root-pane`: "the operator pane is not closed" only.
  - `session-backend-herdr`: launch, stop and the unsafe socket refusal.

  Measure before and after.
  Tests: medium launch, stop, kill escalation and cleanup; "the profile floor denies the floor commands"; "a worktree cannot stop another session"; seeded secrets redacted; one UTF-8 split; "the operator pane is not closed".
  Check: scripts/session.test.sh; scripts/session-guard.test.sh; scripts/session-signals.test.sh; scripts/session-hooks.test.sh; scripts/session-log-writer.test.sh; scripts/session-pty-recorder.test.sh; scripts/session-herdr-root-pane.test.sh; scripts/session-backend-herdr.test.sh. Branch chore/test-slimming-session-lifecycle.

- [x] TASK-TSL-007 [standard] [~0 loc: test removal; about 2,000 test lines] Frozen features keep one end-to-end path (a Lead from kickoff to merged) plus their floor and privacy checks; their other command-level suites go.
  Per design Decisions 1 (K2, K3), 2 and 11. These are frozen features: this task adds nothing and changes no behaviour. Owns `session-pause`, `session-warm`, `session-dispatch`, `session-wake-digest`, `session-wake-integration`, `session-loop-role`, `loop-tick`, `loop-codex-launch`, `loop-config`, `loop-doctor`, `antigravity-usage`, `pi-usage`, `pi-lifecycle`, `pi-extensions-launch`, `pi-ext` and `pi-extensions-lint` (all `.test.sh`).
  - `session-pause`, `session-warm`, `session-dispatch` and `session-wake-digest`: reduce each to running its in-process unit file (no launches, no real socket); keep "secrets never reach the digest".
  - `session-wake-integration`: only "a Lead from kickoff to merged" on a private socket.
  - Delete `loop-tick`, `loop-doctor`, `antigravity-usage`, `pi-lifecycle`, `pi-extensions-launch` and `pi-extensions-lint`.
  - `session-loop-role`: the floor deny and the read-only checks for one agent.
  - `loop-codex-launch`: the restricted run only.
  - `loop-config`: the secret and address rejection only.
  - `pi-usage`: "auth.json is never read" and the over-cap exit 75.
  - `pi-ext`: install and remove, and the `auth.json` privacy check.

  Measure before and after.
  Tests: small the unit files `session_pause_test.py`, `session_warm_test.py`, `session_dispatch_test.py` and `session_wake_test.py` unchanged; medium "a Lead from kickoff to merged" on a private socket, secrets never reach the digest, the loop floor deny, the Pi exit 75, "auth.json is never read".
  Check: scripts/session-wake-integration.test.sh; scripts/session-pause.test.sh; scripts/session-warm.test.sh; scripts/session-dispatch.test.sh; scripts/session-wake-digest.test.sh; scripts/session-loop-role.test.sh; scripts/loop-codex-launch.test.sh; scripts/loop-config.test.sh; scripts/pi-usage.test.sh; scripts/pi-ext.test.sh. Branch chore/test-slimming-frozen-features.

- [x] TASK-TSL-008 [standard] [~0 loc: test removal; about 1,600 test lines] The usage gate keeps its refusal and concurrency rules and the usage cache its privacy; usage display and installer output suites go.
  Per design Decisions 1 (K3, K6), 2 (rules 4 and 5) and 11. Owns `usage-gate`, `usage-statusline`, `usage-unknown-visibility`, `usage-hints`, `usage-history`, `usage-ledger-compatibility`, `usage-codex-scan`, `token-usage-cli`, `token-usage-report` (with `scripts/lib/token_usage_report_test.py`), `installer-preflight`, `installer-next-steps`, `installer-output`, `manifest-doctor`, `bootstrap-wizard`, `bootstrap-summary` and `compatibility` (all `.test.sh`).
  - Delete `usage-unknown-visibility`, `usage-hints`, `usage-history`, `usage-ledger-compatibility`, `usage-codex-scan`, `installer-next-steps`, `installer-output`, `manifest-doctor` and `bootstrap-wizard`.
  - `usage-gate`: the unit block, over-cap exit 75 with nothing created, bad config refused, concurrent launches admitting one.
  - `usage-statusline`: the 0700/0600 modes with no secret in the cache, one install and uninstall round trip.
  - `token-usage-cli`: one refusal. `token_usage_report_test.py`: about 10 splitting and clipping cases.
  - `installer-preflight`: the hanging probe bounded and one refusal.
  - `bootstrap-summary`: "no installs" and "no credential-shaped output".
  - `compatibility`: the platform refusal only.

  Measure before and after.
  Tests: small the usage unit block unchanged; medium over-cap exit 75 with no side effect, one concurrent admission, the cache modes and no secret in the cache, "bootstrap prints no credential-shaped output", the hanging preflight probe bounded.
  Check: scripts/usage-gate.test.sh; scripts/usage-statusline.test.sh; scripts/usage-reservations.test.sh; scripts/token-usage-cli.test.sh; scripts/token-usage-report.test.sh; scripts/installer-preflight.test.sh; scripts/bootstrap-summary.test.sh; scripts/compatibility.test.sh. Branch chore/test-slimming-usage-install.

- [x] TASK-TSL-009 [standard] [~0 loc: test removal; about 1,100 test lines] Each OpenSpec-boundary, command-floor and orchestrator-lock rule is checked once per runtime, and its duplicate layers are gone.
  Per design Decisions 1 (K1, K2, K5), 2 (rules 1 and 5) and 11. Owns `nogg.test.sh`, `agents-boundary`, `agy-guard`, `agy-guard-web-search`, `pi-guard`, `pi-planning-boundary`, `orchestrator`, `orchestrator-lock`, `orchestrator-canonical-lock`, `orchestrator-permissions-template`, `planning-launch-profile`, `task-done-broker`, `task-done-mixed-broker`, `scoped-mapping`, `sync-health`, `worktree-rebase`, `worktree-rebase-conflict`, `agent-routing` and `commit-identity` (all `.test.sh`).
  - Move the "absolute `openspec/` path blocked" case from `agents-boundary` into `nogg.test.sh`'s `twb-guard`, then delete `agents-boundary`. The specialist-file prose lint goes with it.
  - Fold `agy-guard-web-search` into `agy-guard`: the fixture replay, the empty-query deny, the unknown tool, the hostile name and the unechoed floor reason. Delete it.
  - In `agy-guard`, run the floor list under one authority. Cut the malformed lock, bad config and fixture replay variants to one or two each.
  - `pi-planning-boundary`: two malformed lock records and two roles.
  - `pi-guard`: drop the OpenSpec predicate block (`pi-planning-boundary` owns it) and the filler allows.
  - Fold the old-broker refusal from `task-done-mixed-broker` into `task-done-broker`, and the damaged-health case from `sync-health` into `scoped-mapping`. Delete both.
  - `nogg.test.sh`: keep task-done, every `twb-*`, discoveries, the sync mirror and its no-op rerun, the permanent failure record, archive, recover clean, LIMBO, lock and readonly, the sync-safety held planning lock and `--boundary-only`. Drop the doctor NOTE variants and the recover, sync and retry variants listed in the analysis.
  - `orchestrator`: drop the lock section (`orchestrator-lock` owns it), `restart --supervisor-only` and the status detail.
  - `orchestrator-lock`: drop the legacy-lock and foreign-namespace variants.
  - `orchestrator-canonical-lock`: drop the report and leftover sections.
  - `orchestrator-permissions-template`: drop the simulated-drift checks of the checker.
  - `planning-launch-profile`: keep the CLI refusals and two integration variants.
  - `worktree-rebase`: drop the conflict block (`worktree-rebase-conflict` owns it). In `worktree-rebase-conflict`, drop the pause-less abort and continue.
  - `agent-routing`: reduce to running its unit file `lib/agent_routing_test.py`.
  - `commit-identity`: keep only the planning-writer identity case.
  - `orchestrator`: also cut to one run, one status and one stop.
  - `planning-launch-profile`: the CLI refusals only (overrides the bullet above).

  Measure before and after.
  Tests: medium the OpenSpec write refused per runtime (Claude hook in `twb-guard` including the absolute path, the Antigravity guard, the Pi extension); the floor denied per family; "a live orchestrator lock holder is refused, a dead one reclaimed"; "a linked worktree refuses an orchestrator run"; "an old broker refuses and ticks nothing"; the planning allow and the execution deny.
  Check: scripts/nogg.test.sh; scripts/agy-guard.test.sh; scripts/pi-guard.test.sh; scripts/pi-planning-boundary.test.sh; scripts/orchestrator.test.sh; scripts/orchestrator-lock.test.sh; scripts/orchestrator-canonical-lock.test.sh; scripts/orchestrator-permissions-template.test.sh; scripts/planning-launch-profile.test.sh; scripts/task-done-broker.test.sh; scripts/scoped-mapping.test.sh; scripts/worktree-rebase.test.sh; scripts/worktree-rebase-conflict.test.sh; scripts/agent-routing.test.sh; scripts/commit-identity.test.sh. Branch docs/test-slimming.

- [x] TASK-TSL-010 [standard] [~0 loc: test removal; about 1,800 test lines] The dashboard keeps every authentication and privacy rule and one loopback serve path, and test control and doctor keep one path per check; dashboard display tests go.
  Per design Decisions 1 (K3, K4), 2 (rule 5) and 11. Owns `dashboard-server.test.sh`, `dashboard.test.sh` and every `scripts/lib/dashboard_*_test.py`, plus `nogg-test`, `nogg-test-nightly`, `nogg-test-report`, `doctor-herdr`, `doctor-ci-check` and `herdr-stub` (all `.test.sh`).
  - Keep `dashboard_security_test.py`, `dashboard_model_test.py` and `dashboard_shell_test.py` whole, and the summary API test as the one happy path. `dashboard_sources_test.py` and `dashboard_data_test.py`: their privacy cases only.
  - `dashboard_server_test.py`: keep every token, host, origin, path, limiter, log and pairing rule; drop gzip, QR, LAN print, slow-client, many-clients and rotation-race variants.
  - `dashboard_service_test.py`: consent and refusals only.
  - Delete `dashboard_graph_test.py`, `dashboard_tokens_test.py` and the `cache`, `metrics`, `usage_metrics`, `table`, `client`, `usage`, `usage_panels`, `detail` and `graph_api` unit files.
  - `dashboard-server.test.sh`: the loopback start and stop, the public and wildcard refusal, rotate-token, the network refusal for a supervised session, consented enable, Lead refusals, the service exit 78 without consent, and pairing.
  - `nogg-test`: one configured stage with its record, the failing exit code, the denied command 77 and "the budget never kills". `nogg-test-nightly`: the failure case. `nogg-test-report`: the integrity cases.
  - Delete `doctor-herdr`. `doctor-ci-check`: two cases. `herdr-stub`: CLI parity and the socket mode.

  Measure before and after.
  Tests: small the dashboard security, model and shell unit files unchanged; "no token is ever printed or logged"; "a wrong host or origin is refused" (relates to the open `chore/dashboard-host-test` fix: do not change that case); medium the CLI bind refusals, pairing mint, redeem and replay refused, "a Lead cannot mint or disable", one test stage with its record, the nightly failure.
  Check: scripts/dashboard.test.sh; scripts/dashboard-server.test.sh; scripts/nogg-test.test.sh; scripts/nogg-test-nightly.test.sh; scripts/nogg-test-report.test.sh; scripts/doctor-ci-check.test.sh; scripts/herdr-stub.test.sh. Branch feat/test-slimming.

- [x] TASK-TSL-011 [standard] [~0 loc: test removal; about 1,800 test lines] Documentation tests check only the planning order, the launch prompts and the security statements; other wording tests go.
  Per design Decisions 2 (rule 4), 7 and 11. Owns:
  - to delete: `acceptance.test.sh` (the CI `acceptance` job runs the same command), `installation-docs`, `readme-structure`, `changelog-format`, `docs-herdr-foreign-note`, `cutover-checklist`, `loop-docs`, `install-surface-consistency`, `planning-docs` and `nogging-identity`;
  - to trim: `commands`, `docs-site`, `runtime-guidance-docs`, `legal`, `public-tree`, `package-publication`, `ci-security-gates`, `task-sizing`, `run-quiet` and `release-check` (all `.test.sh`).

  Changes:
  - Fold `planning-docs`' ordering checks into `commands.test.sh`: plan-begin before any OpenSpec write, `plan-end` before the worktree cleanup, and the planning lock not taken on someone's behalf, in the `/plan` files of every runtime and the planning launch prompt. Then delete `planning-docs`.
  - `commands.test.sh`: keep only the folded planning-order checks and "discovery-review and sync-now never write OpenSpec".
  - `docs-site`: keep the privacy block and the consumer-copied link check; drop the site cosmetics.
  - `runtime-guidance-docs`: keep the launch-prompt contracts and the `security-model.md` phrases.
  - `legal`: the licence text only. `public-tree`: the private-path grep only. `package-publication`: drop the `npm pack` and `npm publish` dry-runs (`package-manifest` owns those).
  - `ci-security-gates`: the negative fixtures only (the CI `checks` job runs the gates on the real repository).
  - `task-sizing`: the defaults and "never FAIL".
  - `run-quiet`: keep the contract and one signal.
  - `release-check`: write to its temporary directory instead of a fixed `/tmp/rc_out`.

  Measure before and after.
  Tests: medium "the `/plan` files take the lock before writing and run plan-end before cleanup" for every runtime; "discovery-review and sync-now never write OpenSpec"; the launch-prompt contract phrases; the docs-site privacy block; the licence text; `release-check` refusals.
  Check: scripts/commands.test.sh; scripts/docs-site.test.sh; scripts/runtime-guidance-docs.test.sh; scripts/legal.test.sh; scripts/public-tree.test.sh; scripts/package-publication.test.sh; scripts/ci-security-gates.test.sh; scripts/task-sizing.test.sh; scripts/run-quiet.test.sh; scripts/release-check.test.sh; scripts/security-docs.test.sh. Branch chore/test-slimming-wording.

## 4. Trim to the budget and keep it small (after the removals)

- [x] TASK-TSL-014 [standard] [~0 loc: test removal; the test lines are set by measurement, above the test budget only if whole files go] The `scripts/test` step of the one required CI job finishes in under 4 minutes of wall time, unsharded: files and cases outside the keep list are cut, slowest first, until it fits, and the Console's packed check joins the one packed path.
  Per design Decisions 4, 11 and 12 (revised 2026-12-11 after the blocking discovery on this Bead: the keep list needs about 307 s in series against a 210 s serial target). Starts after 001 to 011 are integrated into `develop`. Owns every `scripts/*.test.sh` and `scripts/lib/*_test.py` outside Decision 11's keep list, plus `scripts/packed-console.test.sh`; touches no keep-list check.
  - The budget is the wall time of the `scripts/test` step in the `checks` job, run as `scripts/test` runs it today (parallel on the runner's CPUs, one job, no shards). Target 3.5 minutes (210 s) for headroom. Take the before figure from the latest `checks` log on `develop` and the per-file serial times from `scripts/test --jobs 1 --timings` on the host; record both in the Bead.
  - Cut, slowest first, every file or case outside the keep list that Decision 12 does not keep, until the projected step time is under 3.5 minutes; stop cutting once it fits.
  - `ceremony-lite`, `-install`, `-cli`, `-quick`: keep the refusal of a lite or quick change outside a planning session or under `always-full`, and in-process unit cases under a second each; the other command-level cases go.
  - `console`, `console-api`, `console-tickets`: keep authentication, login codes, CSRF, grants, the write gate, the allow-listed verbs and the privacy cases (K3, K4), and in-process unit cases; display-only command-level cases go. Fold `packed-console.test.sh`'s Console start (the installed `nogg console` serves its login page on loopback, and the version comes from the install record) into `cli.test.sh`'s one packed path, and delete `packed-console.test.sh`.
  - `token-usage-sync`, `-store`, `-adapters`: keep only the credential and secret refusal cases.
  - If the keep list alone does not fit the step budget, stop and record a blocking discovery with the measured numbers; never cut a keep-list check.
  - Every removing commit carries `Test-Integrity:` naming Decision 11 or 12; the Bead's discovery note lists every removed file and case.
  Tests: medium the keep-list suites stay green: the write boundary in `nogg.test.sh`, session launch and stop in `session.test.sh`, install and update plus the folded Console start in `cli.test.sh`, plan to cleanup in `worktree-workflow.test.sh`; the pull request's own `checks` log shows the `scripts/test` step under 4 minutes.
  Check: scripts/nogg.test.sh; scripts/session.test.sh; scripts/cli.test.sh; scripts/worktree-workflow.test.sh. Branch chore/test-slimming-budget.

- [x] TASK-TSL-012 [standard] [~150 loc: below the range on purpose; policy text, the reviewer checklist and one static check, landing after the removals so that the check passes] The test policy and a static suite-shape check stop reruns, packed reruns, wording tests and variant matrices from coming back, and the repository states its CI time budget with measured numbers.
  Per design Decisions 3, 8 and 11 and the modified and added test-policy requirements. In `docs/testing-policy.md`, add the framework-neutral section "Keep the suite small" with the six rules of Decision 8, keeping the file short. `update` ships it to consumers unchanged in mechanism. Add the four test-value items to `.claude/agents/code-reviewer.md`. Add `scripts/suite-shape.test.sh`:
  - it fails, naming the file, when a `*.test.sh` invokes another `*.test.sh`;
  - it fails, naming the file, when a file other than `cli.test.sh` runs `npm pack` without `--dry-run`;
  - `scripts/test` itself is allowed, and any other exemption goes in an in-file allow-list with a reason per entry.

  In `CONTRIBUTING.md`:
  - state the budget: pull-request CI under 5 minutes wall time and the `scripts/test` step of the `checks` job under 4 minutes of wall time, in one job without shards;
  - require a header comment naming the keep class or feature in a new test file;
  - record the measured `scripts/test` step time, the file count and the host's serial total (`scripts/test --jobs 1`, for information) from a CI run on `develop` after TASK-TSL-014, with the run link.

  Add a CHANGELOG.md [Unreleased] entry for the slimmer suite and the policy section.
  Tests: small "A test file runs another test file" fails and names it, "A second packed install" fails and names it, the dry-run and the allow-listed exemption pass, the real tree passes; medium "Update refreshes the policy" through the existing installer check of the shipped policy.
  Check: scripts/suite-shape.test.sh; scripts/cli.test.sh; scripts/package-manifest.test.sh. Branch chore/test-slimming-policy.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
014<-001; 014<-002; 014<-003; 014<-004; 014<-005; 014<-006; 014<-007; 014<-008; 014<-009;
014<-010; 014<-011; 012<-014 (012 keeps its earlier edges to 001 to 011); and 001 to 011 <-
SPEC-uo7q. 013 has no edge.

- 013 is first and ready at once: it edits only the workflow, `workflow-security.test.sh`,
  `docs/compatibility.md` and `CONTRIBUTING.md`'s CI section, and no task edits those. Its earlier
  edges to 001 and to SPEC-uo7q are removed: it no longer touches `scripts/test`.
- 001 to 011 are independent and start in parallel. Each owns its files (design Decision 5).
- Every task from 001 to 011 also depends on SPEC-uo7q (`chore/test-reduction`, an orchestrator
  Bead outside this change), because each edits the files uo7q edits. Before allocating, also
  verify that uo7q's commits are in `develop`: a closed Bead alone is not enough.
- 014 needs every removal integrated, because it measures what is left and owns the files nobody
  else owns.
- 012 needs 014: its suite-shape check fails while a rerun or a second packed file is left, and it
  records the measured totals. 012 also edits `CONTRIBUTING.md`, after 013's CI paragraph.

Branches: chore/test-slimming-workflow 013, test/ 001, perf/ 002, chore/test-slimming-never-run
003, refactor/ 004, fix/ 005, chore/test-slimming-session-lifecycle 006,
chore/test-slimming-frozen-features 007, chore/test-slimming-usage-install 008, docs/ 009, feat/
010, chore/test-slimming-wording 011, chore/test-slimming-budget 014, chore/test-slimming-policy
012. The type-prefixed branches end in `/test-slimming`. Parallel worktrees never share a branch.

## Execution contract

- Read only your task line, the design Decisions it names and the matching requirement.
- Implement the change as described here; do not edit OpenSpec. Record plan-relevant findings as
  discoveries.
- Every commit that removes a test or assertion carries `Test-Integrity: <rule and reason>`, and
  the Bead gets a `discovery` note naming what went and where its behaviour stays.
- Run only the suites in the task's `Check:` plus the files you touched
  (`./scripts/nogg test changed|commit|bead`). Do not run the full suite.
- Record before and after timings (design Decision 3) and every commit SHA in the Bead note.
- Commit → push → PR against `develop` → only then `bd close` and `./scripts/nogg task-done`.
- No feature work in the frozen areas (AGENTS.md *Feature freeze*). These tasks only remove tests.
