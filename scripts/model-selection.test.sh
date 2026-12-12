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
# valid and only a Pi lookup refuses, naming the merge. Pi providers
# (TASK-PIH-011): the shipped provider rows validate, each with a model and a
# thinking level; a row with an unknown level or duplicating the default
# provider is refused; a listed provider without a row and a plain model beside
# two providers are refused by `models check` and `validate`.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
nogg="$here/nogg"
template="$repo_root/templates/model-selection.json"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT
# No view runs the real `pi auth check`; the provider cases below stub it.
export PI_NOGG_AUTH_CHECK=0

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
refuse "an unknown thinking level in a Pi provider row" \
  't["agents"]["pi"]["complex"]["providers"]["anthropic"]["effort"] = "ultra"' \
  "agents.pi.complex.providers.anthropic.effort: 'ultra' is not one of off, minimal, low, medium, high, xhigh, max"
refuse "a Pi provider row without a model" 'del t["agents"]["pi"]["routine"]["providers"]["openai-codex"]["model"]' \
  "agents.pi.routine.providers.openai-codex: missing key 'model'"
refuse "a Pi provider row duplicating the default row" \
  't["agents"]["pi"]["standard"]["providers"]["zai"] = {"model": "glm-5.3", "effort": "low"}' \
  "agents.pi.standard.providers.zai: duplicates the default row's provider"
refuse "provider rows on a Codex entry" 't["agents"]["codex"]["routine"]["providers"] = {}' \
  "agents.codex.routine: unknown key 'providers'"

# The shipped Pi rows (design Decision 19): zai by default, plus anthropic and openai-codex.
if python3 -c '
import json, sys
pi = json.load(open(sys.argv[1]))["agents"]["pi"]
rows = {tier: {p: (r["model"], r["effort"]) for p, r in e["providers"].items()} for tier, e in pi.items()}
assert {t: (e["provider"], e["model"], e["effort"]) for t, e in pi.items()} == {
    "routine": ("zai", "glm-5.3-flash", "low"), "standard": ("zai", "glm-5.3-flash", "medium"),
    "complex": ("zai", "glm-5.3", "high")}, pi
assert rows == {"routine": {"anthropic": ("claude-sonnet-5-5", "low"), "openai-codex": ("gpt-6-luna", "low")},
                "standard": {"anthropic": ("claude-sonnet-5-5", "high"), "openai-codex": ("gpt-6-luna", "medium")},
                "complex": {"anthropic": ("claude-opus-5-5", "xhigh"), "openai-codex": ("gpt-6.1-sol", "low")}}, rows
' "$template"; then ok "the shipped Pi rows hold zai, anthropic and openai-codex per tier"
else bad "the shipped Pi rows"; fi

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

# A Pi provider order the rows cannot serve is refused by models check and validate.
order_refused() {
  local label="$1" overrides="$2" expect="$3" r="$work/order-$RANDOM$RANDOM"
  make_root "$r"
  python3 -c 'import json, sys
cfg = json.load(open(sys.argv[1])); cfg["tier_overrides"] = json.loads(sys.argv[2])
json.dump(cfg, open(sys.argv[1], "w"))' "$r/.nogging/config.json" "$overrides"
  if models "$r" check >"$out" 2>&1; then bad "$label: accepted by models check"
  elif grep -qF -- "$expect" "$out"; then ok "$label is refused by models check"
  else bad "$label: models check message lacks '$expect'"; fi
  if NOGGING_ROOT="$r" "$nogg" validate >"$out" 2>&1; then bad "$label: accepted by validate"
  elif grep -F -- "$expect" "$out" | grep -q "^FAIL"; then ok "$label is refused by validate"
  else bad "$label: validate lacks a FAIL naming '$expect'"; fi
}
order_refused "A listed provider without a row" '{"standard": {"pi": {"providers": ["openrouter", "zai"]}}}' \
  "tier_overrides.standard.pi.providers: 'openrouter' has no row; add tier_overrides.standard.pi.rows.openrouter"
order_refused "a plain model beside two providers" \
  '{"complex": {"pi": {"providers": ["anthropic", "zai"], "model": "glm-5.3"}}}' \
  "tier_overrides.complex.pi.model: a plain model is refused beside two or more providers (anthropic, zai)"
r="$work/order-ok"; make_root "$r"
python3 -c 'import json, sys
cfg = json.load(open(sys.argv[1]))
cfg["tier_overrides"] = {"routine": {"pi": {"providers": ["openai", "zai"],
                                            "rows": {"openai": {"model": "gpt-6", "effort": "low"}}}}}
