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
        if m.floor_deny_entry(cmd) not in deny:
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

# --- The tracked project settings hold the floor, so a chat T3 starts has it (TASK-TCO-001) ---
# The Claude spelling of every floor command and the secret read denies sit in the tracked
# .claude/settings.json, the same list the installer merges into a consumer's file. A copy that
# lacks a floor spelling or a secret deny, or that carries a rule Claude Code reports as dead or a
# deny of T3's worktrees, fails and names the rule.
cat >"$work/tracked-denies.py" <<'PY'
import json, re, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("parity_tracked", sys.argv[1]).load_module()
deny = json.load(open(sys.argv[2])).get("permissions", {}).get("deny", [])
installer = json.loads(sys.argv[3])
problems = [f"tracked settings lack {e}" for e in m.FLOOR_DENY if e not in deny]
for tool in ("Read", "Edit"):
    for path in ("~/.t3/userdata/**", "~/.local/state/nogging/bytecode.key", "**/.nogging/state/console/**"):
        if f"{tool}({path})" not in deny:
            problems.append(f"tracked settings lack {tool}({path})")
problems += [f"tracked settings carry a dead rule {e}" for e in deny
             if e.startswith(("Write(", "MultiEdit(")) or (e.startswith("Bash(") and re.search(r"\*:\*\)$", e))]
problems += [f"tracked settings deny T3 worktrees: {e}" for e in deny if ".t3/worktrees" in e]
# The installer's list is the tracked list: one source.
problems += [f"installer list lacks {e}" for e in deny if e not in installer]
problems += [f"tracked settings lack installer rule {e}" for e in installer if e not in deny]
if problems:
    print("\n".join(problems)); sys.exit(1)
PY
installer_rules=$(node -e 'process.stdout.write(JSON.stringify(require(process.argv[1]).CLAUDE_DENY_RULES))' "$repo_root/bin/lib/merge.js")
python3 "$work/tracked-denies.py" "$nogg" "$repo_root/.claude/settings.json" "$installer_rules" >"$work/tracked.out" 2>&1 \
  && ok "the tracked project settings deny every floor spelling and the secret reads, as the installer does" \
  || bad "the tracked settings drifted: $(cat "$work/tracked.out")"
python3 - "$repo_root/.claude/settings.json" "$work/drifted-settings.json" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
s["permissions"]["deny"] = [e for e in s["permissions"]["deny"] if e not in ("Bash(sudo:*)", "Read(~/.t3/userdata/**)")]
json.dump(s, open(sys.argv[2], "w"))
# A copy that carries the dead spellings Claude Code reports as never matching.
s["permissions"]["deny"] += ["Bash(mkfs.*:*)", "Write(**/.nogging/state/console/**)", "MultiEdit(openspec/**)"]
json.dump(s, open(sys.argv[2] + ".dead", "w"))
PY
rc=0; python3 "$work/tracked-denies.py" "$nogg" "$work/drifted-settings.json" "$installer_rules" >"$work/tracked.out" 2>&1 || rc=$?
[[ $rc -ne 0 ]] && grep -qF "Bash(sudo:*)" "$work/tracked.out" && grep -qF "Read(~/.t3/userdata/**)" "$work/tracked.out" \
  && ok "a floor spelling or secret deny missing from the tracked settings fails, naming it" \
  || bad "a drifted tracked settings file passed: $(cat "$work/tracked.out")"
rc=0; python3 "$work/tracked-denies.py" "$nogg" "$work/drifted-settings.json.dead" "$installer_rules" >"$work/tracked.out" 2>&1 || rc=$?
[[ $rc -ne 0 ]] && grep -qF "dead rule Bash(mkfs.*:*)" "$work/tracked.out" && grep -qF "dead rule Write(" "$work/tracked.out" && grep -qF "dead rule MultiEdit(" "$work/tracked.out" \
  && ok "a dead deny spelling in the tracked settings fails, naming it" \
  || bad "a tracked settings file with dead rules passed: $(cat "$work/tracked.out")"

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

