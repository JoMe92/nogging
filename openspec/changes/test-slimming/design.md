## Context

`scripts/test` runs every `scripts/*.test.sh` in series. Some of those files run Python tests
under `scripts/lib/`. In the last complete CI log (run 425) that took 1466 s for 206 files. The
cost is concentrated: the top 40 files took about 1350 s. Most session suites spend their time
loading the 12,900-line `scripts/nogg` once per launch, about 0.45 s on the runner. A suite with 80
launches costs about 35 s whatever it asserts.

SPEC-uo7q (`chore/test-reduction`, five commits 915a45a..8f2d443) removes the fixed waits and
shortens four repeating suites on pull requests. A new `scripts/test --exhaustive`
(`scripts/lib/test-exhaustive.sh`) brings the full repeats back for the `full` stage and for CI on
`main`. uo7q also loosens the wording tests and estimates about 640 s saved. This change starts
from that branch.

Every number below is a timing from the run-425 log, corrected for uo7q where uo7q touches the
file. They are estimates until a pull request's own `script-tests` log measures them. Each task
records its before and after timings (Decision 3).

## Goals / Non-Goals

**Goals:**

- Remove every test that only repeats protection another test already gives, and keep the
  Product Owner's keep list at full strength.
- Pull-request CI under 5 minutes wall time, unsharded, with as few billed minutes as possible
  (Product Owner, 2026-12-08, revised the same day from 8 minutes: CI was failing on exhausted
  GitHub Actions minutes). The `scripts/test` step under 4 minutes of wall time on the runner, in
  one job without shards (revised 2026-12-11 from "in series"; Decision 12).
- A workflow that fails only for reasons inside the change.
- Rules and one mechanical check that stop the same kinds of test coming back.

**Non-Goals:**

- No product behaviour change. Bugs found during the analysis are listed in Decision 10 and are
  not fixed here.
- No new tests beyond moving a kept case into the file that keeps its behaviour, the suite-shape
  check, and wiring one dead Python file.
- No change to uo7q's fixture speed-ups.
- No cached-bytecode entry point for `scripts/nogg`. It would make every session suite faster,
  but it is a product change, and the Product Owner asked for removal.

## Decisions

### Decision 1: What each keep class keeps

The keep list is the Product Owner's (2026-12-08). Each class keeps its strongest check once,
at the lowest level that can show it. "Once" means once per runtime where the enforcement differs
by runtime (the Claude hook, the Antigravity guard, the Pi extension).

| Class | Stays (examples, not exhaustive) |
|---|---|
| K1 OpenSpec write boundary | `nogg.test.sh` task-done and all `twb-*` sections; `agy-guard`; `pi-planning-boundary`; `task-done-broker` (with the old-broker refusal folded in); `pre-rebase-guard`; `worktree-rebase-broker`; `planning-close-order`; `planning-kickoff`; `repository-state`; `session-git-roots`; `session-tmux-fenced-server`; `openspec-sandbox`; `pi-live-guard`; one poisoned-context run of the boundary sections with the broker sentinel; `test-environment` as the helper-level isolation proof |
| K2 command floor | `agy-guard` floor families (one authority); `pi-guard` one block per pattern; `orchestrator-permissions-template`; the profile floor in `session.test.sh`; the restricted loop run in `loop-codex-launch` and `session-loop-role` |
| K3 credentials and privacy | `credential-helper`; `session-paste-transport`; seeded secret redaction in `session.test.sh`; `dashboard_model_test.py` scrub; the privacy block of `docs-site`; `public-tree` private-path grep; `ci-security-gates` negative fixtures; `workflow-security`; `security-docs`; secret and address rejection in `loop-config`, `pi-ext`, `pi-usage`, `usage-statusline` and `token-usage-*` |
| K4 dashboard authentication | `dashboard_security_test.py` whole; `dashboard_server_test.py` token, host, origin, path, limiter and pairing cases; `dashboard_service_test.py` consent and refusals; `dashboard-server.test.sh` bind refusals, rotate-token, pairing and Lead refusals; `dashboard_shell_test.py` |
| K5 session control | `session.test.sh` lifecycle; `session-pid-identity`; `session-herdr-namespace`, `-ownership` and `-server-down`; `session-cleanup-shared-tmux`; `session-launch-cleanup`; `session-name-safety`; `orchestrator-lock` and `orchestrator-canonical-lock` core; `worktree-cleanup-in-use`; `worktree-repair`; `agent-state-roots`; `codex-exact-resume`; `antigravity-launch` |
| K6 install and update | `cli.test.sh` local block and **the one packed path** (Decision 4); `manifest-update`, `-store` and `-legacy-upgrade`; `selftest-scope`; `supervised-launch-permissions`; `nogging-rename`; `release-pins`; `package-manifest` |
| K7 one end-to-end path per feature | `worktree-workflow` (plan to cleanup); `session-wake-integration` "a Lead from kickoff to merged"; `session-submit-policy` (send); `session-codex-queue-delivery` (Codex); `session-kickoff-delivery` (kickoff); the `acceptance` CI job; `nogg-materialize`; `scoped-mapping`; one happy path in each usage, routing, model, pause, warm, dispatch, loop, Pi and dashboard suite |

