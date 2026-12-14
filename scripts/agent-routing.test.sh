#!/usr/bin/env bash
# Agent routing file: loader and validator, plus the read-only `nogg route` preview
# and the `nogg models` cross-reference (change configurable-agent-routing).
#
# The in-process unit test enumerates every malformed shape; the CLI variants
# (route check, doctor and validate NOTEs) were cut as a variant matrix by
# test-slimming. scripts/test runs only *.test.sh, so this wrapper runs the unit file,
# then drives the preview through the real CLI against a scratch checkout.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/test-fixture-config.sh"
source "$here/lib/test-agents.sh"
(cd "$here/lib" && python3 agent_routing_test.py)
(cd "$here/lib" && python3 tier_overrides_test.py)

nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
unset NOGG_OPENSPEC_FENCED NOGG_SESSION_NAME
work=$(mktemp -d)
out="$work/out"
trap 'rm -rf "$work"' EXIT
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out"; fail=1; }

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
case "${1:-} ${2:-}" in
  show\ *) printf '[{"id":"%s","title":"stub"}]\n' "${2:-}" ;;
  dep\ list) echo '[]' ;;
  *) echo "stub bd: refusing $*" >&2; exit 1 ;;
esac
STUB
chmod +x "$work/bin/bd"
stub_agent_binaries "$work/agents"
export HOME="$work/home"; mkdir -p "$HOME"
export PATH="$work/bin:$work/agents:$(dirname "$(command -v python3)"):/usr/bin:/bin"

root="$work/root"
mkdir -p "$root/.nogging/state" "$root/openspec"
git init -q "$root"
cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$root/.nogging/"
cp "$repo_root/templates/model-selection.json" "$root/.nogging/model-selection.json"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
for key in ("session_launch_profile", "session_launch_prompt", "tier_overrides"):
    cfg.pop(key, None)
cfg["agent_routing_file"] = ".nogging/agent-routing.json"
cfg["usage_gate"] = {"on_unknown": "warn"}
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
cat >"$root/.nogging/agent-routing.json" <<'JSON'
{"schema_version": 1, "roles": {"lead": [
  {"agent": "codex", "backend": "tmux", "models": {"standard": {"model": "gpt-6-terra", "effort": "low"}}},
  {"agent": "claude", "backend": "tmux"}]}}
JSON
export NOGGING_ROOT="$root" XDG_CACHE_HOME="$work/cache" CODEX_HOME="$work/codex"
mkdir -p "$XDG_CACHE_HOME" "$CODEX_HOME"

usage_of() {   # usage_of codex|claude <short percent>: a fresh observation of one account
  python3 - "$1" "$2" "$CODEX_HOME" "$XDG_CACHE_HOME" <<'PY'
import datetime as dt, json, sys
from pathlib import Path
agent, short, codex_home, cache = sys.argv[1], float(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4])
now = dt.datetime.now(dt.timezone.utc); base = int(now.timestamp())
if agent == "codex":
    path = codex_home / "sessions" / now.strftime("%Y/%m/%d") / "rollout-gate.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"type": "event_msg", "timestamp": now.isoformat(), "payload": {
        "type": "token_count", "rate_limits": {"limit_id": "codex-primary",
            "primary": {"used_percent": short, "window_minutes": 300, "resets_at": base + 3600},
            "secondary": {"used_percent": 1, "window_minutes": 10080, "resets_at": base + 86400}}}}) + "\n")
else:
    path = cache / "nogging/usage/claude.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"schema_version": 1, "observed_at": now.isoformat(), "rate_limits": {
        "five_hour": {"used_percentage": short, "resets_at": base + 1800},
        "seven_day": {"used_percentage": 1, "resets_at": base + 86400}}}))
PY
}
snapshot() {   # everything a preview must leave alone: sessions, reservations, worktrees
  (cd "$root" && find .nogging/state "$XDG_CACHE_HOME/nogging/usage/reservations" \
     -type f -exec sha256sum {} + 2>/dev/null | sort; git worktree list; git status --short)
}
run() { local want="$1" rc=0; shift; "$nogg" "$@" >"$out" 2>&1 || rc=$?
  [[ "$rc" == "$want" ]] && ok "nogg $*: exit $want" || bad "nogg $*: exit $rc, wanted $want"; }
said() { grep -qF -- "$2" "$out" && ok "$1" || bad "$1 (missing: $2)"; }
json_is() {   # json_is <label> <python expression over d> — must be truthy
  python3 -c 'import json,sys; d=json.load(open(sys.argv[2])); sys.exit(0 if eval(sys.argv[1]) else 1)' "$2" "$out" \
    && ok "$1" || bad "$1"; }

# --- no --role: every role's entries with the effective model and effort ----
run 0 route
said "route: lists the role" "lead:"
said "route: entry 1 is the route's model" "standard: model=gpt-6-terra (route) effort=low (route)"

