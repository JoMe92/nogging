#!/usr/bin/env bash
# Model-selection rule table (TASK-MES-001).
#
#
# Covered: the shipped table passes `models check`; an invalid table (a missing
# tier, a flag-like model) is refused naming the entry.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
nogg="$here/nogg"
template="$repo_root/templates/model-selection.json"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out"; fail=1; }

make_root() {
  local r="$1"
  mkdir -p "$r/.nogging"
  git init -q "$r"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  cp "$template" "$r/.nogging/model-selection.json"
}
# mutate <root> <python statement over `t`>
mutate() {
  python3 - "$1/.nogging/model-selection.json" "$2" <<'PY'
import json, sys
path, stmt = sys.argv[1], sys.argv[2]
t = json.load(open(path))
exec(stmt)
open(path, "w").write(json.dumps(t, indent=2) + "\n")
PY
}
models() { NOGGING_ROOT="$1" "$nogg" models "${@:2}"; }

r="$work/valid"; make_root "$r"
if models "$r" check >"$out" 2>&1 && grep -q "is valid" "$out"; then
  ok "shipped table passes models check"
else bad "shipped table passes models check"; fi

# Each invalid table must fail `models check` with a message naming the entry.
refuse() {
  local label="$1" stmt="$2" expect="$3" r="$work/bad-$RANDOM$RANDOM"
  make_root "$r"; mutate "$r" "$stmt"
  if models "$r" check >"$out" 2>&1; then bad "$label: accepted"; return; fi
  if grep -qF -- "$expect" "$out"; then ok "$label refused"; else bad "$label: message lacks '$expect'"; fi
}
refuse "missing tier" 'del t["agents"]["codex"]["complex"]' "agents.codex: missing key 'complex'"
refuse "flag-like model" 't["agents"]["codex"]["standard"]["model"] = "--yolo"' "agents.codex.standard.model"

exit "$fail"
