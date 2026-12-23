#!/usr/bin/env bash
# Instruction files stay within their size budget and Claude Code keeps loading AGENTS.md
# (harness-refresh TASK-HRF-004): since lean-instruction-set TASK-LIS-006 the repository
# carries no CLAUDE.md, which would hide AGENTS.md. The check is a function of a root
# directory, so the oversize and CLAUDE.md cases run on small fixtures.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

# Every SKILL.md under templates/skills/, templates/antigravity/skills/ and .agents/skills/
# (lean-instruction-set TASK-LIS-004, design Decision 6).
skill_max_lines=60
# The templates/skills group as a whole stays at or under this many words (TASK-LIS-009).
skills_group_max_words=3900

# Budget rows (lean-instruction-set design Decision 6): file, at most this many lines, at most
# this many bytes ("-" is no byte limit), then an optional note. Each task adds the rows of the
# files it shrinks. A file that still holds Console lines TASK-T3R-010 removes gets an interim row:
# its final limit plus those lines, named "until TASK-T3R-010" (TASK-LIS-007 sets the final limit).
budget_rows=(
  "AGENTS.md 80 7000"
  "templates/agents-block.md 80 7000"
  ".nogging/launch-prompts/autonomous.md 50 - until TASK-T3R-010: 40 lines plus its 10 Console lines"
  ".nogging/launch-prompts/planning.md 47 - until TASK-T3R-010: 40 lines plus its 7 Console lines"
  ".nogging/launch-prompts/no-autonomous-claim.md 49 - until TASK-T3R-010: 40 lines plus its 9 Console lines"
  ".nogging/launch-prompts/loop.md 40 -"
  "templates/t3/roles/orchestrator.md 60 -"
  "templates/skills/nogging-ui/SKILL.md 60 -"
  "templates/skills/nogging-design-review/SKILL.md 60 -"
  "templates/skills/nogging-debugging/SKILL.md 60 -"
  ".nogging/launch-prompts/orchestrator.md 161 9908 until TASK-T3R-010: 100 lines and 6500 bytes plus its 61 lines and 3408 bytes of Console text"
  ".claude/commands/orchestrate.md 137 - until TASK-T3R-010: 100 lines plus its 37 Console lines"
  ".codex/prompts/orchestrate.md 120 - until TASK-T3R-010: 100 lines plus its 20 Console lines"
)

# Glob rows (lean-instruction-set TASK-LIS-005, design Decision 6): every file the pattern matches
# stays within its line limit. The two orchestrate.md files have the interim rows above.
glob_rows=(
  ".claude/agents/*.md 45"
  ".claude/commands/*.md 60"
  ".codex/prompts/*.md 60"
  ".pi/prompts/*.md 60"
)

# Retired wording (lean-instruction-set TASK-LIS-001, design Decisions 1 and 6): the seven
# contradictions of Decision 1 stay out of every instruction file and shipped doc it names.
# Each pattern is an ERE run over the file with its line breaks joined, so a wrapped sentence
# still matches. The check names the file and the phrase it found.
retired_patterns=(
  'test bead`?[^.]{0,40}once (per Bead|before)'
  '[Rr]un `(\./scripts/)?nogg test bead`,'
  'nogg test bead` passes'
  'A refused step means signal blocked'
  'fast-forward-merge'
  'merge to `develop` when green'
  '\(optional, Claude Code only\)'
  '\*\*Claude Code only\*\*'
  'you are Claude Code only'
  'No Codex or Pi orchestrator ships'
  'Do not run git commits, git pushes'
  'unless explicitly asked'
  'do NOT use MEMORY\.md'
  # The five specialists only the code reviewer outlived (TASK-LIS-008, design Decision 15).
  '\b(architect|ui-ux-designer|ux-reviewer|backend-engineer|frontend-engineer|test-runner)\b'
)