# --- admitted: chosen entry, skips, selection, nothing written --------------
usage_of codex 5; usage_of claude 5
before=$(snapshot)
run 0 route --role lead --bead SPEC-prev --tier standard --json
json_is "admitted: preview flag and notice" 'd["preview"] is True and "launch decides" in d["notice"]'
json_is "admitted: chosen entry" 'd["chosen"] == {"index": 1, "agent": "codex", "backend": "tmux"}'
json_is "admitted: no skips" 'd["skipped"] == []'
json_is "admitted: resolved selection" 'd["selection"]["model"] == "gpt-6-terra" and d["selection"]["model_source"] == "route" and d["selection"]["effort"] == "low"'
[[ "$before" == "$(snapshot)" ]] && ok "admitted: sessions, ledger and worktrees unchanged" \
  || { echo "snapshot changed" >"$out"; bad "admitted: preview wrote state"; }
[[ ! -e "$XDG_CACHE_HOME/nogging/usage/reservations/ledger.json" ]] \
  && ok "admitted: no reservation ledger created" || bad "admitted: ledger created"

# --- text mode states that it is a preview ---------------------------------
run 0 route --role lead --bead SPEC-prev --tier standard
said "text: preview notice" "preview"
said "text: chosen entry" "#1 codex/tmux"

# --- a skip moves to the next entry; the ledger still is not touched --------
run 0 route --role lead --bead SPEC-prev --tier standard --skip-agent codex --json
json_is "skip-agent: Claude chosen" 'd["chosen"]["agent"] == "claude" and d["chosen"]["index"] == 2'
json_is "skip-agent: skip recorded" 'd["skip_agents"] == ["codex"]'

# --- every entry over the cap: exit 75 and the skips listed -----------------
usage_of codex 99; usage_of claude 99
before=$(snapshot)
run 75 route --role lead --bead SPEC-prev --tier standard --json
json_is "denied: chosen is null" 'd["chosen"] is None'
json_is "denied: every skip has a reason" '[s["reason"] for s in d["skipped"]] == ["usage-denied", "usage-denied"]'
[[ "$before" == "$(snapshot)" ]] && ok "denied: nothing written" || bad "denied: preview wrote state"
usage_of codex 5; usage_of claude 5

# --- refusals use the launch's exit 1 ---------------------------------------
run 1 route --role lead --tier standard
said "no bead: the launch's refusal" "--bead is required"
run 1 route --role lead --bead SPEC-prev --tier nonsense
run 2 route --tier standard   # launch options need --role: a usage error

# --- an unrouted role previews as unrouted ----------------------------------
run 0 route --role planning --json
json_is "unrouted role" 'd["mode"] == "unrouted" and d["chosen"] is None'

# --- models: the cross-reference and the routes in the lookup JSON ----------
run 0 models --agent codex --tier standard
said "models: cross-reference line" "route lead#1 overrides"
run 0 models --agent codex --tier standard --json
json_is "models: routes in the lookup JSON" 'd["routes"][0]["role"] == "lead" and d["routes"][0]["index"] == 1 and d["routes"][0]["model"] == "gpt-6-terra"'
run 0 models --agent claude --tier standard --json
json_is "models: no override, empty routes" 'd["routes"] == []'

# --- models: a project override of model and effort, shown with the table's --
table_sum=$(sha256sum "$root/.nogging/model-selection.json")
set_overrides() {
  python3 - "$root/.nogging/config.json" "$1" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg["tier_overrides"] = json.loads(sys.argv[2])
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
}
set_overrides '{"complex": {"claude": {"model": "claude-sonnet-5-5", "effort": "medium"}, "codex": {"effort": "medium"}}}'
run 0 models check
said "override: check counts entries once" "2 tier overrides"
run 0 models --agent claude --tier complex
said "override: model shown with the table's" "model=claude-sonnet-5-5 (project; table claude-opus-5-5) effort=medium (project; table xhigh)"
run 0 models --agent claude --tier complex --json
json_is "override: lookup JSON carries sources" 'd["model_source"] == "project" and d["table_model"] == "claude-opus-5-5" and d["effort_source"] == "project"'
run 0 models --agent codex --tier complex --json
json_is "override: effort-only leaves the table's model" 'd["model_source"] == "table" and d["model"] == "gpt-6.1-sol"'
[[ "$table_sum" == "$(sha256sum "$root/.nogging/model-selection.json")" ]] \
  && ok "override: the table is unchanged" || bad "override: the table changed"
set_overrides '{"complex": {"claude": {"model": "two words"}}}'
run 1 models check
said "override: a bad model names its key" "tier_overrides.complex.claude.model"
set_overrides '{}'

[[ "$fail" == 0 ]] && echo "all agent routing checks passed"
exit "$fail"
