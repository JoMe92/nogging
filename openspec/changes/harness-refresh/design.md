## Context

Evidence is in the proposal. Each claim in the planning brief was checked
against the repository, the host and the Bead history on 2026-12-10. Three
claims came out different from the brief:

- The ~45 rules are in the operator's **untracked**
  `.claude/settings.local.json` in the main checkout (excluded by a
  global Git ignore), not in a tracked file. A Lead cannot edit that file, so
  the plan reports on it instead of rewriting it.
- "~59 `nogging-spec-*` worktree paths" is one `Edit`/`Write` rule pair with a
  `nogging-spec-*` glob. The glob matches 59 directories on disk, 54 of them
  registered worktrees. The directories are operator state and stay out of
  scope.
- The execute bit is lost in Git itself, not by worktrees: 27 tracked scripts
  have mode `100644`, and the installer copies that mode on purpose. No
  `.codex/prompts` file needs the bit (they are Markdown), so that part of the
  brief is not planned.

Anthropic's guidance used: Claude Code merges permission rules across
settings scopes, and a deny rule wins over an allow rule. A rule is matched
against the command text, so it guides the agent; it does not isolate it. A
`PreToolUse` hook that exits 2 blocks the call and shows its stderr to the
model. `CLAUDE.md` can import another file with `@path`, and
`.claude/rules/*.md` files with `paths:` frontmatter load only when Claude
works on matching files. Instruction files should stay short, and long
reference material should load on demand.

## Goals / Non-Goals

**Goals:** consistent, minimal and documented permission rule sets;
sandboxed sessions that can write what their work needs and nothing more;
refusals that say what is allowed; one canonical instruction file that every
runtime loads; removal of obsolete files; a visible review date for the model
table.

**Non-goals:** a new sandbox; changing the orchestrator's lifted floor;
editing the model table; editing the operator's home or local configuration;
retiring the 59 worktree directories; any Console, dashboard, dispatch, loop or
session-wake feature (the feature freeze in `AGENTS.md` still applies).

## Decisions

### Decision 1: Keep the tracked `Bash(*)`, and document what it does

`.claude/settings.json` has allowed `Bash(*)` since the Product Owner's
"enable autonomous Claude configuration" decision (SPEC-u57h, 2026-10-10).
Claude Code merges that allow into **every** Claude session started in this
repository, supervised `restricted` sessions included. Here a restricted
Claude session therefore runs every command its deny list does not name,
without asking. The installer does not ship `Bash(*)`, so consumer
repositories are unaffected.

The plan keeps the rule and writes the consequence down:
`docs/security-model.md` gets a *Permission rule sets* section with one row
per runtime and authority level. Each row says what the rules contain, what
enforces them (OS sandbox, mount fence, hook, permission rule or approval
prompt) and the known gap. Alternative rejected: removing `Bash(*)` would
reverse a recorded Product Owner decision. It stays open as an explicit
question in the proposal. Removing it later is a one-line follow-up.

### Decision 2: One floor list, one spelling per runtime, checked for parity

The floor constant in `scripts/nogg` is the source. Each runtime gets the same
canonical list of command spellings: `rm -rf`, `rm -fr`, `rm -Rf`, `rm -fR`,
`rm -r -f`, `rm -f -r`, `rm --recursive --force`, `sudo`, `dd`, `mkfs`,
`mkfs.*`, `shutdown`, `reboot` and the fork bomb. Claude gets them as the
existing `Bash(<cmd>:*)` deny form, Codex as `prefix_rule` lines, and the Pi
and Antigravity guards as their matchers. A small parity test feeds the same
sample commands to every matcher that runs in-process: the Pi guard, the
Antigravity guard and the floor merge. For Claude and Codex it checks that the
rule files hold the list. The test is about the rules, not about Claude's own
matcher. The trusted and restricted profiles stop repeating the floor
in a different spelling. The merge adds it.
The `orchestrator` profile keeps its empty deny list (the documented
exception). The local `rm -rf *` spelling is reported by Decision 4, not
edited.

