#!/usr/bin/env bash
# fixture-backend-pin: allow - routing entries select their own backend
# Routed, pinned, off-list and unrouted `session launch` (TASK-RTG-003).
#
# Through the real CLI with PATH-injected bd, tmux and agent stubs: a missing
# binary moves to the next entry, authority and model-not-allowed skips, the
# all-quota-denied exit 75 and an unrouted launch. The variants live in
# scripts/lib/agent_routing_test.py.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
unset NOGG_OPENSPEC_FENCED NOGG_SESSION_NAME  # hermetic: a supervised caller's state stays out
work=$(mktemp -d)
out="$work/out"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${BD_STUB_LOG:?}"
case "${1:-} ${2:-}" in
  show\ *)
    [[ -n "${BD_STUB_MISSING:-}" ]] && { echo '[]'; exit 0; }
    printf '[{"id":"%s","title":"stub"}]\n' "${2:-}" ;;
  dep\ list)
    if [[ -n "${BD_STUB_BLOCKED:-}" ]]; then
      echo '[{"id":"SPEC-dep","status":"open","dependency_type":"blocks"}]'
    else echo '[]'; fi ;;
  *) echo "stub bd: refusing $*" >&2; exit 1 ;;
esac
STUB
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
if [[ "$cmd" == new-session ]]; then a=("$@"); for i in "${!a[@]}"; do [[ "${a[i]}" == -s ]] && : >"$d/live-${a[i+1]}"; done; fi
case "$cmd" in
  has-session) [[ -e "$d/live-${2:-}" ]] || exit 1 ;;
  *) : ;;
esac
STUB
chmod +x "$work/bin/bd" "$work/bin/tmux"
stub_agent_binaries "$work/agents"
base_path="$work/bin:$(dirname "$(command -v python3)"):/usr/bin:/bin"
export HOME="$work/home" NOGG_LAUNCH_SETTLE_SECONDS=0 BD_STUB_LOG="$work/bd.log"
mkdir -p "$HOME/.gemini/antigravity-cli"
printf '{"toolPermission":"request-review"}\n' >"$HOME/.gemini/antigravity-cli/settings.json"
export PATH="$work/agents:$base_path"
# only_agents <name...>: every other agent binary leaves PATH.
only_agents() {
  rm -rf "$work/some"; mkdir -p "$work/some"
  local name; for name in "$@"; do cp "$work/agents/$name" "$work/some/"; done
  export PATH="$work/some:$base_path"
}

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out"; fail=1; }

