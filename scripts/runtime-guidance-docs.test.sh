#!/usr/bin/env bash
# The launch-prompt contracts and the security-model phrases (test-slimming Decision 7).
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

python3 - "$root" <<'PY'
import re, sys
from pathlib import Path

root = Path(sys.argv[1])
bad = []

def text(rel):
    return re.sub(r"\s+", " ", (root / rel).read_text())

def require(rel, *phrases):
    value = text(rel)
    for phrase in phrases:
        if phrase.casefold() not in value.casefold():
            bad.append(f"{rel}: missing {phrase!r}")

# Keep the authority in published guidance consistent with launch and planning.
require("docs/architecture.md", "Execution roles stay read-only under `openspec/` even while a planner holds a fresh lock",
        "Only the lock owner may write in the planning checkout")
require(".nogging/launch-prompts/orchestrator.md", "FULL-ACCESS", "HOST-ACCESS", "command floor retained")
require("docs/using-with-t3.md", "`Nogging-Writer: planning` trailer", "reachable from local `develop`")
for rel in (".claude/commands/plan.md", ".codex/prompts/plan.md", ".pi/prompts/plan.md"):
    require(rel, "only in a plain terminal outside T3 and Nogging sessions", "points to a missing task")
require("docs/security-model.md", "`search_web`", "`read_url_content`",
        "restricted requires approval", "sanitized reasons")

host_rule = ("shared Dolt server is host-owned", "never start, stop or restart it",
             "stop and report the exact error")
for rel in (".nogging/launch-prompts/planning.md",
            ".nogging/launch-prompts/autonomous.md",
            ".nogging/launch-prompts/no-autonomous-claim.md"):
    require(rel, *host_rule)
require(".nogging/launch-prompts/orchestrator.md", "--role planning",
        "--profile trusted", "--full-access", "Dolt server is host-owned",
        "never start, stop or restart it")

# t3-remove-console (TASK-T3R-010): no launch prompt or orchestrator entry point carries a Console,
# dashboard or Console-image rule any more, and the orchestrator keeps its other rules.
for rel in (".nogging/launch-prompts/orchestrator.md", ".claude/commands/orchestrate.md",
            ".codex/prompts/orchestrate.md", ".nogging/launch-prompts/planning.md",
            ".nogging/launch-prompts/autonomous.md", ".nogging/launch-prompts/no-autonomous-claim.md"):
    value = text(rel)
    for gone in ("Console", "dashboard", "Bild vom Product Owner", "nogg console"):
        if gone in value:
            bad.append(f"{rel}: still mentions {gone!r}")
require(".nogging/launch-prompts/orchestrator.md", "never fall back to direct `claude`, `codex` or `pi`",
        "install a persistent service", "Never open a question dialog", "Signed-off-by:")
# The security model keeps the residual risk of a leftover Console state, per runtime, and names
# `update` as the way to remove it (launch-profiles: "The residual risk of a retired Console state
# is documented").
require("docs/security-model.md", "## A leftover Console state",
        "A trusted Codex is not fenced from a leftover Console state at all: residual risk",
        "**A restricted Codex (`workspace-write`) can read the secret**",
        "`npx github:JoMe92/nogging#<tag> update` retires", "not a sandbox")

# TASK-TCO-003: the T3 orchestrator role names the hand-off and return commands, the child fields and
# the rules that keep it orchestrate-only, and points to the rest instead of copying it; the guide
# explains the whole chat flow. TASK-TCO-004 proves the unproven points live.
require("templates/t3/roles/orchestrator.md", "`delegate_task`", "`nogg plan delegate", "`nogg bead delegate",
        "`nogg plan return", "`nogg bead return", 'isolation: "worktree"', 'mode: "async"',
        "never poll", "Signed-off-by:", "AGENTS.md", "nogging-planning", "docs/using-with-t3.md",
        "numbered", "`nogg recover`", "one planner at a time", "Opus 5.6", "Sonnet 5.6",
        "Change:", "Commits:", "Beads:", "Open questions:", "not proven live yet")
require("docs/using-with-t3.md", "Orchestrating in T3", "`delegate_task`", "`nogg plan delegate",
        "`nogg plan return", "`nogg bead delegate", "`nogg bead return", "async", "wakes",
        "`task_status`", "`t3_thread_send`", "`task_cancel`", "`t3 thread configure`", "progress: owner:",
        "enter a running child", "Full access", "What no longer holds", "no singleton lock",
        "not a sandbox", "`bd update", "live acceptance run", "Opus 5.6", "Sonnet 5.6")
# PR #1413 review: the guide does not say the orchestrator integrates nothing, claims no Write rule
# the tracked settings lack, and both texts give the independent review and the one-tier-up retry.
require("templates/t3/roles/orchestrator.md", 'role: "review"', "never the Lead's chat",
        "pull-request review", "`t3 thread configure`", "resume it once")
