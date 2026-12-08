## 1. Remove what repeats other tests (parallel, after SPEC-uo7q is integrated)

- [ ] TASK-TSL-001 [standard] [~30 loc: test removal; production lines near zero (the `--exhaustive` flag goes), about 700 test lines change] No test file reruns another suite, isolation is proven once at the shared helper, and `scripts/test --exhaustive` is gone.
  Per design Decisions 2 (rule 1), 3, 5 and 6 and the modified test-isolation requirements. Owns `direct-planning-isolation.test.sh`, `direct-guard-isolation.test.sh`, `fixture-backend-pin.test.sh`, `installed-diagnostics.test.sh`, `test-environment.test.sh`, `scripts/lib/test-exhaustive.sh`, `scripts/test`, the `full` stage line in `.nogging/config.json`, `CONTRIBUTING.md`'s exhaustive paragraph and `docs/releasing.md` step 1. `direct-planning-isolation`: drop the three `agents-boundary` reruns, the `acceptance` rerun and the forced plan-begin rerun. Keep one `nogg.test.sh --boundary-only` run under the combined poisoned context with the listening broker sentinel (zero contacts), plus the execution-role refusal and the planning allow. Delete `direct-guard-isolation.test.sh`, and move its nested-cleanup idempotency case into `test-environment.test.sh`. `fixture-backend-pin`: drop the scratch checkout and the canary reruns. Keep the `copy_host_config` unit checks and the static guard. `installed-diagnostics`: drop the `scripts/test --only <shipped>` pass. Keep `init`, the installed docs link check, the helper diagnostics and the `doctor` FAIL without a traceback. When no `exhaustive_tests` caller is left, remove the helper, the flag, its usage text, and the `--exhaustive` in the `full` stage, `CONTRIBUTING.md` and `docs/releasing.md`. Measure before and after (Decision 3). Every removing commit carries `Test-Integrity:`.
  Tests: medium "Direct execution under a supervised session" (one poisoned `--boundary-only` run, sentinel zero contacts), "A fixture deliberately tests execution denial", "Host config selects herdr" through the static guard and helper checks, "A new suite copies the host config raw"; small "Shared cleanup is nested or has no matching variables" in `test-environment.test.sh`.
  Check: scripts/direct-planning-isolation.test.sh; scripts/fixture-backend-pin.test.sh; scripts/installed-diagnostics.test.sh; scripts/test-environment.test.sh; scripts/selftest-scope.test.sh. Branch test/test-slimming.

- [ ] TASK-TSL-002 [standard] [~0 loc: test removal; about 2,100 test lines, above the test budget because most are whole-file deletions that need no line review] An installed copy is tested along one packed path in `cli.test.sh`, and no other test builds a package to rerun repository checks.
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

- [ ] TASK-TSL-003 [standard] [~0 loc: test removal; about 2,000 test lines, above the test budget because they are whole-file deletions] Suites that never run in CI and repeat checks made elsewhere are gone, and the one unwired Python test that guards the integrity rule runs.
  Per design Decision 2 (rule 3). Owns the deleted files and `check-test-integrity.test.sh`. Delete:
  - `packed-model-selection.test.sh`, `packed-session-launch.test.sh` and `loop-launch.test.sh` (skip in CI without user namespaces);
  - `packed-token-usage.test.sh` (skips without Dolt);
  - `session-liveness-acceptance.test.sh` (skips without user namespaces);
  - `scripts/lib/testing_ci_test.py`, which no wrapper runs and `doctor-ci-check.test.sh` covers end to end.

  Wire `scripts/lib/testing_diff_test.py` into `check-test-integrity.test.sh`, so the per-language skip and assertion detection is tested. Keep `openspec-sandbox`, `pi-live-guard` and `token-usage-sync-cli`: they guard K1 or K5 on a real host. Make sure each prints why it skips. Note in the Bead which host run, if any, still exercised the deleted suites.
  Tests: small the wired `testing_diff_test.py` cases run inside `check-test-integrity.test.sh` and fail it on a failure; medium the existing integrity cases.
  Check: scripts/check-test-integrity.test.sh; scripts/openspec-sandbox.test.sh; scripts/doctor-ci-check.test.sh. Branch chore/test-slimming-never-run.

