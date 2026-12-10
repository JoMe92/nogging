#!/usr/bin/env bash
# `nogg token-usage` CLI (TASK-TUC-005): one refusal through the real CLI, kept by
# test-slimming TASK-TSL-008 (an invalid window refuses with its remedy).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
err=$(mktemp)   # JSON assertions read stdout only; stderr is kept for failures
trap 'rm -f "$out" "$err"; rm -rf "$work"' EXIT

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "show" ]]; then
  printf '[{"id":"%s","title":"stub","labels":["openspec:change:demo-change","openspec:task:TASK-DEMO-001"]}]\n' "${2:-}"
  exit 0
fi
if [[ "${1:-}" == "dep" && "${2:-}" == "list" ]]; then echo '[]'; exit 0; fi
echo "stub bd: refusing $*" >&2; exit 1
STUB
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:-$(dirname "$0")/tmux-state}"; mkdir -p "$d"
if [[ "$cmd" == new-session ]]; then a=("$@"); for i in "${!a[@]}"; do [[ "${a[i]}" == -s ]] && : >"$d/live-${a[i+1]}"; done; fi
case "$cmd" in has-session) [[ -e "$d/live-${2:-}" ]] || exit 1 ;; *) : ;; esac
STUB
chmod +x "$work/bin/bd" "$work/bin/tmux"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; stub_agent_binaries "$work/bin"
export PATH="$work/bin:$PATH" HOME="$work/home"
# This suite may itself run inside a supervised session; start as a plain operator shell.
unset NOGG_SESSION_NAME NOGG_SESSION_ROLE NOGG_SESSION_AGENT NOGG_SESSION_ROOT NOGG_OPENSPEC_FENCE
mkdir -p "$HOME"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out" "$err"; fail=1; }
expect() { [[ "$2" == "$3" ]] && ok "$1" || { echo "  got: $2 want: $3" >"$out"; bad "$1"; }; }

make_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/scripts/hooks" "$r/openspec"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" \
     "$repo_root/scripts/openspec-sandbox" "$repo_root/scripts/nogg" "$r/scripts/"
  cp -r "$repo_root/scripts/lib" "$r/scripts/lib"
  git init -q -b develop "$r"
  git -C "$r" -c user.name=Test -c user.email=test@example.org commit -q --allow-empty -m init
  cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$r/.nogging/"
  cp "$repo_root/templates/model-selection.json" "$r/.nogging/model-selection.json"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  python3 - "$r/.nogging/config.json" "$r/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg.pop("session_launch_profile", None); cfg.pop("session_launch_prompt", None)
json.dump(cfg, open(sys.argv[2], "w"), indent=2)
PY
}
j() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"d": d}))' "$out" "$1"; }

root="$work/repo"; make_root "$root"; export NOGGING_ROOT="$root"

# --- refusals ------------------------------------------------------------------
refuse() {
  local label="$1" text="$2"; shift 2
  if "$nogg" token-usage "$@" >"$out" 2>&1; then bad "$label should refuse"
  else grep -qF -- "$text" "$out" && ok "$label refused with remedy" || bad "$label refusal text"; fi
}
# One refusal stays (test-slimming TASK-TSL-008): the window must carry both ends.
refuse "half window" "both --from and --to" report --from 2026-10-11

exit "$fail"