# --- The Codex orchestrator keeps its floor under host access (TASK-DRO-003) -----
# Its own fixture: tmux records the wrapper argv, the test runs the wrapper, and a
# stub codex records its own argv. A scratch rule file carries a harmless sentinel;
# the rule files and the user-global Codex configuration must keep their hashes.
cx="$work/codex-host"; croot="$cx/repo"
mkdir -p "$cx/bin" "$croot/scripts" "$croot/.nogging/state" "$croot/.codex/rules" "$croot/openspec" \
  "$cx/codex-home/rules"
cp "$here/nogg" "$here/nogg_usage.py" "$here/session-launch" "$here/session-log-writer" "$here/openspec-sandbox" "$croot/scripts/"
cp -r "$here/lib" "$croot/scripts/lib"
cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$croot/.nogging/"
copy_host_config "$repo_root/.nogging/config.json" "$croot/.nogging/config.json"
cp "$repo_root/.codex/rules/nogging.rules" "$croot/.codex/rules/"
printf 'prefix_rule(pattern=["nogg-floor-sentinel"], decision="forbidden")\n' >"$croot/.codex/rules/sentinel.rules"
printf 'prefix_rule(pattern=["nogg-user-sentinel"], decision="forbidden")\n' >"$cx/codex-home/rules/user.rules"
printf '[projects."%s"]\ntrust_level = "trusted"\n' "$croot" >"$cx/codex-home/config.toml"
git init -q "$croot"
cat >"$cx/bin/tmux" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if args[:1] == ["-L"]: args = args[2:]
live = lambda flag: os.environ["CX_TMUX"] + ".live-" + args[args.index(flag) + 1]
if args[:1] == ["has-session"]: sys.exit(0 if os.path.exists(live("-t")) else 1)
if args[:1] == ["list-sessions"]: sys.exit(1)
if args[:1] == ["new-session"]:
    open(live("-s"), "w").close()
    json.dump(args[args.index("--") + 1:], open(os.environ["CX_TMUX"], "w"))
STUB
# `codex execpolicy check` is a small prefix matcher over the forbidden rules of the
# given files (a malformed file fails, as Codex's own does); the real matcher is
# exercised below when this host has Codex.
cat >"$cx/bin/codex" <<'STUB'
#!/usr/bin/env python3
import json, os, re, sys
args = sys.argv[1:]
if args == ["--help"]:
    print("Usage: codex [OPTIONS]\n  --cd <DIR>\n  --sandbox <MODE>\n  --ask-for-approval <POLICY>\n  -c, --config <key=value>")
    sys.exit(0)
if args[:2] == ["execpolicy", "check"]:
    rest, files = args[2:], []
    while rest and rest[0] == "--rules":
        files.append(rest[1]); rest = rest[2:]
    tokens = rest[1:] if rest[:1] == ["--"] else rest
    rules = []
    for path in files:
        for line in open(path).read().splitlines():
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            found = re.fullmatch(r'prefix_rule\(pattern=(\[.*\]), decision="(\w+)"(?:, justification="[^"]*")?\)\s*', line)
            if not found:
                print(f"Error: failed to parse policy at {path}", file=sys.stderr); sys.exit(1)
            rules.append((json.loads(found.group(1)), found.group(2)))
    def hit(pattern):
        return len(tokens) >= len(pattern) and all(
            tok in (part if isinstance(part, list) else [part]) for part, tok in zip(pattern, tokens))
    decisions = [decision for pattern, decision in rules if hit(pattern)]
    print(json.dumps({"decision": "forbidden"} if "forbidden" in decisions else {"matchedRules": []}))
    sys.exit(0)
