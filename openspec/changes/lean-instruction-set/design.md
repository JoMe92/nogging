# Design: a lean instruction set

The brief is on SPEC-mphzn. Its five decisions were made by the Orchestration Agent on the Product
Owner's mandate, and this design does not reopen them. Every count and quotation below was read
from the files on 2026-12-23 at `develop` `db3ad559`. A Lead re-reads the file before editing,
because `t3-remove-console` keeps changing some of them.

## Decision 1: Seven contradictions, one wording each

| # | Contradiction (where) | The one rule |
| --- | --- | --- |
| 1 | `nogg test bead` "once per Bead, before closing it" in `templates/agents-block.md`, `templates/agents-block-lean.md`, `.nogging/launch-prompts/autonomous.md`, `templates/skills/nogging-lead-workflow/SKILL.md` (stage list and close order), `templates/skills/nogging-recovery/SKILL.md`, `templates/claude-block.md`, and the shipped docs `docs/operating-model.md`, `docs/first-change.md`, `docs/running-work-in-sessions.md`, `docs/using-with-claude-code.md`, `docs/guide-diagrams.md`, `docs/test-control.md`. `AGENTS.md`, `CLAUDE.md` and `.claude/rules/tests.md` already leave it to CI. | Locally a Lead runs only `nogg test changed` while working and `nogg test commit` before each commit. `nogg test bead` runs in CI, or locally only with a reason in the Bead note. `nogg test full` is for a release, the nightly run or a recorded reason. This matches `nogg bead checks`, which already requires only `changed` and `commit` (`scripts/lib/bead_checks.py`, `REQUIRED_STAGES`). |
| 2 | The bd-managed Beads block in `CLAUDE.md` ("Conservative (default) … Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked") against hard rules 3 and 6. The default `bd prime` output says the same at session start. | A Lead commits on its own branch, and pushes it and opens a pull request into `develop` where its profile allows. It never commits to or pushes a protected branch, never force-pushes, and never merges its own pull request. A `restricted` session commits only. Decision 2 covers how Beads' own text is aligned. |
| 3 | "A refused step means signal blocked at once" (lean block rule 6, Lead workflow skill section 7) against "a refusal that names an allowed alternative means use that alternative once" (`AGENTS.md`, full block, `autonomous.md`, `no-autonomous-claim.md`). | The second wording, the same everywhere: use a named allowed alternative once; with none, signal blocked at once; never switch runtime or retry the same command. The `agent-neutral-launch` requirement "Every Nogging refusal names what is allowed" already fixes it. |
| 4 | Hard rule 4 "then switch to the next independent ready Bead" (`AGENTS.md`, Lead workflow skill) against *Resuming a run* "A session launched with `--bead` works only that Bead", with `autonomous.md` in between. | A session launched for one Bead marks it blocked, signals `blocked` and stops. Only a session without a fixed Bead (a whole-change run after `session kickoff --change`, or a run outside a session) moves to the next independent ready Bead in its scope. |
| 5 | `CLAUDE.md` "Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files" against the runtime's own memory. | Project facts that other sessions need go to `bd remember`. The runtime's own memory is not banned. |
| 6 | `templates/skills/nogging-sessions/SKILL.md` "may commit, push its branch and fast-forward-merge to `develop`" against `autonomous.md` "never merge that pull request yourself". | Rule 2 of this table. A Lead never merges into `develop`. Only planning sessions fast-forward their own planning branch, as *Planning only* says. |
| 7 | The sessions skill ("**Claude Code only** in this version") and `orchestrator.md` ("No Codex or Pi orchestrator ships yet: you are Claude Code only") against `AGENTS.md` (Claude Code or Codex, `orchestrator start --agent`). | The Orchestration Agent runs on Claude Code or Codex, as the operator selects. |

TASK-LIS-001 fixes all seven. In `CLAUDE.md`, `autonomous.md`, `orchestrator.md`,
`docs/operating-model.md` and `docs/first-change.md` it edits only lines that TASK-T3R-010 does not
edit (that task removes Console text, the image sections and the dashboard paragraph), so it can
start at once. A small check keeps the old wording out (Decision 6).

## Decision 2: Beads' own text