Residual gap, stated in the docs: prefix rules cannot catch every spelling
(`find -delete`, a script file). The floor guards against accidents and
injected one-liners. The sandbox and the mount fence are the boundaries.

### Decision 3: `restricted` stays offline and hands over an unpushed branch

The requirement that a restricted session makes no outbound network request
stays. `restricted.json` adds a `Bash(gh:*)` deny next to `curl`, `wget` and
`WebFetch`. The Codex restricted profile already has network off. Pi
restricted is floor-only, and the security model says so. A restricted
session cannot push, so hard rule 6 and the `no-autonomous-claim` prompt get
a restricted ending: commit, then
`./scripts/nogg session signal done "branch <name> committed, not pushed"`.
The operator or the Orchestration Agent pushes and opens the pull request.
Alternative rejected: allowing `gh` in restricted would undo the network
requirement for a convenience that `--full-access` already provides.

### Decision 4: A read-only audit of local permission rules

`doctor` prints NOTE lines (never failures) for the checkout's
`.claude/settings.local.json` when it exists. It reports allow rules that a
broader tracked allow already covers, malformed rules (an unbalanced quote or
parenthesis), rules that name a script or directory that no longer exists,
and floor denies in a spelling other than the canonical one. It prints counts
and at most three examples per kind, and never edits the file. The docs carry
the manual cleanup. The file belongs to the operator, and a Lead cannot reach
it.

### Decision 5: Explicit, narrow writable roots for a sandboxed Codex session

The Git common directory is already a writable root. A Codex session launched
for a Bead also gets two more:

- the implementation worktree that `nogg worktree implement` allocates for
  that Bead, including its `.nogging/state`. The Lead task chooses between
  allocating the worktree before the agent starts and granting the
  predictable sibling path. Either way, no other sibling directory becomes
  writable.
- the usage reservation directory `$XDG_CACHE_HOME/nogging/usage/reservations`,
  and not the rest of the usage cache.

The launch output and `session list --json` show the roots. When a Nogging
command still meets `EROFS`, it names the path, says the path is outside the
session's sandbox and gives the next step: ask the operator, or signal blocked
with that path. Antigravity has no validated sandbox, so it gets nothing new.

### Decision 6: Refusals name what is allowed

Every Nogging-owned refusal names the rule and then the allowed path. This
covers the Claude OpenSpec guard, the Pi guard, the Antigravity guard, the
Codex `prefix_rule` justification where the installed Codex supports one, and
`nogg`'s own fence and floor messages. Examples: "use `rm -r <path>` on a
directory you created, or `nogg worktree cleanup`"; "`openspec/` opens only
in a planning session; record a discovery instead". The instruction files
change hard rule 6 so that a refusal naming an allowed alternative means
"use it once", and a refusal with no allowed alternative means "signal
blocked". Never switching runtime and never retrying the same command still
hold.

### Decision 7: `AGENTS.md` canonical, `CLAUDE.md` imports it

`CLAUDE.md` keeps the bd-managed Beads block unchanged between its markers.
Then comes `@AGENTS.md`, then only Claude-specific content: the Lead Agent
delegation to the six specialists, shortened, and pointers to the Claude
commands. The Orchestration Agent and multi-machine copies go, because
`AGENTS.md` has them. The three placeholders are filled with real content:
the staged test commands, a pointer to `docs/architecture.md`, and the
commit conventions. `AGENTS.md` stays the only file Codex, Pi and Antigravity
read. It is slimmed by moving each runtime's long *Tool notes* to that
runtime's guide (`docs/using-with-codex.md` and the others), with a one-line
pointer left behind. The *Planning only* and *Orchestration Agent* detail
moves to `docs/operating-model.md`, which already says most of it. Every hard
rule stays in `AGENTS.md` word for word, apart from the hard-rule-6 change of
Decisions 3 and 6. Claude-only guidance for specific paths goes to
`.claude/rules/` with `paths:` frontmatter. Planned files are
`openspec.md` (`openspec/**`: the planning-only write rule and the validate
commands) and `tests.md` (`scripts/**/*.test.sh` and the console test
directory: the testing-policy summary).