### Decision 2: The five removal rules

A test goes when one of these holds. The behaviour it covered must stay covered where the rule
says.

1. **Rerun.** A test file that executes another test file, except `scripts/test` itself. What the
   rerun added, such as running under a poisoned environment, is proven once, at the helper that
   produces it (Decision 6).
2. **Packed rerun.** A test that builds a package to rerun checks the repository tests already
   make. The installed copy is checked once, in `cli.test.sh` (Decision 4). A check that truly
   needs the installed tree, such as a file being executable after `init`, moves into that block.
3. **Never runs.** A suite that always skips on the CI runner and repeats checks that run
   elsewhere. Exception: a suite that guards a keep class and runs on a real host, such as
   `openspec-sandbox`, `pi-live-guard` and `token-usage-sync-cli`. Those stay and say why they
   skip.
4. **Wording.** A test that greps documentation for headings, sentences or explanations. What
   stays: a launch prompt, a command file or a security statement whose words are the contract.
   Those keep their ordering and their key phrases (Decision 7).
5. **Variant matrix.** The same rule tested with every value. One or two representative cases
   stay at the command level. The rest live in the in-process unit test that already enumerates
   them. Where none exists, one or two representatives stay and the rest go.

Every removing commit carries a `Test-Integrity: <reason>` trailer naming the rule, and the Bead
gets a `discovery` note. This is the repository's integrity rule, unchanged.

### Decision 3: Measuring the saving

Before its first commit, each task runs the files it touches with
`scripts/test --only <files> --timings <before.tsv>` on its host, and runs the same again after its
last commit. The before and after totals go into the Bead note. The pull request description
quotes the `script-tests` duration from its own CI log. TASK-TSL-012 records the totals in
`CONTRIBUTING.md` from a CI run after the removals.

The estimates per task (seconds of serial CI time after uo7q) are:

| Task | Area | Saving |
|---|---|---|
| 001 | reruns | ~70 |
| 002 | packed reruns | ~70 |
| 003 | never-run suites | ~0 in CI, saves host time |
| 004 | model, effort and tier | ~95 |
| 005 | delivery and observability | ~25 |
| 006 | session lifecycle | ~35 |
| 007 | frozen features | ~50 |
| 008 | usage and install output | ~25 |
| 009 | boundary, planning and orchestrator | ~40 |
| 010 | dashboard, test control and doctor | ~25 |
| 011 | wording | ~10 |

The total is about 445 s, which brings about 820 s down to about 375 s (6.3 min) in series. That
is not enough for the revised 4-minute budget, so tasks 004 to 011 now cut deeper than these
first estimates (Decision 11), and TASK-TSL-014 measures the suite on the runner and trims what is
still outside the keep list until it fits.

### Decision 4: One packed install path, in `cli.test.sh`

`cli.test.sh` already packs the package and runs the installed `init`, the file-list and require
validation, the manifest, `update` with a local edit (`.nogging-new`), `--force` (`.orig`),
`doctor` and `remove`. That block is the K6 packed path. Folded into it:

- the user-hook, `.agents/hooks.json` and skill preservation from `session-payload-install`;
- the exec-bit sweep and the "legacy update creates the recorder executable" check from
  `installer-file-mode`;
- the legacy `.specforge/` to `.nogging/` migration from `release-lifecycle`.

Every other file that runs a real `npm pack` goes (TASK-TSL-002 and 003). `package-manifest`,
`public-tree`, `legal` and `package-publication` use `npm pack --dry-run` or static reads, and
they are not packed reruns. `cli.test.sh` loses its packed "session wake" block, because
`session-wake-integration` keeps that end-to-end path. It also loses the per-line systemd checks
past one per unit and the second copy of the installed file list.

