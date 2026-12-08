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
- Pull-request CI under 8 minutes from the removals alone, and about 3 minutes once the
  workflow task lands.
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

The total is about 445 s, which brings about 820 s down to about 375 s (6.3 min) in series. The
job then takes about 7 minutes with checkout. That is under 8 minutes but close to it, so
TASK-TSL-013 brings it to about 3 minutes.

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

- `CONTRIBUTING.md` states the budget: pull-request CI under 8 minutes, `script-tests` under 6
  minutes in series. It says that a new test file states its keep class or feature in its header
  comment.
- The `code-reviewer` checklist adds reruns, packed reruns, wording tests and variant matrices.
- A new `scripts/suite-shape.test.sh` (small, static, offline) fails when a `*.test.sh` invokes
  another `*.test.sh`, or when a file other than `cli.test.sh` runs `npm pack` without
  `--dry-run`. It names the file. A file can be exempted only through a short allow-list inside
  the check, each entry with a reason.

### Decision 9: The workflow task stands alone

The workflow cannot be pushed until the pushing token has the `workflow` scope, so it is one task
(TASK-TSL-013) on its own branch. It changes:

- `on:` becomes `pull_request` plus `push` for `main` and `develop`;
- the compatibility matrix becomes three cells: 18 with 3.9, 20 with 3.11, 22 with 3.13. Every
  supported Node and Python version is still exercised, as `docs/compatibility.md` and the
  release-distribution requirement say. The cells also run `node bin/cli.js --help`;
- the `installer` job goes, because the matrix and `script-tests` already run `cli.test.sh`;
- `script-tests` runs three shards. A new `scripts/test --shard <k>/<n>` derives the file list
  from the same `find` and assigns files by a stable hash or a checked-in timing order, so that no
  file is in no shard. An aggregate job is the required check and fails when any shard fails or
  is skipped;
- the `invariants` job runs `scripts/check-test-integrity "origin/${GITHUB_BASE_REF}" --enforce`,
  which the test-policy requirement "One integrity rule flags weakened tests" already requires.

`workflow-security.test.sh` follows the new job names. The Lead pushes nothing that includes the
workflow file without that scope. If the push is refused, it signals blocked with the exact error
and the Product Owner runs `gh auth refresh -s workflow` or pushes the branch.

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

## Risks / Trade-offs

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
- **The 8-minute target without the workflow task is close.** About 7 minutes is expected.
  Runner variance or new suites can push it over until TASK-TSL-013 lands.
