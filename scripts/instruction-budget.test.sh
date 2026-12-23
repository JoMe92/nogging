#!/usr/bin/env bash
# Instruction files stay within their size budget and Claude Code keeps loading AGENTS.md
# (harness-refresh TASK-HRF-004). The check is a function of a root directory, so the
# oversize and missing-import cases run on small fixtures.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

claude_max_lines=200
agents_max_lines=220
agents_max_bytes=13000
orchestrator_max_bytes=9000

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
)

# wording_files <dir>: the instruction files and shipped docs the check reads (those that exist).
wording_files() {
  local dir=$1 f
  for f in AGENTS.md CLAUDE.md templates/agents-block.md templates/agents-block-lean.md \
           templates/claude-block.md templates/claude-block-lean.md \
           docs/operating-model.md docs/first-change.md docs/running-work-in-sessions.md \
           docs/using-with-claude-code.md docs/using-with-codex.md docs/guide-diagrams.md docs/test-control.md; do
    [[ -f $dir/$f ]] && printf '%s\n' "$f"
  done
  for f in "$dir"/.nogging/launch-prompts/*.md "$dir"/templates/skills/*/SKILL.md \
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
  for f in AGENTS.md templates/agents-block.md templates/agents-block-lean.md; do
    pinned "$d" "$f" "Where Beads' own guidance" "the precedence line"
    pinned "$d" "$f" "launched for one Bead" "the one-Bead rule"
    pinned "$d" "$f" "without a fixed Bead" "the whole-change rule"
    pinned "$d" "$f" "never merges its own pull request" "the no-self-merge rule"
  done
  pinned "$d" templates/claude-block.md "Where Beads' own guidance" "the precedence line"
  f=templates/skills/nogging-lead-workflow/SKILL.md
  pinned "$d" "$f" "launched for one Bead" "the one-Bead rule"
  pinned "$d" "$f" "without a fixed Bead" "the whole-change rule"
}