# wording_files <dir>: the instruction files and shipped docs the check reads (those that exist).
wording_files() {
  local dir=$1 f
  for f in AGENTS.md templates/agents-block.md \
           docs/operating-model.md docs/first-change.md docs/running-work-in-sessions.md \
           docs/using-with-claude-code.md docs/using-with-codex.md docs/guide-diagrams.md docs/test-control.md \
           docs/using-with-pi.md docs/glossary.md docs/configuration.md docs/agent-identities.md \
           docs/vision-and-architecture.md; do
    [[ -f $dir/$f ]] && printf '%s\n' "$f"
  done
  for f in "$dir"/templates/t3/roles/*.md "$dir"/.nogging/launch-prompts/*.md "$dir"/templates/skills/*/SKILL.md \
           "$dir"/templates/antigravity/skills/*/SKILL.md "$dir"/.agents/skills/*/SKILL.md \
           "$dir"/.claude/agents/*.md "$dir"/.claude/commands/*.md "$dir"/.claude/rules/*.md \
           "$dir"/.codex/prompts/*.md "$dir"/.pi/prompts/*.md; do
    [[ -f $f ]] && printf '%s\n' "${f#"$dir"/}"
  done
  return 0
}

# check_wording <dir>: one line per retired phrase, naming the file and the phrase.
check_wording() {
  local dir=$1 f text pat hit
  while IFS= read -r f; do
    # A bd-managed block is Beads' own text (Decision 2 handles it); the rest of the file is ours.
    text=$(sed '/<!-- BEGIN BEADS INTEGRATION/,/<!-- END BEADS INTEGRATION -->/d' "$dir/$f" | tr '\n' ' ' | sed 's/  */ /g')
    for pat in "${retired_patterns[@]}"; do
      hit=$(grep -oE -- "$pat" <<<"$text" | head -n 1 || true)
      [[ -z $hit ]] || printf '%s: retired wording "%s"\n' "$f" "$hit"
    done
  done < <(wording_files "$dir")
}

# pinned <dir> <file> <phrase> <what>: a rule line that every instruction file states, one way.
pinned() {
  local dir=$1 f=$2 phrase=$3 what=$4
  [[ -f $dir/$f ]] || return 0
  grep -qF -- "$phrase" <<<"$(tr '\n' ' ' <"$dir/$f" | sed 's/  */ /g')" \
    || printf '%s: missing %s ("%s")\n' "$f" "$what" "$phrase"
}

# check_rules <dir>: the positive half of Decision 1, the lines that must be present.
check_rules() {
  local d=$1 f
  for f in AGENTS.md templates/agents-block.md; do
    pinned "$d" "$f" "Where Beads' own guidance" "the precedence line"
    pinned "$d" "$f" "launched for one Bead" "the one-Bead rule"
    pinned "$d" "$f" "without a fixed Bead" "the whole-change rule"
    pinned "$d" "$f" "never merges its own pull request" "the no-self-merge rule"
  done
  f=templates/skills/nogging-lead-workflow/SKILL.md
  pinned "$d" "$f" "launched for one Bead" "the one-Bead rule"
  pinned "$d" "$f" "without a fixed Bead" "the whole-change rule"
}