The block between `<!-- BEGIN BEADS INTEGRATION … hash:… -->` and its end marker in `CLAUDE.md`
belongs to bd (`bd setup claude`), not to Nogging's installer. Editing text inside it breaks its
hash. The `SessionStart` hook `bd prime --hook-json` already gives every Claude session the Beads
context. `bd prime --help` documents `.beads/PRIME.md` as a supported override that "replaces the
default output entirely".

TASK-LIS-001 therefore:

1. Removes the managed block from this repository's `CLAUDE.md`. If `bd doctor` or
   `bd setup claude --check` then reports a fault, or bd writes the block back, the task keeps the
   block, adds the precedence line from step 3 outside it, and records a discovery.
2. Tries `.beads/PRIME.md` on this repository. It adopts the file only if all three hold:
   `bd prime --hook-json` still emits the persistent memories, the envelope stays valid, and the
   file is tracked (not ignored by `.beads/.gitignore`). The file then carries the Nogging close
   protocol in a few lines and no "do not commit or push" default. Otherwise there is no file.
3. Adds one precedence line to the shipped Claude block and to `AGENTS.md`: "Where Beads' own
   guidance (`bd prime`, its managed blocks) differs, these rules apply." An installed repository
   keeps its own bd-managed block, which Nogging never edits.

## Decision 3: One block in every mode, and the skills in every mode

Today `bin/lib/ceremony.js` picks `templates/agents-block.md` + `templates/claude-block.md` under
`always-full` and the lean pair otherwise, and it installs `templates/skills/` only in lean mode.
`doctor` warns when the marker line `<!-- nogging:instructions lean -->` does not match the mode
(`scripts/lib/doctor_cli.py`, `CEREMONY_LEAN_SIGNATURE`).

From now on there is one agents block (at most 80 lines) and one Claude block (at most 40) in every
mode, and the skills are installed under `.claude/skills/` and `.agents/skills/` in every mode.
`ceremony.mode` keeps governing triage and lanes and no longer chooses instruction text. Its
default stays `always-full`. `templates/agents-block-lean.md`, `templates/claude-block-lean.md`,
the marker line and the mismatch warning are deleted. `update` replaces whatever stands between
the `nogging:begin`/`nogging:end` markers, so an installed full or lean block becomes the one
block.

The benchmark is not affected. Arm D of `adaptive-ceremony` (TASK-CER-007) pins its Nogging ref to
the `develop` commit that integrated CER-001 to CER-006, and arms A to C pin theirs, so a later
`develop` does not change what they measure.

## Decision 4: One home per rule

| Rule | Home | Pointer elsewhere |
| --- | --- | --- |
| Hard rules (write boundary, claimed-Bead scope, commit with Bead token and tests, staged tests, test integrity, task-done close, discoveries, progress breadcrumb, end signal, refusal rule, credentials, Git rule of Decision 1, independent review and PO sign-off) | `AGENTS.md` `## Hard rules` and the shipped block's hard rules, one or two lines each | none: the launch prompts do not repeat them |
| Planning-only sequence | `templates/skills/nogging-planning/SKILL.md` and the `/plan` commands. `AGENTS.md` keeps four lines (own worktree, `plan-begin` yourself, commit before `materialize`, `plan-end` before `worktree cleanup`), because `run-recovery` "The planning flow commits the spec before materialization" pins the order there | operating model *Planning only* |
| Resume (`recover` before `bd ready`, never re-implement, `owned by session`) | `templates/skills/nogging-recovery/SKILL.md`, with one line in `AGENTS.md` (`run-recovery` "A resumption protocol precedes work selection") | `docs/failure-recovery.md` |
| Supervised sessions, multi-machine mode, Orchestration Agent | `templates/skills/nogging-sessions/SKILL.md` and `.nogging/launch-prompts/orchestrator.md`, with one line each in `AGENTS.md` | operating model |
| Per-runtime detail (write-boundary mechanism, specialist path, entry points, long commands) | the runtime's guide `docs/using-with-*.md`. `AGENTS.md` *Tool notes* keeps one labelled subsection per runtime of one to three lines, which still meets `codex-onboarding`, `pi-onboarding` and `branch-discipline` | — |
| Claude-only (Task-tool specialists, `Co-authored-by` trailer, `Bash` timeout, cloud `claude/*` branch) | `CLAUDE.md` and the shipped Claude block | — |
| A session's own scope (what it may claim, when it stops, rebase via `nogg worktree rebase`, `cd` into the worktree, restricted ending) | its launch prompt only | — |
| Feature freeze (this repository) | one line in `AGENTS.md` | — |