### Decision 5: One owner per file, so the tasks run in parallel

Each test file is edited by exactly one task. A case that moves between files moves inside one
task. The ownership is in each task's text. Tasks 001 to 011 have no edges between them. TASK-TSL-012 adds the
suite-shape check, which fails while a rerun or a second packed file remains, so it depends on
001, 002 and 003. It also records the measured totals, so it depends on every removal task.
TASK-TSL-013 touches the workflow, `scripts/test` and `workflow-security.test.sh`. It waits for
001, because both edit `scripts/test`. Every task depends on SPEC-uo7q being integrated, because they edit the files uo7q
edits. That is an explicit Beads edge to SPEC-uo7q, an orchestrator Bead outside this change.

### Decision 6: Isolation is proven at the helper, once

The `test-isolation` requirement asked that every planning and guard test behave the same under
role-only, name-only and combined session context. Rerunning those suites three times proved it
for those suites only, at the cost of about 50 s. It is now proven where the behaviour lives:

- `test-environment.test.sh` checks the shared `scripts/lib/test-env.sh` in-process: every
  `NOGG_*` variable and `NOGGING_ROOT` cleared, unrelated variables kept, nested and empty
  cleanup safe under strict mode. The nested-idempotency case from `direct-guard-isolation` moves
  here.
- `scripts/test` sources it.
- `direct-planning-isolation` keeps one run of `nogg.test.sh --boundary-only` under the combined
  poisoned context with the listening broker sentinel, plus the execution-role refusal and the
  planning allow.

`direct-guard-isolation` goes. The forced-failure rerun goes, along with the requirement's "Planning setup fails" scenario. That scenario
tested the test harness, not the product.

The backend-pin requirement is proven by the static guard: every suite that reads the host
config uses `copy_host_config`, and the helper's unit checks pass. No suite is rerun under a herdr
host config. Once no repeat is left, `scripts/test --exhaustive` and
`scripts/lib/test-exhaustive.sh` have nothing to do and are removed. The `full` stage command in
`.nogging/config.json`, `CONTRIBUTING.md` and `docs/releasing.md` go back to plain `scripts/test`.

### Decision 7: What a wording test may still check

A document test stays only where the words are the contract:

- the planning-lock and close order in the `/plan` command files and launch prompts. This is the
  ordering part of `planning-docs`, folded into `commands.test.sh`;
- that `discovery-review` and `sync-now` never write OpenSpec;
- the launch-prompt contract phrases in `runtime-guidance-docs` (the Dolt server is host-owned,
  orchestrator `--role planning`);
- `security-docs`;
- the licence text in `legal`;
- the privacy block of `docs-site`;
- `release-pins`.

Headings, sentence counts, section order, explanatory phrases, the released changelog text and
one-off checklists go.

### Decision 8: The guard against regrowth

`docs/testing-policy.md` is shipped to every consumer and stays framework-neutral. It gains a
section "Keep the suite small", with these rules:

- no test file runs another test file;
- one installed or packed end-to-end path, not one per feature;
- a rule gets one or two representative cases at the command level, and its variants go in a
  unit test;
- no documentation wording unless the words are the contract;
- a suite that cannot run in CI either says why and guards a boundary, or goes;
- the project sets a time budget for its pull-request CI and checks new tests against it.

For this repository:

- `CONTRIBUTING.md` states the budget: pull-request CI under 5 minutes wall time, `scripts/test`
  step under 4 minutes of wall time on the runner, no sharding (Decision 12). It says that a new test file states its keep class or feature in its header
  comment.
- The `code-reviewer` checklist adds reruns, packed reruns, wording tests and variant matrices.
- A new `scripts/suite-shape.test.sh` (small, static, offline) fails when a `*.test.sh` invokes
  another `*.test.sh`, or when a file other than `cli.test.sh` runs `npm pack` without
  `--dry-run`. It names the file. A file can be exempted only through a short allow-list inside
  the check, each entry with a reason.

### Decision 9: The workflow task stands alone, first, and is simple

The workflow cannot be pushed until the pushing token has the `workflow` scope, so it is one task
(TASK-TSL-013) on its own branch. It is first in order and depends on nothing, not even SPEC-uo7q:
it does not touch `scripts/test` or any test file except `workflow-security.test.sh`. The
Product Owner's rule (2026-12-08) is one run per pull request, few jobs, few billed minutes, and
nothing that fails for reasons outside the change. The workflow becomes:

