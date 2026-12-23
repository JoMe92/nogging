#!/usr/bin/env bash
# One instruction block and the Nogging skills in every ceremony mode (lean-instruction-set
# TASK-LIS-002, design Decision 3): `ceremony.mode` no longer chooses instruction text, `update`
# replaces an earlier lean or full block, and `doctor` has no block-mismatch warning. No mode
# writes a CLAUDE.md (TASK-LIS-006).
# Offline: no network, no bd/Dolt (stubbed for doctor), no tmux server, no systemd.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
cli="$root/bin/cli.js"

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}

# --- small: the sources ------------------------------------------------------
if python3 - "$root" <<'PY2'
import re, sys
from pathlib import Path

root = Path(sys.argv[1])
skills = {path.parent.name: path.read_text() for path in sorted((root / "templates/skills").glob("*/SKILL.md"))}
bad = []
if (root / "templates/agents-block-lean.md").exists():
    bad.append("templates/agents-block-lean.md still ships; there is one block")
if "nogging:instructions lean" in (root / "templates/agents-block.md").read_text():
    bad.append("the agents block carries the retired lean marker line")
for name, raw in skills.items():
    front_matter = re.match(r"^---\n(.*?)\n---\n", raw, re.S)
    fields = front_matter.group(1).splitlines() if front_matter else []
    if not fields or fields[0] != f"name: {name}" or not any(
        re.match(r"^description: \S", field) for field in fields[1:]
    ):
        bad.append(f"{name}/SKILL.md lacks the name and description front matter")
if not skills:
    bad.append("templates/skills holds no skill")
for line in bad:
    print("FAIL -", line)
sys.exit(1 if bad else 0)
PY2
then
  echo "ok   - one block without the lean marker, and every skill has its front matter"
else
  fail=1
fi

# --- medium: temporary target repositories -----------------------------------
if ! command -v node >/dev/null 2>&1; then
  echo "ok   - install checks skipped (node not installed)"
  [ "$fail" -eq 0 ] || exit 1
  echo "all ceremony install checks passed"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stubs="$work/stubs"; mkdir -p "$stubs" "$work/tmux"
printf '#!/usr/bin/env bash\nif [[ "$*" == *--json* ]]; then echo "[]"; fi\nexit 0\n' >"$stubs/bd"
printf '#!/usr/bin/env bash\nexit 0\n' >"$stubs/dolt"
chmod +x "$stubs/bd" "$stubs/dolt"

flags=(--no-beads --no-hooks --no-systemd)
new_repo() { # <dir>
  mkdir -p "$1"
  git -C "$1" init -q
  git -C "$1" -c user.name=Test -c user.email=test@test.local commit --allow-empty -qm init
}
run() { # <repo> <args...>; stdout+stderr to $out, status to $status
  local repo="$1"; shift
  status=0
  out=$(cd "$repo" && NOGG_PREFLIGHT_TIMEOUT_MS=500 node "$cli" "$@" 2>&1) || status=$?
}
doctor() { # <repo>; output to $out
  out=$(cd "$1" && env -u TMUX PATH="$stubs:$PATH" NOGGING_ROOT="$1" TMUX_TMPDIR="$work/tmux" \
    scripts/nogg doctor 2>&1) || true
}
set_mode() { # <repo> <mode>
  python3 - "$1/.nogging/config.json" "$2" <<'PY'
import json, sys
path, mode = sys.argv[1:]
data = json.load(open(path))
data["ceremony"] = {"mode": mode}
open(path, "w").write(json.dumps(data, indent=2) + "\n")
PY
}
tree() { # <repo>: per-file hashes of the install, without what doctor and Python write
  (cd "$1" && find . -type f -not -path './.git/*' -not -path './.nogging/locks/*' \
    -not -path './.nogging/state/*' -not -path '*/__pycache__/*' | LC_ALL=C sort | xargs sha256sum)
}
block_is() { # <repo> <file> <template>: the managed block equals the template, byte for byte
  python3 - "$1/$2" "$root/$3" <<'PY'
import sys
installed, template = (open(path).read() for path in sys.argv[1:])
begin, end = "<!-- nogging:begin -->\n", "<!-- nogging:end -->\n"
block = installed[installed.index(begin) + len(begin):installed.index(end)]
sys.exit(0 if block == template.rstrip() + "\n" else 1)
PY
}
skills_installed() { # <repo>: every source skill, byte-equal, under both roots
  local name
  for name in "$root"/templates/skills/*/; do
    name=$(basename "$name")
    cmp -s "$root/templates/skills/$name/SKILL.md" "$1/.claude/skills/$name/SKILL.md" || return 1
    cmp -s "$root/templates/skills/$name/SKILL.md" "$1/.agents/skills/$name/SKILL.md" || return 1
  done
}
named_skills_exist() { # <repo>: every skill path the installed block names is a file
  local rel
  for rel in $(grep -o '\.\(claude\|agents\)/skills/[a-z][a-z-]*/SKILL\.md' "$1/AGENTS.md" | sort -u); do
    [ -f "$1/$rel" ] || return 1
  done
  grep -q 'skills/nogging-' "$1/AGENTS.md"
}
block_lines() { sed -n '/<!-- nogging:begin -->/,/<!-- nogging:end -->/p' "$1/AGENTS.md" | wc -l; }
one_block() { block_is "$1" AGENTS.md templates/agents-block.md && skills_installed "$1"; }
mismatch='Nogging block, but ceremony.mode is'