json.dump(args, open(os.environ["CX_CODEX"], "w"))
STUB
chmod +x "$cx/bin/"*
hashes() { find "$croot/.codex" "$cx/codex-home" -type f -print0 | sort -z | xargs -0 sha256sum; }
hashes >"$cx/before.sha"
cx_launch() {
  rm -f "$cx/tmux.json" "$cx/codex.json" "$cx"/tmux.json.live-*
  rm -rf "$croot/.nogging/state/sessions"
  PATH="$cx/bin:$PATH" CX_TMUX="$cx/tmux.json" CX_CODEX="$cx/codex.json" CODEX_HOME="$cx/codex-home" \
    NOGGING_ROOT="$croot" "$croot/scripts/nogg" session launch --agent codex "$@" >"$cx/launch.out" 2>&1
}
cx_wrapper() {
  python3 -c 'import json,sys; sys.stdout.buffer.write(b"\0".join(x.encode() for x in json.load(open(sys.argv[1]))) + b"\0")' \
    "$cx/tmux.json" >"$cx/wrapper.argv"
  local -a wrapper=(); mapfile -d '' wrapper <"$cx/wrapper.argv"
  PATH="$cx/bin:$PATH" CX_CODEX="$cx/codex.json" CODEX_HOME="$cx/codex-home" \
    "${wrapper[@]}" >"$cx/wrapper.out" 2>&1
}

if cx_launch --role orchestrator --profile orchestrator && cx_wrapper; then
  python3 - "$cx/codex.json" "$croot/.nogging/state/sessions" <<'PY' \
    && ok "Codex host access is accurately represented: argv and record" || bad "Codex host access argv or record"
import json, pathlib, sys
argv = json.load(open(sys.argv[1]))
# An allow-list of the whole argv: every option and every -c override is one the
# profile asks for, so no rule-bypass flag or override can slip in, and the one
# positional argument is the startup prompt.
expected = {"--sandbox": "danger-full-access", "--ask-for-approval": "never", "--model": "gpt-6-luna"}
overrides = {"sandbox_workspace_write.network_access": "true", "model_reasoning_effort": '"medium"'}
seen, positional, i = {}, [], 0
while i < len(argv):
    flag = argv[i]
    if flag in ("--cd", "--add-dir", *expected):
        seen[flag] = argv[i + 1]; i += 2
    elif flag == "-c":
        key, _, value = argv[i + 1].partition("=")
        if key == "sandbox_workspace_write.writable_roots":
            assert isinstance(json.loads(value), list), argv[i + 1]
        else:
            assert overrides.get(key) == value, f"unexpected override {argv[i + 1]!r}"
        seen[key] = value; i += 2
    else:
        assert not flag.startswith("-"), f"unexpected option {flag!r} in {argv}"
        positional.append(flag); i += 1
assert {k: seen.get(k) for k in expected} == expected, seen
assert all(seen.get(k) == v for k, v in overrides.items()), seen
assert len(positional) == 1, positional
[rec] = [json.loads(p.read_text()) for p in pathlib.Path(sys.argv[2]).glob("*.json")]
assert rec["role"] == "orchestrator" and rec["agent"] == "codex", rec
assert rec["floor_lifted"] is False and rec["openspec_readonly"] is False, rec
auth = rec["authority"]
assert auth["label"] == "HOST-ACCESS (command floor retained)" and auth["host_access"] is True, auth
assert auth["command_floor"] == "retained", auth
assert (auth["sandbox"], auth["approval"], auth["network"]) == ("danger-full-access", "never", "on"), auth
assert auth["provenance"]["profile"] == "orchestrator", auth
assert auth["provenance"]["path"].endswith("orchestrator.codex.toml") and len(auth["provenance"]["sha256"]) == 64, auth
rules = auth["rules"]
assert rules["state"] == "present" and rules["loaded"] == "verified", rules
check = rules["verification"]
assert (check["method"], check["project_trust"], check["problems"]) == ("codex execpolicy check", "trusted", []), check
assert check["checked"] >= 15, check
names = sorted(pathlib.Path(f["path"]).name for f in rules["files"])
assert names == ["nogging.rules", "sentinel.rules", "user.rules"], names
assert (rec["requested_model"], rec["model_source"]) == ("gpt-6-luna", "profile"), rec
assert (rec["reasoning_effort"], rec["reasoning_effort_source"]) == ("medium", "profile"), rec
PY
  PATH="$cx/bin:$PATH" NOGGING_ROOT="$croot" "$croot/scripts/nogg" session list >"$cx/list.out" 2>&1
  grep -qF "HOST-ACCESS (command floor retained)" "$cx/list.out" && ! grep -qF "FULL-ACCESS" "$cx/list.out" \
    && ok "session list shows HOST-ACCESS (command floor retained), never FULL-ACCESS" \
    || bad "session list label: $(cat "$cx/list.out")"