json.dump(cfg, open(sys.argv[1], "w"))' "$r/.nogging/config.json"
if models "$r" check >"$out" 2>&1; then ok "Any provider can be added by a row: models check accepts it"
else bad "Any provider can be added by a row: refused by models check"; fi
# A row the table lacks has no table value to name: its model and effort read `(project)`.
if models "$r" --agent pi --tier routine >"$out" 2>&1 \
   && grep -qx "routine   pi           provider=openai model=gpt-6 (project) effort=low (project)" "$out" \
   && ! grep -q "None" "$out"; then
  ok "a project row for a provider without a table row shows (project), not table None"
else bad "a project row for a provider without a table row: display"; cat "$out"; fi

# `nogg models --agent pi` names the order, the rows and the provider a launch would use now.
mkdir -p "$work/stub"
cat >"$work/stub/pi" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$PI_AUTH_LOG"
for pair in ${PI_AUTH_STATES:-}; do [[ "${pair%%=*}" == "$4" ]] && { echo "${pair#*=}"; exit 0; }; done
echo not_ready; exit 1
STUB
chmod +x "$work/stub/pi"
r="$work/pi-now"; make_root "$r"
python3 -c 'import json, sys
cfg = json.load(open(sys.argv[1]))
cfg["tier_overrides"] = {"complex": {"pi": {"providers": ["anthropic", "zai"],
                                            "rows": {"anthropic": {"model": "claude-opus-5-5", "effort": "high"}}}}}
json.dump(cfg, open(sys.argv[1], "w"))' "$r/.nogging/config.json"
export PI_AUTH_LOG="$work/pi-auth.log"; : >"$PI_AUTH_LOG"
if PATH="$work/stub:$PATH" PI_NOGG_AUTH_CHECK=1 PI_AUTH_STATES="anthropic=not_ready zai=ready" \
   models "$r" --agent pi --tier complex >"$out" 2>&1 \
   && grep -qx "complex   pi           provider=anthropic model=claude-opus-5-5 (project; table claude-opus-5-5) effort=high (project; table xhigh)" "$out" \
   && grep -qx "  order: anthropic, zai (project)" "$out" \
   && grep -qx "  row anthropic: model=claude-opus-5-5 effort=high (project)" "$out" \
   && grep -qx "  row openai-codex: model=gpt-6.1-sol effort=low (table)" "$out" \
   && grep -qx "  now: zai, ready; skipped anthropic: not_ready" "$out" \
   && ! grep -q -- "--credentials" "$PI_AUTH_LOG" && grep -c -- "--no-refresh" "$PI_AUTH_LOG" | grep -qx 2; then
  ok "nogg models --agent pi names the order, the rows and the provider in effect"
else bad "nogg models --agent pi names the provider in effect"; cat "$PI_AUTH_LOG"; fi
if PATH="$work/stub:$PATH" PI_NOGG_AUTH_CHECK=1 PI_AUTH_STATES="anthropic=ready" \
   models "$r" --agent pi --tier complex --json >"$out" 2>&1 && python3 -c '
import json, sys
e = json.load(open(sys.argv[1]))
assert e["now"] == {"provider": "anthropic", "state": "ready", "skipped": []}, e
assert (e["order"], e["order_source"]) == (["anthropic", "zai"], "project"), e
' "$out"; then ok "a registered provider shows as the one in effect in the JSON lookup"
else bad "the JSON lookup names the provider in effect"; fi
: >"$PI_AUTH_LOG"
if PATH="$work/stub:$PATH" PI_NOGG_AUTH_CHECK=1 NOGGING_ROOT="$r" "$nogg" api routing >"$out" 2>&1 && python3 -c '
import json, sys
cell = json.load(open(sys.argv[1]))["data"]["models"]["pi"]["complex"]
assert (cell["provider"], cell["order"], cell["order_source"]) == ("anthropic", ["anthropic", "zai"], "project"), cell
assert cell["rows"]["anthropic"] == {"model": "claude-opus-5-5", "effort": "high", "source": "project"}, cell
assert cell["rows"]["zai"] == {"model": "glm-5.3", "effort": "high", "source": "table"}, cell
' "$out" && [[ ! -s "$PI_AUTH_LOG" ]]; then ok "the models answer of nogg api carries the rows and the order and probes nothing"
else bad "the models answer carries the rows and the order"; fi

