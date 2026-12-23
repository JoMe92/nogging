---
parent: Concepts
nav_order: 6
permalink: /guide-diagrams.html
---
<!-- The permalink keeps the relative brand/ image paths valid on GitHub and on the built site. -->

# Guide diagrams

Four illustrations of how Nogging fits together, each with a full-size link and the same
content as text, so nothing depends on the image. They show the order and the roles. They
carry no version pin and no long command: copy those from [Installation](installation.md).

- [Quick start](#quick-start): from a fresh machine to a first change.
- [Daily workflow](#daily-workflow): plan, assign, build, review and mirror.
- [Communication model](#communication-model): who decides, plans, implements and advises.
- [Tool map](#tool-map): what runs on top of what, and where state lives.

## Quick start

[![Quick start diagram. Five steps: check the host and tools, choose an install path, verify with doctor, optionally enable background sync, run a first change. Two steps need your decision. The text below gives the same content.](brand/guide-quick-start.png)](brand/guide-quick-start.png)

[Open the full-size quick start diagram](brand/guide-quick-start.png). The commands are in
[Installation](installation.md); the walk-through is [Your first change](first-change.md).

1. **Check the host and its tools.** Linux only: Ubuntu x86_64 and Debian aarch64 are supported;
   macOS, Windows and WSL are not. Required: Node.js 22 or newer, Python 3.9 to 3.13, Git 2.30 or
   newer, GNU Bash 4.4 or newer, OpenSpec CLI 1.11.x, Beads (`bd`) 1.2.x and Dolt 2.3.x. Optional:
   tmux 3.2 or newer for supervised sessions, systemd 252 or newer for background sync, and an
   agent CLI (Claude Code, Codex or Pi; Pi needs Node.js 22.19 or newer). Antigravity is
   experimental. See the [compatibility matrix](compatibility.md).
2. **Install Nogging: choose one path** (you decide). On a fresh machine, run the pinned bootstrap
   command, which provisions the toolchain and then runs `init`; choose no background services in
   its wizard. If the toolchain is already installed, run the pinned `init --no-systemd` command
   inside your Git repository. Always pin a tagged release, never `main` or `develop`.
3. **Verify.** Run `./scripts/nogg doctor`, which reports missing tools and a readiness verdict
   and installs nothing, then `./scripts/nogg validate`. Before planning, the repository needs a
   reachable `origin` remote with a `develop` branch.
4. **Optional: background sync.** Skipped with `--no-systemd`. Read the
   [safety warning](https://github.com/JoMe92/nogging#safety-warning) first. Enable the timer
   with `systemctl --user enable --now nogg-sync.timer`, or run `./scripts/nogg sync --now` by
   hand at any time.
5. **Run your first change.** (a) Plan with `/plan` in Claude Code or a planning session, and
   approve the plan (you decide). (b) Assign: `bd ready` and `bd show <id>`; you pick the task.
   (c) Run: `./scripts/nogg session launch --role lead --bead <id>` then
   `./scripts/nogg session kickoff <name>`; the Lead is restricted by default. (d) Review the
   commits and passing check evidence, run `./scripts/nogg sync --now`, and accept the result or
   send it back (you decide).

## Daily workflow

[![Daily workflow diagram. Five stages: agree the plan, assign work and choose the authority, the Lead builds and proves one Bead, review the result, mirror the evidence and close out. Four of the five stages are marked as your decision. The text below gives the same content.](brand/guide-daily-workflow.png)](brand/guide-daily-workflow.png)

[Open the full-size daily workflow diagram](brand/guide-daily-workflow.png). Details:
[Operating model](operating-model.md), [Running work in sessions](running-work-in-sessions.md),
[Testing policy](testing-policy.md) and [Test control](test-control.md). In the diagram `nogg`
means `./scripts/nogg`.

1. **Agree the plan** (you decide). A planner works in its own worktree under a planning lock:
   `/plan` in Claude Code, or `nogg session launch --role planning`. It runs `nogg validate`,
   `nogg materialize <change>` and `nogg plan-end`. Only a planning session writes `openspec/`.
   You check that the tasks and checks say what you asked for, and nothing runs until you approve.
2. **Assign work and choose the authority** (you decide). `bd ready` lists unblocked Beads,
   `bd show <id>` shows one, then `nogg session launch --role lead --bead <id>` and
   `nogg session kickoff <name>`. Restricted is the default: no `git push`, no remote Dolt sync,
   no destructive shell. `--full-access` is a separate choice for a host and repository you
   trust; read the [security model](security-model.md) first.
3. **The Lead builds and proves one Bead.** In order: `bd update <id> --claim`,
   `nogg worktree implement <bead> <branch>`, commits with a Conventional subject and the `[<id>]`
   token, `bd close <id>` then `nogg task-done <id>`, and an evidence note listing every commit
   SHA and the checks. Tests run in stages: `nogg test changed` while working, `nogg test commit`
   before each commit; `nogg test bead` runs in CI (locally only with a reason in the Bead note), and
   `nogg test full` runs in CI, for a release or in the nightly run. A test is never deleted, skipped or weakened to pass.
4. **Review the result** (you decide). Watch with `nogg session list`,
   `nogg session log <name> --follow`, `nogg session watch` or the [Console](console.md). A
   restricted Lead commits and hands the branch back; it cannot push, so you deliver it. A trusted
   Lead may push its branch and open a pull request, and CI runs the checks. A failing check means
   asking for a fix, not accepting.
5. **Mirror the evidence and close out** (you decide). `nogg sync --now`, or the optional
   30-second timer, copies facts from closed Beads into the OpenSpec execution log. Sync never
   pushes, closes a Bead, archives a change or edits the agreed spec. Triage discoveries with
   `/discovery-review`; `nogg doctor` reports when a change is ready to archive, which you decide.
   Acceptance is a signed human report.

## Communication model

[![Communication model diagram. The Product Owner decides and approves. An optional Orchestration Agent launches and steers sessions. The Planning Agent writes OpenSpec and creates Beads. The Lead Agent claims a Bead, delegates, commits and closes it. Specialists advise or implement but never commit. A mechanical sync mirrors closed Beads into OpenSpec. The text below gives the same content.](brand/guide-communication-model.png)](brand/guide-communication-model.png)

[Open the full-size communication model diagram](brand/guide-communication-model.png). Details:
[Operating model](operating-model.md#roles) and
[Architecture](architecture.md#the-openspec-write-boundary).

- **Product Owner (human).** Decides, approves, accepts and archives.
- **Orchestration Agent** (optional, on Claude Code or Codex). An always-on session that launches, steers
  and stops Planning and Lead sessions. It never signs an acceptance report. Without it, you do
  this yourself.
- **Planning Agent.** Works in its own worktree with the planning lock held. Writes and validates
  OpenSpec, turns tasks into Beads and never implements code.
- **Lead Agent** (also called the Main Worker). Claims one ready Bead, delegates isolated slices,
  validates, commits, closes the Bead and records discoveries. It never writes `openspec/`.
- **Specialists**, each on one claimed Bead. Advisory, returning text only: `architect`,
  `ui-ux-designer` and `code-reviewer`. Implementing, editing files but never committing:
  `backend-engineer`, `frontend-engineer` and `test-runner` (tests only). None of them claims or
  closes a Bead or commits; the Lead does.
- **Stores.** OpenSpec holds what was agreed, Beads what is happening, Git what was implemented
  (commits carry the `[<id>]` token). Planning writes OpenSpec and creates Beads; the Lead claims
  and closes Beads and commits to Git. Planning and the Lead meet only in OpenSpec and Beads.
- **Write boundary.** Only a planning session can write `openspec/`.
- **Sync** (mechanical; an optional 30-second timer or `nogg sync --now`). Reads closed Beads and
  mirrors the facts into the OpenSpec execution log. It never pushes, closes a Bead, archives a
  change or edits the agreed spec.

## Tool map

[![Tool map diagram. You, agent sessions, the optional Console and optional automation reach one CLI, scripts/nogg, which drives OpenSpec, Beads with Dolt, Git, a session backend and optional systemd. Records to keep are openspec/, the Beads database, Git history and .nogging/. A few local files are safe to delete. The text below gives the same content.](brand/guide-tool-map.png)](brand/guide-tool-map.png)

[Open the full-size tool map diagram](brand/guide-tool-map.png). Details:
[Architecture](architecture.md), [Compatibility](compatibility.md),
[herdr backend](using-with-herdr.md) and [Failure recovery](failure-recovery.md).

- **Who uses it.** You at a terminal; agent sessions (Claude Code, Codex, Pi; Antigravity is
  experimental) under a restricted or trusted profile; the optional [Console](console.md), which
  reads through the read-only `nogg api` and writes only named, confirmed ticket actions; and
  optional automation, the sync timer (a systemd user unit) and Git hooks.
- **One CLI.** `scripts/nogg` (Bash and Python) with `init`, `doctor`, `validate`, `plan-begin` and
  `plan-end`, `materialize`, `sync`, `worktree`, `session`, `test`, `api` and `console`.
- **It drives:** OpenSpec CLI 1.11.x (required; written only in a planning session); Beads `bd`
  1.2.x with Dolt 2.3.x (required; read and write, Dolt reached only through `bd`); Git 2.30 or
  newer (required); a session backend, tmux 3.2 or newer by default (optional) or herdr 0.9.x
  (experimental), where the Orchestration Agent always uses tmux; and systemd 252 or newer
  (optional, `--no-systemd` skips it).
- **Records to keep:** `openspec/` (agreed intent, versioned in Git), the Beads database (never
  delete a closed Bead), Git history with branches and worktrees, and `.nogging/` (gitignored;
  locks, session and worktree records, sync status; leave live records and locks alone).
- **Safe to delete:** finished-session records (deleting one drops history only),
  `last-skip.json` and `acknowledged-discoveries.json`. Never delete `.nogging/` as a whole, a live
  session's record, a lock or a closed Bead; follow [Failure recovery](failure-recovery.md).

Maintainers: the sources, rendering recipe and review notes for these images are kept outside the
published site, in the repository's `maintainers/diagrams/` folder.