else
  bad "the Codex orchestrator launch failed: $(tail -3 "$cx/launch.out" "$cx/wrapper.out" 2>/dev/null)"
fi

# An explicit override is recorded as such.
if cx_launch --role orchestrator --profile orchestrator --model gpt-6.1-sol --effort low && cx_wrapper; then
  python3 - "$cx/codex.json" "$croot/.nogging/state/sessions" <<'PY' \
    && ok "an explicit model and effort override the Luna default and are recorded as launch" || bad "model/effort override"
import json, pathlib, sys
argv = json.load(open(sys.argv[1]))
assert argv[argv.index("--model") + 1] == "gpt-6.1-sol" and 'model_reasoning_effort="low"' in argv, argv
[rec] = [json.loads(p.read_text()) for p in pathlib.Path(sys.argv[2]).glob("*.json")]
assert (rec["model_source"], rec["reasoning_effort_source"]) == ("launch", "launch"), rec
PY
else
  bad "the overridden Codex orchestrator launch failed: $(tail -3 "$cx/launch.out")"
fi

# A non-orchestrator role cannot take the host access, before any side effect.
for role in lead planning specialist:architect; do
  args=(--role "$role" --profile orchestrator)
  [[ $role == planning ]] && args+=(--planning-id cx --description host) || args+=(--bead SPEC-fp1)
  if cx_launch "${args[@]}"; then bad "$role launched under the Codex orchestrator profile"
  elif grep -qF "only --role orchestrator receives" "$cx/launch.out" && [[ ! -e "$cx/tmux.json" ]] \
       && [[ ! -d "$croot/.nogging/state/sessions" ]] && [[ ! -e "$cx/repo-plan-cx-host" ]]; then
    ok "a $role session is refused the Codex orchestrator profile before any side effect"
  else bad "$role refusal: $(cat "$cx/launch.out")"; fi
done
# The Codex floor cannot be lifted by a profile key.
printf 'sandbox = "danger-full-access"\nask_for_approval = "never"\nnetwork_access = true\nnogging_host_access = true\nnogging_floor = false\n' >"$cx/lift.codex.toml"
if cx_launch --role orchestrator --profile "$cx/lift.codex.toml"; then bad "a Codex profile lifted the floor"
else grep -qF "no profile lifts its command floor" "$cx/launch.out" \
  && ok "a Codex profile cannot lift the command floor" || bad "nogging_floor refusal: $(cat "$cx/launch.out")"; fi
# Host access needs the floor file it claims to retain.
mv "$croot/.codex/rules/nogging.rules" "$cx/nogging.rules.away"
if cx_launch --role orchestrator --profile orchestrator; then bad "host access launched without the floor file"
else grep -qF "without its command floor" "$cx/launch.out" && [[ ! -e "$cx/tmux.json" ]] \
  && ok "host access is refused when the floor file is absent" || bad "absent floor: $(cat "$cx/launch.out")"; fi
mv "$cx/nogging.rules.away" "$croot/.codex/rules/nogging.rules"
# Host access is granted only with its floor verified: an untrusted project (whose
# rules Codex would not load), a weakened floor and an unparsable rule file each refuse.
cp "$cx/codex-home/config.toml" "$cx/config.toml.keep"
printf '[projects."%s"]\ntrust_level = "untrusted"\n' "$croot" >"$cx/codex-home/config.toml"
if cx_launch --role orchestrator --profile orchestrator; then bad "host access launched for an untrusted project"
else grep -qF "Codex project trust is untrusted" "$cx/launch.out" && [[ ! -e "$cx/tmux.json" ]] \
  && ok "host access is refused while Codex does not trust the project" || bad "untrusted: $(cat "$cx/launch.out")"; fi
