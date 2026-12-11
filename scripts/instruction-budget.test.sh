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
  printf '# Agents\n\nrules\n' >"$d/AGENTS.md"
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

expect_clean "$root" "The repository is within budget"
printf 'ok   - The repository is within budget\n'