- `on:` `pull_request`, plus `push` for `main` and `develop` only;
- `concurrency:` grouped by workflow and ref, `cancel-in-progress: true`, so a new push cancels the
  run it supersedes;
- one required job, `checks`, on Node 22 and the runner's default Python 3, with `fetch-depth: 0`
  (the compatibility tests read the previous release tag). In series: `npm ci`,
  `node bin/cli.js --help`, `npx openspec validate --all`, `scripts/test`,
  `scripts/acceptance.sh --mechanical`, and the secret, link and package gates of
  `scripts/ci-security-gates.sh`. Each step is a contract of the change itself;
- the dependency audit (`ci-security-gates.sh dependencies`) stays in `checks` as an advisory step
  with `continue-on-error: true`: a new advisory in a dependency is real news but not caused by the
  change under review;
- `invariants` stays a separate small job on pull requests only, keeping its name, because specs
  and docs refer to it: branch name, commit messages, and
  `scripts/check-test-integrity "origin/${GITHUB_BASE_REF}" --enforce` (already required by the
  test-policy spec). The dependency review action moves into it as an advisory step with
  `continue-on-error: true`;
- `compatibility-oldest` runs only on a push to `main`: Node 18 and Python 3.9, `npm ci`,
  `cli.test.sh` and `nogg.test.sh`. The middle versions are not run in CI; `docs/compatibility.md`
  says so;
- the `compatibility` matrix, `installer`, `script-tests`, `validate`, `acceptance`,
  `public-release-gates` and `dependency-review` jobs go, folded into the three above;
- every job sets `timeout-minutes`: 15 for `checks`, 5 for `invariants`. The timeout guards
  against a hung run; it is not the budget, because the suite takes longer until the removals land
  and a later change of the workflow would need the `workflow` scope again.

A pull request then bills two jobs, and a push to `develop` one. `workflow-security.test.sh` follows
the new job and step names. The Lead pushes nothing that includes the workflow file without the
scope. If the push is refused, it signals blocked with the exact error and the Product Owner runs
`gh auth refresh -s workflow` or pushes the branch. The required status check becomes `checks`
(plus `invariants`); branch protection is a repository setting, listed for the Product Owner in the
pull request.

### Decision 10: Found during the analysis, not fixed here

- **A test that passes against a bug.** `session-tmux-server-namespace.test.sh` packs
  `SO_PEERCRED` as (uid, pid, gid), the same wrong order as `session_backend_tmux.py`. The kernel
  order is (pid, uid, gid). This is already a discovery on SPEC-iohv. The fix belongs with the
  code fix, in a later change.
- **Dashboard tests failing in run 425.** `dashboard_server_test` `test_a_missing_or_doubled_host`
  returns 500 instead of 400, and `dashboard.test.sh` fails. `chore/dashboard-host-test` is working
  on it. `packed-dashboard.test.sh`, which also failed there, waits on a truthy `data` while it is
  still loading. It goes in TASK-TSL-002, and its asset comparison moves into `package-manifest`.
- **A race the stubs cannot see.** `session-nudge-clear` uses stubs that answer at once, so it
  cannot see the live paste race from SPEC-iohv's discovery S2. Trimming it loses nothing it
  detects.
- **Checks that never run in CI.** The Dolt halves of `token-usage-*`, `dashboard-usage` and
  `session-usage-collection` never run there, because the runner has no Dolt. They run on the host
  and the nightly run.

### Decision 11: Cut to the keep list, then trim to the budget

The Product Owner's revised keep list is narrower than Decision 1's examples: the write boundary
and the command floor (K1, K2), session launch and stop safety (K5), authentication and privacy
(K3, K4), install and update (K6), and one end-to-end path per main flow. The main flows are:
plan to cleanup (`worktree-workflow`), install and update (the packed `cli.test.sh` path),
validate, materialize and sync (the CI `acceptance` step and `nogg-materialize`), send and kickoff
delivery (`session-submit-policy`, `session-kickoff-delivery`), a Lead from kickoff to merged
(`session-wake-integration`) and the dashboard served on loopback (`dashboard-server.test.sh`).
Model, effort, tier and routing, usage display, the frozen features and documentation are not main
flows: their command-level suites go, except for a case that is itself a keep-list rule (an
injection-safe argument, a usage cap that refuses with exit 75, a credential that is never read).