n=0
# new_root [routing json]: fresh checkout, usage state, and an optional routing file.
new_root() {
  n=$((n + 1)); root="$work/r$n"
  mkdir -p "$root/.nogging/state" "$root/scripts/hooks" "$root/openspec" "$root/.pi/extensions" "$root/.agents"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" \
     "$repo_root/scripts/openspec-sandbox" "$repo_root/scripts/nogg" "$root/scripts/"
  cp "$repo_root/scripts/hooks/agy-guard" "$root/scripts/hooks/"
  cp "$repo_root/templates/antigravity/hooks.json" "$root/.agents/hooks.json"
  cp "$repo_root/.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/"
  git init -q "$root"
  cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$root/.nogging/"
  cp "$repo_root/templates/model-selection.json" "$root/.nogging/model-selection.json"
  copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
  patch_config 'cfg.pop("session_launch_profile", None); cfg.pop("session_launch_prompt", None); cfg.pop("tier_overrides", None); cfg["agent_routing_file"] = ".nogging/agent-routing.json"; cfg["usage_gate"] = {"on_unknown": "warn"}; cfg["session_stop_grace_seconds"] = 0.5'
  export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/t$n" XDG_CACHE_HOME="$work/c$n" CODEX_HOME="$work/x$n"
  mkdir -p "$TMUX_STUB_DIR" "$XDG_CACHE_HOME" "$CODEX_HOME"
  : >"$BD_STUB_LOG"
  [[ $# -eq 0 ]] || printf '%s\n' "$1" >"$root/.nogging/agent-routing.json"
}
patch_config() {
  python3 - "$root/.nogging/config.json" "$1" <<'PY'
import json, sys
path, patch = sys.argv[1], sys.argv[2]
cfg = json.load(open(path))
exec(patch)
json.dump(cfg, open(path, "w"), indent=2)
PY
}
# codex_usage / claude_usage <short percent>: a fresh observation of one account.
codex_usage() {
  python3 - "$CODEX_HOME" "$1" <<'PY'
import datetime as dt, json, sys
from pathlib import Path
home, short = Path(sys.argv[1]), float(sys.argv[2])
now = dt.datetime.now(dt.timezone.utc)
base = int(now.timestamp())
path = home / "sessions" / now.strftime("%Y/%m/%d") / "rollout-gate.jsonl"
path.parent.mkdir(parents=True, exist_ok=True)
path.write_text(json.dumps({"type": "event_msg", "timestamp": now.isoformat(), "payload": {
    "type": "token_count", "rate_limits": {"limit_id": "codex-primary",
        "primary": {"used_percent": short, "window_minutes": 300, "resets_at": base + 3600},
        "secondary": {"used_percent": 1, "window_minutes": 10080, "resets_at": base + 86400}}}}) + "\n")
PY
}
claude_usage() {
  python3 - "$XDG_CACHE_HOME" "$1" <<'PY'
import datetime as dt, json, sys
from pathlib import Path
cache, short = Path(sys.argv[1]) / "nogging/usage/claude.json", float(sys.argv[2])
now = dt.datetime.now(dt.timezone.utc)
base = int(now.timestamp())
cache.parent.mkdir(parents=True, exist_ok=True)
cache.write_text(json.dumps({"schema_version": 1, "observed_at": now.isoformat(), "rate_limits": {
    "five_hour": {"used_percentage": short, "resets_at": base + 1800},
    "seven_day": {"used_percentage": 1, "resets_at": base + 86400}}}))
PY
}

launch() { "$nogg" session launch --role lead --bead SPEC-route --cwd "$root" "$@" >"$out" 2>&1; }
argv() { grep -F "new-session" "$TMUX_STUB_DIR/calls.log" | tail -1; }
has() { argv | grep -qF -- "$2" && ok "$1" || { bad "$1 (missing: $2)"; argv; }; }
said() { grep -qF -- "$2" "$out" && ok "$1" || bad "$1 (missing: $2)"; }
# field <dotted.path>: one value of the newest record, as JSON ("missing" when absent).
# Newest by launch time: names of launches in the same second sort by their random nonce.
field() {
  python3 - "$root" "$1" <<'PY'
import glob, json, sys
paths = [p for p in glob.glob(sys.argv[1] + "/.nogging/state/sessions/*.json")
         if not p.endswith(".settings.json")]
value = max((json.load(open(path)) for path in paths), key=lambda rec: rec["usage_started_at"])
for part in sys.argv[2].split("."):
    if isinstance(value, list) and int(part) < len(value):
        value = value[int(part)]
    elif isinstance(value, dict) and part in value:
        value = value[part]
    else:
        print("missing"); sys.exit()
print(json.dumps(value))
PY
}
expect() { local got; got=$(field "$2"); [[ "$got" == "$3" ]] && ok "$1" || { echo "  $2: $got" >"$out"; bad "$1"; }; }
launched() { local label="$1"; shift; if launch "$@"; then ok "$label: launched"; else bad "$label: launch errored"; fi; }
# reserved: the ledger's reservation tokens, one per line.
reserved() {
  python3 - "$XDG_CACHE_HOME/nogging/usage/reservations/ledger.json" <<'PY'
import json, sys
try:
    entries = json.load(open(sys.argv[1]))
except FileNotFoundError:
    entries = {}
print("\n".join(sorted(entries)))
PY
}
nothing_started() {
  local label="$1"
  [[ -z "$(ls -A "$root/.nogging/state/sessions" 2>/dev/null || true)" ]] \
    && ok "$label: no record, settings or log" || bad "$label: session state left behind"
  grep -qF "new-session" "$TMUX_STUB_DIR/calls.log" 2>/dev/null \
    && bad "$label: tmux new-session reached" || ok "$label: no tmux session"
  [[ -z "$(reserved)" ]] && ok "$label: ledger empty" || bad "$label: reservation left in the ledger"
}
# refused <label> <exit code> <expected text> <args...>
refused() {
  local label="$1" code="$2" expect_text="$3" rc=0; shift 3
  launch "$@" || rc=$?
  [[ "$rc" == "$code" ]] && ok "$label: exit $code" || bad "$label: exit $rc, wanted $code"
  said "$label: names '$expect_text'" "$expect_text"
  nothing_started "$label"
}

THREE='{"schema_version": 1, "roles": {"lead": [
  {"agent": "pi", "backend": "tmux"}, {"agent": "codex", "backend": "tmux"}, {"agent": "claude", "backend": "tmux"}]}}'
