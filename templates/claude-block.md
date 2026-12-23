## Nogging

This repository uses the Nogging operating model. **`AGENTS.md` is the
canonical instruction file** — read it (and `docs/nogging/`) for the hard
rules, the write boundary, and the workflow. This block carries only the one
detail specific to Claude Code. Where Beads' own guidance (`bd prime`, its managed blocks) differs, these rules apply.

- **Claude-only:** a `PreToolUse` hook (`scripts/hooks/pre-tool-use-openspec-guard`,
  wired in `.claude/settings.json`) blocks `Edit`/`Write` under `openspec/`
  unless the planning lock is held. It is a fast in-editor backstop to the
  tool-neutral write boundary described in `AGENTS.md`; the boundary holds
  without it. The close-protocol step `./scripts/nogg task-done <id>`
  (`AGENTS.md` hard rule 3) writes `tasks.md` directly from Bash and is
  unaffected by this hook, exactly like `sync()` already is — no override is
  needed to run it. It stages the verified checkbox for the last commit.
- **Claude-only:** specialists (`.claude/agents/*.md`) run in process through
  the Task tool. When a specialist's delegated, incorporated work
  contributes to a commit, per `AGENTS.md`'s *Specialist delegation* section,
  add a `Co-authored-by: <specialist persona name> <specialist persona
  email>` trailer naming it (roster in `.nogging/config.json`'s `personas`
  key).
- **Claude-only entry point:** the **Orchestration Agent** — the always-on
  `nogg-orchestrator-<slug>` session above Planning and the Main Worker (Claude or Codex, per the
  operator's selection; Codex's entry point is `.codex/prompts/orchestrate.md`),
  orchestrate-only by default, floor- and boundary-lifted for a Claude `--role
  orchestrator` (Codex keeps its floor), reachable from a phone via Remote Control when on Claude. `AGENTS.md` *The
  Orchestration Agent* and `docs/nogging/operating-model.md` have the persona
  and its scope; `scripts/nogg orchestrator {start,run,status,stop,restart}` and
  `.claude/commands/orchestrate.md` drive it.
- **Claude-only:** test with the stages of `AGENTS.md` hard rule 3 and the
  test policy (`docs/nogging/testing-policy.md`) — `nogg test changed` and `commit`; `bead`
  runs in CI — never `scripts/test` once per Bead.
- **Claude-only:** a long command (a suite, a build) is one blocking `Bash`
  call with a `timeout` that covers the run (up to 10 minutes), or
  `run_in_background` with a wait for its completion notification; never
  re-read its output or `sleep` in between (`AGENTS.md` hard rule 3).
- **Claude-only:** cloud sessions — the assigned `claude/*` branch is never a
  PR source; push the branch `nogg worktree implement`/`worktree plan`
  allocated and open the PR from that.
- Opt-in **Multi-machine mode** (`multi_machine: true` in
  `.nogging/config.json`) is tool-neutral, not Claude-specific — see
  `AGENTS.md` *Multi-machine mode*.

Update Nogging with `npx github:JoMe92/nogging update`.
