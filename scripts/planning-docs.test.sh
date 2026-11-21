#!/usr/bin/env bash
# Planning-flow documentation agrees across every surface (TASK-SSP-005):
# the supervised planning role, commit-before-materialize, plan-end from the
# planning worktree before worktree retirement from a surviving canonical
# checkout (with the refused-cleanup hand-off), the named non-interactive
# OpenSpec validation, and the canonical, session-owned planning lock; and the
# ceremony lane routing of the planning prompts (TASK-CER-005). Then a fresh install must carry the same text.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import re, sys
from pathlib import Path
root = Path(sys.argv[1])
def text(rel):
    return re.sub(r"\s+", " ", (root / rel).read_text())

COMMIT = r"(as the `planning` writer|NOGGING_WRITER=planning|Nogging-Writer: planning)"
MATERIALIZE = r"\bmaterialize\b"
SURVIVING = "surviving canonical checkout"
ROLE = "--role planning"
PHRASE = "`plan-end` always precedes worktree retirement"
HANDOFF = "`./scripts/nogg session stop <name>`, then `./scripts/nogg worktree cleanup <record>`"
VALIDATE = "openspec validate <change> --strict --no-interactive"
bad = []

def ordered(rel, t, *patterns):
    pos = 0
    for pat in patterns:
        m = re.search(pat, t[pos:])
        if not m:
            bad.append(f"{rel}: '{pat}' missing or out of order"); return
        pos += m.end()

commands = [".claude/commands/plan.md", ".codex/prompts/plan.md", ".pi/prompts/plan.md",
            "templates/antigravity/skills/nogging-plan/SKILL.md"]
for rel in commands:
    t = text(rel)
    required = [SURVIVING, "bd dep add", PHRASE, HANDOFF, VALIDATE]
    if "antigravity" not in rel:
        required += [ROLE, "canonical", "Nobody acquires the planning lock for you",
                     "never claim it", "never releases its lock"]
    for phrase in required:
        if phrase not in t:
            bad.append(f"{rel}: missing '{phrase}'")
    ordered(rel, t, "plan-begin", COMMIT, MATERIALIZE, "bd dep add", "fast-forward merge",
            "plan-end", "worktree cleanup", SURVIVING)

# Each surface that states the flow: commit before materialize, then cleanup,
# then plan-end from a surviving canonical checkout.
flow = ["AGENTS.md", "templates/agents-block.md", "docs/operating-model.md", "README.md",
        "docs/using-with-codex.md", "docs/using-with-pi.md", "docs/worktree-workflow.md",
        "docs/running-work-in-sessions.md", ".nogging/launch-prompts/orchestrator.md",
        ".claude/commands/orchestrate.md"]
for rel in flow:
    t = text(rel)
    ordered(rel, t, COMMIT, MATERIALIZE, "plan-end", "worktree cleanup", SURVIVING)

# The close order, the refused-cleanup hand-off and the named validation step
# appear on every surface that states the planning flow.
surfaces = commands + flow + [".nogging/launch-prompts/planning.md", "docs/failure-recovery.md",
                              "docs/using-with-antigravity.md"]
orchestrator = (".nogging/launch-prompts/orchestrator.md", ".claude/commands/orchestrate.md")
for rel in surfaces:
    t = text(rel)
    if "Cleanup always precedes" in t:
        bad.append(f"{rel}: still says cleanup precedes plan-end")
    if "openspec validate --strict" in t:
        bad.append(f"{rel}: carries a bare 'openspec validate --strict'")
    if rel not in ("README.md", "docs/failure-recovery.md") and PHRASE not in t:
        bad.append(f"{rel}: missing '{PHRASE}'")
    if rel not in orchestrator + ("README.md",) and HANDOFF not in t:
        bad.append(f"{rel}: missing the refused-cleanup hand-off")
for rel in orchestrator:
    if not re.search(r"session stop <name>`\), then run `(scripts/nogg )?worktree cleanup <record>`", text(rel)):
        bad.append(f"{rel}: does not stop the planner, then run worktree cleanup from the canonical checkout")
for rel in commands + [".nogging/launch-prompts/planning.md", "AGENTS.md", "templates/agents-block.md",
                       ".nogging/launch-prompts/orchestrator.md"]:
    if VALIDATE not in text(rel):
        bad.append(f"{rel}: does not name the change in '{VALIDATE}'")

# Every runtime's planning prompt requires the `Tests:` field with the three
# sizes, keeps a task's `Check:` off the full suite, and points at the policy.
for rel in commands + [".nogging/launch-prompts/planning.md"]:
    t = text(rel)
    for phrase in ("`Tests:`", "`small`", "`medium`", "`large`", "Tests: none (<reason>)",
                   "testing-policy.md"):
        if phrase not in t:
            bad.append(f"{rel}: planning prompt does not carry '{phrase}'")
    if not re.search(r"`Check:`.{0,100}never the full suite", t):
        bad.append(f"{rel}: planning prompt does not keep `Check:` off the full suite")
for rel in ("docs/operating-model.md",):
    t = text(rel)
    for phrase in ("`Tests:`", "`small`", "`medium`", "`large`", "testing-policy.md"):
        if phrase not in t:
            bad.append(f"{rel}: task sizing does not carry '{phrase}'")