# check_claude_notes <dir>: the Claude Code notes of AGENTS.md (its *Tool notes* subsection) and
# of the shipped block (its "Claude Code" bullets) name the write guard, the Task-tool
# specialists and the commands in at most three lines (agent-instructions, TASK-LIS-006).
check_claude_notes() {
  local dir=$1 f notes phrase
  for f in AGENTS.md templates/agents-block.md; do
    [[ -f $dir/$f ]] || continue
    if [[ $f == AGENTS.md ]]; then
      notes=$(awk '/^### Claude Code$/ { on = 1; next } on && /^#/ { exit } on && NF' "$dir/$f")
    else
      notes=$(awk '/^### Tool notes$/ { on = 1; next } on && /^#/ { exit }
                   on && /^- / { keep = /^- \*\*Claude Code/ } on && keep && NF' "$dir/$f")
    fi
    [[ -n $notes ]] || { echo "$f: no Claude Code tool notes"; continue; }
    (($(wc -l <<<"$notes") <= 3)) || echo "$f: the Claude Code tool notes take $(wc -l <<<"$notes") lines, at most 3"
    for phrase in PreToolUse pre-tool-use-openspec-guard .claude/agents/ "Task tool" .claude/commands/; do
      grep -qF -- "$phrase" <<<"$notes" || echo "$f: the Claude Code tool notes do not name $phrase"
    done
  done
}

# check_skills <dir>: every SKILL.md under the three skill roots stays within skill_max_lines and
# opens with front matter whose name is its directory and which has a description (TASK-LIS-004).
check_skills() {
  local dir=$1 skill rel name n
  for skill in "$dir"/templates/skills/*/SKILL.md "$dir"/templates/antigravity/skills/*/SKILL.md \
               "$dir"/.agents/skills/*/SKILL.md; do
    [[ -f $skill ]] || continue
    rel=${skill#"$dir"/}; name=$(basename "$(dirname "$skill")"); n=$(wc -l <"$skill")
    ((n <= skill_max_lines)) || echo "$rel: $n lines, the limit is $skill_max_lines lines"
    awk -v want="$name" 'NR == 1 { ok = ($0 == "---"); next } ok && /^---[[:space:]]*$/ { closed = 1; exit }
         ok && $0 == "name: " want { named = 1 } ok && /^description: [^[:space:]]/ { described = 1 }
         END { exit !(ok && closed && named && described) }' "$skill" \
      || echo "$rel: no front matter with name: $name and a description"
  done
}

# check_reviewer <dir>: the code reviewer keeps every item of the test-value checklist that test-policy
# "The code reviewer checks test value" requires (TASK-LIS-005); its wording is the contract.
reviewer_items=("Duplicated tests" "Mirror tests" "Wrong level" "Source-text assertions"
                "Per-case setup for input validation" "_v2" "Reruns" "Second packed or installed path"
                "Wording tests" "Variant matrices")
check_reviewer() {
  local dir=$1 f=$1/.claude/agents/code-reviewer.md item
  [[ -f $f ]] || return 0
  for item in "${reviewer_items[@]}"; do
    grep -qF -- "$item" "$f" || echo ".claude/agents/code-reviewer.md: the test-value checklist lacks \"$item\""
  done
}

# check_limits <dir>: the line and byte budget rows, the glob rows and the reviewer's checklist.
check_limits() {
  local dir=$1 f n b
  local row rel max_lines max_bytes note
  for row in "${budget_rows[@]}"; do
    read -r rel max_lines max_bytes note <<<"$row"
    f=$dir/$rel
    [[ -f $f ]] || { echo "$rel: missing"; continue; }
    n=$(wc -l <"$f"); b=$(wc -c <"$f")
    ((n <= max_lines)) || echo "$rel: $n lines, the limit is $max_lines lines${note:+ ($note)}"
    [[ $max_bytes == - ]] || ((b <= max_bytes)) || echo "$rel: $b bytes, the limit is $max_bytes bytes${note:+ ($note)}"
  done
  local glob limit g
  for row in "${glob_rows[@]}"; do
    read -r g limit <<<"$row"
    for f in "$dir"/$g; do
      [[ -f $f ]] || continue
      rel=${f#"$dir"/}
      [[ ${rel##*/} == orchestrate.md ]] && continue # its interim row above
      n=$(wc -l <"$f")
      ((n <= limit)) || echo "$rel: $n lines, the limit is $limit lines"
    done
  done
  check_reviewer "$dir"
}