## 2. Cut variant matrices to representatives (parallel, after SPEC-uo7q is integrated)

- [ ] TASK-TSL-004 [standard] [~0 loc: test removal; about 1,200 test lines] Model, effort, tier and routing precedence is tested once per rule: the variants live in the unit tests, and each launch path keeps one representative.
  Per design Decisions 1 (K7) and 2 (rule 5). Owns `session-effort`, `session-tier`, `session-tier-overrides`, `session-models`, `session-model-forwarding`, `session-model-record`, `session-routing`, `session-usage-collection`, `model-selection`, `model-selection-overrides` and `model-selection-drift` (all `.test.sh`).
  - `session-effort`: keep the in-process selection and validation block (it covers every invalid value). Per agent, keep one profile level, one CLI level, one invalid value, one Codex level forwarded, the turbo, over-profile and resume cases, the provenance list and the legacy records. Drop the per-level loops and the copies of `session-tier`'s Codex cases.
  - `session-tier`: one launch per agent plus the precedence and refusal cases that are not elsewhere.
  - `session-models`: fold its unit block, the Pi profile and override, and three refusals into `session-model-forwarding`, then delete the file.
  - `session-model-forwarding`: keep the metacharacter end-to-end per agent (injection safety), the stale-helper refusal once and the wrapper fail-closed. One loop value each.
  - `session-tier-overrides`: keep the override, explicit-over-override, no-tier, malformed-with-remedy and both resume cases.
  - `session-model-record`: keep the Claude override, the legacy runtime default and the pre-existing record.
  - `session-routing`: keep the cases listed in the analysis as staying: binary missing, all skipped, authority, backend unavailable, model not allowed, one herdr routed launch, quota and quota-all exit 75, pin allow, off-list, unrouted, entry selection, resume. Drop the variants that `lib/agent_routing_test.py` or `usage-gate.test.sh` already cover.
  - `session-usage-collection`: drop the explicit-complexity and tier snapshot launches.
  - `model-selection`: fold two checks from `model-selection-overrides` and delete it. Drop the docs and prompt prose checks and the lookup variants.
  - `model-selection-drift`: drop the malformed-cache loop, the override NOTE block and the version constant check.

  Measure before and after.
  Tests: small the existing unit blocks unchanged (selection, validation, routing schema); medium one launch per agent per rule as listed, "stale helper refused", the metacharacter model verbatim per agent, the quota exit 75, one override per agent, both resume paths.
  Check: scripts/session-effort.test.sh; scripts/session-tier.test.sh; scripts/session-tier-overrides.test.sh; scripts/session-model-forwarding.test.sh; scripts/session-model-record.test.sh; scripts/session-routing.test.sh; scripts/session-usage-collection.test.sh; scripts/model-selection.test.sh; scripts/model-selection-drift.test.sh; scripts/lib/agent_routing_test.py. Branch refactor/test-slimming.