# "The prompts carry the lane routing" (TASK-CER-005): every runtime's planning
# prompt and the launch prompt say that the lane routing applies only when
# `nogg ceremony` reports a mode other than `always-full`, then start with
# triage and route the fast lane to `nogg quick`, the lite lane to the lite
# scaffold and the full lane to today's flow, and tell the planner to write
# behaviour. The wording is the contract. The Antigravity skill is exempt
# (feature freeze).
LANES = ("applies only when `./scripts/nogg ceremony` reports a mode other than `always-full`",
         "start with triage", "./scripts/nogg triage \"<description>\"",
         "`./scripts/nogg quick \"<title>\" --accept \"<criterion>\" …`",
         "three to five acceptance criteria", "write no change folder",
         "the lite scaffold command (`./scripts/nogg --help` lists it)",
         "today's flow", "behaviour and how it is checked",
         "never function names, internal identifiers or constants",
         "file paths, command lines, flags and configuration keys stay allowed")
for rel in [c for c in commands if "antigravity" not in c] + [".nogging/launch-prompts/planning.md"]:
    t = text(rel)
    low = t.lower()
    for phrase in LANES:
        if phrase.lower() not in low:
            bad.append(f"{rel}: lane routing does not carry '{phrase}'")
    if "under `always-full`, the default, ignore it" not in low:
        bad.append(f"{rel}: lane routing does not say it is inactive under `always-full`")
    ordered(rel, low, "applies only when", "start with triage", "nogg triage", "fast lane",
            "nogg quick", "lite lane", "lite scaffold", "full lane", "today's flow",
            "behaviour and how it is checked")
for rel in [c for c in commands if "antigravity" not in c]:
    t = text(rel)
    # Triage comes first: the pointer sits before step 1 and names the default.
    pointer = t.find("**Ceremony lanes.** Before step 1, run `./scripts/nogg ceremony`.")
    if not 0 <= pointer < t.find("1. **Allocate an isolated planning worktree.**"):
        bad.append(f"{rel}: the ceremony pointer does not precede step 1")
    if "When it reports `mode: always-full` (the default), nothing changes" not in t:
        bad.append(f"{rel}: the ceremony pointer does not keep the default unchanged")
    # One section, the same words on every runtime.
    section = t[t.find("## Ceremony lanes"):t.find("## Lock already held")]
    claude = text(commands[0])
    if not section or section != claude[claude.find("## Ceremony lanes"):claude.find("## Lock already held")]:
        bad.append(f"{rel}: the Ceremony lanes section is missing or differs from {commands[0]}")
if "nogg triage" in text("templates/antigravity/skills/nogging-plan/SKILL.md"):
    bad.append("templates/antigravity/skills/nogging-plan/SKILL.md: carries the lane routing (feature freeze)")

# The supervised planning role and the session-owned canonical lock.
for rel in ["AGENTS.md", "templates/agents-block.md", "docs/operating-model.md", "README.md",
            "docs/running-work-in-sessions.md", "docs/security-model.md"]:
    t = text(rel)
    if ROLE not in t:
        bad.append(f"{rel}: does not name the supervised `{ROLE}` launch")
    if "canonical" not in t:
        bad.append(f"{rel}: does not name the canonical planning lock")
for rel in ["AGENTS.md", "templates/agents-block.md", "docs/running-work-in-sessions.md", "docs/security-model.md"]:
    if not re.search(r"never (release[s]? (a lock owned by )?)?another (live )?session", text(rel)):
        bad.append(f"{rel}: does not say stop/cleanup never release another session's lock")
for rel in ["AGENTS.md", "templates/agents-block.md", "docs/security-model.md"]:
    if not re.search(r"execution role", text(rel), re.I):
        bad.append(f"{rel}: does not keep execution roles fenced while a planning lock is held")

# The supervised planning launch prompt states the same order.
ordered(".nogging/launch-prompts/planning.md", text(".nogging/launch-prompts/planning.md"),
        "plan-begin", "planning writer", "Materialize", "dependencies", "Fast-forward",
        "plan-end", "retire", SURVIVING)

for line in bad:
    print("FAIL -", line)
if bad:
    sys.exit(1)
print("ok   - planning flow, role and canonical lock agree on every surface")
PY

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP - installed instructions: node not on PATH"
  exit 0
fi
target=$(mktemp -d "${TMPDIR:-/tmp}/nogg-planning-docs.XXXXXX")
trap 'chmod -R u+w "$target" 2>/dev/null; find "$target" -mindepth 1 -delete 2>/dev/null; rmdir "$target" 2>/dev/null || true' EXIT
git init -q "$target"
( cd "$target" && node "$root/bin/cli.js" init --no-beads --no-systemd --no-hooks >/dev/null )
python3 - "$root" "$target" <<'PY'
import sys
from pathlib import Path
root, target = map(Path, sys.argv[1:])
bad = []
for rel in [".claude/commands/plan.md", ".codex/prompts/plan.md", ".pi/prompts/plan.md",
            ".nogging/launch-prompts/planning.md", ".nogging/launch-prompts/orchestrator.md",
            ".claude/commands/orchestrate.md"]:
    if (target / rel).read_bytes() != (root / rel).read_bytes():
        bad.append(f"installed {rel} differs from the source")
for rel, template in [("AGENTS.md", "templates/agents-block.md"), ("CLAUDE.md", "templates/claude-block.md")]:
    if (root / template).read_text().strip() not in (target / rel).read_text():
        bad.append(f"installed {rel} does not carry {template} verbatim")
for line in bad:
    print("FAIL -", line)
if bad:
    sys.exit(1)
print("ok   - installed instructions carry the reconciled planning flow verbatim")
PY
