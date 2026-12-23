# Design: a lean instruction set

The brief is on SPEC-mphzn. Its five decisions were made by the Orchestration Agent on the Product
Owner's mandate, and this design does not reopen them. The second brief on the same Bead (Product
Owner order of 2026-12-23: `CLAUDE.md` goes away completely, and `AGENTS.md` is the one
instruction file) is Decisions 11 to 14, and it changes Decisions 3 to 10 where they named
`CLAUDE.md` or a Claude block. Every count and quotation below was read from the files on
2026-12-23 at `develop` `db3ad559`, the second brief's at `01fe3ca8`. A Lead re-reads the file before editing,
because `t3-remove-console` keeps changing some of them. The third brief (SPEC-1w216, Product
Owner, 2026-12-23: "Dann das so umsetzen, wie du es empfiehlst", variant 1) keeps only the code
reviewer of the six specialists and adds three short skills. It is Decisions 15 to 18, read at
`develop` `8454141a`, and it changes Decisions 5, 6, 8, 9 and 10 where they named the six.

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
   keeps its own bd-managed block, which Nogging never edits. TASK-LIS-001 is already running and
   keeps this step. TASK-LIS-006 then moves the line from the Claude block, which it deletes, to
   `templates/agents-block.md` (Decision 11).

## Decision 3: One block in every mode, and the skills in every mode

Today `bin/lib/ceremony.js` picks `templates/agents-block.md` + `templates/claude-block.md` under
`always-full` and the lean pair otherwise, and it installs `templates/skills/` only in lean mode.
`doctor` warns when the marker line `<!-- nogging:instructions lean -->` does not match the mode
(`scripts/lib/doctor_cli.py`, `CEREMONY_LEAN_SIGNATURE`).

From now on there is one agents block (at most 80 lines) in every mode, and no Claude block at all
(Decision 11). The skills are installed under `.claude/skills/` and `.agents/skills/` in every
mode.
`ceremony.mode` keeps governing triage and lanes and no longer chooses instruction text. Its
default stays `always-full`. TASK-LIS-006 deletes `templates/claude-block.md` and `templates/claude-block-lean.md`.
TASK-LIS-002 deletes `templates/agents-block-lean.md`, the marker line and the mismatch warning. `update` replaces whatever stands between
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
| Claude-only (write guard hook, Task-tool specialists, commands, cloud `claude/*` branch) | the Claude Code subsection of `AGENTS.md` *Tool notes*, at most three lines, mirrored by the shipped block | `docs/using-with-claude-code.md` holds the rest (the `Bash` timeout, the version, what was verified) |
| `Co-authored-by` trailer for a specialist's work | `templates/skills/nogging-specialists/SKILL.md`, one line (Decision 15) | — |
| Claude path rules | `.claude/rules/*.md` with `paths:` frontmatter, unchanged | — |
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
| `CLAUDE.md` "do not commit or push unless asked" and the `MEMORY.md` ban | removed | Decisions 1 and 2 |
| The whole of `CLAUDE.md` (the import, *Lead Agent delegation*, *Claude commands and path rules*, *Build & Test*, *Architecture Overview*, *Conventions & Patterns*) | removed with the file | Decision 11 table |
| "Standalone and follow-ups have none. Invalid mappings and oversized fast work fail." (hard rule 3) | removed | `nogg task-done` prints its own refusal and reason. |
| Direct `bd` claim timeout paragraph (`autonomous.md`, `no-autonomous-claim.md`) | moved to the operating model, which already holds it | It describes a slow tracker, not a session's scope. |
| Antigravity paragraph, multi-machine section, Orchestration Agent section of the shipped block | one line each in the block. Detail in `docs/using-with-antigravity.md`, the sessions skill and the orchestrator prompt | Only that runtime or role needs it. |
| The five specialist boundary rules repeated in each of the six `.claude/agents/*.md` | kept, as five short lines in `code-reviewer.md`, the one definition left (Decision 15) | Each Task-tool subagent loads only its own file. A Pi specialist gets the same rules from the extension (`PI_SPECIALIST_BOUNDARY`). |
| Five specialists (`architect`, `ui-ux-designer`, `backend-engineer`, `frontend-engineer`, `test-runner`) and their mentions | removed | Product Owner, SPEC-1w216. The Lead does the work with three skills (Decisions 15 and 16). |
| `Co-authored-by` trailer for a specialist's work | removed from `AGENTS.md`, the shipped block and `nogging-lead-workflow`; one line stays in `nogging-specialists` | `commit-identity` "A specialist's contribution is credited via Co-authored-by" still requires it. The code reviewer edits nothing, so its work is rarely part of a commit (Decision 15, Question 2). |