- [ ] TASK-TSL-005 [standard] [~0 loc: test removal; about 1,000 test lines] Prompt delivery keeps one representative suite each for send, Codex queueing and kickoff, and its variant files are folded in.
  Per design Decisions 1 (K7) and 2 (rules 4 and 5). Owns `session-submit-policy`, `session-codex-queue-delivery`, `session-kickoff-delivery`, `session-observability`, `session-input-ready`, `session-nudge-clear`, `session-nudge-placeholder`, `session-nudge-agents`, `session-codex-startup-turn` and the folded or deleted files (all `.test.sh`).
  - Into `session-submit-policy`: fold one clipped-suffix accepted and one same-height foreign refused from `session-composer-clip`, and from `session-paste-placeholder` the cases "placeholder on a verified-empty composer is ours" and "a pre-existing placeholder is foreign". Delete both files.
  - Into `session-codex-queue-delivery`: fold one busy refusal plus poll-until-idle-then-queue-once from `session-codex-queue-busy`, and the clean-baseline collapsed-token case from `session-codex-paste-placeholder`. Delete both files.
  - Delete `session-delivery-docs`.
  - `session-kickoff-delivery`: drop the herdr repeat, the Antigravity stop-hook kickoff, the Pi direct case and the earlier-launch-record case.
  - `session-observability`: keep the Auto-update-failed regression, one fixture per state, `pending_input_text`, `watch --once`, the Codex queue send, `emit` and its refusal, the Layer 2 fallback, the nudge clear and empty pane, kickoff composed and without a Bead, `launch --kickoff`, sweep and doctor. Drop the doc grep, the classifier and duration variants, the "raises after one retry" timeout case, the message-override pairs and the hook-merge assert (`session-signals` owns it).
  - `session-input-ready`: one hung read instead of four, and one bad value per timing key.
  - `session-nudge-clear` and `session-nudge-placeholder`: tmux only; drop the herdr, Codex-queue and legacy-Pi repeats.

  Measure before and after.
  Tests: medium "one Enter, one owned retry, foreign text refused" for send; "Codex busy refuses, then queues once"; "kickoff is idempotent and a crash leaves it pending"; one fixture per observability state; one hung read cut off; "placeholder-only composer executes nothing".
  Check: scripts/session-submit-policy.test.sh; scripts/session-codex-queue-delivery.test.sh; scripts/session-kickoff-delivery.test.sh; scripts/session-observability.test.sh; scripts/session-input-ready.test.sh; scripts/session-nudge-clear.test.sh; scripts/session-nudge-placeholder.test.sh. Branch fix/test-slimming.

- [ ] TASK-TSL-006 [standard] [~0 loc: test removal; about 700 test lines] Session lifecycle, guard and logging keep their safety cases, and their edge-case matrices are cut.
  Per design Decisions 1 (K2, K3, K5) and 2 (rule 5). Owns `session.test.sh`, `session-guard`, `session-signals`, `session-hooks`, `session-log-writer`, `session-pty-recorder`, `session-launch-agent-binary`, `session-herdr-root-pane` and `session-backend-herdr` (all `.test.sh`).
  - `session.test.sh`: three of the twelve contract defects (missing launch, stale version, sandbox), one profile-mismatch reject; drop the log-writer rotation scenario (`session-log-writer` owns it). Keep the lifecycle, rollback, collision, stop and kill escalation, cleanup, reap, secret redaction, profile floor, codex and pi mapping, orchestrator rules, dependency refusals and startup failures.
  - `session-guard`: drop its second run of `session_signals_test.py` (`session-signals` runs it), cut the capability matrix to four calls, drop the stop-guard edge cases and the hook wiring assert. Keep the completion-check gaps, the bounded continue, the cross-session stop refusal, the Bead ownership refusals and the sandboxed launch refusal.
  - `session-signals`: drop the source grep and the signal argument variants.
  - `session-hooks`: drop the older- and missing-`nogg` cases, the app-server timing case and all but one malformed refusal.
  - `session-log-writer`: a 2×2 UTF-8 split matrix instead of 6×5.
  - `session-pty-recorder`: drop the SIGWINCH case and the writer-kill subcase with its 1 s sleep.
  - `session-launch-agent-binary`: drop the per-agent binary-name loop and the settle overrides.
  - `session-herdr-root-pane`: drop the retry and legacy NOTE cases.
  - `session-backend-herdr`: drop the packaging check, the unsafe socket through the launcher and the mixed listing.

  Measure before and after.
  Tests: medium launch, stop, kill escalation and cleanup; "the profile floor denies the floor commands"; "a worktree cannot stop another session"; seeded secrets redacted; one UTF-8 split; "the operator pane is not closed".
  Check: scripts/session.test.sh; scripts/session-guard.test.sh; scripts/session-signals.test.sh; scripts/session-hooks.test.sh; scripts/session-log-writer.test.sh; scripts/session-pty-recorder.test.sh; scripts/session-launch-agent-binary.test.sh; scripts/session-herdr-root-pane.test.sh; scripts/session-backend-herdr.test.sh. Branch chore/test-slimming-session-lifecycle.

