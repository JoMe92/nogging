#!/usr/bin/env bash
# Parity of the command floor across runtimes (harness-refresh TASK-HRF-001).
#
# `FLOOR_COMMANDS` in scripts/nogg is the one canonical list. This test feeds it
# to every matcher that runs in-process (the Pi guard, the Antigravity guard)
# and checks that the rule files hold it: the effective Claude settings of a
# `restricted` and a `trusted` launch, and the Codex execution-policy file. It
# tests the rules, not Claude's or Codex's own matcher. tmux and bd are stubbed
# and no agent is started.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "show" ]]; then printf '[{"id":"%s","title":"stub bead"}]\n' "${2:-}"; exit 0; fi
if [[ "${1:-}" == "dep" ]]; then echo '[]'; exit 0; fi
exit 1
STUB
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?TMUX_STUB_DIR unset}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
arg_after() { local flag="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$flag" ]] && { printf '%s' "$2"; return; }; shift; done; }
case "$cmd" in
  new-session)
    name="$(arg_after -s "$@")"
    # metadata AND log must already exist on disk before the child is exec'd
    ls "$NOGGING_ROOT"/.nogging/state/sessions/*.json >/dev/null 2>&1 \
      || { echo "tmux stub: no metadata record before exec" >&2; exit 90; }
    ls "$NOGGING_ROOT"/.nogging/state/sessions/*.log  >/dev/null 2>&1 \
      || { echo "tmux stub: no log file before exec" >&2; exit 91; }
    touch "$d/sess-$name"
    if [[ -n "${TMUX_STUB_FAST_EXIT:-}" ]]; then
      env_args=()
      while [[ $# -gt 0 ]]; do
        if [[ "$1" == "--" ]]; then shift; break; fi
        if [[ "$1" == "-e" ]]; then env_args+=("$2"); shift; fi
        shift
      done
      env "${env_args[@]}" "$@" >/dev/null 2>/dev/null || true
      rm -f "$d/sess-$name"
    fi ;;
  has-session)
    [[ -n "${TMUX_STUB_ALL_COLLIDE:-}" ]] && exit 0
    name="$(arg_after -t "$@")"; [[ -f "$d/sess-$name" ]] ;;
  list-sessions)
    for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  send-keys)
    name="$(arg_after -t "$@")"
    [[ -z "${TMUX_STUB_IGNORE_SIGINT:-}" ]] && rm -f "$d/sess-$name" ;;
  kill-session)
    name="$(arg_after -t "$@")"; rm -f "$d/sess-$name" ;;
  kill-server) rm -f "$d"/sess-* ;;
  pipe-pane)
    if [[ -n "${TMUX_STUB_FAIL_PIPE:-}" ]]; then
      echo 'injected pipe-pane failure' >&2; exit 42
    fi
    if [[ -n "${TMUX_STUB_FAST_EXIT:-}" ]]; then
      echo 'cannot find pane' >&2; exit 1
    fi ;;
  attach) : ;;
  *) : ;;
esac
STUB
chmod +x "$work/bin/bd" "$work/bin/tmux"
export PATH="$work/bin:$PATH"

# The canonical list, one command per line (the fork bomb printed last).
python3 - "$nogg" >"$work/floor.txt" <<'PY'
import sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("parity_nogg", sys.argv[1]).load_module()
for cmd in m.FLOOR_COMMANDS:
    print(cmd.replace("mkfs.*", "mkfs.ext4"))
print(m.FLOOR_FORK_BOMB)
PY
[[ "$(wc -l <"$work/floor.txt")" -ge 14 ]] && ok "the canonical list has every spelling" || bad "the canonical list is short"

# --- Guards refuse every canonical spelling ---------------------------------
python3 - "$repo_root/scripts/hooks/agy-guard" "$work/floor.txt" <<'PY' && ok "the Antigravity guard refuses every canonical spelling" || bad "the Antigravity guard missed a spelling"
import sys
from importlib.machinery import SourceFileLoader
g = SourceFileLoader("parity_agy", sys.argv[1]).load_module()
missed = [c for c in open(sys.argv[2]).read().splitlines() if not g.floor(c + " target")]
if missed:
    print("missed:", missed); sys.exit(1)
PY

# The Pi guard is TypeScript: it needs node able to strip types. Without it the
# check is reported as SKIP (never as ok), and it fails under CI, where the
# runner provides node.
skip_pi() {
  if [[ -n "${CI:-}" ]]; then bad "the Pi guard check cannot run under CI: $1"
  else echo "SKIP - the Pi guard check did not run: $1"; fi
}
if command -v node >/dev/null 2>&1; then
  cat >"$work/pi.mjs" <<'NODE'
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
let mod;
try { mod = await import(pathToFileURL(process.argv[2]).href); }
catch (e) { console.log("IMPORT_FAILED"); process.exit(2); }
const missed = readFileSync(process.argv[3], "utf8").split("\n").filter(Boolean)
  .filter((c) => !mod.matchesFloor(c + " target"));
if (missed.length) { console.log("missed: " + missed.join(" | ")); process.exit(1); }
NODE
  rc=0; node "$work/pi.mjs" "$repo_root/.pi/extensions/nogging-guard.ts" "$work/floor.txt" >"$work/pi.out" 2>&1 || rc=$?
  if [[ $rc -eq 0 ]]; then ok "the Pi guard refuses every canonical spelling"
  elif [[ $rc -eq 2 ]]; then skip_pi "this node cannot load TypeScript"
  else bad "the Pi guard missed a spelling: $(cat "$work/pi.out")"; fi

  # The deny list cannot drift (pi-harness-parity Decision 2): every Bash deny of
  # the restricted Claude profile is refused by the Pi guard under restricted
  # authority, read from restricted.json itself.
  cat >"$work/pi-restricted.mjs" <<'NODE'
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
let mod;
try { mod = await import(pathToFileURL(process.argv[2]).href); }
catch (e) { console.log("IMPORT_FAILED"); process.exit(2); }
const env = { NOGG_SESSION_NAME: "sf-parity", NOGG_SESSION_AUTHORITY: "restricted" };
const denies = JSON.parse(readFileSync(process.argv[3], "utf8")).permissions.deny
  .map((entry) => /^Bash\((.*?)(?::\*)?\)$/.exec(entry)).filter(Boolean).map((m) => m[1]);
if (denies.length < 10) { console.log("too few Bash denies read: " + denies.join(", ")); process.exit(1); }
const missed = denies.filter((cmd) => !mod.shellRefusal(cmd + " target", env));
if (missed.length) { console.log("the guard allows: " + missed.join(" | ")); process.exit(1); }
NODE
  rc=0; node "$work/pi-restricted.mjs" "$repo_root/.pi/extensions/nogging-guard.ts" \
    "$repo_root/.nogging/launch-profiles/restricted.json" >"$work/pi.out" 2>&1 || rc=$?
  if [[ $rc -eq 0 ]]; then ok "the Pi guard refuses every Bash deny of restricted.json under restricted authority"
  elif [[ $rc -eq 2 ]]; then skip_pi "this node cannot load TypeScript"
  else bad "the deny list drifted: $(cat "$work/pi.out")"; fi
  # A deny added to restricted.json alone fails the check, naming the command.
  python3 - "$repo_root/.nogging/launch-profiles/restricted.json" "$work/drifted.json" <<'PY'
import json, sys
profile = json.load(open(sys.argv[1]))
profile["permissions"]["deny"].append("Bash(npm publish:*)")
json.dump(profile, open(sys.argv[2], "w"))
PY
  rc=0; node "$work/pi-restricted.mjs" "$repo_root/.pi/extensions/nogging-guard.ts" "$work/drifted.json" >"$work/pi.out" 2>&1 || rc=$?
  if [[ $rc -eq 2 ]]; then skip_pi "this node cannot load TypeScript"
  elif [[ $rc -eq 1 ]] && grep -qF "npm publish" "$work/pi.out"; then ok "The deny list cannot drift: a deny missing from the guard fails, naming it"
  else bad "a drifted deny list passed: $(cat "$work/pi.out")"; fi
else
  skip_pi "node is not installed"
fi

# --- Rule files hold the whole list ------------------------------------------
root="$work/repo"
mkdir -p "$root/.nogging/state" "$root/scripts" "$root/openspec"
cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" "$repo_root/scripts/openspec-sandbox" "$root/scripts/"
git init -q "$root"
cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$root/.nogging/"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg.pop("session_launch_profile", None); cfg.pop("session_launch_prompt", None)
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
export NOGGING_ROOT="$root" BD_KNOWN="SPEC-fp1" TMUX_STUB_DIR="$work/tmux"
mkdir -p "$TMUX_STUB_DIR"
for profile in restricted trusted; do
  "$nogg" session launch --role lead --bead SPEC-fp1 --profile "$profile" >"$work/launch.out" 2>&1 \
    || { bad "$profile launch failed: $(tail -3 "$work/launch.out")"; continue; }
  settings=$(ls -t "$root"/.nogging/state/sessions/*.settings.json | head -1)
  cp "$settings" "$work/$profile.settings.json"
  rm -f "$root"/.nogging/state/sessions/*
done

python3 - "$nogg" "$work" "$repo_root/.codex/rules/nogging.rules" "$repo_root/.nogging/launch-profiles" <<'PY' && ok "the rule files hold the whole list" || bad "a rule file is missing a floor command"
import json, re, sys, pathlib
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("parity_rules", sys.argv[1]).load_module()
work, rules, profiles = pathlib.Path(sys.argv[2]), open(sys.argv[3]).read(), pathlib.Path(sys.argv[4])
problems = []
for name in ("restricted", "trusted"):
    deny = json.load(open(work / f"{name}.settings.json"))["permissions"]["deny"]
    for cmd in m.FLOOR_COMMANDS:
        if f"Bash({cmd}:*)" not in deny:
            problems.append(f"{name} settings lack {cmd}")
# Codex: only an uncommented `prefix_rule(pattern=[...], decision="forbidden")`
# line counts, and the pattern must be exactly the spelling's words.
forbidden = set()
for line in rules.splitlines():
    found = re.fullmatch(r'prefix_rule\(pattern=(\[.*\]), decision="forbidden"(?:, justification="[^"]*")?\)\s*', line)
    if found:
        try:
            forbidden.add(json.dumps(json.loads(found.group(1))))
        except ValueError:
            pass
def has_rule(words):
    return json.dumps(words) in forbidden
mkfs_alternatives = {w for p in forbidden for w in json.loads(p)[0] if json.loads(p) and isinstance(json.loads(p)[0], list)}
for cmd in m.FLOOR_COMMANDS:
    words = cmd.split()
    if cmd == "mkfs.*":
        ok_rule = "mkfs.ext4" in mkfs_alternatives
    elif cmd == "mkfs":
        ok_rule = "mkfs" in mkfs_alternatives
    else:
        ok_rule = has_rule(words)
    if not ok_rule:
        problems.append(f"codex rules lack a forbidden rule for {cmd}")
if not has_rule(m.FLOOR_FORK_BOMB.split()):
    problems.append("codex rules lack a forbidden rule for the fork bomb")
# No shipped profile repeats a floor entry in another spelling.
floor_words = {c.split()[0] for c in m.FLOOR_COMMANDS}
for path in sorted(profiles.glob("*.json")):
    for entry in json.load(open(path)).get("permissions", {}).get("deny", []):
        match = re.match(r"^Bash\((\S+)", entry)
        if match and match.group(1).rstrip(":*") in floor_words | {"mkfs.*"}:
            problems.append(f"{path.name} repeats floor entry {entry}")
if problems:
    print("\n".join(problems)); sys.exit(1)
PY

# --- The orchestrator exception is unchanged -----------------------------------
"$nogg" session launch --role orchestrator --profile orchestrator >/dev/null 2>&1 \
  || bad "orchestrator launch failed"
settings=$(ls -t "$root"/.nogging/state/sessions/*.settings.json | head -1)
python3 - "$settings" "$nogg" <<'PY' && ok "the orchestrator settings deny none of the floor commands" || bad "the orchestrator settings deny a floor command"
import json, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("parity_orc", sys.argv[2]).load_module()
deny = json.load(open(sys.argv[1]))["permissions"].get("deny", [])
hit = [e for e in m.FLOOR_DENY if e in deny]
if hit:
    print(hit); sys.exit(1)
PY

# --- The GitHub CLI is denied under restricted ------------------------------------
python3 - "$work/restricted.settings.json" "$work/trusted.settings.json" <<'PY' && ok "the GitHub CLI is denied with curl, wget and WebFetch under restricted" || bad "restricted does not deny the GitHub CLI"
import json, sys
deny = json.load(open(sys.argv[1]))["permissions"]["deny"]
assert all(e in deny for e in ("Bash(gh:*)", "Bash(curl:*)", "Bash(wget:*)", "WebFetch")), deny
assert "Bash(gh:*)" not in json.load(open(sys.argv[2]))["permissions"].get("deny", [])
PY

[[ $fail -eq 0 ]] && echo "all floor-parity checks passed" || exit 1