# check_skill_words <dir>: the words of every templates/skills/*/SKILL.md together stay within the group row.
check_skill_words() {
  local dir=$1 words
  words=$(cat "$dir"/templates/skills/*/SKILL.md 2>/dev/null | wc -w)
  ((words <= skills_group_max_words)) || echo "templates/skills: $words words, the limit is $skills_group_max_words words"
}

# check_root <dir>: print one line per violation, naming the file and its size.
# check_citations <dir>: every section a doc or instruction file cites as `AGENTS.md` § "<name>" or
# `AGENTS.md` *<name>* is a heading of AGENTS.md, and, for a page shipped under docs/nogging/,
# also a heading of the shipped block, which is what a consumer's AGENTS.md holds (PR #1407 review).
check_citations() {
  python3 - "$1" <<'PY2'
import re, sys
from pathlib import Path
root = Path(sys.argv[1])
def heads(rel):
    path = root / rel
    if not path.is_file():
        return set()
    return {re.sub(r"^#+\s*", "", l).strip() for l in path.read_text().splitlines() if l.startswith("#")}
agents, block = heads("AGENTS.md"), heads("templates/agents-block.md")
manifest = root / "bin/lib/manifest.js"
shipped = set(re.findall(r"from: '(docs/[^']+\.md)', to: 'docs/nogging/", manifest.read_text())) if manifest.is_file() else set()
cite = re.compile(r"AGENTS\.md`?(?:'s)?\s*(?:§\s*\"([^\"]+)\"|§?\s*\*([^*]+)\*)"
                  r"|(?:§\s*\"([^\"]+)\"|\*([^*]+)\*)\s+(?:section\s+)?(?:in|of)\s+`?AGENTS\.md")
files = set()
for pattern in ("*.md", "docs/**/*.md", "templates/**/*.md", ".nogging/launch-prompts/*.md",
                ".claude/**/*.md", ".codex/**/*.md", ".pi/**/*.md", ".agents/**/*.md"):
    files.update(p for p in root.glob(pattern) if p.is_file())
for path in sorted(files):
    rel = path.relative_to(root).as_posix()
    if rel == "CHANGELOG.md":
        continue
    text = re.sub(r"\s+", " ", path.read_text())
    for match in cite.finditer(text):
        name = next(group for group in match.groups() if group).strip()
        if name not in agents:
            print(f'{rel}: cites AGENTS.md section "{name}", which AGENTS.md does not have')
        elif rel in shipped and name not in block:
            print(f'{rel}: cites AGENTS.md section "{name}", which the shipped block does not have')
PY2
}

check_root() {
  local dir=$1 f n b
  # Claude Code reads AGENTS.md only while none of these hides it.
  for f in CLAUDE.md .claude/CLAUDE.md CLAUDE.local.md; do
    [[ ! -e $dir/$f ]] || echo "$f: present, and it would hide AGENTS.md from Claude Code; move its text to AGENTS.md"
  done
  check_claude_notes "$dir"
  check_limits "$dir"
  check_skills "$dir"
  check_skill_words "$dir"
  check_wording "$dir"
  check_citations "$dir"
  check_rules "$dir"
  # Every path rule starts with frontmatter that holds a paths: list.
  local rule
  for rule in "$dir"/.claude/rules/*.md; do
    [[ -e $rule ]] || continue
    awk 'NR == 1 { ok = ($0 == "---"); next } ok && !closed && /^---[[:space:]]*$/ { closed = 1; exit }
         ok && !closed && /^paths:[[:space:]]*$/ { p = 1; next } p && !closed && /^[[:space:]]+- / { items++ }
         END { exit !(ok && closed && items > 0) }' "$rule" \
      || echo ".claude/rules/${rule##*/}: no frontmatter with a paths: list"
  done
}

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
expect_clean() { local out; out=$(check_root "$1"); [[ -z $out ]] || { printf '%s\n' "$out" >&2; fail "$2"; }; }
expect_flag() { local out; out=$(check_root "$1"); grep -Fq -- "$2" <<<"$out" || { printf '%s\n' "$out" >&2; fail "$3"; }; }

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
claude_notes='- A `PreToolUse` hook (`scripts/hooks/pre-tool-use-openspec-guard`); `.claude/agents/` through the Task tool; `.claude/commands/`.'
fixture() {
  local d=$work/$1; mkdir -p "$d/.nogging/launch-prompts" "$d/.claude/rules"
  printf '# Agents\n\n## Tool notes\n\n### Claude Code\n\n%s\n\n## Rules\n\nrules\n\nWhere Beads'\'' own guidance (`bd prime`) differs, these rules apply. A session launched for one Bead stops; one without a fixed Bead moves on. A Lead never merges its own pull request.\n' "$claude_notes" >"$d/AGENTS.md"
  local p
  for p in orchestrator autonomous planning no-autonomous-claim loop; do printf 'prompt\n' >"$d/.nogging/launch-prompts/$p.md"; done
  printf -- '---\npaths:\n  - "x/**"\n---\n\nbody\n' >"$d/.claude/rules/x.md"
  mkdir -p "$d/templates/t3/roles" "$d/.claude/agents" "$d/.claude/commands" "$d/.codex/prompts" "$d/.pi/prompts"
  printf 'command\n' >"$d/.claude/commands/orchestrate.md"; printf 'command\n' >"$d/.codex/prompts/orchestrate.md"
  printf 'role\n' >"$d/templates/t3/roles/orchestrator.md"
  local s
  for s in nogging-ui nogging-design-review nogging-debugging; do
    mkdir -p "$d/templates/skills/$s"
    printf -- '---\nname: %s\ndescription: A skill.\n---\nbody\n' "$s" >"$d/templates/skills/$s/SKILL.md"
  done
  printf '## Nogging\n\nWhere Beads'\'' own guidance (`bd prime`) differs, these rules apply. A session launched for one Bead stops; one without a fixed Bead moves on. A Lead never merges its own pull request.\n\n### Tool notes\n\n- **Claude Code.** %s\n' "${claude_notes#- }" >"$d/templates/agents-block.md"
  printf '%s' "$d"
}