Budgets: `CLAUDE.md` under 200 lines, managed block included. `AGENTS.md`
under 220 lines and 13 000 bytes. The orchestrator launch prompt under
9 000 bytes, with every prohibition kept and reference material moved to
`docs/operating-model.md` *Orchestration*. A small check fails when a budget
is exceeded or `CLAUDE.md` loses its import. Manual verification: run
`/memory` and `/context` in a fresh Claude session in a worktree and record
in the Bead note which instruction files loaded and their sizes.

### Decision 8: Ordering against the sibling changes

The `nogging-console` amendment's TASK-CON-011 (SPEC-rznf) edits
`.nogging/launch-prompts/orchestrator.md`. The instruction task therefore
depends on SPEC-rznf, and it keeps CON-011's Console rules as they are when
it trims the prompt. `console-tickets` TASK-TKT-003 (SPEC-wgph) adds deny
rules to `restricted.json` and `trusted.json`. Those are small list edits,
so the permission task does not wait for it. Its text says to rebase onto
current `develop` first and to keep any Console-state deny rules.
`docs/security-model.md` is edited by CON-011, TKT and tasks 1 and 2 of this
change, each in its own section. Inside this change, the instruction task
(TASK-HRF-004) depends on TASK-HRF-001 and TASK-HRF-002, because all three
edit `AGENTS.md` and the launch prompts. The cleanup task (TASK-HRF-003) is
independent.

### Decision 9: Drop `pre-tool-use-lead-launch-guard`

`session launch` refuses a Lead or specialist launch for a Bead with an unmet
blocking dependency. It does this for every agent, before any side effect
(requirement "Launch refuses a Lead or specialist session for a Bead with an
unmet recorded dependency"). The hook repeats the same `bd dep list` query
for Claude only and adds nothing a caller can observe. Dropping it removes a
shipped file, its test, a `PreToolUse` entry and a second copy of the
edge-type rule. The installer's update removes the hook's own entry from a
consumer's `.claude/settings.json`, matched by the hook's path marker, and
leaves every other entry alone. The manifest and baselines drop the file. The
installer has no retired-file handling yet. This task adds the smallest form,
a list of retired paths: on `update`, a retired file whose digest matches the
previous manifest entry is removed, and a modified one is kept and reported
once.

### Decision 10: Review dates, not research

`doctor` prints a NOTE when the installed table's `researched_at` is older
than `model_selection.review_after_days` (default 42). The NOTE says to
review the table in a planning session against the vendors' current model
lists. The table is not changed by this change. `docs/model-selection.md`
says how a review is done.

### Decision 11: Host state no command owns

`doctor` prints one NOTE listing the top-level entries under
`.nogging/state/` of the canonical checkout that no Nogging command owns. Each
entry shows its age. Owned names are a known set kept next to the code that
writes them. The NOTE never deletes anything and points to the manual cleanup
in `docs/failure-recovery.md`. Session records stay with `session cleanup`.

## Risks / Trade-offs

- **The `Bash(*)` merge stays.** The risk is documented, not removed. Mitigation: the
  security-model row, and the open question to the Product Owner.
- **Floor spellings stay incomplete.** Mitigation: the docs say so, and the
  sandbox and the fence remain the boundaries.
- **Wider Codex roots.** Each root is named, per Bead, shown at launch and
  checked by a test that no other sibling path is writable.
- **Slimming `AGENTS.md` could drop a rule.** Mitigation: hard rules move
  verbatim. The task's review compares the hard-rule list before and after,
  and the budget check pins the import.
- **Merge conflicts with sibling changes.** Mitigation: Decision 8.

## Migration Plan

Consumer installs: the next `npx nogging update` removes the retired hook
entry and file (Decision 9). Nothing else changes for them. This repository:
the operator may clean the local permission file with the `doctor` NOTE as a
guide. Rollback is a revert of each task's commits. No data migrates.

## Open Questions

- Should the tracked `Bash(*)` go (Decision 1)? Default: keep it until the
  Product Owner says otherwise.