`AGENTS.md` keeps the heading `## Hard rules` and a numbered list whose first sentence states each
rule, because `nogg bead context` quotes the first sentence of each rule from that list
(`scripts/lib/bead_context.py`, `hard_rules`).

## Decision 5: Removed and shortened rules

| Rule today | Outcome | Reason or replacing check |
| --- | --- | --- |
| "Read `README.md`, `docs/operating-model.md` … before work" | removed, linked instead | Brief. Nothing depends on it. |
| Commit within `task_sizing.commit_lines` | removed from the instructions. The key stays optional in `.nogging/config.json`, and `nogg task-sizing` still prints it | No code enforces it: `scripts/hooks/commit-msg` checks the Bead token, the writer trailer and the fast-lane limits. Review sees the diff. |
| "Commit a Bead in several coherent steps, not as one commit at the end" | removed | Nothing reads it. `recover` finds a Bead's commits by the `[<id>]` token in `git log` (`scripts/lib/recover_cli.py`), however many there are. |
| Evidence note "listing every commit SHA" | shortened to "close with an evidence note: the checks that ran and anything open" | No code parses the SHA list (`bead_checks.py`: "a note's text is never read for proof"). The `[<id>]` token links the commits. The evidence note itself stays: `t3-foundation` and the orchestration takeover requirement keep it. |
| `progress:` breadcrumb | kept as one line | `nogg bead context` reads the newest `progress:` line (`scripts/lib/bead_context.py`, `newest_progress`). |
| `Co-authored-by` trailer for a specialist's work | moved to the Claude block and the specialists skill, one line each | `commit-identity` "A specialist's contribution is credited via Co-authored-by" requires it. Only a runtime with in-process specialists needs it. |
| `CLAUDE.md` "do not commit or push unless asked" and the `MEMORY.md` ban | removed | Decisions 1 and 2 |
| "Standalone and follow-ups have none. Invalid mappings and oversized fast work fail." (hard rule 3) | removed | `nogg task-done` prints its own refusal and reason. |
| Direct `bd` claim timeout paragraph (`autonomous.md`, `no-autonomous-claim.md`) | moved to the operating model, which already holds it | It describes a slow tracker, not a session's scope. |
| Antigravity paragraph, multi-machine section, Orchestration Agent section of the shipped block | one line each in the block. Detail in `docs/using-with-antigravity.md`, the sessions skill and the orchestrator prompt | Only that runtime or role needs it. |
| The five specialist boundary rules repeated in each of the six `.claude/agents/*.md` | kept, as five short lines each | Each Task-tool subagent loads only its own file. A Pi specialist gets the same rules from the extension (`PI_SPECIALIST_BOUNDARY`). |

Kept and unchanged in substance: the `openspec/` write guard, the commit and branch hooks, the
command floor, the planning lock, the credential rule, `Test-Integrity`, independent review, the
Product Owner's sign-off, the claimed-Bead scope and the feature freeze.

## Decision 6: The limits and their check

`scripts/instruction-budget.test.sh` already checks `CLAUDE.md` (under 200 lines), `AGENTS.md`
(under 220 lines and 13,000 bytes) and `orchestrator.md` (under 9,000 bytes). It grows to:

| Files | Limit |
| --- | --- |
| `AGENTS.md`, `templates/agents-block.md` | at most 80 lines and 7,000 bytes each |
| `CLAUDE.md`, `templates/claude-block.md` | at most 40 lines each |
| `.nogging/launch-prompts/autonomous.md` | at most 40 lines |
| `planning.md`, `no-autonomous-claim.md`, `loop.md` | at most 40 lines each |
| `.nogging/launch-prompts/orchestrator.md` | at most 100 lines and 6,500 bytes |
| every `SKILL.md` under `templates/skills/`, `templates/antigravity/skills/`, `.agents/skills/` | at most 60 lines |
| `.claude/agents/*.md` | at most 45 lines (the code reviewer's ten-item test-value checklist from `test-policy` needs room) |
| `.claude/commands/*.md`, `.codex/prompts/*.md`, `.pi/prompts/*.md` | at most 60 lines, `orchestrate.md` at most 100 |

Each task adds the rows for the files it shrinks, so `develop` stays green. A violation names the
file, its size and the limit. A second check in the same file (TASK-LIS-001) keeps the retired
wording of Decision 1 out of every instruction file and the shipped docs of Decision 1 row 1. Where
wording is the contract, this is the exception that `docs/testing-policy.md` allows.

Tests that pin wording today, and which the tasks update rather than weaken:
`scripts/ceremony-install.test.sh` (the phrase list "The hard rules survive the diet", the lean
block), `scripts/runtime-guidance-docs.test.sh`, `scripts/security-docs.test.sh`,
`scripts/commands.test.sh`, `scripts/planner-skills.test.sh`, `scripts/validate-change.test.sh`,
`scripts/discoveries.test.sh`, `scripts/cli.test.sh` (Tool notes labels), `scripts/pi-context.test.sh`
(skill frontmatter) and `scripts/bead-context.test.sh`. Removing a phrase that left with a removed
rule (Decision 5) is not weakening a test, but the commit still carries a `Test-Integrity:` trailer
that names the Decision, so the integrity check in CI stays honest.

## Decision 7: Which skills go, and how upgrades behave

- **OpenSpec's six skills** (`.agents/skills/openspec-{propose,apply-change,archive-change,sync-specs,update-change,explore}`
  and `.agents/skills/.openspec-target`, generated by OpenSpec 1.11.0) leave the payload and this
  repository. `openspec-apply-change` contradicts the write boundary, because it implements and
  ticks `tasks.md` itself. `propose`, `update-change`, `archive-change` and `sync-specs` duplicate
  `/plan` and `openspec archive` outside the planning lock. `explore` is the free design dialogue
  that `/plan` and `planning-interview` already hold. No requirement names them, and the `/plan`
  commands stop naming `openspec-explore`. They are not shortened: a shortened copy would be a
  fork that OpenSpec's own `openspec update` overwrites.
