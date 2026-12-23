<!-- nogging:instructions lean -->
## Nogging agent instructions

Read the active Bead before work. This is the lean block, installed because
`ceremony.mode` in `.nogging/config.json` is not `always-full`: it holds the
hard rules and the roles. Everything else lives in the skills listed at the
end, read when the situation calls for one. The block is tool-neutral;
`docs/nogging/operating-model.md` has the whole model.
Where Beads' own guidance (`bd prime`, its managed blocks) differs, these
rules apply. Project facts that other sessions need go to `bd remember`; the
runtime's own memory is not banned.

### Hard rules

1. Execution agents (Main Worker and specialists) must not edit `openspec/`;
   only rule 3's `task-done` ticks a box.
2. Work only on a Bead that has been claimed by the Main Worker.
3. Commit a Bead in several coherent steps, not as one commit at the end. Each
   commit stays within the configured commit range (`task_sizing.commit_lines`
   in `.nogging/config.json`; `./scripts/nogg task-sizing` prints it), is a
   Conventional Commit containing the Bead ID (e.g. `[SPEC-abc]`), and holds
   the tests for the code it changes. Test in stages, following the
   test policy (`docs/nogging/testing-policy.md`): `./scripts/nogg test changed` while
   working and `./scripts/nogg test commit` before each commit.
   `./scripts/nogg test bead` runs in CI, or locally only with a reason in the
   Bead note. The full suite is CI's job: `./scripts/nogg test full` is only
   for a release, the nightly run or an explicit recorded reason. Weakening a test — deleting
   it, adding a skip, dropping assertions — takes a `Test-Integrity:
   <reason>` commit trailer and a discovery note on the Bead. Run a long
   command (a suite, a build) as one blocking call with a timeout long enough
   for it to finish — `./scripts/nogg run-quiet -- <command>` prints one line
   on success and only the tail on failure — and never poll a running command.
   Then close the Bead (`bd close <id>`) and immediately run
   `./scripts/nogg task-done <id>`: it ticks and stages the checkbox, the one
   `openspec/` change your last commit carries; on a refusal follow its reason.
   Then add a Bead note listing every commit SHA and the
   evidence.
4. Record every material discovery on the active Bead with the native Beads
   `discovery` label plus a required human-readable note — never as serialized
   data, and never by editing `openspec/`
   (`./scripts/nogg bead discovery <id> [--blocking] "<prose>"`, which checks
   the prose and the Bead; Pi: `bead_discovery`; raw `bd update <id>
   [--status blocked] --add-label discovery --append-notes "<prose>"` stays
   valid). A blocking discovery also sets the Bead status to `blocked`. A session launched for one Bead (`--bead`) then signals `blocked`
   and stops; only a session without a fixed Bead (a whole-change run after `session kickoff --change`, or a run outside a
   session) moves to the next independent ready Bead in its scope. The
   next planning session lists discoveries with `bd list --label discovery`.
5. Leave an intent breadcrumb. Before an expensive or hard-to-reverse step, and
   before ending a turn with a Bead still `in_progress`, append a one-line
   `progress: <next step>` to the Bead note
   (`./scripts/nogg bead progress <id> "<text>"`; Pi: `bead_progress`; raw
   `bd update <id> --append-notes "progress: …"` stays valid). On resume, in
   any tool, it is the primary "where was I" signal.
6. End every supervised run with a signal: a pushed pull request and
   `./scripts/nogg session signal done "PR #<n> open"`, or
   `./scripts/nogg session signal blocked "<why>"`. A Bead note alone is not a
   signal, because nobody reads it. A refusal that names an allowed
   alternative means use that alternative once; a refusal that names none means
   signal blocked at once. Never route around a refusal by switching runtime or
   retrying the same command. A
   `restricted` session cannot push: it commits its work and ends with
   `./scripts/nogg session signal done "branch <name> committed, not pushed"`,
   and never tries to push or open a pull request.
   A Lead commits on its own branch and, where its profile allows, pushes it and opens a pull
   request into `develop`. It never commits to a protected branch, never force-pushes, never merges
   into `develop` and never merges its own pull request.