TWO='{"schema_version": 1, "roles": {"lead": [
  {"agent": "codex", "backend": "tmux"}, {"agent": "claude", "backend": "tmux"}]}}'

# Pi-first command: preview, exclusive install, safe removal and fallback.
only_agents codex claude
new_root
"$nogg" route preset pi-first >"$out" 2>&1 && ok "preset: preview succeeds" || bad "preset: preview succeeds"
for role in lead specialist; do
  for tier in routine standard complex; do
    said "preset: conditional $role/$tier" "$role/$tier: conditional"
  done
done
said "preset: known missing Pi" "#1 pi: model="
said "preset: missing CLI skip" "known skip: binary-missing"
said "preset: checks" "authority, backend, model and provider readiness, and usage admission"
grep -q 'chosen:' "$out" && bad "preset: no chosen runtime" || ok "preset: no chosen runtime"
said "preset: planning unrouted" "planning: unrouted"
said "preset: orchestrator unrouted" "orchestrator: unrouted"
[[ ! -e "$root/.nogging/agent-routing.json" ]] && ok "preset: preview does not write" || bad "preset: preview does not write"
# Compare the exact read-only decision against the ordinary route over the same file.
only_agents pi codex claude
python3 - "$XDG_CACHE_HOME/nogging/usage/pi-zai.json" <<'PY'
import datetime as dt, json, pathlib, sys
p = pathlib.Path(sys.argv[1]); p.parent.mkdir(parents=True, exist_ok=True)
now = dt.datetime.now(dt.timezone.utc)
window = {'used_percent': 100, 'resets_at': (now + dt.timedelta(hours=2)).isoformat()}
p.write_text(json.dumps({'schema_version': 1, 'provider': 'zai', 'source': 'pi-extension',
                         'observed_at': now.isoformat(), 'plan_level': 'pro',
                         'windows': {'short': window, 'weekly': window}}))
PY
"$nogg" route preset pi-first --bead SPEC-route --tier standard >"$out" 2>&1 && ok "preset: exact preview" || bad "preset: exact preview"
cp "$out" "$work/preset-preview"
said "preset: Pi usage denied" "pi/tmux: usage-denied"
[[ ! -e "$root/.nogging/agent-routing.json" ]] && ok "preset: exact preview does not write" || bad "preset: exact preview does not write"
nothing_started "preset exact preview"
cp "$repo_root/templates/agent-routing.pi-first.json" "$root/.nogging/agent-routing.json"
"$nogg" route --role lead --bead SPEC-route --tier standard >"$work/route-preview" 2>&1
python3 - "$work/preset-preview" "$work/route-preview" <<'PY' && ok "preset: exact decision matches route" || bad "preset: exact decision matches route"
import sys
preset, route = (open(p).read() for p in sys.argv[1:])
lines = [line for line in route.splitlines() if line.startswith(('  chosen:', '  skipped:'))]
assert any(line.startswith('  chosen:') for line in lines), route
assert any('usage-denied' in line for line in lines), route
for line in lines:
    assert line in preset, line
PY
rm "$root/.nogging/agent-routing.json"
only_agents codex claude
"$nogg" route preset pi-first --write --bead SPEC-route --tier standard >"$out" 2>&1 && ok "preset: install" || bad "preset: install"
said "preset: install includes exact preview" "lead/standard:"
"$nogg" route preset remove >"$out" 2>&1 && [[ ! -e "$root/.nogging/agent-routing.json" ]] && ok "preset: unchanged preset removed" || bad "preset: unchanged preset removed"
"$nogg" route preset pi-first --write >"$out" 2>&1 && ok "preset: reinstall" || bad "preset: reinstall"
"$nogg" route check >"$out" 2>&1 && ok "preset: route check" || bad "preset: route check"
launched "preset fallback" --full-access
expect "preset fallback: Codex chosen" routing.chosen.agent '"codex"'
expect "preset fallback: Pi missing" routing.skipped.0.reason '"binary-missing"'
expect "preset fallback: Pi skipped" routing.skipped.0.agent '"pi"'
printf '\n ' >>"$root/.nogging/agent-routing.json"
before=$(sha256sum <"$root/.nogging/agent-routing.json")
rc=0; "$nogg" route preset pi-first --write >"$out" 2>&1 || rc=$?
[[ $rc -ne 0 && "$before" == "$(sha256sum <"$root/.nogging/agent-routing.json")" ]] && ok "preset: existing file preserved" || bad "preset: existing file preserved"
said "preset: refusal shows diff" "+++ pi-first preset"
rc=0; "$nogg" route preset remove >"$out" 2>&1 || rc=$?
[[ $rc -ne 0 && "$before" == "$(sha256sum <"$root/.nogging/agent-routing.json")" ]] && ok "preset: edited file kept" || bad "preset: edited file kept"
said "preset: names edited file" "$root/.nogging/agent-routing.json"

