#!/usr/bin/env bash
# The Lead's three short skills (lean-instruction-set TASK-LIS-009, design Decision 16):
# nogging-ui, nogging-design-review and nogging-debugging. Their phrases are the contract
# (docs/testing-policy.md allows asserting an instruction file's wording where the wording is the
# deliverable). Offline: reads the repository, installs nothing.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

fail=0
ok() { printf 'ok   - %s\n' "$1"; }
bad() { printf 'FAIL - %s\n' "$1" >&2; fail=1; }

skills=(nogging-ui nogging-design-review nogging-debugging)
flat() { tr '\n' ' ' <"$1" | sed 's/  */ /g'; }
# has <file> <phrase> <what>: the whitespace-joined file holds the phrase
has() { grep -qF -- "$2" <<<"$(flat "$1")" && return 0; bad "$1 lacks $3 (\"$2\")"; return 1; }

# Each skill exists, has its name and a description, and stays within 60 lines.
for s in "${skills[@]}"; do
  f=$root/templates/skills/$s/SKILL.md
  if [[ ! -f $f ]]; then bad "templates/skills/$s/SKILL.md is missing"; continue; fi
  n=$(wc -l <"$f")
  head -n 1 "$f" | grep -qx -- '---' && grep -qx -- "name: $s" "$f" && grep -q '^description: [^[:space:]]' "$f" \
    && ((n <= 60)) && ok "$s keeps its front matter within $n of 60 lines" \
    || bad "$s has no name and description front matter, or $n lines is over 60"
  # Every skill is for a Lead on one claimed Bead: the stages, the breadcrumb, the evidence note.
  for phrase in 'nogg test changed' 'nogg test commit' 'nogg bead progress' 'evidence note' 'Done when'; do
    has "$f" "$phrase" "the Lead stage '$phrase'" || true
  done
done

# The design review says so when it has no browser, and never describes a screen it did not see.
f=$root/templates/skills/nogging-design-review/SKILL.md
if [[ -f $f ]]; then
  s=1
  for phrase in 'no browser or screenshot tool' 'say so first' 'review from the code' \
                'visual checks not made' 'Never describe a screen you did not see' 'outside the commit'; do
    has "$f" "$phrase" "the design review rule" || s=0
  done
  ((s)) && ok "A design review without a browser says so"
  grep -Eqi '(npm|npx|pip|apt|brew|playwright install|puppeteer) +install' "$f" \
    && bad "the design review installs a tool" || ok "the design review installs nothing"
fi

# Debugging reproduces first and stops after three failed fixes.
f=$root/templates/skills/nogging-debugging/SKILL.md
if [[ -f $f ]]; then
  s=1
  for phrase in 'Reproduce the failure before' 'whole error' 'one hypothesis' 'smallest change' 'the cause, not the symptom' \
                'reproducing test' 'three failed fixes' 'progress:' 'nogg bead discovery'; do
    has "$f" "$phrase" "the debugging rule" || s=0
  done
  ((s)) && ok "Debugging stops after three failed fixes"
fi

# The UI skill builds on the project and sends the Lead to the design review.
f=$root/templates/skills/nogging-ui/SKILL.md
if [[ -f $f ]]; then
  s=1
  for phrase in 'components' 'tokens' 'empty' 'loading' 'error' 'long-content' 'narrow' 'wide' 'keyboard' \
                'labels' 'no dependency the task does not name' 'nogging-design-review'; do
    has "$f" "$phrase" "the UI rule" || s=0
  done
  # The definition of done holds a design review report.
  awk '/^## Done/ { on = 1; next } on' "$f" | grep -qF -- 'nogging-design-review' \
    || { bad "the UI skill's Done section does not name nogging-design-review"; s=0; }
  ((s)) && ok "The UI skill sends the Lead to the design review"
fi

# The skills are named where a Lead looks.
for f in AGENTS.md templates/agents-block.md templates/skills/nogging-lead-workflow/SKILL.md; do
  s=1
  for name in "${skills[@]}"; do has "$root/$f" "\`$name\`" "the skill $name" || s=0; done
  ((s)) && ok "$f names the three skills"
done

((fail == 0)) || { echo "lead skills checks failed" >&2; exit 1; }
echo "all lead skills checks passed"
