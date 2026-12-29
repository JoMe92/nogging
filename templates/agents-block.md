## Nogging agent instructions

Tool-neutral rules; per-tool specifics are in *Tool notes*, the model in
`docs/nogging/operating-model.md`. Where Beads' own guidance (`bd prime`, its managed blocks)
differs, these rules apply. Project facts that other sessions need go to `bd remember`; the
runtime's own memory is not banned.

### Hard rules

1. Execution agents (Main Worker and specialists) must not edit `openspec/` because task status lives in Beads.
   Only the planning lock owner may change the plan in its checkout. A held lock never grants
   execution roles write access to `openspec/`. The canonical lock is `.nogging/locks/planning.lock`.
2. Work only on a Bead that has been claimed by the Main Worker.
3. Each commit is a Conventional Commit containing the Bead ID (e.g. `[SPEC-abc]`) and holds the
   tests for the code it changes. Locally run `./scripts/nogg test changed` while working and
   `./scripts/nogg test commit` before each commit; `./scripts/nogg test bead` runs in CI, or
   locally only with a reason in the Bead note; `./scripts/nogg test full` is for a release, the
   nightly run or a recorded reason (`docs/nogging/testing-policy.md`). Weakening a test takes a
   `Test-Integrity: <reason>` trailer and a discovery note. Run a long command as one blocking call
   (`./scripts/nogg run-quiet -- <command>`), never poll it. Close with `bd close <id>`, then
   `./scripts/nogg task-done <id>`. This completion check changes no file and stages nothing.
   On a refusal follow its reason. Leave an evidence note with the commits, checks and anything open.
4. Record every material discovery on the active Bead with the native Beads `discovery` label plus a
   required human-readable note, never as serialized data:
   `./scripts/nogg bead discovery <id> [--blocking] "<prose>"` (Pi: `bead_discovery`; raw
   `bd update <id> [--status blocked] --add-label discovery --append-notes "<prose>"` stays valid).
   `--blocking` marks the Bead blocked. A session launched for one Bead then signals `blocked` and
   stops; only a session without a fixed Bead moves to the next independent ready Bead in its scope.
5. Leave an intent breadcrumb: before an expensive or hard-to-reverse step, and before ending a turn
   with a Bead `in_progress`, append `progress: <next step>` with
   `./scripts/nogg bead progress <id> "<text>"` (Pi: `bead_progress`; raw
   `bd update <id> --append-notes "progress: …"` stays valid).
6. End every supervised run with a signal: a pushed pull request and
   `./scripts/nogg session signal done "PR #<n> open"`, or
   `./scripts/nogg session signal blocked "<why>"`. A refusal that names an allowed alternative
   means use that alternative once; one that names none means signal blocked at once; never switch
   runtime or retry the same command. A `restricted` session commits only and ends with
   `./scripts/nogg session signal done "branch <name> committed, not pushed"`.
7. A Lead commits on its own branch and, where its profile allows, pushes it and opens a pull
   request into `develop`. It never commits to a protected branch, never force-pushes, never merges
   into `develop` and never merges its own pull request. A pull request is merged only after a
   review and green CI; only the Product Owner signs an acceptance report.
8. Never echo a credential or pass one on a command line.

### Working without a Nogging session

End with a final message in `nogg bead return` format (Commits, Tests, Open points, PR) and a pushed
pull request or named committed branch instead of `session signal`. Keep Bead evidence notes and
`progress:` breadcrumbs. Only the planning lock's owner writes `openspec/`; execution agents never
write it, including with shell commands.

### Roles and sessions

**Product Owner → Orchestration Agent → {Planning, Lead} → Specialists.** On every session start run
`./scripts/nogg recover` before selecting work with `bd ready` (a one-Bead session only reports
findings on other Beads); never re-implement committed work, and leave a Bead marked
`owned by session <name>` alone. A Lead implements its claimed Bead itself and may hand the diff to
the code reviewer with the Bead ID and the task and spec excerpts. Claiming, closing, committing
and the evidence note stay with the Lead, which reads OpenSpec but never writes it.
The planner works in its own worktree, runs `plan-begin` itself, commits
before `materialize` and runs `plan-end` before `worktree cleanup`. The Orchestration Agent is
orchestrate-only by default. With `"multi_machine": true`, a `trusted` or orchestrator session runs
`bd dolt pull` at start and `bd dolt push` after a Bead write.

### Skills

Installed in every `ceremony.mode` under `.claude/skills/` (Claude Code loads them) and
`.agents/skills/` (Codex loads them, and so does Pi in a trusted project; `/skill:<name>` loads one;
else read `.agents/skills/<name>/SKILL.md`): `nogging-lead-workflow`, `nogging-planning`,
`nogging-sessions`, `nogging-specialists`, `nogging-recovery`, `nogging-ui`, `nogging-design-review`,
`nogging-debugging`, `source-review`. Update Nogging with `npx github:JoMe92/nogging update`.

### Tool notes

- **Claude Code.** A `PreToolUse` hook (`scripts/hooks/pre-tool-use-openspec-guard`) guards `openspec/`; the code reviewer `.claude/agents/code-reviewer.md` runs in process through the Task tool; commands are `.claude/commands/`. Detail: `docs/nogging/using-with-claude-code.md`.
- **Claude Code cloud sessions.** The assigned `claude/*` branch is never a PR source: push the branch `nogg worktree implement` / `worktree plan` allocated and open the pull request from it.
- **Codex.** Filesystem guard plus `.codex/rules/nogging.rules`; a specialist is a separate session (`scripts/nogg session launch --agent codex --role specialist:<type> --bead <id>`); prompts in `.codex/prompts/`. See `docs/nogging/using-with-codex.md`.
- **Pi.** The guard extension `.pi/extensions/nogging-guard.ts`; Pi delegates in process (`.pi/extensions/nogging-specialists.ts`); prompts in `.pi/prompts/`. See `docs/nogging/using-with-pi.md`.
- **Antigravity.** `scripts/hooks/agy-guard`; a specialist is a separate session (`--agent agy`). See `docs/nogging/using-with-antigravity.md`.