lines() { seq "$1" | sed 's/.*/line/'; }

good=$(fixture good)
expect_clean "$good" "a small, well-formed fixture passes"
printf 'ok   - a well-formed fixture passes\n'

[[ -z $(check_root "$root" | grep -E '^(\.claude/)?CLAUDE(\.local)?\.md:') ]] || fail "The repository carries no CLAUDE.md"
printf 'ok   - The repository carries no CLAUDE.md\n'

for f in CLAUDE.md .claude/CLAUDE.md CLAUDE.local.md; do
  d=$(fixture "back-${f//\//-}"); mkdir -p "$d/.claude"
  # As `bd setup` or `bd init` could write one: nothing but bd's managed block.
  printf '<!-- BEGIN BEADS INTEGRATION v:1 -->\nBeads.\n<!-- END BEADS INTEGRATION -->\n' >"$d/$f"
  expect_flag "$d" "$f: present" "A $f brought back fails the check"
done
printf 'ok   - A CLAUDE.md brought back fails the check\n'

[[ -z $(check_claude_notes "$root") ]] || { check_claude_notes "$root" >&2; fail "Claude Code finds its notes in AGENTS.md"; }
d=$(fixture notes)
printf '# Agents\n\n### Claude Code\n\n%s\n- two\n- three\n- four\n' "$claude_notes" >"$d/AGENTS.md"
expect_flag "$d" "AGENTS.md: the Claude Code tool notes take 4 lines, at most 3" "The Claude Code notes stay within three lines"
d=$(fixture thin); printf '# Agents\n\n### Claude Code\n\n- a `PreToolUse` hook\n' >"$d/AGENTS.md"
expect_flag "$d" "AGENTS.md: the Claude Code tool notes do not name .claude/agents/" "The Claude Code notes name the specialists"
d=$(fixture nonotes); printf '# Agents\n' >"$d/AGENTS.md"
expect_flag "$d" "AGENTS.md: no Claude Code tool notes" "Missing Claude Code notes are named"
printf 'ok   - Claude Code finds its notes in AGENTS.md\n'

d=$(fixture unscoped); printf '# No frontmatter\n' >"$d/.claude/rules/y.md"
expect_flag "$d" ".claude/rules/y.md: no frontmatter with a paths: list" "A path rule is scoped"
printf -- '---\ndescription: x\n---\n' >"$d/.claude/rules/y.md"
expect_flag "$d" ".claude/rules/y.md: no frontmatter with a paths: list" "A path rule without paths is refused"
printf 'ok   - A path rule is scoped\n'

d=$(fixture oversize); for _ in $(seq $((81 - $(wc -l <"$work/good/AGENTS.md")))); do printf 'line\n' >>"$d/AGENTS.md"; done
expect_flag "$d" "AGENTS.md: 81 lines, the limit is 80 lines" "An 81-line AGENTS.md fails the check, naming its size and the limit"
d=$(fixture fatagents); head -c 7100 /dev/zero | tr '\0' 'a' >>"$d/AGENTS.md"
expect_flag "$d" "AGENTS.md: 7" "An AGENTS.md over 7000 bytes fails the check"
grep -q 'bytes, the limit is 7000 bytes' <<<"$(check_root "$d")" || fail "the oversize message names the limit"
d=$(fixture longprompt); head -c 9909 /dev/zero | tr '\0' 'a' >"$d/.nogging/launch-prompts/orchestrator.md"
expect_flag "$d" ".nogging/launch-prompts/orchestrator.md: 9909 bytes, the limit is 9908 bytes" "The orchestrator prompt byte budget is enforced"
# One line over a launch-prompt row fails, naming the file and the limit of that row (TASK-LIS-003).
for row in "autonomous 50" "planning 47" "no-autonomous-claim 49" "loop 40" "orchestrator 161"; do
  read -r name limit <<<"$row"
  d=$(fixture "over-$name"); lines $((limit + 1)) >"$d/.nogging/launch-prompts/$name.md"
  expect_flag "$d" ".nogging/launch-prompts/$name.md: $((limit + 1)) lines, the limit is $limit lines" "A launch prompt one line over its row fails: $name"
  d=$(fixture "at-$name"); lines "$limit" >"$d/.nogging/launch-prompts/$name.md"
  expect_clean "$d" "A launch prompt at its row limit passes: $name"