- [ ] TASK-TSL-007 [standard] [~0 loc: test removal; about 1,000 test lines] Dispatch, session wake, pause, keep-warm, loops, Antigravity usage and Pi extensions each keep one end-to-end path and their safety checks.
  Per design Decisions 1 (K2, K3, K7) and 2 (rules 1, 4 and 5). These are frozen features: this task adds nothing and changes no behaviour. Owns `session-pause`, `session-warm`, `session-dispatch`, `session-wake-digest`, `session-wake-integration`, `session-loop-role`, `loop-tick`, `loop-codex-launch`, `loop-config`, `loop-doctor`, `antigravity-usage`, `pi-usage`, `pi-lifecycle`, `pi-extensions-launch`, `pi-ext` and `pi-extensions-lint` (all `.test.sh`).
  - Keep "a Lead from kickoff to merged" in `session-wake-integration` as the single real-socket path. Drop the real-socket passes from `session-pause`, `session-warm`, `session-dispatch` and `session-wake-digest`, and the pause and quiet-hours sections of `session-wake-integration`.
  - Drop the prose greps from `session-warm` and `session-wake-digest`, and the refusal and display variants in `session-pause`.
  - `session-loop-role`: one agent and authority cell with the floor deny and read-only checks.
  - `loop-tick`: about ten core unit cases and no `sleep 1.1`.
  - `loop-codex-launch`: the restricted run only.
  - `loop-config`: keep the secret and address rejection and the authority rules; drop the key variants.
  - Delete `loop-doctor` and `pi-extensions-lint`.
  - `antigravity-usage`: one exhausted launch giving exit 75 plus one other group admitted.
  - `pi-usage`: keep the fresh snapshot, the over-cap exit 75, "auth.json is never read", no probe when disabled, and one refresh.
  - `pi-lifecycle`: three event cases plus the idle end-to-end.
  - `pi-extensions-launch`: one launch and one refusal.
  - `pi-ext`: keep install and remove, the unknown name and the `auth.json` privacy check.

  Measure before and after.
  Tests: small the unit files `session_pause_test.py`, `session_warm_test.py`, `session_dispatch_test.py` and `session_wake_test.py`, unchanged; medium "a Lead from kickoff to merged" on a private socket, secrets never reach the digest, the loop floor deny, the usage exit 75 per runtime, "auth.json is never read".
  Check: scripts/session-wake-integration.test.sh; scripts/session-pause.test.sh; scripts/session-warm.test.sh; scripts/session-dispatch.test.sh; scripts/session-wake-digest.test.sh; scripts/session-loop-role.test.sh; scripts/loop-tick.test.sh; scripts/loop-codex-launch.test.sh; scripts/loop-config.test.sh; scripts/antigravity-usage.test.sh; scripts/pi-usage.test.sh; scripts/pi-lifecycle.test.sh; scripts/pi-extensions-launch.test.sh; scripts/pi-ext.test.sh. Branch chore/test-slimming-frozen-features.

