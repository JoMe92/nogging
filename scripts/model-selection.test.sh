#!/usr/bin/env bash
# Model-selection rule table (TASK-MES-001).
#
#
# Covered: the shipped table passes `models check`; an invalid table (a missing
# tier, a flag-like model) is refused naming the entry. Pi (pi-harness-parity
# TASK-PIH-004): the shipped table has a Pi entry per tier that `models --agent
# pi` prints; a Pi entry without a provider, with a malformed provider or with
# an unknown thinking level is refused; an invalid Pi level in tier_overrides is
# refused naming the key and Pi's levels; an older table without Pi entries stays
# valid and only a Pi lookup refuses, naming the merge.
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
refuse "a Pi entry without a provider" 'del t["agents"]["pi"]["routine"]["provider"]' \
  "agents.pi.routine: missing key 'provider'"
refuse "a malformed Pi provider" 't["agents"]["pi"]["standard"]["provider"] = "Z.ai/x"' "agents.pi.standard.provider"
refuse "an invalid Pi thinking level" 't["agents"]["pi"]["complex"]["effort"] = "ultra"' \
  "agents.pi.complex.effort: 'ultra' is not one of off, minimal, low, medium, high, xhigh, max"
refuse "a provider on a Claude entry" 't["agents"]["claude"]["routine"]["provider"] = "anthropic"' \
  "agents.claude.routine: unknown key 'provider'"

r="$work/pi"; make_root "$r"
if models "$r" --agent pi >"$out" 2>&1 \
   && grep -q "^routine   pi           provider=zai model=glm-5.3-flash effort=low$" "$out" \
   && grep -q "^standard  pi           provider=zai model=glm-5.3-flash effort=medium$" "$out" \
   && grep -q "^complex   pi           provider=zai model=glm-5.3 effort=high$" "$out"; then
  ok "models --agent pi prints the Pi entry of every tier"
else bad "models --agent pi prints the Pi entry of every tier"; fi
if models "$r" --agent pi --tier standard --json >"$out" 2>&1 && python3 -c '
import json, sys
e = json.load(open(sys.argv[1]))
assert (e["provider"], e["model"], e["effort"], e["effort_source"]) == ("zai", "glm-5.3-flash", "medium", "table"), e
' "$out"; then ok "a Pi lookup carries its provider, model and thinking level"
else bad "a Pi lookup carries its provider, model and thinking level"; fi

# The Console lists Pi: the models answer of `nogg api routing` has every Pi tier.
if NOGGING_ROOT="$r" "$nogg" api routing >"$out" 2>&1 && python3 -c '
import json, sys
pi = json.load(open(sys.argv[1]))["data"]["models"]["pi"]
assert sorted(pi) == ["complex", "routine", "standard"], pi
assert all(cell["provider"] == "zai" for cell in pi.values()), pi
assert (pi["complex"]["model"], pi["complex"]["effort"]) == ("glm-5.3", "high"), pi
' "$out"; then ok "The Console lists Pi: nogg api routing has the Pi entries for every tier"
else bad "The Console lists Pi"; fi

# An invalid Pi level in tier_overrides is refused naming the key and Pi's levels.
r="$work/pi-override"; make_root "$r"
python3 -c '
import json, sys
cfg = json.load(open(sys.argv[1])); cfg["tier_overrides"] = {"routine": {"pi": {"effort": "ultra"}}}
json.dump(cfg, open(sys.argv[1], "w"))
' "$r/.nogging/config.json"
if models "$r" check >"$out" 2>&1; then bad "an invalid Pi level in tier_overrides: accepted"
elif grep -qF "tier_overrides.routine.pi.effort: 'ultra' is not one of off, minimal, low, medium, high, xhigh, max" "$out"; then
  ok "an invalid Pi level in tier_overrides is refused by models check"
else bad "an invalid Pi level in tier_overrides: message"; fi

# A consumer's table predating Pi stays valid; a Pi lookup names the merge.
r="$work/pre-pi"; make_root "$r"; mutate "$r" 'del t["agents"]["pi"]'
if models "$r" check >"$out" 2>&1 && grep -q "3 tiers x 3 agents" "$out"; then
  ok "a table without Pi entries stays valid"
else bad "a table without Pi entries stays valid"; fi
if models "$r" --agent pi >"$out" 2>&1; then bad "a Pi lookup in a table without Pi: accepted"
elif grep -qF "has no pi entries; merge them from the packaged templates/model-selection.json" "$out"; then
  ok "a Pi lookup in a table without Pi entries names the merge"
else bad "a Pi lookup in a table without Pi: message"; fi

exit "$fail"
