#!/usr/bin/env bash
# The write side of the Console tickets (console-tickets design Decision 11): every
# scripts/lib/console_ticket*_test.py by glob, so a later task adds a test file with no
# wiring, plus the CLI contract of `nogg ticket`. Offline: no agent, Dolt, tmux or network.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

shopt -s nullglob
for test in "$here"/lib/console_ticket*_test.py; do
  PYTHONDONTWRITEBYTECODE=1 python3 "$test"
done
echo "ok   - console ticket unit tests"

# A process that is neither the operator at a login terminal nor a proven session is class
# `unknown`: without a grant it is refused, and a grant that does not exist is refused too.
cd "$root"
for args in "plan SPEC-ab12" "release SPEC-ab12 --plan-commit abc1234"; do
  set +e
  # shellcheck disable=SC2086
  out="$(NOGG_SESSION_NAME=nogg-orchestrator-claimed ./scripts/nogg ticket $args </dev/null)"
  code=$?
  set -e
  [[ "$code" -eq 1 ]] || { echo "FAIL - nogg ticket $args exited $code"; exit 1; }
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "not_allowed", e; assert e["class"] == "unknown", e' "$out"
done
# Class `unknown` with a grant that was never written: the claim refuses it.
set +e
out="$(NOGG_SESSION_NAME=nogg-orchestrator-claimed ./scripts/nogg ticket plan SPEC-ab12 --grant 0123456789abcdef0123456789abcdef </dev/null)"
set -e
python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "bad_grant", e' "$out"
set +e
./scripts/nogg ticket frobnicate SPEC-ab12 >/dev/null 2>&1
code=$?
set -e
[[ "$code" -eq 2 ]] || { echo "FAIL - an unknown ticket verb exited $code"; exit 1; }
echo "ok   - nogg ticket refuses a caller without the operator or a grant"