# --- routed launch: reasons in check order -----------------------------------
only_agents codex claude
new_root "$THREE"
launched binary-missing --full-access
has "binary-missing: entry 2 is Codex" "--agent codex"
expect "binary-missing: agent" agent '"codex"'
expect "binary-missing: mode" routing.mode '"routed"'
expect "binary-missing: role" routing.role '"lead"'
expect "binary-missing: file" routing.file "\"$root/.nogging/agent-routing.json\""
expect "binary-missing: chosen index" routing.chosen.index 2
expect "binary-missing: chosen agent" routing.chosen.agent '"codex"'
expect "binary-missing: chosen backend" routing.chosen.backend '"tmux"'
expect "binary-missing: skip index" routing.skipped.0.index 1
expect "binary-missing: skip agent" routing.skipped.0.agent '"pi"'
expect "binary-missing: skip backend" routing.skipped.0.backend '"tmux"'
expect "binary-missing: skip reason" routing.skipped.0.reason '"binary-missing"'
expect "binary-missing: skip detail" routing.skipped.0.detail '"pi is not on PATH"'
expect "binary-missing: skip_agents" routing.skip_agents '[]'
said "binary-missing: routing line" "routing=lead#2 codex/tmux; skipped #1 pi/tmux: binary-missing (pi is not on PATH)"
"$nogg" session list >"$out" 2>&1
said "binary-missing: list shows the route" "route=#2 skipped=#1:binary-missing"
grep -E '^(implement|write|update|create|close|add|remember)' "$BD_STUB_LOG" >"$out" \
  && bad "binary-missing: launch mutated a Bead" || ok "binary-missing: no Beads mutation"
export PATH="$work/agents:$base_path"

new_root '{"schema_version": 1, "roles": {"planning": [{"agent": "codex"}, {"agent": "antigravity"}]}}'
rc=0; "$nogg" session launch --role planning --planning-id rt --description routed >"$out" 2>&1 || rc=$?
[[ "$rc" == 1 ]] && ok "authority: exit 1" || bad "authority: exit $rc"
said "authority: names the reason" "#1 codex/tmux: authority"
nothing_started authority

new_root '{"schema_version": 1, "roles": {"lead": [
  {"agent": "codex", "backend": "tmux", "allow": [{"model": "gpt-not-in-the-table"}]},
  {"agent": "claude", "backend": "tmux"}]}}'
launched model-not-allowed --tier complex --full-access
expect "model-not-allowed: reason" routing.skipped.0.reason '"model-not-allowed"'
expect "model-not-allowed: Claude chosen" agent '"claude"'

