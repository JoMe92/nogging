#!/usr/bin/env bash
# Pi token usage through the real CLI (TASK-PIH-005, medium): a stopped Pi
# session whose record names its session file is collected by
# `nogg token-usage collect` and shown by `report` with its runtime, provider,
# model and tier; a second collection adds nothing; a Pi record without a
# recorded session ID is reported unsupported. The token store lives in the
# temporary repository's state directory.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
err=$(mktemp)   # JSON assertions read stdout only; stderr is kept for failures
trap 'rm -f "$out" "$err"; rm -rf "$work"' EXIT
command -v dolt >/dev/null 2>&1 || { echo "ok   - dolt not installed; Pi usage CLI checks skipped"; exit 0; }

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "show" ]]; then printf '[{"id":"%s","title":"stub"}]\n' "${2:-}"; exit 0; fi
if [[ "${1:-}" == "dep" ]]; then echo '[]'; exit 0; fi
exit 1
STUB
printf '#!/usr/bin/env bash\nexit 0\n' >"$work/bin/tmux"
chmod +x "$work/bin/bd" "$work/bin/tmux"
export PATH="$work/bin:$PATH" HOME="$work/home" DOLT_ROOT_PATH="$work/dolt-home"
unset NOGG_SESSION_NAME NOGG_SESSION_ROLE NOGG_SESSION_AGENT NOGG_SESSION_ROOT NOGG_OPENSPEC_FENCE
unset PI_CODING_AGENT_DIR PI_CODING_AGENT_SESSION_DIR
mkdir -p "$HOME" "$DOLT_ROOT_PATH"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out" "$err"; fail=1; }
expect() { [[ "$2" == "$3" ]] && ok "$1" || { echo "  got: $2 want: $3" >>"$err"; bad "$1"; }; }
j() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"d": d}))' "$out" "$1"; }

root="$work/repo"
mkdir -p "$root/.nogging/state/sessions" "$root/scripts"
cp "$repo_root/scripts/nogg" "$root/scripts/"
cp -r "$repo_root/scripts/lib" "$root/scripts/lib"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
git init -q -b develop "$root"
git -C "$root" -c user.name=Test -c user.email=test@example.org commit -q --allow-empty -m init
export NOGGING_ROOT="$root"
nogg="$root/scripts/nogg"

sid=0b9f6a52-3c1d-4e7a-9f20-6d8e1c2b4a10
sessions="$HOME/.pi/agent/sessions/--work-repo--"
mkdir -p "$sessions"
file="$sessions/2026-12-12T10-00-00-000Z_$sid.jsonl"
cp "$repo_root/scripts/fixtures/pi/sessions/2026-12-12T10-00-00-000Z_$sid.jsonl" "$file"
# A second file of another session in the same directory is not counted.
other="$sessions/2026-12-12T10-30-00-000Z_1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5.jsonl"
sed "s/$sid/1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5/" "$file" >"$other"

record() {  # record <name> [pi_session_id]
  python3 - "$root/.nogging/state/sessions/$1.json" "$1" "$file" "${2:-}" <<'PY'
import json, sys
path, name, file, sid = sys.argv[1:5]
rec = {"name": name, "role": "lead", "agent": "pi", "state": "stopped", "profile": "trusted",
       "bead_id": "SPEC-pi1", "working_dir": "/work/repo",
       "started_at": "2026-12-12T09:00:00+00:00", "ended_at": "2026-12-12T11:00:00+00:00",
       "exit_reason": "stopped by operator", "usage_segment_id": f"seg-{name}",
       "usage_started_at": "2026-12-12T09:00:00.000000+00:00",
       "usage_attribution": [{"at": "2026-12-12T09:00:00.000000+00:00", "task_id": "TASK-PI-1",
                              "bead_id": "SPEC-pi1", "change_id": "change-pi", "role": "lead",
                              "complexity": "standard", "complexity_source": "selection_tier",
                              "vocabulary_version": "1", "requested_model": "zai/glm-5.3"}]}
if sid:
    rec.update(pi_session_id=sid, pi_session_file=file)
json.dump(rec, open(path, "w"))
PY
}
record pi-lead "$sid"
record pi-unrecorded