# "Both modes install the same block and the skills": no ceremony block, then `adaptive`.
plain="$work/plain/repo"; new_repo "$plain"
run "$plain" init "${flags[@]}"
check "default init: exits 0" test "$status" -eq 0
check "default init: the agents block equals the one template" block_is "$plain" AGENTS.md templates/agents-block.md
check "default init: the skills are installed under both roots" skills_installed "$plain"
check "default init: no CLAUDE.md" test ! -e "$plain/CLAUDE.md"
before=$(tree "$plain")
run "$plain" update "${flags[@]}"
check "default update, no change: writes nothing" test "$before" = "$(tree "$plain")"

repo="$work/adaptive/repo"; new_repo "$repo"
printf '# My project\n\nOwn instructions.\n' >"$repo/AGENTS.md"
run "$repo" init "${flags[@]}"
set_mode "$repo" adaptive
run "$repo" init "${flags[@]}"
check "adaptive init: exits 0" test "$status" -eq 0
check "adaptive init: the same block and the skills" one_block "$repo"
check "adaptive init: the block is the default install's, byte for byte" \
  cmp -s <(sed -n '/<!-- nogging:begin -->/,/<!-- nogging:end -->/p' "$plain/AGENTS.md") \
         <(sed -n '/<!-- nogging:begin -->/,/<!-- nogging:end -->/p' "$repo/AGENTS.md")
check "adaptive init: no CLAUDE.md" test ! -e "$repo/CLAUDE.md"
check "adaptive init: the repository's own instructions are kept" grep -Fxq 'Own instructions.' "$repo/AGENTS.md"

# "No mismatch warning remains": doctor in an adaptive install, and in always-fast.
doctor "$repo"
check "adaptive install: doctor prints no block warning" bash -c '! grep -Fq "$1" <<<"$2"' _ "$mismatch" "$out"
set_mode "$repo" always-fast
run "$repo" update "${flags[@]}"
check "always-fast: the same block and the skills stay" one_block "$repo"
doctor "$repo"
check "always-fast install: doctor prints no block warning" bash -c '! grep -Fq "$1" <<<"$2"' _ "$mismatch" "$out"

# "An old lean block is replaced": an install carrying the lean block and its marker line.
lean="$work/lean/repo"; new_repo "$lean"
run "$lean" init "${flags[@]}"
python3 - "$lean/AGENTS.md" <<'PY3'
import sys
path = sys.argv[1]
text = open(path).read()
begin, end = "<!-- nogging:begin -->\n", "<!-- nogging:end -->\n"
lean = begin + "<!-- nogging:instructions lean -->\n## Nogging agent instructions\n\nThe lean block.\n" + end
open(path, "w").write("# Mine\n\nTop text.\n\n" + text[:text.index(begin)] + lean + "\nBottom text.\n")
PY3
run "$lean" update "${flags[@]}"
check "lean block: update exits 0" test "$status" -eq 0
check "lean block: the block equals the one template" block_is "$lean" AGENTS.md templates/agents-block.md
check "lean block: the marker line is gone" bash -c '! grep -Fq "nogging:instructions lean" "$1"' _ "$lean/AGENTS.md"
check "lean block: the text outside the markers is unchanged" \
  bash -c 'grep -Fxq "Top text." "$1" && grep -Fxq "Bottom text." "$1"' _ "$lean/AGENTS.md"

# An edited skill is kept on update, with the new release beside it.
printf '\nOwn note.\n' >>"$plain/.claude/skills/nogging-recovery/SKILL.md"
run "$plain" update "${flags[@]}"
check "an edited skill is kept" grep -Fxq 'Own note.' "$plain/.claude/skills/nogging-recovery/SKILL.md"
check "an edited skill gets the release beside it" test -f "$plain/.claude/skills/nogging-recovery/SKILL.md.nogging-new"

# `remove` takes the skills with it.
run "$repo" remove
check "remove: exits 0" test "$status" -eq 0
check "remove: the skills are gone" test ! -e "$repo/.agents/skills/nogging-lead-workflow/SKILL.md" -a \
  ! -e "$repo/.claude/skills/nogging-lead-workflow/SKILL.md"

if [ "$fail" -ne 0 ]; then
  echo "ceremony install checks failed" >&2
  exit 1
fi
echo "all ceremony install checks passed"
