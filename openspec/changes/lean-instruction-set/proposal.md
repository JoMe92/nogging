# A lean instruction set

## Why

On 2026-12-23 the Product Owner ordered three things for Nogging 4.0 (brief on SPEC-mphzn): resolve
the contradictions in the rules, simplify the rules, and cut the skills to fewer lines, so that the
whole set is clearly smaller. A breaking change is fine. On the same day the Product Owner
ordered a second step (second brief on SPEC-mphzn): `CLAUDE.md` goes away completely, and
`AGENTS.md` is the one instruction file for every runtime, plus only the files a supported runtime
really needs. A third brief followed the same day (SPEC-1w216, the Product Owner choosing the
recommended variant 1): of the six specialists only the code reviewer stays, and three short skills
for UI work, a screenshot-based design review and systematic debugging take the place of the rest.

Read in the source on 2026-12-23:

- The 48 instruction files hold 4,837 lines and 39,750 words: `AGENTS.md` (196 lines),
  `CLAUDE.md` (116), two shipped agents blocks (202 and 113), two shipped Claude blocks, five
  launch prompts (431 lines, `autonomous.md` alone 117), seven Nogging skills, three Antigravity
  skills, eight skills under `.agents/skills/` (1,342 lines, six of them OpenSpec's own), six
  specialist definitions, four Claude commands with their Codex and Pi copies, and two path rules.
  The table and the command that measures it are in `design.md`.
- The files contradict each other in seven places. `AGENTS.md` and `.claude/rules/tests.md` leave
  `nogg test bead` to CI, but the shipped blocks, `autonomous.md` and the Lead workflow skill tell
  a Lead to run it once per Bead before closing. The managed Beads block in `CLAUDE.md` says "do
  not commit or push unless asked" and bans `MEMORY.md`, while hard rules 3 and 6 require commits
  and a pushed pull request, and the Claude runtime has its own memory. The lean block and the Lead
  workflow skill say "a refused step means signal blocked", while the full block and hard rule 6
  say "use a named alternative once". Hard rule 4 sends every blocking discovery to the next ready
  Bead, while *Resuming a run* limits a `--bead` session to its one Bead. The sessions skill lets a
  `--full-access` session fast-forward-merge to `develop`, while `autonomous.md` forbids
  self-merge. The sessions skill and `orchestrator.md` call the Orchestration Agent "Claude Code
  only", while `AGENTS.md` says Claude Code or Codex.
- The same rule lives in many places. Hard rule 3 alone appears, in slightly different wording, in
  `AGENTS.md`, both shipped blocks, `autonomous.md`, the Lead workflow skill and
  `docs/operating-model.md`. Each copy drifted on its own: discovery SPEC-0aig found that the test
  stage change of 2026-12-11 reached only `AGENTS.md`.
- Claude Code 2.1.277 and later reads `AGENTS.md` itself, but only when there is no `CLAUDE.md`,
  `.claude/CLAUDE.md` or `CLAUDE.local.md` in the working directory or above it. Today Nogging
  writes a `CLAUDE.md` into every target, and the shipped Claude block does not even import
  `AGENTS.md`. `init` also runs `bd init`, which can write a `CLAUDE.md` of its own.
- Several rules cost text, and nothing depends on them. No code enforces `task_sizing.commit_lines`
  (the commit hook checks the Bead token, the writer trailer and the fast-lane limits). No code
  reads the SHA list in the evidence note: `recover` finds commits by their `[<id>]` token in
  `git log`, and `nogg bead checks` reads run records, never note text.

## What changes

- **Contradictions first** (one task that can start at once): the seven are settled with the
  Product Owner's decisions. Locally a Lead runs only `test changed` and `test commit`. A Lead
  commits on its own branch, pushes it and opens a pull request where its profile allows, and
  never touches a protected branch, force-pushes or self-merges. A refusal that names an
  alternative is answered by using it once; with none, the run signals blocked. A session
  launched for one Bead signals blocked on a blocking discovery and stops. Only a session without
  a fixed Bead takes the next one. Project facts go to `bd remember`, and the runtime's own memory
  is not banned. A new small check keeps the old wording out of every instruction file.
- **No `CLAUDE.md`** (one new task, before the block rewrite): a check in a scratch repository
  first confirms that headless sessions and Task-tool subagents get `AGENTS.md`. Then this
  repository's `CLAUDE.md` and both shipped Claude blocks are deleted, and their Claude-only lines
  move to the Claude Code *Tool notes* of `AGENTS.md`, `.claude/rules/` or
  `docs/using-with-claude-code.md`. `init` writes no `CLAUDE.md`. `update` takes the Nogging block
  out of one and deletes the file only when nothing else is left. A target that keeps its own
  `CLAUDE.md` still gets `AGENTS.md` loaded, and `doctor` warns when Claude would not load it or is
  older than 2.1.277.
- **One shipped block, smaller**: `init` and `update` write one agents block in every
  `ceremony.mode`, and install the Nogging skills in every mode. The lean pair and the doctor
  warning about a mismatch between block and mode go away. `AGENTS.md` and the shipped agents
  block are at most 80 lines each.
  Every rule has one home. Hard rules stay in the block, detail moves to the skill or runtime guide
  that only its reader loads, and there is no duty to read `README.md` or the operating model
  before work.
- **Launch prompts state only the session's scope**: `autonomous.md` at most 40 lines, the other
  launch prompts clearly shorter, and none repeats `AGENTS.md`.
- **Skills at most 60 lines each**, and skills nobody needs are gone: OpenSpec's six workflow
  skills and the Beads skill leave the payload, and the Console-era `planner-handoff` skill is
  deleted. `update` retires an unmodified installed copy and keeps an edited one.
- **Specialist definitions and commands shortened the same way**: each specialist is at most 45
  lines, and each command and its Codex and Pi copies at most 60 lines (`orchestrate` at most
  100).
- **One specialist** (TASK-LIS-008): `architect`, `ui-ux-designer`, `backend-engineer`,
  `frontend-engineer` and `test-runner` are deleted for every runtime that ships them: the
  definitions, Pi's stock roster, the personas and every line that names them. `update` retires an
  unmodified installed copy and keeps an edited one. The code reviewer, its test-value checklist and
  its boundary rules stay, and so does the independent review before a merge. Session-based
  specialist launches stay until stage 4 of the rebuild (design Decision 17).
- **Three skills** (TASK-LIS-009): `nogging-ui`, `nogging-design-review` and `nogging-debugging`,
  at most 60 lines each, in Nogging's own words and with no new runtime dependency. The design
  review says so when no browser is available and never describes a screen it did not see.
- `scripts/instruction-budget.test.sh` enforces every limit and fails when the repository holds a
  `CLAUDE.md` again. Files that still hold Console text get an interim limit until TASK-T3R-010
  removes it, and a last small task then sets the final limits.

## What stays

The `openspec/` write guard, the commit and branch hooks, the command floor, the planning lock,
the credential rule, no weakening of tests, independent review, the Product Owner's sign-off, the
claimed-Bead scope and the feature freeze (one line). No hook, guard or permission is loosened. A
hard rule that leaves the text is enforced mechanically, or it stays as one line. `design.md`
lists each removed rule with its reason or the check that replaces it.

## Out of scope

The `ceremony.mode` default, the Console text (`t3-remove-console` TASK-T3R-010, SPEC-3b6we, owns
it), and the code that stages 3 to 5 of the 4.0 rebuild delete. The LIS tasks do not wait for the
Console removal: TASK-T3R-010 waits for them instead, and they leave its Console lines alone. The
bench is unchanged: its review packs still strip a target's own `CLAUDE.md`. Dispatch, loop and
wake features and everything of stages 3 and 4 are out of scope, the session-based specialist
launches included.

## Impact

- Breaking for installed repositories (4.0): Nogging no longer writes `CLAUDE.md` and removes its
  block from one, Claude Code 2.1.277 or later is needed, the lean block and its marker line are
  gone, the Nogging skills are installed in every mode, seven skills leave the payload, five
  specialist definitions are retired, and three skills are new. `CHANGELOG.md`
  carries the migration note (`design.md` Decision 9).
- Specs: `agent-instructions`, `test-policy`, `codex-onboarding`, `installer`,
  `specialist-agents` and `branch-discipline` change. The `agent-instructions` requirement on the
  `CLAUDE.md` import and the two lean-install requirements of `adaptive-ceremony` are removed, and
  so is the `specialist-agents` requirement on six specialists. Three `specialist-agents`
  requirements of `pi-harness-parity` are modified. This change archives after
  `adaptive-ceremony`, `t3-foundation` and `pi-harness-parity` (Decision 10).
- Expected size: from 39,750 words to at most about 14,650 (Decision 8).