cp "$cx/config.toml.keep" "$cx/codex-home/config.toml"
cp "$croot/.codex/rules/nogging.rules" "$cx/nogging.rules.keep"
grep -v '"sudo"' "$cx/nogging.rules.keep" >"$croot/.codex/rules/nogging.rules"
if cx_launch --role orchestrator --profile orchestrator; then bad "host access launched with a weakened floor"
else grep -qF "'sudo nogg-floor-probe' is allowed, expected forbidden" "$cx/launch.out" && [[ ! -e "$cx/tmux.json" ]] \
  && ok "host access is refused when a floor command is not forbidden" || bad "weakened floor: $(cat "$cx/launch.out")"; fi
cp "$cx/nogging.rules.keep" "$croot/.codex/rules/nogging.rules"
cp "$cx/codex-home/rules/user.rules" "$cx/user.rules.keep"
printf 'not a rule(\n' >"$cx/codex-home/rules/user.rules"
if cx_launch --role orchestrator --profile orchestrator; then bad "host access launched with an unparsable rule file"
else grep -qF "is unchecked, expected forbidden" "$cx/launch.out" && [[ ! -e "$cx/tmux.json" ]] \
  && ok "host access is refused when Codex cannot evaluate a rule file" || bad "unparsable rule: $(cat "$cx/launch.out")"; fi
cp "$cx/user.rules.keep" "$cx/codex-home/rules/user.rules"

# With Codex on this host, its own matcher decides the same rules: the launch
# verifies them, the scratch sentinel is forbidden and a harmless command is not.
real_codex=$(PATH="${PATH#"$cx/bin:"}" command -v codex || true)
if [[ -n "$real_codex" ]] && "$real_codex" execpolicy check --rules "$croot/.codex/rules/nogging.rules" -- sudo x 2>/dev/null | grep -q '"forbidden"'; then
  mkdir -p "$cx/realbin" && ln -sf "$cx/bin/tmux" "$cx/realbin/tmux"
  rm -f "$cx/tmux.json" "$cx"/tmux.json.live-*; rm -rf "$croot/.nogging/state/sessions"
  PATH="$cx/realbin:$PATH" CX_TMUX="$cx/tmux.json" CODEX_HOME="$cx/codex-home" NOGGING_ROOT="$croot" \
    "$croot/scripts/nogg" session launch --agent codex --role orchestrator --profile orchestrator >"$cx/launch.out" 2>&1 \
    && python3 -c 'import glob,json,sys; [r]=[json.load(open(p)) for p in glob.glob(sys.argv[1]+"/*.json")]; assert r["authority"]["rules"]["loaded"]=="verified", r["authority"]' \
         "$croot/.nogging/state/sessions" \
    && ok "the installed Codex's own matcher verifies the floor at launch" || bad "real Codex verification: $(cat "$cx/launch.out")"
  rules=(--rules "$croot/.codex/rules/nogging.rules" --rules "$croot/.codex/rules/sentinel.rules" --rules "$cx/codex-home/rules/user.rules")
  "$real_codex" execpolicy check "${rules[@]}" -- nogg-floor-sentinel x | grep -q '"decision":"forbidden"' \
    && ! "$real_codex" execpolicy check "${rules[@]}" -- git status | grep -q '"forbidden"' \
    && ok "the installed Codex forbids the scratch sentinel and allows a harmless command" \
    || bad "the installed Codex did not decide the sentinel as expected"
else
  echo "SKIP - no installed Codex with execpolicy check; its own matcher was not exercised"
fi
hashes >"$cx/after.sha"
cmp -s "$cx/before.sha" "$cx/after.sha" \
  && ok "the rule files and the user-global Codex configuration keep their hashes" \
  || bad "a rule or user-global file changed: $(diff "$cx/before.sha" "$cx/after.sha")"

[[ $fail -eq 0 ]] && echo "all floor-parity checks passed" || exit 1