# This repository's own provider order passes `models check` (PO decision 2026-12-12, revised):
# OpenAI through the ChatGPT sign-in (openai-codex) first for routine and standard with Terra,
# Anthropic first for complex with Sol behind it; the openai API provider is in no order or row,
# and Astra is in no tier.
if NOGGING_ROOT="$repo_root" "$nogg" models check >"$out" 2>&1 && python3 -c '
import json, sys
pi = {t: a.get("pi") for t, a in json.load(open(sys.argv[1]))["tier_overrides"].items()}
assert pi["routine"]["providers"] == ["openai-codex", "anthropic", "zai"], pi
assert pi["standard"]["providers"] == ["openai-codex", "anthropic", "zai"], pi
assert pi["complex"]["providers"] == ["anthropic", "openai-codex", "zai"], pi
assert pi["routine"]["rows"] == {"openai-codex": {"model": "gpt-6.1-terra", "effort": "low"}}, pi
assert pi["standard"]["rows"] == {"openai-codex": {"model": "gpt-6.1-terra", "effort": "medium"}}, pi
assert pi["complex"]["rows"] == {"anthropic": {"model": "claude-opus-5-5", "effort": "high"},
                                 "openai-codex": {"model": "gpt-6.2-sol", "effort": "low"}}, pi
assert all("openai" not in e["providers"] and "openai" not in e["rows"] for e in pi.values()), pi
assert "gpt-6.3-astra" not in json.dumps(pi), pi
' "$repo_root/.nogging/config.json"; then ok "this repository's provider order passes models check"
else bad "this repository's provider order"; fi
# With openai-codex and anthropic registered, routine and standard launch on openai-codex and
# complex on anthropic; no tier has an openai row, and the anthropic and zai rows keep their values.
if PATH="$work/stub:$PATH" PI_NOGG_AUTH_CHECK=1 PI_AUTH_STATES="openai-codex=ready anthropic=ready" \
   NOGGING_ROOT="$repo_root" "$nogg" models --agent pi --json >"$out" 2>&1 && python3 -c '
import json, sys
entries = {e["tier"]: e for e in json.load(open(sys.argv[1]))["entries"]}
want = {"routine": ("openai-codex", "gpt-6.1-terra", "low"),
        "standard": ("openai-codex", "gpt-6.1-terra", "medium"),
        "complex": ("anthropic", "claude-opus-5-5", "high")}
for tier, (provider, model, effort) in want.items():
    e = entries[tier]
    assert (e["provider"], e["model"], e["effort"]) == (provider, model, effort), e
    assert e["now"] == {"provider": provider, "state": "ready", "skipped": []}, e
rows = {t: {r["provider"]: (r["model"], r["effort"], r["source"]) for r in e["rows"]}
        for t, e in entries.items()}
assert all("openai" not in r for r in rows.values()), rows
assert rows["complex"]["openai-codex"] == ("gpt-6.2-sol", "low", "project"), rows
assert {t: {p: v for p, v in r.items() if p in ("anthropic", "zai")} for t, r in rows.items()} == {
    "routine": {"zai": ("glm-5.3-flash", "low", "table"), "anthropic": ("claude-sonnet-5-5", "low", "table")},
    "standard": {"zai": ("glm-5.3-flash", "medium", "table"), "anthropic": ("claude-sonnet-5-5", "high", "table")},
    "complex": {"zai": ("glm-5.3", "high", "table"), "anthropic": ("claude-opus-5-5", "high", "project")}}
' "$out"; then ok "this repository launches routine and standard on openai-codex and complex on anthropic"
else bad "this repository's Pi tiers with openai-codex and anthropic ready"; cat "$out"; fi
# Without the Anthropic sign-in, complex falls back to Sol on openai-codex.
if PATH="$work/stub:$PATH" PI_NOGG_AUTH_CHECK=1 PI_AUTH_STATES="openai-codex=ready" \
   NOGGING_ROOT="$repo_root" "$nogg" models --agent pi --tier complex >"$out" 2>&1 \
   && grep -qx "  row openai-codex: model=gpt-6.2-sol effort=low (project)" "$out" \
   && grep -qx "  now: openai-codex, ready; skipped anthropic: not_ready" "$out"; then
  ok "complex falls back to gpt-6.2-sol on openai-codex when anthropic is not ready"
else bad "complex falls back to openai-codex"; cat "$out"; fi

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