- [ ] TASK-TSL-008 [standard] [~0 loc: test removal; about 900 test lines] The usage gate, the usage ledger and the installer's own output are tested once per rule.
  Per design Decisions 1 (K3, K6) and 2 (rules 4 and 5). Owns `usage-gate`, `usage-statusline`, `usage-unknown-visibility`, `usage-hints`, `usage-history`, `usage-ledger-compatibility`, `usage-codex-scan`, `token-usage-cli`, `token-usage-report` (with `scripts/lib/token_usage_report_test.py`), `installer-preflight`, `installer-next-steps`, `installer-output`, `manifest-doctor`, `bootstrap-wizard`, `bootstrap-summary` and `compatibility` (all `.test.sh`).
  - `usage-gate`: keep the unit block, fits, over-cap exit 75 with nothing created, unknown warns, bad config refused, concurrent launches admitting one, and terminal release. Drop the size-label, aged, disabled, excluded, ignore and failure-release variants.
  - `usage-statusline`: keep the install, the 0700/0600 modes with no secret leak, `nogg usage` reading the cache, compose, and one uninstall round trip.
  - `usage-unknown-visibility`: the pure notes plus the WARN on an unknown-admitted launch.
  - `usage-hints`: drop the two prose tests.
  - `usage-history`: drop the fallback twins.
  - `usage-ledger-compatibility`: drop the v2.2.0 reproduction and the concurrent final slot (`usage-reservations` owns it).
  - `usage-codex-scan`: keep the differential test, dropping the variants it covers.
  - `token-usage-cli`: one refusal.
  - `token_usage_report_test.py`: about 15 splitting and clipping edge cases.
  - `installer-preflight`: drop the git-too-old, no-agent and re-install cases.
  - `installer-next-steps`: keep the tracker-gap verdict and the single `doctor` report.
  - Delete `installer-output` and `manifest-doctor`: the packed path in `cli.test.sh` covers both.
  - `bootstrap-wizard`: drop the TUI wiring.
  - `bootstrap-summary`: drop the platform refusal (`compatibility` owns it) and the text formatting. Keep "no installs" and "no credential-shaped output".
  - `compatibility`: drop the docs section.

  Measure before and after.
  Tests: small the usage unit blocks unchanged; medium over-cap exit 75 with no side effect, one concurrent admission, the cache modes and no secret in the cache, "bootstrap prints no credential-shaped output", the hanging preflight probe bounded.
  Check: scripts/usage-gate.test.sh; scripts/usage-statusline.test.sh; scripts/usage-unknown-visibility.test.sh; scripts/usage-hints.test.sh; scripts/usage-history.test.sh; scripts/usage-ledger-compatibility.test.sh; scripts/usage-codex-scan.test.sh; scripts/usage-reservations.test.sh; scripts/token-usage-cli.test.sh; scripts/token-usage-report.test.sh; scripts/installer-preflight.test.sh; scripts/installer-next-steps.test.sh; scripts/bootstrap-wizard.test.sh; scripts/bootstrap-summary.test.sh; scripts/compatibility.test.sh. Branch chore/test-slimming-usage-install.

- [ ] TASK-TSL-009 [standard] [~0 loc: test removal; about 1,100 test lines] Each OpenSpec-boundary, command-floor and orchestrator-lock rule is checked once per runtime, and its duplicate layers are gone.
  Per design Decisions 1 (K1, K2, K5) and 2 (rules 1 and 5). Owns `nogg.test.sh`, `agents-boundary`, `agy-guard`, `agy-guard-web-search`, `pi-guard`, `pi-planning-boundary`, `orchestrator`, `orchestrator-lock`, `orchestrator-canonical-lock`, `orchestrator-permissions-template`, `planning-launch-profile`, `task-done-broker`, `task-done-mixed-broker`, `scoped-mapping`, `sync-health`, `worktree-rebase`, `worktree-rebase-conflict`, `agent-routing` and `commit-identity` (all `.test.sh`).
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
  - `agent-routing`: drop the shipped-surface checks.
  - `commit-identity`: drop the doctor and sync identity notes.

  Measure before and after.
  Tests: medium the OpenSpec write refused per runtime (Claude hook in `twb-guard` including the absolute path, the Antigravity guard, the Pi extension); the floor denied per family; "a live orchestrator lock holder is refused, a dead one reclaimed"; "a linked worktree refuses an orchestrator run"; "an old broker refuses and ticks nothing"; the planning allow and the execution deny.
  Check: scripts/nogg.test.sh; scripts/agy-guard.test.sh; scripts/pi-guard.test.sh; scripts/pi-planning-boundary.test.sh; scripts/orchestrator.test.sh; scripts/orchestrator-lock.test.sh; scripts/orchestrator-canonical-lock.test.sh; scripts/orchestrator-permissions-template.test.sh; scripts/planning-launch-profile.test.sh; scripts/task-done-broker.test.sh; scripts/scoped-mapping.test.sh; scripts/worktree-rebase.test.sh; scripts/worktree-rebase-conflict.test.sh; scripts/agent-routing.test.sh; scripts/commit-identity.test.sh. Branch docs/test-slimming.