"$nogg" token-usage collect --json >"$out" 2>"$err" && ok "collect runs" || bad "collect"
expect "the Pi session is collected from its own file" \
  "$(j 'd["sessions"]["pi-lead"]["diagnostics"], d["sessions"]["pi-unrecorded"]["diagnostics"], d["error"]')" \
  "({}, {'unsupported_source': 1}, None)"
"$nogg" token-usage collect --json >"$out" 2>"$err" && expect "a second collection adds nothing" "$(j 'd["spooled"]')" "0" \
  || bad "second collect"

"$nogg" token-usage report --from 2026-12-12 --to 2026-12-13 --group-by session --json >"$out" 2>"$err" \
  || bad "report"
expect "report shows the Pi session with its runtime, tier, Bead and every billed entry once" \
  "$(j '[(r["runtime"], [a["complexity"] for a in r["attribution"]], [a["bead_id"] for a in r["attribution"]], r["events"]) for r in d["rows"] if r.get("session") == "pi-lead"]')" \
  "[('pi', ['standard'], ['SPEC-pi1'], 8)]"
expect "report names the response model, else the model, and leaves an unproven model unknown" \
  "$(j 'sorted((m, v["events"]) for r in d["rows"] for m, v in r["by_model"].items())')" \
  "[('glm-5.3', 5), ('glm-5.3-20261201', 1), ('unknown', 2)]"
expect "another session's file in the same directory is not counted" "$(j 'sum(r["events"] for r in d["rows"])')" "8"
"$nogg" token-usage report --from 2026-12-12 --to 2026-12-13 --group-by session --runtime pi --provider zai \
  --json >"$out" 2>"$err" && expect "the provider is recorded" "$(j 'sum(r["events"] for r in d["rows"])')" "6" \
  || bad "provider report"

# SPEC-p2qe: /clone moves the session into a new file whose header names the
# recorded one, and the readiness marker reports it. Its new turn counts once,
# its copied entries never, also after the marker is gone (Pi removes it on quit).
clone_id=2d9a8b6c-4e3f-4a0b-9c5d-7e8f9a0b1c2d
clone="$sessions/2026-12-12T10-20-00-000Z_$clone_id.jsonl"
{
  printf '{"type":"session","version":3,"id":"%s","timestamp":"2026-12-12T10:20:00.000Z","cwd":"/work/repo","parentSession":"%s"}\n' \
    "$clone_id" "$file"
  tail -n +2 "$file"
  printf '%s\n' '{"type":"message","id":"c0000001","parentId":"a000000e","timestamp":"2026-12-12T10:21:00.000Z","message":{"role":"assistant","content":[],"provider":"zai","model":"glm-5.3","usage":{"input":2431,"output":5,"cacheRead":10624,"cacheWrite":0,"totalTokens":13060}}}'
} >"$clone"
inbox="$root/.nogging/state/sessions/pi-lead.pi-inbox"
mkdir -p "$inbox"
(umask 077; printf '{"protocol":1,"pid":999999,"start_time":"1","pi_session_id":"%s","session_file":"%s","written_at":"2026-12-12T10:20:01.000Z"}\n' \
  "$clone_id" "$clone" >"$inbox/ready.json")
"$nogg" token-usage collect --json >"$out" 2>"$err" && expect "the clone's new turn is collected" "$(j 'd["spooled"]')" "1" \
  || bad "clone collect"
expect "the record keeps the clone it followed" \
  "$(python3 -c 'import json,sys; print([f["id"] for f in json.load(open(sys.argv[1]))["pi_followed_sessions"]])' \
       "$root/.nogging/state/sessions/pi-lead.json")" "['$clone_id']"
rm "$inbox/ready.json"
"$nogg" token-usage collect --json >"$out" 2>"$err" && expect "without the marker nothing is added or lost" "$(j 'd["spooled"]')" "0" \
  || bad "collect without the marker"
"$nogg" token-usage report --from 2026-12-12 --to 2026-12-13 --group-by session --json >"$out" 2>"$err" \
  || bad "clone report"
expect "the session counts its own file and its clone's turn once" \
  "$(j '[r["events"] for r in d["rows"] if r.get("session") == "pi-lead"]')" "[9]"

exit "$fail"