A small in-process unit test of a kept rule may stay when it runs under a second; a medium or
large file outside the keep list goes. Tasks 004 to 011 apply this to the files they own.

TASK-TSL-014 runs after 001 to 011. It takes the per-file timings from a CI run on `develop`
(`scripts/test --timings`), and removes or cuts, slowest first, every file or case outside the keep
list until `scripts/test` takes under 4 minutes on the runner. Each removal names its rule in the
`Test-Integrity:` trailer. If the keep list alone does not fit, it stops and records a blocking
discovery with the measured numbers instead of cutting a keep-list check.

### Decision 12: The budget counts the CI step, not a serial run (revised 2026-12-11)

TASK-TSL-014 measured the tree after 001 to 011 (HEAD aad8d07, 154 files): 755 s in series on the
4-CPU host, 350 s in parallel there, and 339 s for the `scripts/test` step of the `checks` job on
`develop`. The keep list alone needs about 307 s in series, so the serial target of 210 s cannot be
met without cutting keep-list checks, which Decision 11 forbids. The Bead stopped with a blocking
discovery, as it should.

The Product Owner's aim is pull-request CI under 5 minutes, in one job, without shards. `scripts/test`
already runs its files in parallel on the runner's CPUs inside that one job; that is not sharding.
So the budget becomes the wall time of the `scripts/test` step in `checks`: under 4 minutes, with
3.5 minutes as the trim target. Cutting what is outside the keep list (about 360 s of the 755 s in
series) projects the step to roughly 175 to 200 s; the longest single file (`cli.test.sh`, about
60 s) stays well inside it. The serial total is still recorded, for information.

Two families the earlier text did not name are decided here:

- **Ceremony** (`ceremony-lite`, `-install`, `-cli`, `-quick`, about 89 s in series) is not a main
  flow. Its write-boundary rule stays (a lite or quick change is refused outside a planning session or
  under `always-full`), with in-process unit cases under a second; the other command-level cases go.
- **Console** (`console`, `console-api`, `console-tickets`, `packed-console`, about 50 s) is the main
  user interface now. Its authentication, CSRF, grant, gate, verb allow-list and privacy cases are
  keep classes K3 and K4 and stay; display-only command-level cases go. `packed-console.test.sh` is a
  second packed install, against Decision 4 and the suite-shape check of TASK-TSL-012: its Console
  start folds into `cli.test.sh`'s packed path and the file goes.

Rejected: raising the serial budget to about 6 minutes (it would not keep pull-request CI under 5
minutes, because the `checks` job runs other steps too); cutting cases inside keep-list files (the
Product Owner's keep list is the point of the change); sharding across jobs (more billed minutes,
against Decision 9).

## Risks / Trade-offs

- **Less coverage outside the keep list.** Model routing, usage display, the frozen features and
  most documentation lose their command-level tests. A regression there shows up in use, at
  release acceptance or on the nightly run. This is the Product Owner's trade, made explicitly.
- **Middle runtime versions untested in CI.** Node 20 and Python 3.10 to 3.12 run nowhere in CI;
  a break specific to them surfaces in use. The oldest and newest pairs bracket them.

- **A variant that was the only test of a real edge case is lost.** Mitigation: Decision 2 rule 5
  moves variants to an existing unit test where one exists, and each task names what stays. The
  removal of an entire class is visible in the integrity check's findings, each justified.
- **Isolation regressions in a suite other than the boundary sections.** The helper is proven,
  and `scripts/test` sources it for every suite. A suite that bypasses the helper is a new
  failure mode. The static backend-pin guard is the model for catching that, and a similar check
  can be added if it happens.
- **One packed path.** A packaging bug that only shows when a specific feature runs from an
  installed copy would now surface at release acceptance, not on the pull request. The
  `package-manifest` allow-list and the packed `cli.test.sh` block still catch missing or extra
  files.
- **Release tooling.** `release-smoke-test` and `release-artifacts` tests go. Both tools run at
  every release, so a break shows up then. `release-check` stays, because a silently passing
  release gate is worse.
- **Estimates.** The savings are read from one log and uo7q's estimate. Decision 3 makes each task
  measure.
- **The budget is tight.** Runner variance or a new suite can push `scripts/test` over 4
  minutes. The suite-shape check and the header rule slow the growth; the timeout of `checks`
  makes an overrun visible.