done
# The T3 orchestrator role: 60 lines pass, the 61st fails naming the file, its size and the limit (TASK-TCO-003).
d=$(fixture "over-t3-role"); lines 61 >"$d/templates/t3/roles/orchestrator.md"
expect_flag "$d" "templates/t3/roles/orchestrator.md: 61 lines, the limit is 60 lines" "A 61-line T3 orchestrator role fails the check"
d=$(fixture "at-t3-role"); lines 60 >"$d/templates/t3/roles/orchestrator.md"
expect_clean "$d" "A 60-line T3 orchestrator role passes"
d=$(fixture "no-t3-role"); rm "$d/templates/t3/roles/orchestrator.md"
expect_flag "$d" "templates/t3/roles/orchestrator.md: missing" "A missing T3 orchestrator role is named"
# The reviewer definition and the commands (TASK-LIS-005): the 45th and 60th line pass, the next one
# fails naming the file, its size and the limit; each orchestrate.md has its interim row.
for row in ".claude/agents/code-reviewer.md 45" ".claude/commands/plan.md 60" ".codex/prompts/plan.md 60" \
           ".pi/prompts/plan.md 60" ".claude/commands/sync-now.md 60" ".pi/prompts/discovery-review.md 60" \
           ".claude/commands/orchestrate.md 137" ".codex/prompts/orchestrate.md 120"; do
  read -r rel limit <<<"$row"
  d=$(fixture "over-${rel//\//-}"); lines $((limit + 1)) >"$d/$rel"
  grep -Fq -- "$rel: $((limit + 1)) lines, the limit is $limit lines" <<<"$(check_limits "$d")" || fail "A file one line over its limit fails: $rel"
  d=$(fixture "at-${rel//\//-}"); lines "$limit" >"$d/$rel"
  [[ -z $(check_limits "$d" | grep -F 'lines, the limit') ]] || fail "A file at its limit passes: $rel"
done
d=$(fixture orchestrate-interim); lines 138 >"$d/.claude/commands/orchestrate.md"
grep -Fq "until TASK-T3R-010" <<<"$(check_limits "$d")" || fail "An orchestrate.md interim row is named until TASK-T3R-010"
printf 'ok   - A 46-line code reviewer and a 61-line plan.md fail the check, naming the limit\n'
d=$(fixture reviewer); cp "$root/.claude/agents/code-reviewer.md" "$d/.claude/agents/code-reviewer.md"
[[ -z $(check_limits "$d") ]] || fail "The shipped code reviewer keeps its checklist"
for item in "${reviewer_items[@]}"; do
  grep -vF -- "$item" "$root/.claude/agents/code-reviewer.md" >"$d/.claude/agents/code-reviewer.md"
  grep -Fq -- "the test-value checklist lacks \"$item\"" <<<"$(check_limits "$d")" || fail "A reviewer without the item $item fails the check"
done
printf 'ok   - The code reviewer keeps every item of the test-value checklist\n'

d=$(fixture interim); lines 51 >"$d/.nogging/launch-prompts/autonomous.md"
grep -Fq "until TASK-T3R-010" <<<"$(check_root "$d")" || fail "An interim row is named until TASK-T3R-010"
d=$(fixture longblock); for _ in $(seq $((81 - $(wc -l <"$work/good/templates/agents-block.md")))); do printf 'line\n' >>"$d/templates/agents-block.md"; done
expect_flag "$d" "templates/agents-block.md: 81 lines, the limit is 80 lines" "An 81-line agents block fails the check"
d=$(fixture fatblock); head -c 7001 /dev/zero | tr '\0' 'a' >"$d/templates/agents-block.md"
expect_flag "$d" "bytes, the limit is 7000 bytes" "An agents block over 7000 bytes fails the check"
printf 'ok   - An oversize file fails the check\n'