# --- quota -------------------------------------------------------------------
new_root "$TWO"
codex_usage 99; claude_usage 99
refused quota-all 75 "#1 codex/tmux: usage-denied" --full-access
said "quota-all: lists the second entry" "#2 claude/tmux: usage-denied"
retry=$(python3 -c '
import datetime as dt, json, pathlib, sys
row = json.load(open(sys.argv[1]))
print(dt.datetime.fromtimestamp(row["rate_limits"]["five_hour"]["resets_at"], dt.timezone.utc).strftime("%Y-%m-%dT%H:%M"))
' "$XDG_CACHE_HOME/nogging/usage/claude.json")
said "quota-all: names the earliest retry" "retry after $retry"

# --- a project model override at launch -------------------------------------
new_root
patch_config 'cfg["tier_overrides"] = {"standard": {"claude": {"model": "claude-opus-5-5"}}}'
launched model-override --agent claude --tier standard --full-access
has "model override: the override reaches the runtime" "claude-opus-5-5"
expect "model override: tier model source" selection_tier_model_source '"project"'
expect "model override: effort stays the table's" selection_tier_effort_source '"table"'
new_root
patch_config 'cfg["tier_overrides"] = {"standard": {"claude": {"model": "claude-opus-5-5"}}}'
launched model-explicit --agent claude --tier standard --model claude-haiku-5-5 --full-access
has "explicit model: wins over the override" "claude-haiku-5-5"
expect "explicit model: requested model" requested_model '"claude-haiku-5-5"'
new_root
launched model-table --agent claude --tier standard --full-access
expect "no override: tier model source is the table" selection_tier_model_source '"table"'

# --- a routed Pi lead takes Pi's tier entry (pi-harness-parity TASK-PIH-004) ---
# No Z.ai usage probe: a stale snapshot stays unknown and is admitted with a warning.
export PI_NOGG_USAGE_PROBE=0
new_root '{"schema_version": 1, "roles": {"lead": [{"agent": "pi", "backend": "tmux"}]}}'
launched routed-pi --tier standard
has "routed Pi: the tier provider reaches Pi" "--provider zai"
has "routed Pi: the tier model reaches Pi" "--model glm-5.3-flash"
has "routed Pi: the tier thinking level reaches Pi" "--thinking medium"
expect "routed Pi: tier effort source" selection_tier_effort_source '"table"'
expect "routed Pi: requested provider" requested_provider '"zai"'
new_root '{"schema_version": 1, "roles": {"lead": [{"agent": "pi", "backend": "tmux",
  "models": {"standard": {"model": "glm-5.3-highspeed", "effort": "low"}}}]}}'
launched routed-pi-model --tier standard
has "routed Pi model: the entry's model reaches Pi" "--model glm-5.3-highspeed"
has "routed Pi model: the entry's level reaches Pi" "--thinking low"
expect "routed Pi model: tier effort source" selection_tier_effort_source '"route"'
expect "routed Pi model: the profile's provider (none) is kept" requested_provider 'null'
# A routed Pi entry may name its model's provider (pi-harness-parity TASK-PIH-011).
cat >"$work/agents/pi" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == --help ]] && { echo "  --session-id <id>"; exit 0; }
if [[ "${1:-} ${2:-}" == "auth check" ]]; then
  printf '%s\n' "$*" >>"${PI_AUTH_LOG:?}"
  for pair in ${PI_AUTH_STATES:-}; do [[ "${pair%%=*}" == "$4" ]] && { echo "${pair#*=}"; exit 0; }; done
  echo not_ready; exit 1
fi
exit 0
STUB
export PI_AUTH_LOG="$work/pi-auth.log"
new_root '{"schema_version": 1, "roles": {"lead": [{"agent": "pi", "backend": "tmux",
  "models": {"complex": {"model": "claude-opus-5-5", "provider": "anthropic"}}}]}}'
patch_config 'cfg["tier_overrides"] = {"complex": {"pi": {"providers": ["openai-codex", "zai"]}}}'
: >"$PI_AUTH_LOG"
launched routed-pi-provider --tier complex
has "routed Pi provider: the entry's provider reaches Pi" "--provider anthropic"
has "routed Pi provider: the entry's model reaches Pi" "--model claude-opus-5-5"
expect "routed Pi provider: its source is routing" requested_provider_source '"routing"'
[[ ! -s "$PI_AUTH_LOG" ]] && ok "routed Pi provider: no credential walk" || bad "routed Pi provider walked: $(cat "$PI_AUTH_LOG")"
# A routed Pi entry without its own model walks the tier's provider order.
new_root '{"schema_version": 1, "roles": {"lead": [{"agent": "pi", "backend": "tmux"}]}}'
patch_config 'cfg["tier_overrides"] = {"standard": {"pi": {"providers": ["openai-codex", "zai"]}}}'
: >"$PI_AUTH_LOG"
PI_AUTH_STATES="openai-codex=not_ready zai=ready" launched routed-pi-walk --tier standard
has "routed Pi walk: the first ready provider reaches Pi" "--provider zai"
expect "routed Pi walk: the skipped provider is recorded" skipped_providers.0.provider '"openai-codex"'
expect "routed Pi walk: its state is recorded" skipped_providers.0.state '"not_ready"'
expect "routed Pi walk: the order's source" requested_provider_source '"project"'
unset PI_NOGG_USAGE_PROBE PI_AUTH_LOG

# --- unrouted ----------------------------------------------------------------
new_root
launched unrouted --agent codex --full-access
expect "unrouted: no routing key" routing missing
"$nogg" session list >"$out" 2>&1
! grep -qF "route=" "$out" && ok "unrouted: list as before" || bad "unrouted: list shows a route"

exit "$fail"