require("docs/using-with-t3.md", 'role: "review"', "never the Lead's own chat", "pull-request review",
        "resumes the same child once, one tier up", "no `Write` rule", "not shown by a test here",
        "writes no `openspec/` and no code")
guide = text("docs/using-with-t3.md")
for stale in ("integrates nothing itself", "`Read`, `Edit` and `Write` denies", "retried one tier up"):
    if stale in guide or stale in text("templates/t3/roles/orchestrator.md"):
        bad.append(f"T3 orchestration text still says {stale!r}")
if "orchestrator remain session-based" in text("docs/using-with-t3.md"):
    bad.append("docs/using-with-t3.md: still says the orchestrator stays session-based")
for copied in ("Hard rule", "hard rules of", "Never echo a credential"):
    if copied in text("templates/t3/roles/orchestrator.md"):
        bad.append(f"templates/t3/roles/orchestrator.md: copies {copied!r} from AGENTS.md")

# Closing a Bead must never send a Lead back to the retired plan writer.
for rel in ("AGENTS.md", "templates/agents-block.md", "templates/skills/nogging-lead-workflow/SKILL.md"):
    require(rel, "Task status lives in Beads", "`bd close <id>`", "`./scripts/nogg task-done <id>`",
            "This completion check changes no file and stages nothing", "`openspec/`")
    if re.search(r"ticks (a box|and stages)|stages exactly that checkbox", text(rel)):
        bad.append(f"{rel}: still instructs a Lead to tick the plan")
for rel in ("AGENTS.md", "templates/agents-block.md"):
    require(rel, "must not edit `openspec/`", "on a refusal follow its reason")
require("templates/skills/nogging-lead-workflow/SKILL.md", "Never edit `openspec/`",
        "a real mismatch in the plan is a discovery")
for rel in (".claude/commands/plan.md", ".codex/prompts/plan.md", ".pi/prompts/plan.md",
            ".nogging/launch-prompts/planning.md", "templates/skills/nogging-planning/SKILL.md",
            "templates/antigravity/skills/nogging-plan/SKILL.md"):
    require(rel, "`Depends on:`", "materialize")
require("docs/using-with-pi.md", "The write and edit tools stay closed under `openspec/` for a Pi Lead",
        "leaves the plan and index unchanged", "No planning lock, writer variable or other runtime is needed")
require("docs/failure-recovery.md", "task-tick-check: refused:", "Never set `NOGGING_WRITER` or skip the hook",
        "stages nothing", "A later sync cannot commit the tick")

# Generic routing guidance (configurable-agent-routing Decision 9): the procedure, not a fixed
# Codex model, and no Product Owner Codex cost policy in any shipped prompt, command or doc.
routing_phrases = ("--tier <tier>", "no `--agent`", "`routing=`", "--skip-agent <agent>",
                   "scripts/nogg route check")
require(".nogging/launch-prompts/orchestrator.md", *routing_phrases)
require(".claude/commands/orchestrate.md", *routing_phrases)
require("docs/operating-model.md", "`--tier <tier>` and no `--agent`", "`routing=`",
        "--skip-agent <agent>", "route check")
require("docs/model-selection.md", "Route precedence", "--skip-agent <agent>", "`routing=`")
for rel in (".nogging/launch-prompts/orchestrator.md", ".claude/commands/orchestrate.md",
            "docs/operating-model.md", "docs/model-selection.md", "docs/using-with-codex.md",
            "docs/configuration.md", "docs/running-work-in-sessions.md", "docs/commands.md",
            "AGENTS.md", "templates/agents-block.md"):
    value = text(rel).casefold()
    for old in ("product owner's codex cost policy", "product owner codex cost policy",
                "product owner cost policy"):
        if old in value:
            bad.append(f"{rel}: still carries {old!r}")
for rel in (".nogging/launch-prompts/orchestrator.md", ".claude/commands/orchestrate.md",
            "docs/operating-model.md", "docs/using-with-codex.md"):
    value = text(rel)
    for model in ("gpt-6-luna", "gpt-6.1-sol"):
        if model in value:
            bad.append(f"{rel}: prescribes the fixed Codex model {model!r}")

# Pi discovers the shipped skills (pi-harness-parity TASK-PIH-002): the one agents block (the lean
# block's successor, lean-instruction-set TASK-LIS-002) and the Pi page state the discovery rule,
# and no longer say that Pi loads none.
require("templates/agents-block.md", "so does Pi in a trusted project", "`/skill:<name>`")
require("docs/using-with-pi.md", "Pi discovers the skills the installer ships under `.agents/skills/`",
        "`/skill:<name>`")