# --- the wording check (TASK-LIS-001) -----------------------------------------------------
d=$(fixture oldbead); printf 'Run `./scripts/nogg test\n  bead` once per Bead, before closing it.\n' >"$d/.nogging/launch-prompts/autonomous.md"
expect_flag "$d" '.nogging/launch-prompts/autonomous.md: retired wording "test bead` once per Bead' "A retired test bead sentence fails the check"
d=$(fixture oldblocked); mkdir -p "$d/templates/skills/s"; printf 'A refused step means signal blocked at once.\n' >"$d/templates/skills/s/SKILL.md"
expect_flag "$d" 'templates/skills/s/SKILL.md: retired wording "A refused step means signal blocked' "A refused step means signal blocked fails the check"
d=$(fixture oldmerge); mkdir -p "$d/templates/skills/m"; printf 'It may push and fast-forward-merge to `develop`.\n' >"$d/templates/skills/m/SKILL.md"
expect_flag "$d" 'templates/skills/m/SKILL.md: retired wording "fast-forward-merge"' "A fast-forward-merge to develop fails the check"
d=$(fixture oldorch); printf 'No Codex or Pi orchestrator ships yet: you are Claude Code only.\n' >"$d/.nogging/launch-prompts/orchestrator.md"
expect_flag "$d" '.nogging/launch-prompts/orchestrator.md: retired wording "No Codex or Pi orchestrator ships' "A Claude-only orchestrator fails the check"
printf 'ok   - A retired wording fails the check\n'
d=$(fixture oldspecialist); mkdir -p "$d/templates/skills/d"
printf -- '---\nname: d\ndescription: A skill.\n---\nDelegate the server side to the\n`backend-engineer` and commit its work.\n' >"$d/templates/skills/d/SKILL.md"
expect_flag "$d" 'templates/skills/d/SKILL.md: retired wording "backend-engineer"' "A skill that delegates to a removed specialist fails the check"
printf -- '---\nname: d\ndescription: A skill.\n---\nAsk the `code-reviewer` for a review; follow the architecture guide.\n' >"$d/templates/skills/d/SKILL.md"
expect_clean "$d" "The code reviewer and the word architecture pass"
printf 'ok   - No instruction names a removed specialist\n'

expect_clean "$root" "The repository carries no retired wording"
[[ -z $(check_wording "$root") ]] || fail "The repository carries no retired wording"
printf 'ok   - The repository carries no retired wording\n'

[[ -z $(check_rules "$root") ]] || { check_rules "$root" >&2; fail "A one-Bead session stops and a whole-change session moves on"; }
printf 'ok   - A one-Bead session stops\nok   - A whole-change session moves on\n'
printf 'ok   - No instruction allows a self-merge\nok   - The precedence line is present\n'
d=$(fixture noprecedence); printf '# Agents\n\nrules\n' >"$d/AGENTS.md"
expect_flag "$d" 'AGENTS.md: missing the precedence line' "A missing precedence line is named"
expect_flag "$d" 'AGENTS.md: missing the one-Bead rule' "A missing one-Bead rule is named"
expect_flag "$d" 'AGENTS.md: missing the no-self-merge rule' "A missing no-self-merge rule is named"

d=$(fixture conservative)
cp "$d/AGENTS.md" "$work/agents.base"
{ cat "$work/agents.base"; printf '\nDo not run git commits, git pushes, or Dolt remote sync unless explicitly asked.\n'; } >"$d/AGENTS.md"
expect_flag "$d" 'AGENTS.md: retired wording "Do not run git commits, git pushes' "A conservative Git default outside a managed block fails the check"
{ cat "$work/agents.base"; printf '\nUse `bd remember`, do NOT use MEMORY.md files.\n'; } >"$d/AGENTS.md"
expect_flag "$d" 'AGENTS.md: retired wording "do NOT use MEMORY.md' "A MEMORY.md ban fails the check"
{ cat "$work/agents.base"; printf '\n<!-- BEGIN BEADS INTEGRATION v:1 -->\nDo not run git commits, git pushes, or Dolt remote sync unless explicitly asked.\n<!-- END BEADS INTEGRATION -->\n'; } >"$d/AGENTS.md"
expect_clean "$d" "A conservative line inside a bd-managed block is Beads' own text"
printf 'ok   - No conservative Git default contradicts the hard rules\n'

