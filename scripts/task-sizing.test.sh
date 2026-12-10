#!/usr/bin/env bash
# `nogg task-sizing` prints the default ranges when `task_sizing` is absent, and
# `validate` reports task-sizing findings as a NOTE, never a FAIL and never a
# changed exit code.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# validate runs doctor, which walks CODEX_HOME: never the operator's real one.
mkdir -p "$work/codex-home"
export CODEX_HOME="$work/codex-home"

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}
has() { grep -qF -- "$2" <<<"$1"; }
lacks() { ! grep -qF -- "$2" <<<"$1"; }

mkdir -p "$work/bin"
printf '#!/usr/bin/env bash\n[[ ${1:-} == list ]] && { echo "[]"; exit 0; }\nexit 1\n' > "$work/bin/bd"
chmod +x "$work/bin/bd"
export PATH="$work/bin:$PATH"

repo="$work/repo"
mkdir -p "$repo/.nogging" "$repo/openspec/changes"
git -C "$repo" init -q
write_config() { # <task_sizing JSON or empty>
  local extra=""
  [[ -n "$1" ]] && extra=", \"task_sizing\": $1"
  printf '{"name": "fixture", "beads_command": "bd", "planning_lock_ttl_seconds": 7200, "sync_lock_ttl_seconds": 120%s}\n' \
    "$extra" > "$repo/.nogging/config.json"
}
change() { # <name> <tasks.md body>
  mkdir -p "$repo/openspec/changes/$1"
  printf '# Tasks\n\n%s\n' "$2" > "$repo/openspec/changes/$1/tasks.md"
}
sizing() { NOGGING_ROOT="$repo" "$nogg" task-sizing 2>&1; }
validate() { local rc=0; NOGGING_ROOT="$repo" "$nogg" validate >"$work/validate.out" 2>&1 || rc=$?; echo "$rc"; }

# --- task-sizing: defaults, configured values, malformed values ---------------
write_config ""
out=$(sizing)
check "absent key prints the default Bead range" has "$out" "bead_prod_lines: 400-1000 (default)"
check "absent key prints the default commit range" has "$out" "commit_lines: 100-600 (default)"
check "absent key prints the default test budget" has "$out" "bead_test_lines: 1-1500 (default)"

# --- validate: NOTEs only, the exit code never changes -------------------------
write_config ""
baseline_rc=$(validate)

change small '- [ ] TASK-SM-001 Contracts only [~80 loc]
- [ ] TASK-SM-002 Logic, wrapped over
      two lines [~ 120 loc]
- [ ] TASK-SM-003 Full slice [~500 loc]'
change bare '- [ ] TASK-BR-001 No estimate
- [ ] TASK-BR-002 No estimate either
- [ ] TASK-BR-003 One estimate [~450 loc]'
rc=$(validate)
out=$(cat "$work/validate.out")
check "undersized tasks without a reason get one NOTE naming them" \
  has "$out" "NOTE  task sizing: small: TASK-SM-001 (~80 loc), TASK-SM-002 (~120 loc) below the configured 400-line Bead minimum"
check "a change whose open tasks mostly lack estimates gets a NOTE" \
  has "$out" "NOTE  task sizing: bare: 2 of 3 open tasks carry no [~N loc] estimate"
check "task sizing findings are never a FAIL" bash -c '! grep -q "^FAIL.*task sizing" "$0"' "$work/validate.out"
check "task sizing findings never change the validate exit code" test "$rc" = "$baseline_rc"

if [[ $fail -ne 0 ]]; then
  echo "task sizing checks failed" >&2
  exit 1
fi
echo "all task sizing checks passed"