# check_root <dir>: print one line per violation, naming the file and its size.
check_root() {
  local dir=$1 f n b
  f=$dir/CLAUDE.md
  if [[ -f $f ]]; then
    n=$(wc -l <"$f")
    ((n < claude_max_lines)) || echo "CLAUDE.md: $n lines, budget is under $claude_max_lines"
    # The import must stand outside the managed Beads block.
    sed '/<!-- BEGIN BEADS INTEGRATION/,/<!-- END BEADS INTEGRATION -->/d' "$f" | grep -qx '@AGENTS.md' \
      || echo "CLAUDE.md: missing the @AGENTS.md import line outside the managed Beads block"
    # A section whose whole body is a template placeholder (an italic "_Add ..._" line).
    awk '
      function flush() { if (head != "" && body == 0 && ph > 0) print "CLAUDE.md: section \"" head "\" holds only a placeholder"; }
      /^#/ { flush(); head = $0; body = 0; ph = 0; next }
      /^[[:space:]]*$/ { next }
      /^_Add .*_[[:space:]]*$/ { ph++; next }
      { body++ }
      END { flush() }' "$f"
  else
    echo "CLAUDE.md: missing"
  fi
  f=$dir/AGENTS.md
  if [[ -f $f ]]; then
    n=$(wc -l <"$f"); b=$(wc -c <"$f")
    ((n < agents_max_lines)) || echo "AGENTS.md: $n lines, budget is under $agents_max_lines"
    ((b <= agents_max_bytes)) || echo "AGENTS.md: $b bytes, budget is $agents_max_bytes"
  else
    echo "AGENTS.md: missing"
  fi
  f=$dir/.nogging/launch-prompts/orchestrator.md
  if [[ -f $f ]]; then
    b=$(wc -c <"$f")
    ((b < orchestrator_max_bytes)) \
      || echo ".nogging/launch-prompts/orchestrator.md: $b bytes, budget is under $orchestrator_max_bytes"
  else
    echo ".nogging/launch-prompts/orchestrator.md: missing"
  fi
  check_wording "$dir"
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
fixture() {
  local d=$work/$1; mkdir -p "$d/.nogging/launch-prompts" "$d/.claude/rules"
  printf '# T\n\n<!-- BEGIN BEADS INTEGRATION v:1 -->\nBeads.\n<!-- END BEADS INTEGRATION -->\n\n@AGENTS.md\n\n## Build\n\nrun it\n' >"$d/CLAUDE.md"
  printf '# Agents\n\nrules\n\nWhere Beads'\'' own guidance (`bd prime`) differs, these rules apply. A session launched for one Bead stops; one without a fixed Bead moves on. A Lead never merges its own pull request.\n' >"$d/AGENTS.md"
  printf 'prompt\n' >"$d/.nogging/launch-prompts/orchestrator.md"
  printf -- '---\npaths:\n  - "x/**"\n---\n\nbody\n' >"$d/.claude/rules/x.md"
  printf '%s' "$d"
}

good=$(fixture good)
expect_clean "$good" "a small, well-formed fixture passes"
printf 'ok   - a well-formed fixture passes\n'

d=$(fixture noimport); printf '# T\n\n<!-- BEGIN BEADS INTEGRATION v:1 -->\n@AGENTS.md\n<!-- END BEADS INTEGRATION -->\n' >"$d/CLAUDE.md"
expect_flag "$d" "CLAUDE.md: missing the @AGENTS.md import" "The import is present: an import inside the managed block does not count"
printf 'ok   - The import is present\n'

d=$(fixture placeholder); printf '\n## Build & Test\n\n_Add your build and test commands here_\n' >>"$d/CLAUDE.md"
expect_flag "$d" 'section "## Build & Test" holds only a placeholder' "No placeholder remains"
printf 'ok   - No placeholder remains\n'

d=$(fixture unscoped); printf '# No frontmatter\n' >"$d/.claude/rules/y.md"
expect_flag "$d" ".claude/rules/y.md: no frontmatter with a paths: list" "A path rule is scoped"
printf -- '---\ndescription: x\n---\n' >"$d/.claude/rules/y.md"
expect_flag "$d" ".claude/rules/y.md: no frontmatter with a paths: list" "A path rule without paths is refused"
printf 'ok   - A path rule is scoped\n'

d=$(fixture oversize); head -c 13100 /dev/zero | tr '\0' 'a' >>"$d/AGENTS.md"
expect_flag "$d" "AGENTS.md: 13" "An oversize file fails the check, naming AGENTS.md and its size"
grep -q 'bytes, budget is 13000' <<<"$(check_root "$d")" || fail "the oversize message names the budget"
d=$(fixture longprompt); head -c 9000 /dev/zero | tr '\0' 'a' >"$d/.nogging/launch-prompts/orchestrator.md"
expect_flag "$d" ".nogging/launch-prompts/orchestrator.md: 9000 bytes" "The orchestrator prompt budget is enforced"
d=$(fixture manylines); for _ in $(seq 200); do echo x; done >>"$d/CLAUDE.md"
expect_flag "$d" "CLAUDE.md: " "The CLAUDE.md line budget is enforced"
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
printf '# T\n\nDo not run git commits, git pushes, or Dolt remote sync unless explicitly asked.\n\n@AGENTS.md\n' >"$d/CLAUDE.md"
expect_flag "$d" 'CLAUDE.md: retired wording "Do not run git commits, git pushes' "A conservative Git default outside a managed block fails the check"
printf '# T\n\nUse `bd remember`, do NOT use MEMORY.md files.\n\n@AGENTS.md\n' >"$d/CLAUDE.md"
expect_flag "$d" 'CLAUDE.md: retired wording "do NOT use MEMORY.md' "A MEMORY.md ban fails the check"
printf '# T\n\n<!-- BEGIN BEADS INTEGRATION v:1 -->\nDo not run git commits, git pushes, or Dolt remote sync unless explicitly asked.\n<!-- END BEADS INTEGRATION -->\n\n@AGENTS.md\n' >"$d/CLAUDE.md"
expect_clean "$d" "A conservative line inside a bd-managed block is Beads' own text"
printf 'ok   - No conservative Git default contradicts the hard rules\n'

expect_clean "$root" "The repository is within budget"
printf 'ok   - The repository is within budget\n'