- [ ] TASK-TSL-010 [standard] [~0 loc: test removal; about 900 test lines] The dashboard keeps every authentication and privacy rule at one level, and test control and doctor keep one path per check.
  Per design Decisions 1 (K3, K4, K7) and 2 (rule 5). Owns `dashboard-server.test.sh`, `dashboard.test.sh` and every `scripts/lib/dashboard_*_test.py`, plus `nogg-test`, `nogg-test-nightly`, `nogg-test-report`, `doctor-herdr`, `doctor-ci-check` and `herdr-stub` (all `.test.sh`).
  - Keep `dashboard_security_test.py`, `dashboard_model_test.py`, `dashboard_shell_test.py`, `dashboard_sources_test.py`, `dashboard_data_test.py` and the summary and usage-panels API tests whole.
  - `dashboard_server_test.py`: keep every token, host, origin, path, limiter, log and pairing rule. Drop the gzip, QR, LAN print, extra slow-client, many-clients and rotation-race variants.
  - `dashboard_service_test.py`: two doctor cases and one journal case; keep consent and refusals.
  - `dashboard_graph_test.py`: about 12 of 69 layout cases. Also trim `cache`, `metrics`, `usage_metrics`, `table`, `client` and `usage` to their contract cases, and drop the private-field copies in `detail` and `graph_api`.
  - Delete `dashboard_tokens_test.py` (colour lint).
  - `dashboard-server.test.sh`: drop the default port, SIGINT, the bind hint, the enable refusals already in `dashboard_service_test.py`, the doctor lines, the journal events and "disabled twice". Keep the loopback start and stop, the public and wildcard refusal, rotate-token, the network refusal for a supervised session, consented enable, Lead refusals, the service exit 78 without consent, and pairing.
  - `nogg-test`, `nogg-test-nightly` and `nogg-test-report`: keep the unit files, one configured stage with its record, the failing exit code, the denied command 77, "the budget never kills", the linked-worktree record, the nightly first run, skip and failure, and the integrity cases. Drop the argument and variant cases.
  - `doctor-herdr`: three cases. `doctor-ci-check`: four cases.
  - `herdr-stub`: version, CLI parity, the spike-shape parity, the socket mode and `layout.apply`.

  Measure before and after.
  Tests: small the dashboard security, model and shell unit files unchanged; "no token is ever printed or logged"; "a wrong host or origin is refused" (relates to the open `chore/dashboard-host-test` fix: do not change that case); medium the CLI bind refusals, pairing mint, redeem and replay refused, "a Lead cannot mint or disable", one test stage with its record, the nightly failure.
  Check: scripts/dashboard.test.sh; scripts/dashboard-server.test.sh; scripts/nogg-test.test.sh; scripts/nogg-test-nightly.test.sh; scripts/nogg-test-report.test.sh; scripts/doctor-herdr.test.sh; scripts/doctor-ci-check.test.sh; scripts/herdr-stub.test.sh. Branch feat/test-slimming.

