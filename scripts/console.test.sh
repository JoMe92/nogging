#!/usr/bin/env bash
# The Nogging Console's tests: `node --test` over every console/test/*.test.js, by glob, so a
# later task adds a test file with no wiring. scripts/test finds only *.test.sh, and
# `scripts/test --only console/test/<name>.test.js` is sent here with those files as
# arguments (repository-relative), and runs only them; no argument runs every file. Offline: the medium tests
# start the real server on 127.0.0.1 port 0 against a stub scripts/nogg; nothing sleeps.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "ok   - console tests skipped (node not installed)"
  exit 0
fi
major=$(node -p 'process.versions.node.split(".")[0]')
if [[ $major -lt 18 ]]; then
  echo "ok   - console tests skipped (node $major is older than 18)"
  exit 0
fi

shopt -s nullglob
tests=()
if [[ $# -gt 0 ]]; then
  for file in "$@"; do
    [[ " ${tests[*]-} " == *" $root/$file "* ]] || tests+=("$root/$file")
  done
else
  tests=("$root"/console/test/*.test.js)
fi
if [[ ${#tests[@]} -eq 0 ]]; then
  echo "ok   - console tests skipped (no console/test here)"
  exit 0
fi

if node --test "${tests[@]}"; then
  echo "ok   - console tests (${#tests[@]} files)"
else
  echo "FAIL - console tests"
  exit 1
fi
