#!/usr/bin/env bash
# Console-shared dashboard data helpers and retirement tests. The glob keeps new
# focused Python coverage wired in without shipping tests to consumer installs.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
shopt -s nullglob
tests=("$here"/lib/dashboard_*_test.py)
if [[ ${#tests[@]} -eq 0 ]]; then
  echo "ok   - dashboard tests skipped (installed consumer copy)"
  exit 0
fi

fail=0
out=$(mktemp); trap 'rm -f "$out"' EXIT
for test in "${tests[@]}"; do
  if PYTHONDONTWRITEBYTECODE=1 python3 "$test" >"$out" 2>&1; then
    echo "ok   - $(basename "$test")"
  else
    echo "FAIL - $(basename "$test")"
    cat "$out"
    fail=1
  fi
done
exit "$fail"