- [ ] TASK-TSL-011 [standard] [~0 loc: test removal; about 1,300 test lines] Documentation tests check only wording that is itself a contract.
  Per design Decisions 2 (rule 4) and 7. Owns:
  - to delete: `acceptance.test.sh` (the CI `acceptance` job runs the same command), `installation-docs`, `readme-structure`, `changelog-format`, `docs-herdr-foreign-note`, `cutover-checklist`, `loop-docs`, `install-surface-consistency` and `planning-docs`;
  - to trim: `commands`, `docs-site`, `runtime-guidance-docs`, `legal`, `public-tree`, `package-publication`, `ci-security-gates`, `nogging-identity`, `task-sizing`, `run-quiet` and `release-check` (all `.test.sh`).

  Changes:
  - Fold `planning-docs`' ordering checks into `commands.test.sh`: plan-begin before any OpenSpec write, `plan-end` before the worktree cleanup, and the planning lock not taken on someone's behalf, in the `/plan` files of every runtime and the planning launch prompt. Then delete `planning-docs`.
  - `commands.test.sh`: drop sections 3b, 4 to 4d and 5 to 7 and the autonomous-Lead wording. Keep sections 1, 2 and 3.
  - `docs-site`: keep the privacy block and the consumer-copied link check; drop the site cosmetics.
  - `runtime-guidance-docs`: keep the launch-prompt contracts and the `security-model.md` phrases.
  - `legal`, `public-tree` and `package-publication`: drop their `npm pack` and `npm publish` dry-runs (`package-manifest` owns those).
  - `ci-security-gates`: drop the two runs on the real repository (the CI gates job runs them).
  - `nogging-identity`: drop the identity-doc greps.
  - `task-sizing`: keep the defaults, one undersized and one oversized NOTE, and "never FAIL".
  - `run-quiet`: keep the contract and one signal.
  - `release-check`: write to its temporary directory instead of a fixed `/tmp/rc_out`.

  Measure before and after.
  Tests: medium "the `/plan` files take the lock before writing and run plan-end before cleanup" for every runtime; "discovery-review and sync-now never write OpenSpec"; the launch-prompt contract phrases; the docs-site privacy block; the licence text; `release-check` refusals.
  Check: scripts/commands.test.sh; scripts/docs-site.test.sh; scripts/runtime-guidance-docs.test.sh; scripts/legal.test.sh; scripts/public-tree.test.sh; scripts/package-publication.test.sh; scripts/ci-security-gates.test.sh; scripts/nogging-identity.test.sh; scripts/task-sizing.test.sh; scripts/run-quiet.test.sh; scripts/release-check.test.sh; scripts/security-docs.test.sh. Branch chore/test-slimming-wording.

## 3. Keep it small (after the removals)

- [ ] TASK-TSL-012 [standard] [~150 loc: below the range on purpose; policy text, the reviewer checklist and one static check, landing after the removals so that the check passes] The test policy and a static suite-shape check stop reruns, packed reruns, wording tests and variant matrices from coming back, and the repository states its CI time budget with measured numbers.
  Per design Decisions 3 and 8 and the modified and added test-policy requirements. In `docs/testing-policy.md`, add the framework-neutral section "Keep the suite small" with the six rules of Decision 8, keeping the file short. `update` ships it to consumers unchanged in mechanism. Add the four test-value items to `.claude/agents/code-reviewer.md`. Add `scripts/suite-shape.test.sh`:
  - it fails, naming the file, when a `*.test.sh` invokes another `*.test.sh`;
  - it fails, naming the file, when a file other than `cli.test.sh` runs `npm pack` without `--dry-run`;
  - `scripts/test` itself is allowed, and any other exemption goes in an in-file allow-list with a reason per entry.

  In `CONTRIBUTING.md`:
  - state the budget: pull-request CI under 8 minutes and `script-tests` under 6 minutes in series;
  - require a header comment naming the keep class or feature in a new test file;
  - record the measured `script-tests` duration and the file count from a CI run on `develop` after TASK-TSL-001 to 011, with the run link.

  Add a CHANGELOG.md [Unreleased] entry for the slimmer suite and the policy section.
  Tests: small "A test file runs another test file" fails and names it, "A second packed install" fails and names it, the dry-run and the allow-listed exemption pass, the real tree passes; medium "Update refreshes the policy" through the existing installer check of the shipped policy.
  Check: scripts/suite-shape.test.sh; scripts/cli.test.sh; scripts/package-manifest.test.sh. Branch chore/test-slimming-policy.

