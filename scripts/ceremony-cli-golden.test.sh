#!/usr/bin/env bash
# Golden snapshots of the ceremony command family (`task-sizing`, `ceremony`,
# `fast-lane-check`, `triage`, `quick`, `lite`; TASK-AIR-006): the `--help`
# stdout, stderr and exit code of every subcommand path and the error paths of
# `triage`, `quick`, `fast-lane-check` and `lite`, through the launcher with a
# cold and with a warm help cache. The goldens were recorded before the family
# moved to scripts/lib/ceremony_cli.py; the move must match them unedited.
# UPDATE_GOLDEN=1 rewrites them. Offline: a throwaway repository, no `bd` call.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
golden="$here/fixtures/ceremony-cli-golden"
work=$(mktemp -d); trap 'rm -r "$work"' EXIT
export XDG_CACHE_HOME="$work/cache" COLUMNS=100
export NOGG_SESSION_AUTHORITY=restricted
unset PYTHONDONTWRITEBYTECODE
# Cold and warm through this suite's own private bytecode directory (nogg_launch.run_dir),
# never the Git directory of the checkout under test.
export NOGGING_BYTECODE_DIR="$XDG_CACHE_HOME/nogging/bytecode/restricted"
(umask 077 && mkdir -p "$NOGGING_BYTECODE_DIR")

fail=0
check() { local desc="$1"; shift; if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi; }

empty="$work/empty"; mkdir -p "$empty"
repo_for() { # <name> <ceremony JSON>
  local repo="$work/$1"
  mkdir -p "$repo/.nogging" "$repo/openspec/changes"
  git -C "$repo" init -q
  printf '{"name": "fixture", "beads_command": "bd", "planning_lock_ttl_seconds": 7200, "sync_lock_ttl_seconds": 120, "ceremony": %s}\n' \
    "$2" > "$repo/.nogging/config.json"
}
repo_for full '{"mode": "always-full"}'
repo_for adaptive '{"mode": "adaptive"}'

# <case name>|<root>|<args split on spaces; @ stands for one space inside an argument>
cases=(
  "help|empty|--help"
  "help-task-sizing|empty|task-sizing --help"
  "help-ceremony|empty|ceremony -h"
  "help-fast-lane-check|empty|fast-lane-check --help"
  "help-triage|empty|triage --help"
  "help-quick|empty|quick --help"
  "help-lite|empty|lite --help"
  "task-sizing|full|task-sizing"
  "task-sizing-extra|full|task-sizing extra"
  "ceremony|adaptive|ceremony"
  "fast-lane-check-missing|full|fast-lane-check"
  "fast-lane-check-full|full|fast-lane-check SPEC-x"
  "triage-missing|full|triage"
  "triage-blank|full|triage @"
  "triage-bad-kind|full|triage fix --kind nope"
  "triage-bad-files|full|triage fix --files many"
  "triage-bad-bead|full|triage fix --bead=-x"
  "triage-zero-files|full|triage fix --files=0"
  "triage-text|adaptive|triage fix@a@typo --kind bug --files 1"
  "triage-json|adaptive|triage fix@a@typo --kind bug --files 1 --json"
  "quick-missing|adaptive|quick"
  "quick-blank|adaptive|quick @"
  "quick-empty-criterion|adaptive|quick fix@typo --accept @"
  "quick-few-criteria|adaptive|quick fix@typo --kind bug --files 1 --accept one"
  "quick-zero-files|adaptive|quick fix@typo --files=0 --accept a --accept b --accept c"
  "quick-full|full|quick fix@typo --kind bug --files 1 --accept a --accept b --accept c"
  "lite-missing|adaptive|lite"
  "lite-full|full|lite some-change"
  "lite-no-lock|adaptive|lite some-change"
)

run_case() { # <case> <out-prefix>
  local name root spec args=() word
  IFS='|' read -r name root spec <<<"$1"
  for word in $spec; do args+=("${word//@/ }"); done
  (cd "$empty" && NOGGING_ROOT="$work/$root" "$nogg" "${args[@]}") >"$2.out" 2>"$2.err"
  echo "$?" >"$2.rc"
}

if [[ ${UPDATE_GOLDEN:-} == 1 ]]; then
  mkdir -p "$golden"
  for c in "${cases[@]}"; do run_case "$c" "$golden/${c%%|*}"; done
  echo "goldens rewritten in $golden"; exit 0
fi

for round in cold warm; do
  for c in "${cases[@]}"; do
    name=${c%%|*}
    run_case "$c" "$work/got"
    for part in out err rc; do
      check "$round: $name $part matches the golden" cmp -s "$work/got.$part" "$golden/$name.$part"
    done
  done
done
check "the warm round was served from the help cache" \
  bash -c 'compgen -G "$0/nogging/bytecode/restricted/nogg-help-*" >/dev/null' "$XDG_CACHE_HOME"

[ "$fail" = 0 ] && echo "all ceremony CLI golden checks passed"
exit "$fail"