7. On every session start — fresh, resumed or after a tool switch — run
   `./scripts/nogg recover` before selecting work with `bd ready`, and resolve
   what it reports first. Never re-implement committed work, and leave a Bead
   marked `owned by session <name>` alone.


### Working without a Nogging session

End with a final message in `nogg bead return` format (Commits, Tests, Open points,
PR) and a pushed pull request or named committed branch instead of `session signal`.
Keep Bead evidence notes and `progress:` breadcrumbs. Only the planning lock's owner
writes `openspec/`; execution agents never write it, including with shell commands.

### The write boundary

`openspec/` is read-only for every execution agent and writable only during a
planning session holding the canonical `.nogging/locks/planning.lock` in the
main checkout (`./scripts/nogg plan-begin` … `plan-end`). A held planning lock
never makes `openspec/` writable for an execution role. The lock toggles a
`.nogging/locks/openspec.readonly` sentinel that the write guard consults.

### Roles

- **Product Owner** — the human: decides intent, approves plans and signs
  acceptance reports.
- **Orchestration Agent** — always-on (Claude or Codex, per the operator's selection) and
  orchestrate-only by default: drives
  Planning and Lead sessions through `scripts/nogg`, writes no `openspec/`
  file and no code outside an explicit `/orchestrate takeover`.
- **Planning Agent** — writes `openspec/` and materializes Beads, only in its
  own planning worktree and under the planning lock.
- **Main Worker (Lead Agent)** — claims one Bead, implements, tests, commits
  and closes it, and writes the evidence note.
- **Specialists** — work exactly one already-claimed Bead on delegation; they
  never claim, close, re-status or commit, and never write `openspec/`.

### Skills

Each skill is one file, installed twice with the same content: under
`.claude/skills/` (Claude Code loads it by itself) and under `.agents/skills/`
(Codex loads it from there, and so does Pi in a trusted project, which a
supervised launch is; `/skill:<name>` loads one on demand). An agent that does
not load skills by itself reads the file by the path below when the situation in
the right column arises.

| Skill | Path | Read it when |
| --- | --- | --- |
| Lead workflow | `.agents/skills/nogging-lead-workflow/SKILL.md` (also `.claude/skills/nogging-lead-workflow/SKILL.md`) | you claim, implement, test, commit or close a Bead |
| Planning | `.agents/skills/nogging-planning/SKILL.md` (also `.claude/skills/nogging-planning/SKILL.md`) | you run a planning session, pick a lane, or write or size tasks |
| Sessions and orchestration | `.agents/skills/nogging-sessions/SKILL.md` (also `.claude/skills/nogging-sessions/SKILL.md`) | you run inside or drive a supervised session, act as the Orchestration Agent, use multi-machine mode, or need the notes for your runtime |
| Specialists | `.agents/skills/nogging-specialists/SKILL.md` (also `.claude/skills/nogging-specialists/SKILL.md`) | you delegate work to a specialist or run as one |
| Recovery | `.agents/skills/nogging-recovery/SKILL.md` (also `.claude/skills/nogging-recovery/SKILL.md`) | a session starts, `recover` reports something, or a run was interrupted |
| Source review | `.agents/skills/source-review/SKILL.md` (also `.claude/skills/source-review/SKILL.md`) | you compare alternatives, use bounded research, or review evidence quality and conflicting claims |
| Planner handoff | `.agents/skills/planner-handoff/SKILL.md` (also `.claude/skills/planner-handoff/SKILL.md`) | you review a scoped brief before formal planning |

A mode change in `.nogging/config.json` takes effect at the next update.
Update Nogging itself with `npx github:JoMe92/nogging update`.