- **The Beads skill** (`.agents/skills/beads/`, bd's own, from `bd setup codex`) leaves the
  payload too. `bd prime` at session start gives the same context, and a user who wants the skill
  runs `bd setup codex`.
- **`planner-handoff`** is deleted. It prepares a redacted brief for the Console's planning
  transfer, which `t3-remove-console` TASK-T3R-007 and TASK-T3R-008 remove.
- **Kept, each at most 60 lines**: `nogging-lead-workflow`, `nogging-planning`, `nogging-sessions`,
  `nogging-recovery`, `nogging-specialists`, `source-review`, `planning-interview`, and the three
  Antigravity skills (shortened text is not a feature, so the freeze does not apply).
- **Upgrade**: `update` removes a retired skill file only when Nogging installed it and it is
  unmodified, that is, it matches its digest in `.nogging/installed-manifest.json`. An install
  without a manifest falls back to the release baselines in `bin/lib/baselines.js`, which stay as
  they are, because they are a historical table. An edited copy is kept and named in the report,
  as the lean-to-full skill removal does today. A same-named file that Nogging did not record is
  left alone, so a user who later runs `openspec init` or `bd setup codex` keeps those files.
  `THIRD_PARTY_NOTICES.md` keeps the MIT notices, because old installs and the history still carry
  the material (`public-project-readiness` is unchanged).

## Decision 8: Word counts before and after

Measured from the repository root with:

```sh
for g in AGENTS.md CLAUDE.md 'templates/*block*.md' '.nogging/launch-prompts/*.md' \
  'templates/skills/*/SKILL.md' 'templates/antigravity/skills/*/SKILL.md' '.agents/skills/*/SKILL.md' \
  '.claude/agents/*.md' '.claude/commands/*.md' '.codex/prompts/*.md' '.pi/prompts/*.md' '.claude/rules/*.md'
do printf '%-45s %s\n' "$g" "$(cat $g | wc -w)"; done
```

| Group | Task | Lines before | Words before | Words after (at most) |
| --- | --- | --- | --- | --- |
| `AGENTS.md` | LIS-002 | 196 | 1,719 | 850 |
| `CLAUDE.md` | LIS-002 | 116 | 862 | 300 |
| shipped blocks (4 files, then 2) | LIS-002 | 368 | 3,199 | 1,000 |
| launch prompts (5) | LIS-003 | 431 | 4,216 | 2,400 |
| `templates/skills` (7, then 6) | LIS-004 | 547 | 4,302 | 2,700 |
| Antigravity skills (3) | LIS-004 | 250 | 1,801 | 900 |
| `.agents/skills` (8, then 1) | LIS-004 | 1,342 | 10,551 | 500 |
| `.claude/agents` (6) | LIS-005 | 331 | 3,403 | 2,000 |
| `.claude/commands` (4) | LIS-005 | 515 | 4,151 | 1,900 |
| `.codex/prompts` (4) | LIS-005 | 393 | 2,968 | 1,500 |
| `.pi/prompts` (3) | LIS-005 | 306 | 2,267 | 1,000 |
| `.claude/rules` (2) | — | 42 | 311 | 311 |
| **Total** | | **4,837** | **39,750** | **about 15,400 (−61 %)** |

TASK-LIS-001 adds at most 150 words in total. Each later task records the before and after counts
of its groups in its evidence note. Its acceptance is that every group it owns is at or under the
"after" column.

## Decision 9: Migration note for installed repositories

TASK-LIS-002 and TASK-LIS-004 each add their part under the 4.0 heading of `CHANGELOG.md`, and
`docs/installation.md` carries the same text:

- `update` replaces the Nogging block in `AGENTS.md` and `CLAUDE.md` with the one block, in every
  `ceremony.mode`. A local edit inside the markers is replaced as before. Edits belong outside the
  markers.
- The Nogging skills are now installed under `.claude/skills/` and `.agents/skills/` in every mode.
- `update` removes the unmodified OpenSpec workflow skills, the Beads skill and `planner-handoff`.
  An edited copy is kept and named. Run `openspec init` or `bd setup codex` to get the upstream
  skills back.
- `doctor` no longer warns about a block that does not match the mode.
- Rules that changed: `nogg test bead` runs in CI. A Lead pushes its own branch and opens a pull
  request, and never self-merges. A one-Bead session stops on a blocking discovery. There is no
  commit line range and no SHA list in the evidence note.

## Decision 10: Order, overlap and archive

- TASK-LIS-001 has no dependency. TASK-LIS-002 depends on TASK-LIS-001 and on TASK-T3R-010
  (SPEC-3b6we), because both rewrite `CLAUDE.md` and `docs/operating-model.md`. TASK-LIS-003 and
  TASK-LIS-004 depend on TASK-LIS-002, which settles the home of each rule and installs the skills
  in every mode. They can run in parallel, and both add rows to the budget table, so the second
  rebases with `nogg worktree rebase`. TASK-LIS-005 depends on TASK-LIS-003 and TASK-LIS-004: the
  `/plan` commands point to the shortened planning skill and share pinned phrases with
  `planning.md`. TASK-LIS-003's prompt files (`autonomous.md`, `no-autonomous-claim.md`,
  `planning.md`, `orchestrator.md`) and TASK-LIS-005's `orchestrate.md` are TASK-T3R-010's files
  too, which the chain through TASK-LIS-002 covers.
- Archive order: this change removes two requirements that `adaptive-ceremony` adds, and it
  modifies one that `t3-foundation` adds. It is archived only after both of them. `t3-foundation`
  is ready to archive today. `adaptive-ceremony` waits for TASK-CER-007.

## Recorded deviations from the brief

1. **File overlap for the first task.** The brief asks for no file overlap with
   `t3-remove-console`, or else a dependency, and also asks that the contradiction task can start at
   once. Both cannot hold for `CLAUDE.md`, `autonomous.md`, `orchestrator.md`,
   `docs/operating-model.md` and `docs/first-change.md`. TASK-LIS-001 edits only lines that
   TASK-T3R-010 does not touch, and whichever lands second rebases with `nogg worktree rebase`.
   Every later task depends on TASK-T3R-010.
2. **Specialist limit 45, not 40 or 60.** The brief says "shorten the same way" without a number.
   45 fits the five boundary rules, the return format and the code reviewer's required checklist.
3. **`commit_lines` stays as an optional key.** The instructions drop it, and removing the key is
   code work with no gain.
4. **`pi-onboarding` "Pi discovers the shipped skills"** (added by the open `pi-harness-parity`)
   says "the lean agents block SHALL describe this discovery". This change does not modify it, to
   avoid a second archive-order dependency. The one block describes skill discovery, so the intent
   holds. A later planning session aligns the wording when `pi-harness-parity` archives.
