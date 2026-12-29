# Installing Nogging into another repository

This page is for anyone adding Nogging to a repository: it covers the pinned
install, the one-line bootstrap for a fresh machine, what `init` writes, and how
to update, roll back and remove the payload. When the install is done, continue
with [Your first change](first-change.md).

**Select the right instructions.** The copyable installer commands here pin
[v3.69.0](https://github.com/JoMe92/nogging/blob/v3.69.0/docs/installation.md).
Use that tag’s guide for its payload and first commits. The file inventory,
T3 setup, single instruction file, initial scaffold exemption and Console retirement
below describe `develop` ahead of the next release. Reinstalling v3.69.0 does
not add those changes.

Nogging ships as a small Node CLI. Run it from the root of the git repository
you want to adopt the operating model. The target repository needs a `develop`
branch and an `origin` remote: worktrees are allocated from a freshly fetched
`origin/develop`, and pull requests target `develop`.

```bash
cd /path/to/your-repo
npx github:JoMe92/nogging#v3.69.0 init --no-systemd
```

`--no-systemd` skips the systemd units; leave it off only after reviewing the
safety warning in the README. Always pin a released tag; do not install an
unpinned default branch. The repository is public, so the pinned command needs
no private-repository credential.

## Fresh machine: `scripts/bootstrap`

If the target machine does not yet have Node, the agent CLIs, `bd`, Dolt,
`git`, `tmux`, or `gh`, run the pinned one-line bootstrap installer first. It
provisions the whole stack — pinned to the versions in the
[compatibility matrix](compatibility.md) — and then runs `init` for you:

```bash
curl -fsSL https://raw.githubusercontent.com/JoMe92/nogging/v3.69.0/scripts/bootstrap | bash -s -- --no-systemd
```

Always pin a tagged release in that URL, never `main`/`develop`, for the same
reason the `npx` command above is pinned: what you run should be reviewable
and reproducible. This piped form always stays **non-interactive** — stdin is
connected to the pipe, not a terminal, so the fully-automated flow below runs
regardless of what terminal you're typing into. This is unaffected by the
interactive wizard described next.

### Interactive wizard

Download the script first, then run it, to get a guided, Nogging-styled
terminal wizard instead:

```bash
curl -fsSL https://raw.githubusercontent.com/JoMe92/nogging/v3.69.0/scripts/bootstrap -o bootstrap
bash bootstrap
```

With both stdin and stdout attached to a real terminal (true in this
download-then-run form, never true for the piped one-liner above), and
[`whiptail`](https://en.wikipedia.org/wiki/Newt_(programming_library))
available or installable via `apt`, `scripts/bootstrap` shows:

1. A welcome screen with the Nogging wordmark and a confirmation of the
   install target before anything happens.
2. An install-path prompt (default: `--repo` if given, else the current
   directory).
3. A checklist of optional components (Pi agent support, the systemd sync
   timer, git hooks, Beads init) — pre-checked to match today's actual
   install defaults exactly, and mapped onto the same flags documented below;
   the wizard adds no install logic of its own.
4. An authentication step: for each of GitHub, Codex, and Claude Code,
   already-authenticated tools are skipped silently; an unauthenticated one
   offers to log in now, handing the terminal straight to that tool's own
   login command (`gh auth login`, `codex login`, or `claude`). Nogging never
   asks for or handles a credential itself.
5. A closing summary naming what was installed, what was skipped, and the
   next command to run.

Force one mode or the other with `--interactive` / `--non-interactive`
regardless of what's detected. If `whiptail` is missing and can't be
installed (no `apt`, no network, no `sudo`), `scripts/bootstrap` prints a
NOTE and falls back to the fully-automated flow rather than failing the
whole install over a cosmetic layer.

Before it changes anything, `scripts/bootstrap` prints a **plan block**
(`Plan for <repo> (Nogging <tag>):`) with one line per tool: `present`,
`install` or `upgrade`, and the version. Printing the plan has no side effects.
After `init` it runs `./scripts/nogg doctor` itself, once. The terminal shows
only the `FAIL` and `WARN` lines; the full report is saved under
`.nogging/state/bootstrap-doctor.log`. It ends with a plain-text **summary**
that is identical in both modes: what was installed and skipped, a read-only
login status for GitHub, Claude Code and Codex (it never asks for or handles a
credential), and the next steps.

What it does, in order (identically for both invocation shapes — the wizard
only changes how the install target and options are chosen, never what
`init` actually does): checks the host is a supported platform
(Debian/Ubuntu-family Linux, x86_64 or aarch64 — see the
[compatibility matrix](compatibility.md)) and refuses clearly otherwise;
provisions Node via `nvm` if an existing Node does not already satisfy the
baseline; `npm install -g` the pinned Claude Code, Codex, and OpenSpec CLIs;
provisions `bd` and Dolt via each project's own official install script,
pinned to an exact release tag; ensures `git`, `tmux`, and `gh` are present
via the system package manager (prompting for `sudo`, never silently); and
finally runs `init` against the target repository and `./scripts/nogg doctor`.

Flags:

- `--repo <path>` — target repository to initialize Nogging into (default:
  the current directory). Created and `git init`-ed first if it doesn't
  exist yet.
- `--with-pi` — install the optional Pi CLI. Check `node --version` yourself.
  Pi requires 22.19 or newer and bootstrap only checks the major version.

- `--no-beads`, `--no-hooks`, `--no-systemd` — forwarded straight to `init`
  (see below); every flag works identically whether typed directly or chosen
  through the wizard's checklist.
- `--interactive` / `--non-interactive` — force the wizard, or the
  fully-automated flow, regardless of what stdin/stdout detection would
  otherwise choose.

**Check existing tools first.** Bootstrap compares npm CLIs to exact pins and
can replace a newer installed version. Its OpenSpec 1.11.0, Claude Code 2.1.260
and optional Pi 0.85.0 pins differ from the versions used for current development.
Review the [compatibility matrix](compatibility.md) before choosing this path.

Already have the whole toolchain? Skip straight to the `npx ... init`
command above.

## What `init` writes

| Class | Paths | Behaviour |
| --- | --- | --- |
| Tool files | `scripts/nogg`, `scripts/session-launch`, `scripts/session-log-writer`, `scripts/install-hooks`, `scripts/test`, shipped `scripts/*.test.sh`, `scripts/hooks/*`, `.agents/skills/planning-interview/` and the Antigravity skills, the Nogging skills under `.claude/skills/` and `.agents/skills/` (see [Instructions and skills](#instructions-and-skills-in-every-ceremonymode)) | copied verbatim; tracked in `.nogging/installed-manifest.json`; unmodified files update cleanly, locally modified files preserved as `<file>.nogging-new` (or overwritten to `<file>.orig` with `--force`); runtime helpers installed executable |
| Reference docs | `docs/nogging/`, including the operating model, architecture, recovery, security, runtime and T3 guides, tests and usage | 22 distinct reference pages listed in the [installer manifest](https://github.com/JoMe92/nogging/blob/develop/bin/lib/manifest.js). Updates preserve modified copies. |
| T3 Code | `t3.json` and `.nogging/templates/t3/{roles,schedules}/` | Merge the worktree setup entry and install role and schedule templates. Follow [T3 setup](using-with-t3.md) to import it. |
| Scaffold | `openspec/config.yaml`, `openspec/project.md`, `.nogging/config.json` | written **only when absent** — never overwritten |
| Merged | `.claude/settings.json`, `.gitignore`, `AGENTS.md`, `.codex/hooks.json`, and a `CLAUDE.md` you keep (never created; see [No `CLAUDE.md`](#no-claudemd-claude-code-reads-agentsmd)) | edited idempotently; your other content is preserved (a `bd`-written `.codex/hooks.json` is never clobbered). `.claude/settings.json` gets the `PreToolUse` OpenSpec guard and the `SessionStart` entry that runs `nogg bead context --hook claude`; `.codex/hooks.json` gets the `SessionStart` entry that runs `nogg bead context --hook codex`, and is created when `bd init` did not write it. Each entry is added once, and one you already have is kept as it is (see [the work context](work-context.md#the-brief-arrives-by-itself)) |
| Codex payload | `.codex/rules/nogging.rules`, `.codex/prompts/{plan,discovery-review,sync-now,orchestrate}.md`, and for the Codex orchestrator `.nogging/launch-profiles/orchestrator.codex.toml` with the shared persona `.nogging/launch-prompts/orchestrator.md` | copied verbatim; tracked in manifest; locally modified files preserved as `<file>.nogging-new` (or overwritten with `--force`); only relevant if you run the loop from Codex — see [`docs/using-with-codex.md`](using-with-codex.md) |
| Pi payload | `.pi/prompts/{plan,discovery-review,sync-now}.md`, `.pi/extensions/` (guard, lifecycle, context, Beads and specialists), `.pi/nogging/` | copied verbatim; tracked in manifest; locally modified files preserved as `<file>.nogging-new` (or overwritten with `--force`); only relevant if you run the loop from Pi — see [`docs/using-with-pi.md`](using-with-pi.md) |
| Antigravity payload (experimental) | `.agents/skills/nogging-{plan,discovery-review,sync-now}/`, the `nogging-guard` and `nogging-observability` groups in `.agents/hooks.json`, `scripts/hooks/agy-guard` | skills and guard copied verbatim and tracked in manifest; `.agents/hooks.json` is merged by named group, so your other hooks are kept; only relevant if you run the loop from Antigravity — see [`docs/using-with-antigravity.md`](using-with-antigravity.md) |
| Rendered | `systemd/nogg-sync-<slug>.service` and `.timer`, `systemd/nogg-orchestrator-<slug>.service`, `systemd/nogg-loops-<slug>.service` and `.timer`, `systemd/nogg-nightly-<slug>.service` and `.timer` | generated with this repo's absolute path; `<slug>` is the sanitized repo directory name |

`.nogging/config.json` records `name` (your repo's directory name) and
`nogging_version`.
`.nogging/installed-manifest.json` tracks SHA-256 digests of all installed verbatim
and doc files for three-way comparison during updates.

The shipped `scripts/*.test.sh` files are Nogging's own self-tests. In your
repository `scripts/test` skips every `*.test.sh` file the manifest records and
runs only your own `scripts/**/*.test.sh`; `NOGG_SELFTEST=1 scripts/test` runs
the shipped self-tests as well.

Your OpenSpec changes, README and `package.json` remain yours. By default
`bd init` initializes the tracker. If Beads owns the hooks directory the
installer can compose hooks there. Review those files before committing.

### OpenSpec history check in CI

`init` and `update` install the executable `scripts/check-openspec-writes` and
an example workflow at `.nogging/templates/ci/nogging-openspec.yml`. They do
not install a workflow into `.github/`. To enable the check, review and copy
that template to `.github/workflows/` and require its PR check in branch
protection. It fetches the current base branch and checks non-merge commits
against it; run it locally with `scripts/check-openspec-writes <base>`. A PR can
edit the workflow or checker it runs: require review of workflow changes and
`scripts/check-openspec-writes` changes (including its dependencies), because a
required check alone does not prevent weakening the check. The history check recognizes planning and initial install commits and older sync trailers and task ticks. Current execution commits must leave the plan alone. A trailer can be
typed by anyone: this is a review backstop, not proof of authority. See the
[security model](security-model.md#openspec-history-backstop).

### Instructions and skills in every `ceremony.mode`

`init` and `update` write one Nogging block into `AGENTS.md`, at most 80 lines: the hard rules,
the session and role rules in one paragraph, the list of skills and a short note per runtime. They
install the Nogging skills under `.claude/skills/<name>/SKILL.md` and
`.agents/skills/<name>/SKILL.md`, the same file under both roots and tracked in the manifest like
every copied file: `nogging-lead-workflow`, `nogging-planning`, `nogging-sessions`,
`nogging-specialists`, `nogging-recovery`, `nogging-ui`, `nogging-design-review`,
`nogging-debugging` and `source-review`. The three Lead skills cover a screen (`nogging-ui`), a
screenshot review (`nogging-design-review`, which uses only a browser or screenshot tool the session
already has) and a failure (`nogging-debugging`). Every skill carries the
detail that is not in the block, and an agent reads one when its situation arises; a runtime that
does not load skills by itself reads the file by its path.

The same block and the same skills go into every install, whatever `ceremony.mode` says: the mode
governs triage and lanes only (see [Configuration](configuration.md#ceremony)). A skill you edited
is kept at `update`, with the release beside it as `<file>.nogging-new`. `remove` deletes the skills
with the rest of the payload.

### Flags

- `--dry-run` — Show what would change, write nothing
- `--force` — Overwrite locally modified verbatim files on init/update, keeping a
  `<file>.orig` backup (default: keep the file and write upstream to
  `<file>.nogging-new`)
- `--no-beads` — Skip initializing the Beads issue tracker; use this only when
  the tracker is intentionally provisioned separately
- `--no-hooks` — Skip installing the git hooks
- `--no-systemd` — Skip rendering the systemd units
- `--verbose` — List every file under its class (default: counts only)
- `-v`, `--version` — Print the Nogging package version
- `-h`, `--help` — Show this help

`init` and `update` accept all of these. On `update`, `--dry-run`, `--force`,
`--no-hooks` and `--no-systemd` apply to the corresponding writes; `remove`
supports `--dry-run` for a non-mutating preview. `init` is idempotent;
re-running it is safe. `npx github:JoMe92/nogging#<tag> --help` prints the
same list and ends with pointers to this guide and the pinned bootstrap.

## What the installer prints

`init` and `update` print the same blocks, in this order. The wording is the
installer's; only the stable shapes are described here.

1. **Preflight** — a short host check that runs first, also under `--dry-run`.
   It checks the required tools in
   [Prerequisites](#prerequisites-in-the-target-repo) and lists the optional
   ones it found: `Preflight: 7/7 required tools OK; optional: tmux, claude`.
   Each tool that is missing, too old or unreadable gets one line with a
   `fix:` hint, and a missing optional tool gets a `WARN` line. Preflight is
   **advisory**: it never changes the exit status, never blocks or alters a
   write, installs nothing and uses no network. `doctor` stays authoritative.
2. **Changes** — one line per file class with counts (`Tool scripts  34
   created`). `--verbose` lists every file under its class.
3. **Verdict** — the first line is either `Nogging is ready — …` or
   `Nogging is installed but not ready: <gap>; <gap>`. Each gap gets one
   `fix:` line.
4. **Next steps** — a numbered list. After `init`: resolve any gaps, run
   `./scripts/nogg doctor`, commit the scaffold through the
   [install writer](#the-first-install-commit), create one Bead for the install and commit the rest of
   the payload with its token in the subject, then start your first plan with `/plan` in Claude
   Code or `./scripts/nogg worktree plan <planning-id> <description>`. When
   the repository holds `t3.json`, one more step names "Import from t3.json" in the T3
   project settings (one time) and the by-hand `./scripts/nogg t3 setup` until then; see
   [Nogging with T3](using-with-t3.md). After
   `update`: review each `.nogging-new` file, then check the installation.
   After `remove`: disable the units, review the shared entries left behind,
   commit. Optional steps, such as enabling the sync timer, are marked
   `(optional)`.

`npx github:JoMe92/nogging#<tag> doctor` runs the installed
`./scripts/nogg doctor`, prints its report unchanged, then the same verdict
and next steps, and exits with doctor's status.

## The first install commit

`init` scaffolds `openspec/config.yaml` and `openspec/project.md`, and `openspec/` is
read-only for every commit but a planning, sync or task-tick one. A fresh repository
has none of those, so its first commit would be refused. Commit the scaffold with the
`install` writer; `--no-verify` is never needed:

```bash
git add openspec
NOGGING_WRITER=install git commit -m "chore(install): scaffold openspec" -m "Nogging-Writer: install"
```

The `pre-commit` hook runs `./scripts/nogg writer-check install`, and the commit-msg hook
and `scripts/check-openspec-writes` accept the `Nogging-Writer: install` trailer, only for a
commit that **adds** `openspec/config.yaml` and/or `openspec/project.md` as regular files
in a repository whose history has never held `openspec/` (on any ref); an existing project
with history but no `openspec/` qualifies, an orphan or older branch of an established
repository does not. Every modification, deletion, other `openspec/` path and any commit
after `openspec/` exists is refused with the index untouched, and so is a `HEAD` the hook
cannot read, so the boundary is no weaker afterwards. A Bead is not needed for this one commit.

Once `openspec/` exists, every other commit is an execution commit and its subject needs a real
Bead token. The rest of the payload (tool scripts, hooks, docs, configuration) therefore goes in
a second commit, made with one Bead for the install, again without `--no-verify`:

```bash
bd create "Install Nogging" -t task --silent        # prints the Bead ID, e.g. SPEC-abc
git status                                          # look first: leave out files that are not from the install
git add -A
git commit -m "chore(install): add the Nogging payload [SPEC-abc]"
```

`git add -A` also stages your own untracked files, such as a `.env`. Read `git status` first and,
if it lists any that are not from the install, stage the install's files by path instead.

`init` prints both commits, in this order, as its next steps; use the ID `bd create` printed in
place of `<bead-id>`. Close the Bead when the commit is made.

## After `init`

Follow the numbered **Next steps** the installer printed. The usual sequence:

```bash
./scripts/nogg doctor
./scripts/nogg validate
systemctl --user enable --now "$PWD/systemd/nogg-sync-<slug>.timer"
```

`init` runs `bd init` automatically unless `--no-beads` was supplied. Replace
`<slug>` with the filenames printed by the installer. Enabling the timer is an
explicit opt-in (marked `(optional)` in the next steps); review the generated
unit before doing so. The nightly test timer is for a repository whose CI runs no
tests: `doctor` says when to enable it, and
[the nightly run](test-control.md#the-nightly-run) explains what it does. `remove` names
its worktree at `<repository>-nightly` when one exists.

If your repository is public, note that `bd init` points Beads' Dolt sync
remote at the project's own Git remote, which publishes all Beads data —
Bead titles, notes, memories and owner identities, including their history —
alongside the code. Point Beads at a separate private repository instead; see
[Beads data and privacy](security-model.md#beads-data-and-privacy).

Confirm the pinned package version before changing an installation:

```bash
npx github:JoMe92/nogging#<tag> --version
```

The output must equal that tag's semantic version. `version` is an equivalent
subcommand.

### Without systemd

An install without systemd is inert: it renders no unit and starts nothing, and the Claude/native
orchestrator, which needs neither `happier` nor Codex, still reports `orchestrator status`.

Install with `--no-systemd` and run `./scripts/nogg sync --now` when you want
an immediate reconciliation. A scheduler other than systemd may invoke
`./scripts/nogg sync`, but it must use the repository root as its working
directory and must not overlap another sync process.

## Updating

```bash
npx github:JoMe92/nogging#<new-tag> update
```

`update` refreshes the tool files, reference docs and merged files, and bumps
`nogging_version`. It does **not** run the scaffold step, so
`openspec/project.md`, the config `name`, and everything under
`openspec/changes/` are left exactly as they are.

`update` replaces whatever stands between the Nogging markers in `AGENTS.md` with the one block
and installs the Nogging skills (see
[Instructions and skills](#instructions-and-skills-in-every-ceremonymode)). An `AGENTS.md` that
is a symbolic link, not UTF-8 text, not a regular file, or whose Nogging markers do not pair up is
left unchanged with a warning that names the fix; several Nogging blocks become one, and a file
with CRLF line breaks keeps them.

### Upgrading to 4.0: one block and the skills

- `update` replaces the Nogging block in `AGENTS.md` with the one block, in every
  `ceremony.mode`; an earlier full or lean block (with its `<!-- nogging:instructions lean -->`
  line) is replaced. A local edit inside the markers is replaced as before: edits belong outside
  the markers.
- The Nogging skills are now installed under `.claude/skills/` and `.agents/skills/` in every mode.
- `update` removes the unmodified OpenSpec workflow skills (`.agents/skills/openspec-*` and
  `.agents/skills/.openspec-target`), the Beads skill (`.agents/skills/beads/`) and
  `planner-handoff` (under both skill roots), and a skill directory once it is left empty. A copy
  counts as unmodified when it matches the digest in `.nogging/installed-manifest.json`, or, in an
  install without that manifest, a release baseline. An edited copy is kept and named under *Needs
  your review*, and so is one that is a link or cannot be read; `update` never follows a link. A
  same-named file Nogging did not record (one that `openspec init` or `bd setup codex` wrote) is
  left alone. Run `openspec init` or `bd setup codex` to get the upstream skills back.
- Only the `code-reviewer` specialist ships. `update` removes the unmodified `architect`,
  `ui-ux-designer`, `backend-engineer`, `frontend-engineer` and `test-runner` definitions from
  `.claude/agents/`, by the same rule, and keeps an edited one, which no Nogging tool offers any
  more. Claude Code itself still loads every file in `.claude/agents/`, so delete a kept copy to
  be rid of it. Pi's `specialist` tool and its out-of-process launch know only `code-reviewer`. Persona
  entries for the five in `.nogging/config.json` stay and do no harm.
- `doctor` no longer warns about a block that does not match the mode.
- Rules that changed: `nogg test bead` runs in CI. A Lead pushes its own branch and opens a pull
  request, and never merges it itself. A one-Bead session stops on a blocking discovery. There is
  no commit line range (`task_sizing.commit_lines` stays an optional key) and no SHA list in the
  evidence note, and no instruction asks an agent to read the README or the operating model before
  work.

### No `CLAUDE.md`: Claude Code reads `AGENTS.md`

From 4.0 Nogging writes no `CLAUDE.md`. Claude Code 2.1.277 and later reads `AGENTS.md`
itself, but only while no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the
repository or a directory above it hides it. Migration from 3.x, at the next `update`:

- A `CLAUDE.md` that held nothing but the Nogging block is deleted, and the report names it.
- A `CLAUDE.md` or `.claude/CLAUDE.md` with your own text keeps that text unchanged; the old
  Nogging block is replaced by one that only imports `AGENTS.md` (`@AGENTS.md`, or
  `@../AGENTS.md` in `.claude/CLAUDE.md`), so Claude Code loads both.
- A `CLAUDE.md` that `bd init` writes during `init`, holding only bd's Beads block, is deleted
  again; the `bd prime` hooks bd wrote stay.

Nogging never writes `CLAUDE.local.md` or a file above the repository. When one of those
would hide `AGENTS.md`, `doctor` warns and names the fix: an `@AGENTS.md` line in the
repository's `CLAUDE.md`, or "CLAUDE.md and AGENTS.md" under *Project instructions* in Claude
Code's `/config`. Claude Code ignores that setting in the project `.claude/settings.json`.
`doctor` also warns when the `claude` on `PATH` is older than 2.1.277.

### Preserving local modifications (`.nogging-new` and `--force`)

When updating, Nogging uses `.nogging/installed-manifest.json` (or bundled release
baselines for upgrades from legacy releases) to perform a three-way comparison
between the currently installed file, the incoming release, and the baseline digest:

- **Unmodified files** update cleanly to the incoming version.
- **Locally customized files** (for example, edited rules in `.codex/rules/nogging.rules`
  or tuned prompt instructions in `.nogging/launch-prompts/orchestrator.md`) are
  **preserved** by default. Nogging retains your modified file, writes the upstream
  version alongside it as `<file>.nogging-new`, and emits a warning in the update report.
- **Doctor warnings**: `./scripts/nogg doctor` inspects the repository and prints a
  warning for each pending update:
  ```text
  WARN  locally modified file has pending upstream update: <path> (review <path>.nogging-new and reconcile)
  ```
  This warning is advisory and does not fail doctor checks. To reconcile, compare
  `<file>` and `<file>.nogging-new`, incorporate desired changes into `<file>`, and
  delete `<file>.nogging-new`.
- **Force overwrite (`--force`)**: If you intentionally wish to overwrite local edits
  with upstream files, pass `--force`:
  ```bash
  npx github:JoMe92/nogging#<new-tag> update --force
  ```
  With `--force`, Nogging backs up your existing file to `<file>.orig` before
  overwriting it with the upstream release file. Review the `<file>.orig` backup
  and delete it when satisfied.

### Updating and rolling back

Update an installation by running the desired pinned successor tag from the
target repository root:

```bash
npx github:JoMe92/nogging#<new-tag> update
```

For rollback, run `update` from the exact preceding supported tag. This restores
that tag's managed payload while retaining OpenSpec changes, Beads data,
`.nogging/` state, the configuration name, service filenames, and unrelated
Claude, Codex, and Pi settings. Do not use an unpinned branch for either step.
Run the pinned package's `--version` first and record both the version being
left and the version selected for update or rollback.

Update never starts, stops or reselects the orchestrator. A saved runtime selection (Claude or
Codex), every exact-conversation checkpoint and a stopped service are kept as they are, and a
locally modified managed file (for example `.codex/prompts/orchestrate.md`) stays with the
upstream copy beside it as `<file>.nogging-new`. Before rolling back across a release that added a
runtime, run `scripts/nogg orchestrator stop`, check `orchestrator status`, back up
`.nogging/state/orchestrator.json` and select Claude/native
(`orchestrator start --agent claude`); see `failure-recovery.md` *Orchestrator runtime recovery*.
Installing the Codex orchestrator's trust is your step, not the installer's
(`using-with-codex.md` *Trust setup*).

### Upgrading from 3.x: the Console is retired

The development branch for 4.0 has no Console or dashboard, and no `nogg console` or `nogg dashboard` command
to stop them. `update` and `remove` therefore retire an installed `nogg-console-<slug>.service`
or `nogg-dashboard-<slug>.service` of this checkout themselves:

1. A unit in the user unit directory (`$XDG_CONFIG_HOME/systemd/user`, else
   `~/.config/systemd/user`) is retired only when its `WorkingDirectory=` names this checkout.
   A checkout with the same directory name elsewhere has the same slug: its unit is left
   untouched and named in the output, and this checkout's secrets and records stay while it may
   run. When the directory it names no longer exists, the checkout may have been moved: the next
   steps name the `systemctl --user disable --now` command and the unit file to delete, and the
   run still succeeds. `doctor` warns of the same case.
2. The unit is stopped and disabled (`systemctl --user disable --now <unit>`), and only when
   `systemctl --user is-active <unit>` then answers `inactive`, `failed` or `unknown` is its file
   deleted and the user manager reloaded (`systemctl --user daemon-reload`).
3. Only then are the secrets and service records deleted: under `.nogging/state/console/` the
   `secret`, `login-codes/`, `grants/`, `notifications/vapid.json`, `service.json`,
   `served-build.json` and `pi-search.sock`; under `.nogging/state/dashboard/` the `secret`,
   `consent.json` and `control.sock`.
4. Every other file there may be yours and is kept and listed: the audit log, chat images,
   planning conversations, voice settings, sent-message receipts. Delete them when you no longer
   need them.

A unit that cannot be stopped (no `systemctl`, no user manager, a failing call) keeps its file and
the secrets: the command finishes its other work, prints the exact `systemctl` command and exits
non-zero (a `--dry-run` never does). Run that command yourself, then run `update` again. A unit
link whose target is gone is named with the `rm` that removes it, since `systemctl disable` does
not. Only directories the retirement emptied are removed; an empty one of yours stays. A symbolic link, as the unit file,
the state directory or an entry in it, is reported and never followed or deleted. With nothing
installed the retirement prints nothing.

A Tailscale Serve mapping is your host's configuration: when the Console's service record names
one, the output prints the exact command, for example
`tailscale serve --https=8443 --set-path=/ off`, and the installer never runs `tailscale`.

The rendered stub `systemd/nogg-console-<slug>.service` leaves like every retired file: unmodified,
it is removed; changed, it is kept and listed under *Needs your review*. `init` no longer renders
it. Until the retirement is done, `./scripts/nogg doctor` warns about a leftover unit or secrets
and notes the files kept, each time naming `update`; it never starts, stops or changes a unit.

The Pi search key you stored (`~/.config/nogging/pi-search.key` by default) is your provider
credential, not a Nogging secret: nothing reads or deletes it any more.

#### A host whose checkout is the Nogging source

A checkout of the Nogging repository itself, such as the delivery host, is not installed by
`update`, so its Console is retired by hand. Run these steps one at a time in the canonical
checkout, from a login terminal, before or after the 4.0 code reaches it (the running Console stops
working once it does). Each step runs only when the one before it succeeded.

1. Name the units and check that each one that exists names this checkout. Leave any unit whose
   `WorkingDirectory=` names another checkout alone, and stop here for it.

   ```bash
   slug=$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]\{1,\}/-/g; s/^-//; s/-$//')
   units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
   grep -H '^WorkingDirectory=' "$units/nogg-console-$slug.service" "$units/nogg-dashboard-$slug.service"
   ```

2. Only if the Console's service record names a Tailscale Serve mapping, end it. This prints the
   exact command, with the port the record holds; run what it prints:

   ```bash
   python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); print("tailscale serve --https=%s --set-path=/ off" % r.get("servePort", 8443) if r.get("serveHost") else "no Tailscale Serve mapping recorded")' .nogging/state/console/service.json
   ```

3. Stop and disable each unit that exists and names this checkout, and delete its file only once it
   stopped. If `disable --now` fails, stop: keep the unit file and the secrets until it is stopped.

   ```bash
   for name in "nogg-console-$slug.service" "nogg-dashboard-$slug.service"; do
     [ -e "$units/$name" ] || continue
     systemctl --user disable --now "$name" && rm -f "$units/$name" || { echo "stopped at $name" >&2; break; }
   done
   systemctl --user daemon-reload
   ```

4. Once neither unit runs, delete the secrets and service records, and nothing else:

   ```bash
   if ! systemctl --user is-active -q "nogg-console-$slug.service" "nogg-dashboard-$slug.service"; then
     ( cd .nogging/state/console 2>/dev/null && rm -rf secret .secret.*.tmp login-codes grants \
         notifications/vapid.json service.json .service.json.*.tmp served-build.json \
         .served-build.json.*.tmp pi-search.sock planner/devices planner/pairing planner/owners/*/push )
     ( cd .nogging/state/dashboard 2>/dev/null && rm -f secret consent.json control.sock )
     rm -f "systemd/nogg-console-$slug.service"
   fi
   ```

5. Check: `./scripts/nogg doctor` shows no retired Console or dashboard WARN. Its NOTE names the
   files kept as yours (the audit log, chat images, planning conversations); delete them when you
   no longer need them.

The Tailscale command is printed only by the run that deletes the service record: note it before
step 4 (or from the `update` output on a consumer host), since nothing names it afterwards.

### Repairing session helpers

`scripts/nogg`, `scripts/session-launch`, and `scripts/session-log-writer`
must come from the same distribution. Both wrappers are managed files:
`init` and `update` replace their content and restore executable permissions.
Keep custom launch settings in a separately named profile rather than editing
these wrappers or the shipped profile names.

If `doctor` reports a missing, non-executable, or incompatible session helper,
run `update` from a pinned release containing the helper-contract repair, then
run `./scripts/nogg doctor` again. Repeating an older release that omitted the
helpers cannot repair the omission. Refresh an existing implementation
worktree too if its committed payload still contains the older helpers.

Session launch checks the helper contract and all emitted options before any
tmux call or session record. An incompatible helper therefore leaves no
half-started session to clean up. A runtime that fails after this check has a
failed session record and a redacted diagnostic log; use `session list` and
`session log <name>` to read the original startup error.

The repair preserves OpenSpec changes, Beads, unrelated hooks and configuration,
and profiles outside Nogging's owned names. `remove` deletes the owned wrappers
along with the other managed payload while retaining those user files.

## Removing the installed payload

Run the pinned successor package that is currently installed:

```bash
npx github:JoMe92/nogging#<tag> remove
```

`remove` first retires an installed Console or dashboard service of this checkout, as `update`
does ([Upgrading from 3.x](#upgrading-from-3x-the-console-is-retired)), then deletes exact
manifest-owned tool, prompt, agent, reference-document, and generated-unit files. It also removes the managed blocks from `AGENTS.md`
and from a `CLAUDE.md` or `.claude/CLAUDE.md`, deleting such a file when nothing else is left in it, the matching Claude guard entry and the brief hook entries of
`.claude/settings.json` and `.codex/hooks.json`. It preserves OpenSpec,
Beads, `.nogging/` configuration/state/reports (including the saved orchestrator selection and
its checkpoints), provider transcripts, and unrelated settings. Removal never deletes a Codex or
Claude conversation.
Shared `.gitignore` entries and Git hooks are left for manual review because
the installer cannot prove whether another tool now owns them.

## Prerequisites in the target repo

The installer's preflight checks exactly these tools; the table is the same
one it uses.

| Tool | Minimum | Required |
| --- | --- | --- |
| Node.js | 22 | required |
| Git | 2.30 | required |
| Bash | 4.4 | required |
| Python 3 | 3.9 | required |
| OpenSpec CLI | 1.11 | required |
| bd (Beads) | 1.2 | required |
| Dolt | 2.3 | required |

`bd` and a reachable Dolt are what executable work and synchronization need;
`init` initializes Beads by default. The OpenSpec CLI validates planning
artifacts. Linux is the supported host.

Optional, reported by the preflight as `optional:` or `WARN`:

- **tmux** for supervised sessions and the session orchestrator. Experimental herdr can host workers. T3 threads need neither backend.
- **systemd** user services — install with `--no-systemd` otherwise.
- An agent CLI. For the **Claude Code path**: the `claude` CLI and
  authentication. For the **Codex agent path only**: the `codex` CLI and a
  Codex login; see [`docs/using-with-codex.md`](using-with-codex.md). For the
  **Pi agent path only**: the `pi` CLI (needs Node.js ≥ 22.19.0 to run,
  separate from the installer's own Node ≥ 22) and a configured model
  provider; see [`docs/using-with-pi.md`](using-with-pi.md). Antigravity's
  `agy` is also detected.

The complete support classification and evidence links are in the
[compatibility matrix](compatibility.md).

## Caveat: `core.hooksPath`

`scripts/install-hooks` puts the four Git hooks (`pre-commit`, `commit-msg`,
`pre-push`, and `pre-rebase`) where Git runs them:

- With no `core.hooksPath`, it copies them into `.git/hooks`.
- When `core.hooksPath` is the repository's `.beads/hooks` (the Beads
  integration), it composes: each hook keeps its Beads-managed block, which
  runs first, and gains one `BEGIN/END NOGGING HOOK` block that calls
  `scripts/hooks/<name>`. A refusal from either stops the Git operation.
  Rerunning it rewrites only the Nogging block. A hook file holding anything
  else is refused, naming the file, before any file changes: move that custom
  logic out and rerun `scripts/install-hooks`.
- Any other `core.hooksPath` is left unchanged, and `init` and
  `scripts/install-hooks` warn that Nogging's local Git hooks are not active.
  Wire `scripts/hooks/` into that directory yourself, or clear
  `core.hooksPath` and rerun `scripts/install-hooks`.

`core.hooksPath` itself is never changed. The
`PreToolUse` OpenSpec guard in `.claude/settings.json` is unaffected.

### What `doctor` says about the hooks

`./scripts/nogg doctor` reads where Git takes its hooks from (honouring
`core.hooksPath`) and prints nothing when all four Nogging hooks are present
and current there. Its lines are a WARN or a NOTE, never a failure, and never
change its exit code; it changes no hook file.

- `WARN git hooks: Git does not run Nogging's <hooks> hook from <dir>` — the
  hook is missing (only Git's `.sample` files, say) or, in `.beads/hooks`, has
  no Nogging block. Run `./scripts/install-hooks`.
- `WARN git hooks: Git reads hooks from core.hooksPath <dir>, where <hooks>
  lacks the Nogging block` — another hooks path. Call Nogging's hooks from
  there: in each of `pre-commit`, `commit-msg`, `pre-push` and `pre-rebase`,
  add the block `scripts/install-hooks` composes (it starts with
  `# --- BEGIN NOGGING HOOK v1 ---` and runs
  `"$(git rev-parse --show-toplevel)/scripts/hooks/<name>" "$@" || exit $?`),
  or clear `core.hooksPath` and rerun `scripts/install-hooks`.
- `NOTE git hooks: installed <hooks> in <dir> differs from this checkout's
  scripts/hooks/` — an older or edited copy. Rerun `./scripts/install-hooks`.
- `NOTE git hooks: tracked .beads/hooks/<hooks> differs from its committed
  version` — the composed hooks are not committed, so a checkout, reset, new
  worktree or `bd hooks install` restores the Beads-only file without the
  Nogging block. Commit the composed files (`git add .beads/hooks` and a
  `chore:` commit), or rerun `scripts/install-hooks` after each such step.

## Cloud sessions

A Claude Code cloud session's assigned `claude/*` branch is never a valid pull
request source — push the branch `nogg worktree implement` / `worktree plan`
allocated and open the PR from that branch instead; see `AGENTS.md`'s
Claude Code tool notes.

A fresh cloud container also starts from whatever the repository clone
carries, with no locally-configured `core.hooksPath` and no initialized Beads
database. `init` ships `scripts/hooks/session-start-cloud-bootstrap` — guarded
to a no-op outside `CLAUDE_CODE_REMOTE=true` — that installs missing `bd` and Dolt
using tagged installers, activates `core.hooksPath`, and runs `bd bootstrap`.
If either installed version differs from the [compatibility baseline](compatibility.md),
the hook warns on stderr and continues. It is **not** wired into
`.claude/settings.json` by default: a `SessionStart` hook runs real setup work
with real time cost on every session start, so a repository that uses cloud
sessions opts in deliberately by adding it to the `SessionStart` array:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/scripts/hooks/session-start-cloud-bootstrap" }
        ]
      }
    ]
  }
}
```
