#!/usr/bin/env bash
# Golden snapshots of the `test` and `run-quiet` commands (TASK-AIT-003): the
# `--help` stdout, stderr and exit code of the top level, `test` and
# `run-quiet`, and every option refusal of `test` and `run-quiet` (no `--`, an
# empty command, a denied command, a bad --tail), through the launcher with a
# cold and with a warm help cache, from an empty directory. The goldens were
# recorded before the family moved to scripts/lib/testing_cli.py; the move must
# match them unedited. A `nogg test changed` run in a temporary repository must
# also record the same fields. UPDATE_GOLDEN=1 rewrites them. Offline: a
# throwaway repository, no `bd` call.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
golden="$here/fixtures/testing-cli-golden"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
export XDG_CACHE_HOME="$work/cache" COLUMNS=100 TMPDIR="$work/tmp" NOGG_TEST_SLOT_ROOT="$work/slots"
export NOGG_SESSION_AUTHORITY=restricted
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
mkdir -p "$TMPDIR"
unset PYTHONDONTWRITEBYTECODE
# Cold and warm through this suite's own private bytecode directory (nogg_launch.run_dir),
# never the Git directory of the checkout under test.
export NOGGING_BYTECODE_DIR="$XDG_CACHE_HOME/nogging/bytecode/restricted"
(umask 077 && mkdir -p "$NOGGING_BYTECODE_DIR")

fail=0
check() { local desc="$1"; shift; if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi; }

empty="$work/empty"; mkdir -p "$empty"
repo="$work/repo"
mkdir -p "$repo/.nogging"
git -C "$repo" init -q -b develop
printf '{"name": "fixture", "beads_command": "false", "testing": {"stages": {"changed": "true"}, "budgets": {"changed": 600}}}\n' \
  >"$repo/.nogging/config.json"
git -C "$repo" add -A && git -C "$repo" commit -qm init

# <case name>|<root>|<args split on spaces; @ stands for one space inside an argument>
cases=(
  "help|empty|--help"
  "help-test|empty|test --help"
  "help-run-quiet|empty|run-quiet -h"
  "test-missing|repo|test"
  "test-bad-stage|repo|test nope"
  "test-release-not-full|repo|test changed --release"
  "test-nightly-not-full|repo|test commit --nightly"
  "test-allow-full-not-full|repo|test bead --allow-full why"
  "test-base-not-bead|repo|test changed --base origin/develop"
  "test-base-option|repo|test bead --base=-x"
  "test-base-empty|repo|test integrity --base="
  "test-days-not-report|repo|test changed --days 3"
  "test-json-not-report|repo|test commit --json"
  "test-candidates-not-report|repo|test changed --candidates"
  "test-ratio-without-candidates|repo|test report --ratio 2"
  "test-ratio-zero|repo|test report --candidates --ratio 0"
  "test-ratio-bad|repo|test report --candidates --ratio many"
  "test-days-zero|repo|test report --days 0"
  "test-days-bad|repo|test report --days x"
  "test-nightly-bead|repo|test nightly --bead SPEC-x"
  "rq-missing|repo|run-quiet"
  "rq-no-dashdash|repo|run-quiet true"
  "rq-empty|repo|run-quiet --"
  "rq-denied|repo|run-quiet -- sudo true"
  "rq-denied-shell|repo|run-quiet -- bash -c sudo@true"
  "rq-bad-tail|repo|run-quiet --tail x -- true"
  "rq-negative-tail|repo|run-quiet --tail=-1 -- true"
)

run_case() { # <case> <out-prefix>
  local name root spec args=() word
  IFS='|' read -r name root spec <<<"$1"
  for word in $spec; do args+=("${word//@/ }"); done
  (cd "$empty" && NOGGING_ROOT="$work/$root" "$nogg" "${args[@]}") >"$2.out" 2>"$2.err"
  echo "$?" >"$2.rc"
}

# The fields of a `nogg test changed` run record (names and the stable values).
record_fields() {
  (cd "$repo" && NOGGING_ROOT="$repo" "$nogg" test changed >/dev/null 2>&1)
  python3 - "$repo/.nogging/state/testing/runs.jsonl" <<'PY'
import json, sys
r = json.loads(open(sys.argv[1]).read().splitlines()[-1])
print("\n".join(sorted(r)))
print(r["stage"], r["status"], r["exit"], r["trigger"], r["branch"])
PY
}

if [[ ${UPDATE_GOLDEN:-} == 1 ]]; then
  mkdir -p "$golden"
  for c in "${cases[@]}"; do run_case "$c" "$golden/${c%%|*}"; done
  record_fields >"$golden/record-fields.txt"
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
record_fields >"$work/fields.txt"
check "a nogg test changed run records the golden fields" cmp -s "$work/fields.txt" "$golden/record-fields.txt" \
  || diff "$golden/record-fields.txt" "$work/fields.txt"

[ "$fail" = 0 ] && echo "all testing CLI golden checks passed"
exit "$fail"
