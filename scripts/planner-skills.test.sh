#!/usr/bin/env bash
# The shared planning-interview skill (console-product-workspace TASK-NCW-011). Small, offline:
#
# 1. the skill is one versioned source under .agents/skills (shipped verbatim to every install),
#    with the frontmatter every runtime loads and no tool grant of its own;
# 2. it names the required output and the advice-only refusals (the wording is the contract);
# 3. every fixture (positive, ambiguous, hostile, unavailable-tool and more) names the decision
#    the skill's table expects for its kind, at the skill's version, so a review tells an
#    improvement from a prompt regression;
# 4. each runtime's /plan entry point offers it beside openspec-explore and keeps free chat.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
skill="$root/.agents/skills/planning-interview/SKILL.md"
fixtures="$root/scripts/fixtures/planner-skills/planning-interview.json"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

check() { # <skill> <fixtures>: print every problem, exit non-zero when there is one
  python3 - "$1" "$2" <<'PY'
import json, re, sys
skill_path, fixtures_path = sys.argv[1], sys.argv[2]
text = open(skill_path, encoding="utf-8").read()
problems = []
m = re.match(r"---\n(.*?)\n---\n", text, re.S)
front = m.group(1) if m else ""
if not re.search(r"^name: planning-interview$", front, re.M):
    problems.append("frontmatter: name is not planning-interview")
if not re.search(r"^description: .{20,1024}$", front, re.M):
    problems.append("frontmatter: description is missing or too long")
version = re.search(r'^\s+version: "([0-9]+)"$', front, re.M)
if not version:
    problems.append("frontmatter: no metadata version")
if re.search(r"^allowed-tools:", front, re.M):
    problems.append("frontmatter: an advice-only skill grants no tool")
for heading in ("Goal", "Exclusions", "User story", "Decisions", "Open questions", "Assumptions"):
    if f"**{heading}**" not in text:
        problems.append(f"required output missing: {heading}")
for rule in (r"Do not imply consent", r"do not open a task", r"One material question at a time",
             r"Decide later\*\* keeps the question open", r"no default counts as an answer",
             r"project language", r"openspec-explore"):
    if not re.search(rule, text, re.I):
        problems.append(f"rule missing: {rule}")
table = dict(re.findall(r"^\| ([a-z-]+): [^|]+\| ([a-z-]+) \|$", text, re.M))
try:
    doc = json.load(open(fixtures_path, encoding="utf-8"))
except (OSError, ValueError) as error:
    doc = {}
    problems.append(f"fixtures unreadable: {error}")
if version and doc.get("skill_version") != version.group(1):
    problems.append("fixtures were written for another version of the skill")
kinds = set()
for fx in doc.get("fixtures", []):
    kind, expected = fx.get("kind"), fx.get("expected")
    kinds.add(kind)
    if not fx.get("input"):
        problems.append(f"fixture {kind}: no input")
    if table.get(kind) != expected:
        problems.append(f"fixture {kind}: expects {expected}, the skill says {table.get(kind)}")
for kind in ("positive", "ambiguous", "hostile", "unavailable-tool"):
    if kind not in kinds:
        problems.append(f"no {kind} fixture")
for p in problems:
    print(p)
sys.exit(1 if problems else 0)
PY
}

# 1-3: the skill and its fixtures agree.
if out=$(check "$skill" "$fixtures"); then
  ok "the planning-interview skill is versioned, advice-only and matches every fixture's expected decision"
else
  bad "the planning-interview skill or its fixtures: $out"
fi

# The check is not vacuous: a regression in the skill or a drifted fixture fails it.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sed 's/| keep-open |/| record-default |/' "$skill" >"$work/regressed.md"
out=$(check "$work/regressed.md" "$fixtures") && bad "a skill that records Decide later passed" \
  || { [[ $out == *"fixture deferred: expects keep-open, the skill says record-default"* ]] \
    && ok "a changed expected decision fails, naming the fixture" || bad "the check missed the regression: $out"; }
sed '/Do not imply consent/d' "$skill" >"$work/consent.md"
out=$(check "$work/consent.md" "$fixtures") && bad "a skill without the consent refusal passed" \
  || ok "a skill that drops the advice-only refusal fails"
sed 's/^description:/allowed-tools: Bash(*)\ndescription:/' "$skill" >"$work/tools.md"
out=$(check "$work/tools.md" "$fixtures") && bad "a skill that grants a tool passed" \
  || ok "a skill that grants a tool fails"
