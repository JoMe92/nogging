#!/usr/bin/env bash
# In-process and out-of-process Pi specialists (pi-harness-parity TASK-PIH-007):
#
# 1. small (Node): .pi/extensions/nogging-specialists.ts parses the roster, maps
#    its tools, builds the child's argv and environment, bounds the `specialist`
#    tool and names the Git state a child started from
#    (scripts/pi-specialists.test.mjs, fake pi, ctx and spawner).
#
# Offline: no real pi, bd, model or network. Like floor-parity.test.sh, the Node
# step prints a SKIP line where node cannot strip types, and fails under CI.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
skip_node() {
  if [[ -n "${CI:-}" ]]; then bad "the specialists extension tests cannot run under CI: $1"
  else echo "SKIP - the specialists extension tests did not run: $1"; fi
}

# --- 1. the extension ---------------------------------------------------------
mkdir -p "$work/home" "$work/cache" "$work/pi-agent"
if ! command -v node >/dev/null 2>&1; then
  skip_node "node is not installed"
else
  printf 'const x: number = 1;\nif (x !== 1) process.exit(1);\n' >"$work/probe.ts"
  strip=()
  if node "$work/probe.ts" >/dev/null 2>&1; then :
  elif node --experimental-strip-types "$work/probe.ts" >/dev/null 2>&1; then strip=(--experimental-strip-types)
  else strip=(none); fi
  if [[ ${strip[*]-} == none ]]; then
    skip_node "this node cannot strip TypeScript types"
  elif HOME="$work/home" XDG_CACHE_HOME="$work/cache" PI_CODING_AGENT_DIR="$work/pi-agent" \
      node ${strip[@]+"${strip[@]}"} --no-warnings --test "$root/scripts/pi-specialists.test.mjs" >"$work/node.out" 2>&1; then
    ok "specialists extension: $(grep -E '^# pass' "$work/node.out" | sed 's/^# //') Node tests"
  else
    cat "$work/node.out"
    bad "specialists extension tests failed"
  fi
fi

[[ $fail -eq 0 ]] && echo "all pi-specialists checks passed"
exit "$fail"