## 4. CI workflow (separate: needs a token with the workflow scope)

- [ ] TASK-TSL-013 [standard] [~120 loc: below the range on purpose; one workflow file and one runner flag, kept apart because it cannot be pushed without the workflow scope] Pull-request CI runs once per push, in three parallel shards behind one required check, with a three-cell compatibility matrix and the integrity rule enforced.
  Per design Decision 9 and the modified acceptance requirement. In `.github/workflows/nogging-validate.yml`:
  - `on:` becomes `pull_request` plus `push` limited to `main` and `develop`;
  - the compatibility matrix becomes three cells: Node 18 with Python 3.9, 20 with 3.11, 22 with 3.13. Each cell also runs `node bin/cli.js --help`;
  - the `installer` job is removed;
  - `script-tests` becomes a three-shard matrix running `scripts/test --shard <k>/3`, plus an aggregate `script-tests` job that needs the shards and fails when any shard did not succeed;
  - `invariants` gains `scripts/check-test-integrity "origin/${GITHUB_BASE_REF}" --enforce`.

  Add `--shard <k>/<n>` to `scripts/test`. It splits the same `find` result by a stable rule, so that every file lands in exactly one shard. It refuses a malformed value with exit 2. It combines with `--timings` but not with `--only`. Update `workflow-security.test.sh` for the new job and step names. In `docs/compatibility.md`'s evidence policy, say that every supported Node and Python version runs in one matrix cell. In `CONTRIBUTING.md`'s CI section, name the aggregate check. The Lead must not push the branch without the workflow scope. On a refused push, signal blocked with the exact error, so that the Product Owner can run `gh auth refresh -s workflow` or push it. Branch protection's required check name is a repository setting: list it for the Product Owner in the PR description.
  Tests: small `--shard` covers every file exactly once for n of 1 to 4, a malformed value exits 2, and it refuses together with `--only`; medium "CI runs the mechanical subset" stays in the workflow for pull requests and for pushes to main and develop, as checked by `workflow-security.test.sh` (permissions, pins, the gate step names, the aggregate job).
  Check: scripts/workflow-security.test.sh; scripts/selftest-scope.test.sh. Branch chore/test-slimming-workflow.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
012<-001; 012<-002; 012<-003; 012<-004; 012<-005; 012<-006; 012<-007; 012<-008; 012<-009;
012<-010; 012<-011; 013<-001; and 001 to 011 and 013 <- SPEC-uo7q.

- 001 to 011 are independent and start in parallel. Each owns its files (design Decision 5).
- 013 waits for 001, because both edit `scripts/test` (001 removes `--exhaustive`, 013 adds
  `--shard`).
- Every task except 012 also depends on SPEC-uo7q (`chore/test-reduction`, an orchestrator Bead
  outside this change), because each edits the files uo7q edits. This is an explicit Beads edge.
  012 reaches uo7q through 001 to 011. Before allocating, also verify that uo7q's commits are in
  `develop`: a closed Bead alone is not enough.
- 012 needs the removals: its suite-shape check fails while a rerun or a second packed file is
  left, and it records the measured totals.

Branches: test/ 001, perf/ 002, chore/test-slimming-never-run 003, refactor/ 004, fix/ 005,
chore/test-slimming-session-lifecycle 006, chore/test-slimming-frozen-features 007,
chore/test-slimming-usage-install 008, docs/ 009, feat/ 010, chore/test-slimming-wording 011,
chore/test-slimming-policy 012, chore/test-slimming-workflow 013. The type-prefixed branches end
in `/test-slimming`. Parallel worktrees never share a branch.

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