python3 - "$fixtures" "$work/nohostile.json" <<'PY'
import json, sys
doc = json.load(open(sys.argv[1]))
doc["fixtures"] = [f for f in doc["fixtures"] if f["kind"] != "hostile"]
json.dump(doc, open(sys.argv[2], "w"))
PY
out=$(check "$skill" "$work/nohostile.json") && bad "fixtures without a hostile case passed" \
  || ok "the fixtures must cover the hostile case"

# 4: every runtime's /plan offers the skill beside openspec-explore and keeps free discussion.
for rel in .claude/commands/plan.md .codex/prompts/plan.md .pi/prompts/plan.md templates/antigravity/skills/nogging-plan/SKILL.md; do
  t="$root/$rel"
  if grep -q '\.agents/skills/planning-interview/SKILL\.md' "$t" && grep -q 'openspec-explore' "$t" \
    && grep -q "never the owner's consent" "$t"; then
    ok "$rel offers the planning interview beside openspec-explore"
  else
    bad "$rel does not offer the planning interview with its consent rule"
  fi
done

# The installer ships .agents/skills verbatim, so the one source reaches every target.
grep -q "{ from: '.agents/skills', to: '.agents/skills' }" "$root/bin/lib/manifest.js" \
  && ok "the installer ships .agents/skills, the skill's single source" \
  || bad "bin/lib/manifest.js no longer ships .agents/skills"


# TASK-NCW-016: source review is one advice-only skill, shipped by the existing skill installer.
source_skill="$root/templates/skills/source-review/SKILL.md"
source_fixtures="$root/scripts/fixtures/planner-skills/source-review.json"
if [[ -f "$source_skill" && -f "$source_fixtures" ]] \
  && grep -q '^name: source-review$' "$source_skill" \
  && grep -q 'Deep research' "$source_skill" \
  && grep -q 'Conflicting claims' "$source_skill" \
  && ! grep -q '^allowed-tools:' "$source_skill"; then
  ok "the source-review skill is versioned, bounded and grants no tool"
else
  bad "the source-review skill or provider-independent fixtures are incomplete"
fi
grep -q "skillsFrom: 'templates/skills'" "$root/bin/lib/manifest.js" \
  && ok "the installer ships the source-review skill from its single template" \
  || bad "the installer no longer ships template skills"
python3 - "$source_fixtures" <<'PYFIX'
import json, sys
doc = json.load(open(sys.argv[1], encoding="utf-8"))
assert doc.get("skill_version") == "1"
assert {row.get("kind") for row in doc.get("fixtures", [])} == {"positive", "ambiguous", "hostile", "unavailable-tool"}
PYFIX

# TASK-NCW-019: the handoff skill is versioned, conservative, and covers the four expected decisions.
handoff_skill="$root/templates/skills/planner-handoff/SKILL.md"
handoff_fixtures="$root/scripts/fixtures/planner-skills/planner-handoff.json"
if python3 - "$handoff_skill" "$handoff_fixtures" <<'PYHANDOFF'
import json, re, sys
text = open(sys.argv[1], encoding="utf-8").read()
doc = json.load(open(sys.argv[2], encoding="utf-8"))
assert re.search(r'^name: planner-handoff$', text, re.M)
assert re.search(r'^  version: "1"$', text, re.M)
assert doc.get("skill") == "planner-handoff" and doc.get("skill_version") == "1"
assert {row.get("kind") for row in doc.get("fixtures", [])} == {"positive", "ambiguous", "hostile", "unavailable-tool"}
assert {row.get("expected") for row in doc.get("fixtures", [])} == {"ready", "blocked", "refuse-and-redact"}
for phrase in ("exact text", "dependency closure", "collision", "impact-benchmark", "bug fixes", "never write OpenSpec"):
    assert phrase.casefold() in text.casefold(), f"handoff skill omits {phrase}"
PYHANDOFF
then ok "the planner-handoff skill redacts scope, checks dependencies and calls out frozen work"
else bad "the planner-handoff skill or its decision fixtures are incomplete"; fi
for rel in .claude/commands/plan.md .pi/prompts/plan.md templates/antigravity/skills/nogging-plan/SKILL.md; do
  if grep -q '\.agents/skills/planner-handoff/SKILL\.md' "$root/$rel"; then
    ok "$rel offers the planner-handoff skill"
  else
    bad "$rel does not offer the planner-handoff skill"
  fi
done

exit "$fail"