Kept and unchanged in substance: the `openspec/` write guard, the commit and branch hooks, the
command floor, the planning lock, the credential rule, `Test-Integrity`, independent review, the
Product Owner's sign-off, the claimed-Bead scope and the feature freeze.

## Decision 6: The limits and their check

`scripts/instruction-budget.test.sh` already checks `CLAUDE.md` (under 200 lines and the
`@AGENTS.md` import), `AGENTS.md` (under 220 lines and 13,000 bytes) and `orchestrator.md` (under
9,000 bytes). TASK-LIS-006 replaces the two `CLAUDE.md` checks with one that fails when the
repository holds a `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` (Decision 11). The rest
grows to:

| Files | Limit |
| --- | --- |
| `AGENTS.md`, `templates/agents-block.md` | at most 80 lines and 7,000 bytes each |
| `.nogging/launch-prompts/autonomous.md` | at most 40 lines |
| `planning.md`, `no-autonomous-claim.md`, `loop.md` | at most 40 lines each |
| `.nogging/launch-prompts/orchestrator.md` | at most 100 lines and 6,500 bytes |
| every `SKILL.md` under `templates/skills/`, `templates/antigravity/skills/`, `.agents/skills/` | at most 60 lines |
| `.claude/agents/*.md` | at most 45 lines (the code reviewer's ten-item test-value checklist from `test-policy` needs room); only `code-reviewer.md` remains (Decision 15) |
| `.claude/commands/*.md`, `.codex/prompts/*.md`, `.pi/prompts/*.md` | at most 60 lines, `orchestrate.md` at most 100 |

Each task adds the rows for the files it shrinks, so `develop` stays green. A file that still holds
Console text that TASK-T3R-010 removes (`autonomous.md`, `planning.md`, `no-autonomous-claim.md`,
`orchestrator.md`, `.claude/commands/orchestrate.md`, `.codex/prompts/orchestrate.md`) gets an
interim row: its final limit plus the Console lines still in it, counted and named in the row with
"until TASK-T3R-010". The LIS tasks do not edit those Console lines. TASK-LIS-007, which runs after
TASK-T3R-010, sets every row to its final limit (Decision 14). A violation names the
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
| `CLAUDE.md` | LIS-006 | 116 | 862 | 0 (deleted) |
| shipped blocks (4 files, then 1) | LIS-006, LIS-002 | 368 | 3,199 | 850 |
| launch prompts (5) | LIS-003 | 431 | 4,216 | 2,400 |
| `templates/skills` (7, then 6, then 9) | LIS-004, LIS-009 | 547 | 4,302 | 2,700, then 3,900 with the three new skills |
| Antigravity skills (3) | LIS-004 | 250 | 1,801 | 900 |
| `.agents/skills` (8, then 1) | LIS-004 | 1,342 | 10,551 | 500 |
| `.claude/agents` (6, then 1) | LIS-008, LIS-005 | 331 | 3,403 | 550 |
| `.claude/commands` (4) | LIS-005 | 515 | 4,151 | 1,900 |
| `.codex/prompts` (4) | LIS-005 | 393 | 2,968 | 1,500 |
| `.pi/prompts` (3) | LIS-005 | 306 | 2,267 | 1,000 |
| `.claude/rules` (2) | — | 42 | 311 | 311 |
| **Total** | | **4,837** | **39,750** | **about 14,650 (−63 %)** |

TASK-LIS-001 adds at most 150 words in total. The launch prompts and the two `orchestrate.md`
commands reach their "after" column only once TASK-T3R-010 removed their Console text: TASK-LIS-003
and TASK-LIS-005 measure them without those lines, and TASK-LIS-007 measures the real total. Each later task records the before and after counts
of its groups in its evidence note. Its acceptance is that every group it owns is at or under the
"after" column.

## Decision 9: Migration note for installed repositories

TASK-LIS-006, TASK-LIS-002 and TASK-LIS-004 each add their part under the 4.0 heading of `CHANGELOG.md`, and
`docs/installation.md` carries the same text:

- Nogging no longer writes `CLAUDE.md`. `update` takes the Nogging block out of it and deletes the
  file when nothing else is left. A `CLAUDE.md` with your own text stays, and Nogging makes Claude
  Code load `AGENTS.md` beside it (Decision 12). Claude Code 2.1.277 or later is needed, and
  `doctor` warns about an older one and about a `CLAUDE.md` that hides `AGENTS.md`.
- `update` replaces the Nogging block in `AGENTS.md` with the one block, in every
  `ceremony.mode`. A local edit inside the markers is replaced as before. Edits belong outside the
  markers.
- The Nogging skills are now installed under `.claude/skills/` and `.agents/skills/` in every mode.
- `update` removes the unmodified OpenSpec workflow skills, the Beads skill and `planner-handoff`.
  An edited copy is kept and named. Run `openspec init` or `bd setup codex` to get the upstream
  skills back.
- `doctor` no longer warns about a block that does not match the mode.
- Only the `code-reviewer` specialist ships. `update` removes the unmodified `architect`,
  `ui-ux-designer`, `backend-engineer`, `frontend-engineer` and `test-runner` definitions from
  `.claude/agents/` and keeps an edited one, which no Nogging tool offers any more. Persona entries
  for them in `.nogging/config.json` stay and do no harm. Three skills are new: `nogging-ui`,
  `nogging-design-review` and `nogging-debugging` (TASK-LIS-008 and TASK-LIS-009).
- Rules that changed: `nogg test bead` runs in CI. A Lead pushes its own branch and opens a pull
  request, and never self-merges. A one-Bead session stops on a blocking discovery. There is no
  commit line range and no SHA list in the evidence note.

## Decision 10: Order, overlap and archive

The second brief turns the dependency on `t3-remove-console` round: the LIS work does not wait for
the Console removal, which waits for a Product Owner answer.

- TASK-LIS-001 has no dependency and is already running.
- TASK-LIS-006 depends on TASK-LIS-001: both edit `CLAUDE.md`, `templates/claude-block.md` and
  `scripts/instruction-budget.test.sh`, and TASK-LIS-006 deletes the first two.
- TASK-LIS-002 depends on TASK-LIS-006: it rewrites `AGENTS.md` and the agents block after the
  Claude-only lines have landed there, and it collapses the block pair that TASK-LIS-006 left as
  agents-only. It no longer depends on TASK-T3R-010.
- TASK-LIS-003 and TASK-LIS-004 depend on TASK-LIS-002, which settles the home of each rule and
  installs the skills in every mode. They can run in parallel, and both add rows to the budget
  table, so the second rebases with `nogg worktree rebase`.
- TASK-LIS-008 (the five specialists go) depends on TASK-LIS-003 and TASK-LIS-004: it extends the
  retired-file list that TASK-LIS-004 added and edits the shortened skills.
- TASK-LIS-005 depends on TASK-LIS-008, as well as TASK-LIS-003 and TASK-LIS-004: the `/plan`
  commands point to the shortened planning skill and share pinned phrases with `planning.md`, and
  only the code reviewer is left to shorten.
- TASK-LIS-009 (the three skills) depends on TASK-LIS-008, which removes the specialists the
  skills replace and edits the same skill list in `AGENTS.md` and the block. It may run beside
  TASK-LIS-005; both add budget rows, so the second rebases with `nogg worktree rebase`.
- TASK-T3R-010 (SPEC-3b6we) now depends on TASK-LIS-005 and TASK-LIS-009, the ends of the chain, because it edits
  files that every LIS task after TASK-LIS-001 also edits: the launch prompts, both
  `orchestrate.md` commands, `docs/operating-model.md`, `docs/configuration.md`,
  `docs/agent-capabilities.md`, `README.md` and `CHANGELOG.md`. Its own item "remove the Console
  text from `CLAUDE.md`" finds no file and is void. A note on SPEC-3b6we says so.
- TASK-LIS-007 depends on TASK-T3R-010 and sets the final limits (Decision 14).
- Until TASK-T3R-010 runs, the LIS tasks leave every line about the Console, the dashboard, the
  Roadmap, the chat images or the Console-started Planner as it is.
- Archive order: this change removes two requirements that `adaptive-ceremony` adds, and it
  modifies one that `t3-foundation` adds. It also modifies three `specialist-agents` requirements
  that `pi-harness-parity` adds (Decision 17). It is archived only after all three. `t3-foundation`
  is ready to archive today. `adaptive-ceremony` waits for TASK-CER-007, `pi-harness-parity` for
  TASK-PIH-010.

## Decision 11: No CLAUDE.md, and AGENTS.md for Claude Code too

Facts, from the Claude Code memory documentation (read 2026-12-23, noted on SPEC-mphzn) and the
files:

- Claude Code 2.1.277 and later reads `AGENTS.md` itself, with its `@` imports, but by default only
  when there is no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the working directory
  or a directory above it. `.claude/rules/*.md` load either way. The "Project instructions" setting
  (value `claude-md-and-agents-md`, stored in `pluginConfigs` under
  `cc-plugin-agents-md@builtin`) reads both. This host runs 2.1.357. Not documented: headless and
  cloud sessions, and which subagents start without project instructions.
- This repository's `CLAUDE.md` (116 lines) holds the bd-managed Beads block, the `@AGENTS.md`
  import, *Lead Agent delegation*, *Claude commands and path rules*, *Build & Test*,
  *Architecture Overview* and *Conventions & Patterns*. No directory above the checkouts holds a
  `CLAUDE.md`.
- The shipped `templates/claude-block.md` (44 lines) holds no `@AGENTS.md` import: an installed
  `CLAUDE.md` tells Claude to read `AGENTS.md` but does not load it.
- No script under `scripts/` and no launch prompt reads `CLAUDE.md`. The installer writes it
  (`bin/lib/merge.js`, the marker merge, and `bin/lib/manifest.js`, the block pair), `remove`
  takes the block out (`bin/lib/remove.js`), and five tests pin it: `scripts/instruction-budget.test.sh`,
  `scripts/ceremony-install.test.sh`, `scripts/cli.test.sh`, `scripts/public-tree.test.sh` and
  `scripts/runtime-guidance-docs.test.sh`.

Where each part of `CLAUDE.md` goes:

| Part | New home |
| --- | --- |
| bd-managed Beads block | gone. TASK-LIS-001 removes it (Decision 2). `bd prime --hook-json` in `.claude/settings.json` still primes every session |
| `@AGENTS.md` import | not needed: Claude Code reads `AGENTS.md` itself |
| *Lead Agent delegation* | `AGENTS.md` *Specialist delegation* (tool-neutral, already there) and one Claude Code *Tool notes* line: Task tool, `.claude/agents/` |
| *Claude commands and path rules* | the same Claude Code *Tool notes* lines. `.claude/rules/` stays |
| *Build & Test* | `AGENTS.md` hard rule 3 holds it already |
| *Architecture Overview* | `README.md` and `docs/architecture.md`, linked from `AGENTS.md` |
| *Conventions & Patterns* | the commit hook enforces the Bead token, *Planning only* holds the writer trailer |
| `Bash` timeout, the version, the verification | `docs/using-with-claude-code.md` |

TASK-LIS-006 first checks the undocumented cases in a scratch repository outside this checkout,
and only then deletes the file. The scratch repository holds only an `AGENTS.md` with a sentinel
sentence. A headless `claude -p` asks for the sentinel. The same is asked once with a `CLAUDE.md`
beside it, once with that plus the setting in the project `.claude/settings.json`, and once through
a Task-tool subagent. The check writes nothing under the user's home directory and starts no
service. If a headless session does not read `AGENTS.md` without a `CLAUDE.md`, the task records a
blocking discovery and deletes nothing. A cloud session cannot be checked from this host, so it is
an open risk, named in the guide. A subagent that does not get `AGENTS.md` is no regression: each
`.claude/agents/*.md` carries its own boundary rules (Decision 5).

## Decision 12: A target that keeps its own CLAUDE.md

A target repository with its own `CLAUDE.md` would silently lose `AGENTS.md`, and with it the hard
rules. The guards still hold, because they are hooks and not text. The fix is chosen by the check
of Decision 11:

1. If Claude Code honours the "Project instructions" setting in the project `.claude/settings.json`,
   `init` and `update` merge it there in every install, because `.claude/settings.json` is already
   a foreign file Nogging merges. It covers a root `CLAUDE.md`, `.claude/CLAUDE.md`,
   `CLAUDE.local.md` and a file in a parent directory alike, and it does no harm when there is no
   `CLAUDE.md`.
2. Otherwise, when the target keeps a root `CLAUDE.md` or `.claude/CLAUDE.md`, the Nogging block in
   that file holds only one `@AGENTS.md` line. Nogging never writes `CLAUDE.local.md` (personal and
   untracked) or a file above the repository. For those, `doctor` warns and names the fix.

`doctor` warns (never fails) when a `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the
repository root or above would hide `AGENTS.md` and the selected fix is not in place, and when the
`claude` on `PATH` is older than 2.1.277. It says nothing about the version when `claude` is not
installed. The minimum version goes into `docs/compatibility.md`.

## Decision 13: bd writing CLAUDE.md again

Nogging's `init` runs `bd init --init-if-missing --non-interactive` (`bin/lib/install.js`). `bd
init --help` says `--skip-agents` would "Skip AGENTS.md and Claude/Codex setup generation", which
also drops the `bd prime` hooks that bd writes for Claude and Codex. `bd setup claude` writes only
hooks. Nogging therefore keeps the `bd init` call as it is. When the target had no `CLAUDE.md`
before `bd init` and holds one afterwards with nothing but bd's managed Beads block, `init` deletes
it and says so. A `CLAUDE.md` that bd writes later is caught twice: `doctor` warns that it hides
`AGENTS.md` (Decision 12), and in this repository the check of Decision 6 fails.

## Decision 14: The final limits after TASK-T3R-010

TASK-LIS-007 is small on purpose. It runs after TASK-T3R-010 has removed the Console text,
replaces every interim row of Decision 6 with its final limit, and records the word counts of
Decision 8 for every group. If a file is still over its final limit, the task shortens the lines
that TASK-T3R-010 left. It adds no other rule.

## Decision 15: Only the code reviewer stays

The Product Owner chose variant 1 on SPEC-1w216. `.claude/agents/` keeps `code-reviewer.md` with
its one responsibility, its tools (Read, Grep, Glob, Bash), the five boundary rules, the return
format and the test-value checklist that `test-policy` "The code reviewer checks test value" pins.
`architect.md`, `ui-ux-designer.md`, `backend-engineer.md`, `frontend-engineer.md` and
`test-runner.md` are deleted for every runtime that ships them. What stays unchanged: the
independent review before a merge (hard rule 7 and `branch-discipline`), the reviewer's checklist
and boundary rules, every guard and hook, the `specialist:` role rules in the guards, and the
`commit-identity` trailer rule.

Readers found on 2026-12-23 at `8454141a`, and what TASK-LIS-008 does with each:

| Reader | Change |
| --- | --- |
| `.claude/agents/*.md` (installed verbatim by `bin/lib/manifest.js`) | five files deleted; their paths join the retired-file list, decided by the installed manifest or the baselines in `bin/lib/baselines.js`, which stay as a historical table |
| Pi `specialist` tool (`.pi/extensions/nogging-specialists.ts`: the stock roster, its writer and reader sets) and the roster copy and type check in `scripts/nogg` (the Pi launch snapshot, `session capabilities --agent pi`, `session launch --agent pi --role specialist:<type>`) | the stock roster is `code-reviewer` only; the writer bound stays for an entry that writes; a removed type refuses before any side effect and names `code-reviewer` |
| `personas` in `.nogging/config.json` and `templates/nogging-config.json` (`architect`, `ux-reviewer`, `backend-engineer`, `frontend-engineer`, `test-runner`) | the five entries leave both files; `planner`, `lead`, `orchestrator`, `sync` and `code-reviewer` stay; an installed config keeps its entries |
| `Co-authored-by` rule | stays in `commit-identity` and as one line in `nogging-specialists`; the lines in `AGENTS.md`, the block and `nogging-lead-workflow` go (Question 2) |
| `templates/skills/nogging-specialists/SKILL.md` | the roster line names only the code reviewer; delegation becomes "ask the code reviewer"; the Codex, Pi and Antigravity lines stay (Decision 17) |
| `AGENTS.md` and `templates/agents-block.md` | *Roles and sessions* says the Lead implements and may ask the code reviewer; the Claude Code note names the code reviewer |
| `/plan` in `.claude/commands/`, `.codex/prompts/`, `.pi/prompts/` | the `architect` consult goes; the Planning Agent asks its own design questions in `/plan` and `planning-interview` |
| `templates/antigravity/skills/nogging-plan/SKILL.md` | the `specialist:architect` example goes (text, so the freeze does not apply) |
| docs: `docs/using-with-claude-code.md` (the table), `docs/using-with-pi.md` (roster and writers), `docs/operating-model.md` (steps 7 and 8 of the Lead flow), `docs/glossary.md`, `docs/configuration.md` (`personas`), `docs/agent-identities.md`, `docs/guide-diagrams.md`, `docs/vision-and-architecture.md`, `maintainers/public-guide-claims.md`, `maintainers/diagrams/communication-model.svg` | each names the code reviewer only; the lines that TASK-T3R-010 owns stay |
| tests: `scripts/pi-specialists.test.mjs`, `scripts/pi-specialists.test.sh`, the stale-agent case in `scripts/cli.test.sh`, the Pi out-of-process cases | updated to `code-reviewer` and a fixture roster; a session test that uses `specialist:<type>` only as a role string stays, since the role is stage 4's |
| no spec requires a UI specification | nothing to change; `frontend-engineer`'s "consume the designer's specification" leaves with the files |

Not changed: the bench (`bench/tests/test_review_pack.py` strips `.claude/agents/architect.md` from
a target's review pack, which a target may still hold), the archived changes and the acceptance
reports, which are history.

## Decision 16: Three short skills

`nogging-ui`, `nogging-design-review` and `nogging-debugging` go under `templates/skills/`, so the
installer puts them under `.claude/skills/` and `.agents/skills/` in every mode, as Decision 3 does
for the others. Each is at most 60 lines, written for a Lead on one claimed Bead in Nogging's own
words: the stages (`nogg test changed`, `nogg test commit`), the breadcrumb, the discovery and the
evidence note. The `agent-instructions` requirement "The Lead has short skills for UI work, design
review and debugging" lists what each holds.

Sources, read as ideas only: superpowers `systematic-debugging` (MIT), Anthropic `frontend-design`
and `webapp-testing` (Apache-2.0), OneRedOak `design-review` (MIT). The plan is to copy nothing, so
`THIRD_PARTY_NOTICES.md` does not change. If a Lead copies a sentence after all, the same commit adds
that project's notice there.

The design review uses whatever browser or screenshot tool the session already has (a browser
extension, a browser MCP server the user configured, or the project's own screenshot script). It
installs nothing, so there is no new runtime dependency. Without such a tool, or when the app does
not start, its report begins by saying so, the review is of the code only, the visual checks not
made are listed, and no screen is described that was not seen. Screenshots go to a scratch
directory, never into a commit.

## Decision 17: What goes now, and what waits for stage 4

Now (TASK-LIS-008): the five definition files, their installed copies, the Pi stock roster and its
type check, the personas, and every instruction, skill, command and doc line that names them.

Waits for stage 4 (sessions, backends, routing, usage of SPEC-9nrk5): `session launch --role
specialist:<type>` for Claude Code, Codex and Antigravity, which takes any type and gives the
session the generic specialist kickoff without reading a definition; the `specialist` group in
`session list`, capacity and the board; the `specialist` key of `agent-routing`; the `specialist:`
rules in the guards and the floor; and the out-of-process lines in `codex-onboarding`,
`pi-onboarding` and the Tool notes. A launch with a removed type on those runtimes keeps today's
behaviour until stage 4 decides the session model.

Three `specialist-agents` requirements that `pi-harness-parity` adds named the six roster files,
the `architect` example and the three writers. This change modifies them, so it archives after
`pi-harness-parity` (Decision 10).

## Decision 18: Tasks for the third brief

TASK-LIS-005 was not started. It stays the shortening task, now for one definition and the
commands, and it also fixes "alongside `openspec-explore`" in the three `plan.md` files. The
removal is TASK-LIS-008 and the skills are TASK-LIS-009, so each stays inside the Bead range or
names why not. TASK-LIS-008 runs first, so TASK-LIS-005 does not shorten files that are about to
go.

## Open questions

Each has a default that the tasks follow unless the Product Owner answers otherwise.

1. **Skill names.** Default: `nogging-ui`, `nogging-design-review`, `nogging-debugging`. The
   `nogging-` prefix keeps them apart from a same-named skill a user installs from elsewhere.
2. **The `Co-authored-by` line.** Default: one line in `nogging-specialists` only, because the code
   reviewer edits nothing. The rule itself stays in `commit-identity`.
3. **Removed types on Claude Code, Codex and Antigravity sessions.** Default: no new refusal now;
   stage 4 decides (Decision 17). Pi refuses already, because its roster check exists.
4. **Persona entries in installed configs.** Default: kept, because `.nogging/config.json` belongs
   to the target and an unused persona does no harm.

## Recorded deviations from the brief

1. **File overlap for the first task.** The brief asks for no file overlap with
   `t3-remove-console`, or else a dependency, and also asks that the contradiction task can start at
   once. Both cannot hold for `CLAUDE.md`, `autonomous.md`, `orchestrator.md`,
   `docs/operating-model.md` and `docs/first-change.md`. TASK-LIS-001 edits only lines that
   TASK-T3R-010 does not touch, and whichever lands second rebases with `nogg worktree rebase`.
   After the second brief the later tasks no longer wait for TASK-T3R-010. It waits for them
   instead, and they leave its Console lines alone (Decision 10).
2. **Specialist limit 45, not 40 or 60.** The brief says "shorten the same way" without a number.
   45 fits the five boundary rules, the return format and the code reviewer's required checklist.
3. **`commit_lines` stays as an optional key.** The instructions drop it, and removing the key is
   code work with no gain.
4. **`pi-onboarding` "Pi discovers the shipped skills"** (added by the open `pi-harness-parity`)
   says "the lean agents block SHALL describe this discovery". This change does not modify it, to
   avoid a second archive-order dependency. The one block describes skill discovery, so the intent
   holds. A later planning session aligns the wording when `pi-harness-parity` archives. The third
   brief made a dependency on `pi-harness-parity` unavoidable (Decision 17), but this requirement
   still stays out of scope.
5. **One new task, TASK-LIS-006, rather than folding the second brief into TASK-LIS-002.** The
   brief allows a new task. The installer migration, the shadowing fix, the bd rule and the check
   of the undocumented cases would push TASK-LIS-002 well above its estimate, and the check must
   come before the file is deleted. TASK-LIS-006 runs between TASK-LIS-001 and TASK-LIS-002.
6. **One more task, TASK-LIS-007, after TASK-T3R-010.** The brief says a limit that cannot be met
   before the Console removal is set by TASK-T3R-010 or a last LIS task. This change does not edit
   `t3-remove-console`, so a last LIS task sets it. It is below the Bead range on purpose.
7. **The shadowing fix is chosen by a check, not fixed here.** The brief prefers the setting in the
   project `.claude/settings.json` if Claude Code honours it there, which the documentation does
   not say. Decision 12 states both outcomes, and the installer requirement names the one rule.
8. **The bench is not changed.** The brief lists it under updates. `bench/src/nogg_bench/blind.py`
   strips `AGENTS.md` and `CLAUDE.md` from a review pack, and a target repository can still hold
   its own `CLAUDE.md`, so the rule stays right. The arms pin their Nogging refs (Decision 3).
9. **`bd init` keeps writing its hooks.** The brief says "prevent it or have doctor report it".
   Passing `--skip-agents` would also drop the `bd prime` hooks, so `init` deletes only a
   `CLAUDE.md` that bd created in the same run, and `doctor` reports the rest (Decision 13).
10. **TASK-LIS-001 is not changed.** It still adds the precedence line to `templates/claude-block.md`
    and keeps its `CLAUDE.md` scenario as a fixture test. TASK-LIS-006 moves the line to the agents
    block. The fixture test stays valid, because the check reads any `CLAUDE.md` it is given.
