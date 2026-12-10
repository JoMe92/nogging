#!/usr/bin/env bash
# The operator command surface keeps two contracts whose words are the contract
# (test-slimming Decision 7):
#
# 1. The planning order: in the `/plan` file of every runtime and in the
#    planning launch prompt, `plan-begin` comes before any OpenSpec write
#    (the planning commit, then materialize), `plan-end` comes before the
#    worktree cleanup, and the planning lock is never taken on someone's
#    behalf.
# 2. `/discovery-review` and `/sync-now` never write OpenSpec: no
#    plan-begin / plan-end / materialize step, and every mention of
#    `openspec/` is a prohibition.
#
# Language-neutral: bash, python3 and coreutils only; no network, no Beads/Dolt.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
cd "$repo_root"

fail=0
ok()  { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

# --- 1. the planning order ------------------------------------------------
if python3 - <<'PY'
import re, sys
from pathlib import Path

def text(rel):
    return re.sub(r"\s+", " ", Path(rel).read_text())

COMMIT = r"(as the `planning` writer|NOGGING_WRITER=planning|Nogging-Writer: planning)"
bad = []

def ordered(rel, t, *patterns):
    pos = 0
    for pat in patterns:
        m = re.search(pat, t[pos:])
        if not m:
            bad.append(f"{rel}: '{pat}' missing or out of order")
            return
        pos += m.end()

# Every runtime's /plan file: plan-begin, the planning commit, materialize,
# plan-end, then the worktree cleanup.
for rel in (".claude/commands/plan.md", ".codex/prompts/plan.md", ".pi/prompts/plan.md",
            "templates/antigravity/skills/nogging-plan/SKILL.md"):
    t = text(rel)
    ordered(rel, t, "plan-begin", COMMIT, r"\bmaterialize\b", "plan-end", "worktree cleanup")
    if "antigravity" not in rel:
        for rule in (r"(?i)planning lock for you", r"(?i)never claim",
                     r"(?i)never releases?[^.]{0,40}\block"):
            if not re.search(rule, t):
                bad.append(f"{rel}: planning-lock rule missing: '{rule}'")

# The planning launch prompt states the same order.
rel = ".nogging/launch-prompts/planning.md"
ordered(rel, text(rel), "plan-begin", "planning writer", "Materialize", "plan-end", "retire")

for line in bad:
    print("FAIL -", line)
sys.exit(1 if bad else 0)
PY
then
  ok "planning order: plan-begin before any OpenSpec write, plan-end before cleanup, lock never taken for someone"
else
  bad "planning order is wrong in a /plan file or the planning launch prompt (see above)"
fi

# --- 2. discovery-review / sync-now never write OpenSpec -------------------
neg='never|not |no |without|read-only|forbid'
for name in discovery-review sync-now; do
  path=".claude/commands/$name.md"
  [[ -f "$path" ]] || { bad "$path missing"; continue; }

  offending=$(grep -nE 'plan-begin|plan-end|\bmaterialize\b|openspec/' "$path" | grep -viE "$neg" || true)
  if [[ -n "$offending" ]]; then
    bad "$name.md has a step that writes OpenSpec: $offending"
  else
    ok "$name.md never writes OpenSpec"
  fi
done

if [[ $fail -ne 0 ]]; then echo "command-file checks failed" >&2; exit 1; fi
echo "all command-file checks passed"
