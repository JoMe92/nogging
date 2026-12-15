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

# --- a windowed report answers as a full scan (TASK-AIR-001) ------------------
if command -v dolt >/dev/null; then
  python3 - "$root" <<'PY'
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1] + "/scripts/lib")
from token_usage_store import Store
store = Store(Path(sys.argv[1]), lambda _: {"state_dir": sys.argv[1] + "/.nogging/state"})
store.initialize()
def usage(event, when, tokens, ordinal=0):
    return ("usage_events", dict(source_id="claude:conv", event_id=event, revision=f"r{ordinal}",
            source_ordinal=ordinal, source_timestamp=when, runtime="claude", model="m",
            input_tokens=tokens, output_tokens=1))
store.append([usage("old", "2026-10-01T09:00:00Z", 1), usage("in", "2026-10-11T09:00:00Z", 10),
              usage("moved", "2026-10-01T09:00:00Z", 100), usage("moved", "2026-10-11T23:59:59Z", 1000, 1),
              usage("untimed", None, 5)])
PY
  if "$nogg" token-usage report --from 2026-10-05 --to 2026-10-12 --group-by day --json >"$out" 2>"$err"; then
    python3 - "$root" "$out" <<'PY' && ok "windowed report equals the full scan" || bad "windowed report equals the full scan"
import datetime as dt, json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1] + "/scripts/lib")
import token_usage_report as rep
from token_usage_store import Store
store = Store(Path(sys.argv[1]), lambda _: {"state_dir": sys.argv[1] + "/.nogging/state"})
meta, facts = rep.load_facts(store)
lo, hi = rep.window("2026-10-05", "2026-10-12", dt.datetime.now(dt.timezone.utc))
want, got = rep.report(facts, meta, lo, hi, "day", {}, dt.datetime.now(dt.timezone.utc)), json.load(open(sys.argv[2]))
assert got["rows"] == want["rows"] and got["coverage"]["events_in_window"] == 2, got
assert got["coverage"]["untimed_events"] == 1 and got["rows"][0]["tokens"]["input_tokens"] == 1010, got
PY
  else bad "windowed report ran"; fi

  # --- a stalled import shows its age; doctor WARNs past 24 hours (TASK-AIR-002) ---
  spool="$root/.nogging/state/token-usage/collector/spool"; mkdir -p "$spool"
  spool_at() { python3 -c 'import sys,time; print(f"{int((time.time()-float(sys.argv[1]))*1e9):020d}")' "$1"; }
  echo '{"records": [], "owners": {}}' >"$spool/$(spool_at 7200)-a.json"
  "$nogg" token-usage status --json >"$out" 2>"$err" || true
  expect "status reports the oldest pending age" "$(j 'd["pending"]["oldest_pending_age_seconds"] // 3600')" 2
  "$nogg" doctor >"$out" 2>&1 || true
  grep -q '^NOTE .*spooled batch(es) pending import.*oldest waiting 2h' "$out" && ! grep -q '^WARN .*usage import stalled' "$out" \
    && ok "doctor: only a NOTE below 24 hours" || bad "doctor: only a NOTE below 24 hours"
  echo '{"records": [], "owners": {}}' >"$spool/$(spool_at 90000)-b.json"
  "$nogg" doctor >"$out" 2>&1 || true
  grep -q '^WARN .*usage import stalled: the oldest of 2 spooled batch(es) has waited 1d 1h' "$out" \
    && ok "doctor WARNs for a batch older than 24 hours" || bad "doctor WARNs for a batch older than 24 hours"
  rm -rf "$spool"

  # --- compaction sizes in compact, status and doctor (TASK-AIT-001) -----------
  if "$nogg" token-usage compact >"$out" 2>"$err" && grep -q '^usage store compacted: [0-9.]* MB -> [0-9.]* MB in ' "$out"; then
    ok "compact prints the size before and after"; else bad "compact prints the size before and after"; fi
  "$nogg" token-usage status --json >"$out" 2>"$err" || true
  expect "status shows the size after the last compaction" "$(j 'd["compacted_size_bytes"] == d["size_bytes"] > 0')" True
  "$nogg" token-usage status >"$out" 2>"$err" || true
  grep -q '^  size: .* MB on disk, after last compaction .* MB' "$out" && ok "status text shows the sizes" \
    || bad "status text shows the sizes"
  "$nogg" doctor >"$out" 2>&1 || true
  ! grep -q 'token-usage compact' "$out" && ok "doctor is silent below four times the threshold" \
    || bad "doctor is silent below four times the threshold"
  python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1])); cfg["token_usage_compact_mb"] = 0.0001
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
  echo '{"size_after": 0}' >"$root/.nogging/state/token-usage/compaction.json"
  "$nogg" doctor >"$out" 2>&1 || true
  grep -q '^NOTE .*more than four times token_usage_compact_mb.*run `nogg token-usage compact`' "$out" \
    && ok "doctor names the compact command past four times the threshold" \
    || bad "doctor names the compact command past four times the threshold"
fi

exit "$fail"
