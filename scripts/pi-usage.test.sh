#!/usr/bin/env bash
# TASK-PXG-003 (openspec/changes/pi-extensions-glm-usage): `nogg usage --agent pi`
# (feature frozen). Offline, with a stub `pi`:
#   - the module unit tests (nogg_usage_zai_test.py);
#   - auth.json is never read;
#   - a Pi launch whose weekly window is over the cap exits 75 before any side effect.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

while IFS= read -r inherited; do
  case "$inherited" in
    NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_*|GIT_*|PI_*|XDG_*|*_PROXY|*_proxy) unset "$inherited" ;;
  esac
done < <(compgen -e)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
nogg="$here/nogg"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out" 2>/dev/null || true; fail=1; }

SENTINEL="sk-SENTINEL-pi-usage-0123456789abcdef"

python3 -I "$here/nogg_usage_zai_test.py" >"$out" 2>&1 && ok "Z.ai quota module unit tests" || bad "Z.ai quota module unit tests"

mkdir -p "$work/bin" "$work/home/pi-agent" "$work/cache"
# The stub pi records every call. Exit 1 / empty output model a missing key.
cat >"$work/bin/pi" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == auth && "${2:-}" == print-api-key ]]; then
  printf '%s\n' "$*" >>"${PI_STUB_LOG:?}"
  [[ -n "${PI_STUB_EXIT:-}" ]] && exit "$PI_STUB_EXIT"
  printf '%s\n' "${PI_STUB_KEY:-}"; exit 0
fi
[[ "${1:-}" == --help ]] && echo "  --session-id <id>"
exit 0
STUB
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "show" ]]; then printf '[{"id":"%s","title":"stub","labels":[]}]\n' "${2:-}"; exit 0; fi
if [[ "${1:-}" == "dep" && "${2:-}" == "list" ]]; then echo '[]'; exit 0; fi
echo "stub bd: refusing $*" >&2; exit 1
STUB
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
if [[ "$cmd" == new-session ]]; then a=("$@"); for i in "${!a[@]}"; do [[ "${a[i]}" == -s ]] && : >"$d/live-${a[i+1]}"; done; fi
case "$cmd" in has-session) [[ -e "$d/live-${2:-}" ]] || exit 1 ;; *) : ;; esac
STUB
chmod +x "$work/bin/"*
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; stub_agent_binaries "$work/bin"
export PATH="$work/bin:$PATH"
export HOME="$work/home" XDG_CACHE_HOME="$work/cache" PI_CODING_AGENT_DIR="$work/home/pi-agent" CODEX_HOME="$work/codex"
export PI_STUB_LOG="$work/pi.log"
: >"$PI_STUB_LOG"
snapshot="$XDG_CACHE_HOME/nogging/usage/pi-zai.json"

write_snapshot() {  # write_snapshot <age seconds> <short used> <weekly used> [reset hours short] [reset hours weekly]
  python3 - "$snapshot" "$@" <<'PY'
import datetime as dt, json, os, sys
path, age, short, weekly = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
rs = float(sys.argv[5]) if len(sys.argv) > 5 else 2
rw = float(sys.argv[6]) if len(sys.argv) > 6 else 72
now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
iso = lambda t: t.isoformat().replace('+00:00', 'Z')
os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
json.dump({'schema_version': 1, 'provider': 'zai', 'source': 'pi-extension', 'observed_at': iso(now - dt.timedelta(seconds=age)),
           'plan_level': 'pro', 'windows': {'short': {'used_percent': short, 'resets_at': iso(now + dt.timedelta(hours=rs))},
                                            'weekly': {'used_percent': weekly, 'resets_at': iso(now + dt.timedelta(hours=rw))}}},
          open(path, 'w'))
PY
}

# --- auth.json stays unread --------------------------------------------------
printf '{"defaultProvider":"anthropic"}\n' >"$PI_CODING_AGENT_DIR/settings.json"
printf '{"zai":{"key":"%s"}}\n' "$SENTINEL" >"$PI_CODING_AGENT_DIR/auth.json"
"$nogg" usage --agent pi --json >"$out"
python3 - "$out" <<'PY' && ok "other provider (settings defaultProvider): unknown, naming the provider" || bad "other provider"
import json, sys
r = json.load(open(sys.argv[1]))
assert r['status'] == 'unknown' and r['model_group'] is None, r
assert all(w['reason'] == 'no usage source for Pi provider anthropic' for w in r['windows']), r
PY
grep -qF "$SENTINEL" "$out" && bad "auth.json content leaked" || ok "auth.json is never read"

# --- launches ------------------------------------------------------------------
n=0
new_root() {
  n=$((n + 1)); root="$work/r$n"
  mkdir -p "$root/.nogging/state" "$root/scripts/hooks" "$root/openspec" "$root/.pi/extensions"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" "$repo_root/scripts/openspec-sandbox" \
     "$repo_root/scripts/nogg" "$repo_root/scripts/nogg_usage.py" "$repo_root/scripts/nogg_usage_zai.py" "$root/scripts/"
  cp -r "$repo_root/scripts/lib" "$root/scripts/lib"
  cp "$repo_root/.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/"
  git init -q "$root"
  cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$root/.nogging/"
  cp "$repo_root/templates/model-selection.json" "$root/.nogging/model-selection.json"
  copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
  python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg.pop("session_launch_profile", None); cfg.pop("session_launch_prompt", None); cfg.pop("usage_gate", None)
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
  export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/t$n"; mkdir -p "$TMUX_STUB_DIR"
}
rc=0
run_launch() {
  rc=0
  "$nogg" session launch --role lead --bead SPEC-pxg --cwd "$root" --agent pi --full-access "$@" >"$out" 2>&1 || rc=$?
}
no_side_effects() {
  [[ -z "$(ls -A "$root/.nogging/state/sessions" 2>/dev/null || true)" ]] \
    && ! grep -qF "new-session" "$TMUX_STUB_DIR/calls.log" 2>/dev/null \
    && ok "$1: no session record and no tmux session" || bad "$1: side effects left behind"
}

new_root; write_snapshot 120 10 99 2 48
run_launch --model zai/glm-5
[[ $rc -eq 75 ]] && grep -qF "weekly 99% used" "$out" && grep -qF "retry after" "$out" \
  && ok "Pi weekly over the cap: launch denied naming the weekly reset, exit 75" || bad "weekly denial (rc=$rc)"
no_side_effects "weekly denial"

exit $fail
