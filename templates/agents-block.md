## Nogging agent instructions

Read `docs/nogging/operating-model.md` and the active Bead before work. This
block is the canonical, tool-neutral instruction set; the per-tool specifics
are confined to *Tool notes* at the end.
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
   <reason>` commit trailer and a discovery note on the Bead. Run a long command (a suite, a build) as one
   blocking call with a timeout long enough for it to finish —
   `./scripts/nogg run-quiet -- <command>` prints one line on success and
   only the tail on failure — never poll a running command. Close the Bead (`bd close <id>`) and
   run `./scripts/nogg task-done <id>` (refuses unless the Bead is already closed):
   it ticks and stages the checkbox, the one `openspec/` change your last commit
   carries; on a refusal follow its reason.
   Standalone and follow-ups have none. Invalid mappings and oversized fast
   work fail. Add a note listing every commit SHA and evidence.
4. Record every material discovery on the active Bead with the native Beads
   `discovery` label plus a required human-readable note — never as serialized
   data, and never by editing `openspec/`. Prefer
   `./scripts/nogg bead discovery <id> [--blocking] "<prose>"`, which checks the
   prose and the Bead (Pi: the `bead_discovery` tool); raw
   `bd update <id> [--status blocked] --add-label discovery --append-notes "<prose>"`
   stays valid.
   A blocking discovery also sets the Bead status to `blocked`. A session launched for one Bead (`--bead`) then signals `blocked`
   and stops; only a session without a fixed Bead (a whole-change run after `session kickoff --change`, or a run outside a
   session) moves to the next independent ready Bead in its scope. The next
   planning session lists discoveries with `bd list --label discovery`.
5. Leave an intent breadcrumb. Before an expensive or hard-to-reverse step, and
   before ending a turn with a Bead still `in_progress`, append a one-line
   `progress: <next step>` to the Bead note, preferably with
   `./scripts/nogg bead progress <id> "<what is done, what is next>"` (Pi: the
   `bead_progress` tool; raw `bd update <id> --append-notes "progress: …"`
   stays valid). On resume, in any tool, it is the primary "where was I" signal.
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

### Specialist delegation

Isolated implementation or review work may be delegated to a specialist, but
claiming a Bead, closing it, writing the evidence note, and committing stay
with the Main Worker, and no delegated context may write `openspec/`.

When a specialist's delegated, incorporated work contributes to a commit, add
a `Co-authored-by: <specialist persona name> <specialist persona email>`
trailer naming that specialist (roster in `.nogging/config.json`'s `personas`
key).

### Planning only

The Planning Agent first allocates `./scripts/nogg worktree plan
<planning-id> <description>` from updated `origin/develop` and works only in
that worktree. A supervised planner gets its worktree at launch:
`./scripts/nogg session launch --role planning --planning-id <planning-id>
--description <description>`. A bare launch stays idle; an optional `--bead`
is context only and is never claimed. After kickoff the planner runs
`plan-begin` itself. That takes the canonical planning lock in the main
checkout, owned by that session; nobody acquires it on its behalf. It writes
or revises OpenSpec, validates, commits with `NOGGING_WRITER=planning`,
materializes Beads (`./scripts/nogg materialize <change>`), wires Beads
dependencies explicitly, fast-forward integrates the plan into `develop`, and
then runs `./scripts/nogg plan-end` from the planning worktree (`plan-end`
always precedes worktree retirement) and, as the very last command, retires the
clean, integrated worktree with `./scripts/nogg worktree cleanup <record>` from
the surviving canonical checkout. If cleanup refuses, it does not retry, force
it or delete files: it reports the hand-off, `./scripts/nogg session stop
<name>`, then `./scripts/nogg worktree cleanup <record>` from the canonical
checkout, and stops. Validation names the change: `./scripts/nogg validate <change>`
plus `openspec validate <change> --strict --no-interactive`, never a bare
`openspec validate`. The commit precedes `materialize` so a crash between them never leaves Beads
without a committed spec. Stop, cleanup and recovery never release another
session's planning lock.

### The Orchestration Agent

A fourth persona above Planning and the Main Worker (**Product Owner →
Orchestration Agent → {Planning, Lead} → Specialists**), run always-on as the
single supervised `nogg-orchestrator-<slug>` session by a systemd user service and
reachable from a phone via Remote Control when it runs on Claude Code. It runs on **Claude Code**
or on **Codex** (natively or through Happier), as the operator selects with `scripts/nogg
orchestrator start --agent {claude|codex}`; `orchestrator status`, `session list`, `doctor` and
`recover` show the selection, trust preflight, authority and whether exact resume is verified.
It is **orchestrate-only by default** — reads state and drives Planning and Lead
sessions through `scripts/nogg`, writing no `openspec/` file and no code
itself. For Claude the command floor and the `openspec/` boundary are lifted (the
one documented exception, keyed to `--role orchestrator`; shown as `FULL-ACCESS`);
Codex keeps every loaded execpolicy rule (`HOST-ACCESS (command floor retained)`) and reports a
denied action to the operator. The discipline lives in
`.nogging/launch-prompts/orchestrator.md`. It writes `openspec/` or code only under an explicit
`/orchestrate takeover {plan|code}` instruction (one task, then back), and it
never signs an acceptance report. See `docs/nogging/operating-model.md`.

### Multi-machine mode

When `.nogging/config.json` sets `"multi_machine": true` (default `false`), a
`trusted` or orchestrator session runs `bd dolt pull` once at session start —
before reading any Beads state — and `bd dolt push` before the session ends,
if it made any Bead write (create, update, claim, close). This keeps Beads
state synchronized across machines that share one Dolt remote.

`restricted` sessions are unaffected and need no change: they already cannot
run `bd dolt push`/`pull` (no remote Dolt sync in their authority level), and
a `restricted` session's local Bead writes land in Dolt history exactly as
before — they reach the remote via the same machine's next
`trusted`/orchestrator session push, which pushes every pending local commit,
not only its own.

`./scripts/nogg doctor` separately prints a NOTE (never a failure) when local
Dolt is ahead of its configured remote. See
`docs/nogging/failure-recovery.md` for the recovery path if two machines
write before either has pulled.


### Tool notes

- **Claude Code.** A `PreToolUse` hook (`scripts/hooks/pre-tool-use-openspec-guard`) guards `openspec/`; specialists are `.claude/agents/*.md`, run through the Task tool; commands are `.claude/commands/{plan,discovery-review,sync-now}.md`.
- **Claude Code** reads this file itself from 2.1.277 on; long commands and the rest: `docs/nogging/using-with-claude-code.md`.
- **Claude Code cloud sessions.** The assigned `claude/*` branch is never a PR source: push the branch `nogg worktree implement` / `worktree plan` allocated, and open the pull request from that branch instead.
- **Codex.** No per-tool hook — `openspec/` stays read-only through the
  filesystem write guard plus the commit hooks; the command floor is
  `.codex/rules/nogging.rules` (execpolicy). Codex has no in-process subagent
  mechanism: a specialist run is a separate supervised session,
  `scripts/nogg session launch --agent codex --role specialist:<type>
  --bead <id>`, under every specialist boundary rule. Operator entry points:
  `.codex/prompts/{plan,discovery-review,sync-now}.md`. For a long command
  give `exec_command` a `yield_time_ms` that covers the run; if it returns
  early, wait with one empty `write_stdin` and a yield of several minutes,
  never a loop of one-second polls (each poll re-sends the whole context).
- **Pi.** No per-tool hook and no execpolicy file — `openspec/` writes are
  blocked by the project-local guard extension
  (`.pi/extensions/nogging-guard.ts`), which also enforces the command
  floor; a second extension (`.pi/extensions/nogging-lifecycle.ts`) reports
  the session's turns to `session watch` and is inert outside a supervised
  session; `restricted` is floor-only (no network or filesystem sandbox at
  either authority level, unlike Claude Code or Codex). Pi delegates in
  process, like Claude Code's Task tool: the `specialist` tool of
  `.pi/extensions/nogging-specialists.ts` runs a `.claude/agents/<type>.md`
  entry as a bounded child Pi process that the guard keeps out of commits and
  Beads changes; a separate supervised session, `scripts/nogg session launch
  --agent pi --role specialist:<type> --bead <id>`, gets that roster text in
  its launch prompt. Either way every specialist boundary rule holds. Operator entry points:
  `.pi/prompts/{plan,discovery-review,sync-now}.md`. Run a long command in one
  shell call that waits for it, with a timeout that covers the run.

### Antigravity

`--agent antigravity` (alias `agy`) uses `.agy.toml` profiles and the Python
`scripts/hooks/agy-guard` PreToolUse hook from `.agents/hooks.json`. Both levels
retain the command floor and canonical planning-lock OpenSpec boundary.
Restricted requires verified ask permissions; global always-proceed is refused.
No filesystem/network isolation is validated; requested sandbox mode refuses.
Launch prepares trust only for the selected worktree and refuses missing guards
or failed trust writes. Workflow skills are `.agents/skills/nogging-{plan,discovery-review,sync-now}`.
Specialists run separately with `scripts/nogg session launch --agent agy
--role specialist:<type> --bead <id>` on exactly one already-claimed Bead;
never claim, re-status, close, commit or write OpenSpec. Return structured
results and discoveries to the Main Worker. See `docs/nogging/using-with-antigravity.md`
for exact resume, lifecycle and pending acceptance/quota limitations.

### Skills

Each skill is installed twice with the same content, in every `ceremony.mode`:
under `.claude/skills/` (Claude Code loads it by itself) and under `.agents/skills/`
(Codex loads it from there, and so does Pi in a trusted project, which a
supervised launch is; `/skill:<name>` loads one on demand). An agent that does not
load skills by itself reads `.agents/skills/<name>/SKILL.md` when it needs one:
`nogging-lead-workflow`, `nogging-planning`, `nogging-sessions`,
`nogging-specialists`, `nogging-recovery`, `source-review`, `planner-handoff`.

Update Nogging itself with `npx github:JoMe92/nogging update`.
