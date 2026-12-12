#!/usr/bin/env bash
# The Beads tools of a Pi session (agent-work-context TASK-AWC-002):
#
# 1. small (Node): .pi/extensions/nogging-beads.ts offers bead_context,
#    bead_progress and bead_discovery by role, calls `nogg bead` with argument
#    arrays, cuts results at 16 KiB, registers once per load and is inert
#    outside a supervised session (scripts/pi-beads-tools.test.mjs, fake pi).
#
# 2. medium (stub pi): scripts/session-launch loads it after the context
#    extension, a read-only launch keeps bead_context among its read tools, and
#    a missing extension only warns.
#
# Offline: no real pi, bd, model or network. Like pi-context.test.sh, the Node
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
  if [[ -n "${CI:-}" ]]; then bad "the Beads tools tests cannot run under CI: $1"
  else echo "SKIP - the Beads tools tests did not run: $1"; fi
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
      node ${strip[@]+"${strip[@]}"} --no-warnings --test "$root/scripts/pi-beads-tools.test.mjs" >"$work/node.out" 2>&1; then
    ok "Beads tools extension: $(grep -E '^# pass' "$work/node.out" | sed 's/^# //') Node tests"
  else
    cat "$work/node.out"
    bad "Beads tools extension tests failed"
  fi
fi

# --- 2. the launcher loads it -------------------------------------------------
mkdir -p "$work/bin"
cat >"$work/bin/pi" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
json.dump(sys.argv[1:], open(os.environ["PI_ARGV"], "w"))
STUB
chmod +x "$work/bin/pi"
export PI_ARGV="$work/pi-argv.json"
launch() { # <checkout> [flag...] -> stderr in $work/err, argv in $PI_ARGV
  local co=$1; shift
  rm -f "$PI_ARGV"
  PATH="$work/bin:$PATH" "$root/scripts/session-launch" --agent pi --cwd "$co" --bead SPEC-a "$@" >/dev/null 2>"$work/err"
}
argv_is() { # <python expression over argv and exts>
  python3 - "$PI_ARGV" "$1" <<'PY'
import json, sys
argv = json.load(open(sys.argv[1]))
exts = [argv[i + 1] for i, a in enumerate(argv) if a == "--extension"]
tools = argv[argv.index("--tools") + 1] if "--tools" in argv else None
sys.exit(0 if eval(sys.argv[2]) else 1)
PY
}
co="$work/checkout"
ext="$co/.pi/extensions"
mkdir -p "$ext"
cp "$root/.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/nogging-lifecycle.ts" \
   "$root/.pi/extensions/nogging-context.ts" "$root/.pi/extensions/nogging-beads.ts" "$ext/"
if launch "$co" && argv_is "exts == ['$ext/nogging-guard.ts', '$ext/nogging-lifecycle.ts', '$ext/nogging-context.ts', '$ext/nogging-beads.ts'] and tools is None"; then
  ok "the launcher loads the Beads tools extension once, after the context extension"
else
  bad "Beads tools extension not passed as expected: $(cat "$PI_ARGV" 2>/dev/null) $(cat "$work/err")"
fi
if launch "$co" --read-only && argv_is "tools == 'read,grep,find,ls,bead_context' and exts[-1] == '$ext/nogging-beads.ts'"; then
  ok "a read-only launch keeps bead_context among its four read tools, and no write tool"
else
  bad "read-only tools not as expected: $(cat "$PI_ARGV" 2>/dev/null) $(cat "$work/err")"
fi
rm "$ext/nogging-beads.ts"
if launch "$co" --read-only && argv_is "tools == 'read,grep,find,ls' and not any(e.endswith('nogging-beads.ts') for e in exts)" \
    && grep -qF "Pi Beads tools extension is missing: $ext/nogging-beads.ts" "$work/err"; then
  ok "a missing Beads tools extension only warns, and read-only stays the four read tools"
else
  bad "a missing Beads tools extension did not just warn: $(cat "$PI_ARGV" 2>/dev/null) $(cat "$work/err")"
fi

[[ $fail -eq 0 ]] && echo "all pi-beads-tools checks passed"
exit "$fail"