d=$(fixture cites); mkdir -p "$d/docs"
printf 'See `AGENTS.md` § "Resuming a\nrun" and `AGENTS.md` *Tool notes*; see *Planning only*\nin `AGENTS.md`.\n' >"$d/docs/x.md"
expect_flag "$d" 'docs/x.md: cites AGENTS.md section "Resuming a run", which AGENTS.md does not have' "A cited AGENTS.md section that is gone fails the check"
expect_flag "$d" 'docs/x.md: cites AGENTS.md section "Planning only", which AGENTS.md does not have' "A section cited as *<name>* in AGENTS.md is checked too"
[[ -z $(check_citations "$d" | grep 'Tool notes') ]] || fail "A cited AGENTS.md section that exists passes"
[[ -z $(check_citations "$root") ]] || { check_citations "$root" >&2; fail "Every cited AGENTS.md section exists"; }
printf 'ok   - Every cited AGENTS.md section exists\n'

# --- the skill rows (TASK-LIS-004) ----------------------------------------------------------
for skill_root in templates/skills templates/antigravity/skills .agents/skills; do
  d=$(fixture "skill-${skill_root//\//-}"); mkdir -p "$d/$skill_root/s"
  { printf -- '---\nname: s\ndescription: A skill.\n---\n'; for _ in $(seq 56); do printf 'line\n'; done; } >"$d/$skill_root/s/SKILL.md"
  expect_clean "$d" "A 60-line skill under $skill_root passes"
  printf 'line\n' >>"$d/$skill_root/s/SKILL.md"
  expect_flag "$d" "$skill_root/s/SKILL.md: 61 lines, the limit is 60 lines" "An oversize skill under $skill_root fails the check"
done
printf 'ok   - An oversize skill fails the check\n'
# The Lead's debugging skill (TASK-LIS-009): a 61-line fixture is named with its limit, 60 lines pass.
d=$(fixture debugskill); mkdir -p "$d/templates/skills/nogging-debugging"
{ printf -- '---\nname: nogging-debugging\ndescription: Debug.\n---\n'; lines 56; } >"$d/templates/skills/nogging-debugging/SKILL.md"
expect_clean "$d" "A 60-line nogging-debugging passes"
printf 'line\n' >>"$d/templates/skills/nogging-debugging/SKILL.md"
expect_flag "$d" "templates/skills/nogging-debugging/SKILL.md: 61 lines, the limit is 60 lines" "A 61-line nogging-debugging fails the check"
printf 'ok   - A 61-line nogging-debugging fails the check\n'
# The three Lead skills have budget rows, and the templates/skills group stays within 3,900 words.
for s in nogging-ui nogging-design-review nogging-debugging; do
  d=$(fixture "row-$s"); rm "$d/templates/skills/$s/SKILL.md"
  expect_flag "$d" "templates/skills/$s/SKILL.md: missing" "A missing $s skill is named by its budget row"
done
d=$(fixture wordy); mkdir -p "$d/templates/skills/w"
{ printf -- '---\nname: w\ndescription: Words.\n---\n'; awk 'BEGIN { for (i = 0; i < 391; i++) print "word word word word word word word word word word" }'; } >"$d/templates/skills/w/SKILL.md"
expect_flag "$d" " words, the limit is 3900 words" "A templates/skills group over 3,900 words fails the check"
[[ -z $(check_skill_words "$root") ]] || { check_skill_words "$root" >&2; fail "The repository's skills stay within 3,900 words"; }
printf 'ok   - The templates/skills group stays within 3,900 words\n'
d=$(fixture skillfront); mkdir -p "$d/templates/skills/s" "$d/.agents/skills/t" "$d/templates/antigravity/skills/u"
printf -- '---\nname: other\ndescription: A skill.\n---\n' >"$d/templates/skills/s/SKILL.md"
printf -- '---\nname: t\n---\nbody\n' >"$d/.agents/skills/t/SKILL.md"
printf -- '# no front matter\nname: u\ndescription: x\n' >"$d/templates/antigravity/skills/u/SKILL.md"
expect_flag "$d" "templates/skills/s/SKILL.md: no front matter with name: s and a description" "A skill named after another directory fails"
expect_flag "$d" ".agents/skills/t/SKILL.md: no front matter with name: t and a description" "A skill without a description fails"
expect_flag "$d" "templates/antigravity/skills/u/SKILL.md: no front matter with name: u and a description" "A skill without front matter fails"
[[ -z $(check_skills "$root") ]] || { check_skills "$root" >&2; fail "Every remaining SKILL.md is within 60 lines and keeps its name and description"; }
printf 'ok   - Every remaining SKILL.md keeps its name and description front matter\n'

expect_clean "$root" "The repository is within budget"
printf 'ok   - The repository is within budget\n'