for rel in ("templates/agents-block.md", "docs/using-with-pi.md"):
    value = text(rel).casefold()
    for old in ("skills auto-discovery is not verified for pi", "such as pi, reads the file",
                "pi loads no skills"):
        if old in value:
            bad.append(f"{rel}: still says {old!r}")

# The validated Beads writes (agent-work-context TASK-AWC-002): the instruction files name the
# wrappers as the preferred form, the Pi tools, and keep the raw `bd` forms valid, a blocking one too.
for rel in ("AGENTS.md", "templates/agents-block.md"):
    require(rel, "./scripts/nogg bead discovery <id>", "./scripts/nogg bead progress <id>",
            "`bead_discovery`", "`bead_progress`", "stays valid", "--blocking",
            "bd update <id> [--status blocked] --add-label discovery --append-notes",
            '--append-notes "progress: …"')
# The security statement of the writes (PR 560 review, L4): raw `bd update` stays allowed and
# bypasses the checks, which are advisory.
require("docs/work-context.md", "The checks are advisory.", "stays allowed by design and bypasses every check above")
write_wait = ("generous timeout", "inspect `bd show <id>` once", "never retry a claim",
              "bd dolt pull", "bd dolt push", "silence")
# The slow-tracker paragraph lives in the operating model, not in the launch prompts (lean-instruction-set
# Decision 5, TASK-LIS-003).
for rel in (".claude/commands/orchestrate.md", "docs/operating-model.md", "docs/using-with-codex.md", "docs/using-with-claude-code.md"):
    require(rel, *write_wait)
require("docs/operating-model.md", "managed sync activity was observed", "cause stays unknown",
        "does not prove a Dolt push")
# A Pi Lead delegates in process (pi-harness-parity TASK-PIH-007): the Tool notes say so for Pi
# and not for Codex or Antigravity, the Pi page names the tool and its wall-time key, and no
# guidance still says Pi has no in-process subagent.
require("AGENTS.md", "in Codex and Antigravity a specialist is a separate session",
        "Pi delegates in process (the `specialist` tool)")
require("templates/agents-block.md", "Pi delegates in process", "`.pi/extensions/nogging-specialists.ts`")
require("docs/using-with-pi.md", "`specialist` tool", "`pi_specialists.timeout_seconds`",
        "names the Lead as the owner of commits and Bead changes")
for rel in ("AGENTS.md", "templates/agents-block.md", "docs/using-with-pi.md"):
    value = text(rel).casefold()
    for old in ("pi has no in-process subagent", "none has an in-process subagent",
                "not ported to pi"):
        if old in value:
            bad.append(f"{rel}: still says {old!r}")

# The orchestrator classifies Pi like any agent (pi-harness-parity TASK-PIH-004): its prompt
# passes `--tier` for Pi too, and no guidance still sends Pi out without a tier.
require(".nogging/launch-prompts/orchestrator.md", "launch with `--tier <tier>` (Pi too) and no `--agent`")
require("docs/operating-model.md", "Pi is classified and launched with `--tier` like Claude and Codex")
for rel in (".nogging/launch-prompts/orchestrator.md", ".claude/commands/orchestrate.md",
            "docs/operating-model.md", "docs/model-selection.md", "docs/running-work-in-sessions.md",
            "docs/using-with-pi.md"):
    value = text(rel).casefold()
    for old in ("pi has no table", "launch pi without `--tier`", "pi has no model-selection table"):
        if old in value:
            bad.append(f"{rel}: still says {old!r}")

# One published capability page (pi-harness-parity TASK-PIH-009): a column per runtime, an
# isolation row that says plainly Pi has none and none is planned, a provider row, linked from
# the compatibility page, the docs index, the guides and AGENTS.md, and placed in the site's nav.
require("docs/agent-capabilities.md", "| Capability | Claude Code | Codex | Pi | Antigravity |",
        "**OS isolation (filesystem, network)**", "None, under every profile, by decision; none is planned",
        "Codex's `restricted` level", "VM or container", "**Providers a session can reach**")
for rel in ("docs/compatibility.md", "docs/README.md", "docs/guides.md"):
    require(rel, "(agent-capabilities.md)")
require("AGENTS.md", "(docs/agent-capabilities.md)")
require("docs/_config.yml", 'path: "agent-capabilities.md" values: parent: Guides')
# The drifted Pi statements stay fixed.
for rel, old in (("docs/compatibility.md", "validated with 0.85.0"),
                 ("docs/session-wake.md", "nogging-lifecycle.ts`, and the pane"),
                 ("AGENTS.md", "floor-only `restricted` level")):
    if old.casefold() in text(rel).casefold():
        bad.append(f"{rel}: still says {old!r}")

for line in bad:
    print("FAIL -", line)
if bad:
    sys.exit(1)
print("ok   - runtime guidance covers the HPS-006 authority, network and guard contracts")
PY
