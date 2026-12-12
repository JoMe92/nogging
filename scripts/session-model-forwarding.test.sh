#!/usr/bin/env bash
# Regression checks for session model forwarding (TASK-SCM-002).
#
# Covered:
#   - a model value carrying shell metacharacters reaches stub Claude, Codex
#     and Pi binaries verbatim as ONE argv element and is never interpolated;
#   - a stale launch helper is refused before any session side effect;
#   - direct wrapper calls fail closed on a flag-like model, an unsupported
#     effort, or an effort for the wrong agent;
#   - a Pi launch carries its authority (pi-harness-parity TASK-PIH-001): the
#     exported authority and read-only values, the MCP and tool flags, only the
#     listed extensions from a hashed launch snapshot, and a refusal for a flag
#     Pi cannot honour;
#   - Pi tiers and thinking levels (pi-harness-parity TASK-PIH-004): a tier
#     launch forwards provider, model and thinking; a project override, an
#     explicit --effort and a profile `thinking` each set the level with its
#     source; an unknown level, a `.pi.toml` effort key and a `thinking` key in
#     another agent's profile are refused before side effects; a stale helper
#     without `pi-thinking` is refused; an exact resume keeps the recorded
#     selection.
#
#   - Pi providers (pi-harness-parity TASK-PIH-011): with an order a tier launch
#     takes the first provider `pi auth check` reports ready and records the
#     skipped ones; an explicit provider/model skips the check; no ready provider
#     and a listed provider without a row refuse before any side effect;
# tmux, bd, claude, codex, pi and agy are PATH-injected stubs; no real session or
# runtime is ever started.
set -euo pipefail
# A run from inside a supervised session must not inherit its session or backend.
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
for _inherited in "${!HERDR_@}" TMUX TMUX_PANE; do unset -v "$_inherited"; done
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Nor the host's usage observations: a busy quota must not deny a fixture launch.
export XDG_CACHE_HOME="$work/xdg-cache"

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "show" ]]; then printf '[{"id":"%s","title":"stub"}]\n' "${2:-}"; exit 0; fi
if [[ "${1:-}" == "dep" && "${2:-}" == "list" ]]; then echo '[]'; exit 0; fi
echo "stub bd: refusing $*" >&2; exit 1
STUB
# tmux records the exact argv of `new-session` (the wrapper call follows `--`).
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if args[:1] == ["-L"]: args = args[2:]
def live_file(): return os.environ["TMUX_ARGV"] + ".live-" + args[args.index("-t" if args[0] == "has-session" else "-s") + 1]
if args[:1] == ["has-session"]: sys.exit(0 if os.path.exists(live_file()) else 1)
if args[:1] == ["new-session"]:
    open(live_file(), "w").close()
    with open(os.environ["TMUX_ARGV"], "w") as f:
        json.dump(args[args.index("--") + 1:], f)
    head = args[:args.index("--")]
    with open(os.environ["TMUX_ARGV"] + ".env", "w") as f:
        json.dump(dict(head[i + 1].split("=", 1) for i, a in enumerate(head) if a == "-e"), f)
STUB
# Each runtime stub records its exact argv and touches nothing else.
# `pi auth check` answers from PI_AUTH_STATES ("provider=state ...", else not_ready)
# and logs its argv to PI_AUTH_LOG; it never prints a credential, and the stub
# fails loudly if one is asked for.
for rt in claude codex pi agy; do
  cat >"$work/bin/$rt" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
if sys.argv[1:] == ["--help"]:   # the Pi 1.4.0 check of a Pi launch
    print("  --session-id <id>"); sys.exit(0)
if sys.argv[1:3] == ["auth", "check"]:
    with open(os.environ["PI_AUTH_LOG"], "a") as f:
        f.write(json.dumps(sys.argv[1:]) + "\n")
    if "--credentials" in sys.argv:
        print(os.environ.get("PI_SENTINEL_KEY", "")); sys.exit(3)
    states = dict(item.split("=", 1) for item in os.environ.get("PI_AUTH_STATES", "").split())
    state = states.get(sys.argv[sys.argv.index("--provider") + 1], "not_ready")
    if state == "hang":
        import time; time.sleep(30)
    print(state); sys.exit({"ready": 0, "not_ready": 1}.get(state, 2))
with open(os.environ["RUNTIME_ARGV"], "w") as f:
    json.dump({"bin": os.path.basename(sys.argv[0]), "argv": sys.argv[1:],
               "env": {k: os.environ.get(k) for k in ("NOGG_SESSION_AUTHORITY", "NOGG_SESSION_READ_ONLY")},
               "fenced": os.environ.get("NOGG_OPENSPEC_FENCED")}, f)
STUB
done
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" RUNTIME_ARGV="$work/runtime.json" TMUX_ARGV="$work/tmux.json" \
  PI_AUTH_LOG="$work/pi-auth.log"
unset NOGG_OPENSPEC_FENCE NOGG_STARTUP_LOG

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

make_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/scripts" "$r/openspec" "$r/.pi/extensions" "$r/.codex/rules"
  cp "$repo_root/scripts/nogg" "$repo_root/scripts/nogg_usage.py" "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" \
     "$repo_root/scripts/openspec-sandbox" "$r/scripts/"
  cp -r "$repo_root/scripts/lib" "$r/scripts/lib"
  cp "$repo_root/.pi/extensions/nogging-guard.ts" "$repo_root/.pi/extensions/nogging-lifecycle.ts" "$r/.pi/extensions/"
  # A project MCP configuration that a restricted Pi must not load.
  echo '{"mcpServers": {"fixture": {"command": "true"}}}' >"$r/.pi/mcp.json"
  : >"$r/.codex/rules/nogging.rules"
  git init -q "$r"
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

# --- end to end: launch -> wrapper argv -> runtime argv ---------------------
# A model value full of shell metacharacters but no whitespace: if anything
# along the way interpolated it, the runtime would not see it verbatim (and
# $work/pwned would appear).
evil='m;$(touch${IFS}'"$work"'/pwned)`id`|&>x"'"'"
n=0
# e2e <agent> <expected runtime binary> <launch args...>: runs the wrapper argv
# tmux was given, with the runtime stubbed, leaving $RUNTIME_ARGV behind.
e2e() {
  local agent="$1"; shift
  n=$((n + 1)); root="$work/r$n"; make_root "$root"
  rm -f "$TMUX_ARGV" "$RUNTIME_ARGV"
  NOGGING_ROOT="$root" "$root/scripts/nogg" session launch --role lead --bead SPEC-mdl \
    --cwd "$root" --agent "$agent" "$@" >"$work/out" 2>&1 \
    || { bad "$agent launch $*"; cat "$work/out"; return 1; }
  python3 - "$TMUX_ARGV" >"$work/inner" <<'PY'
import json, sys
print("\0".join(json.load(open(sys.argv[1]))), end="")
PY
  local -a inner=()
  mapfile -d '' inner <"$work/inner"
  "${inner[@]}" >/dev/null 2>"$work/err" || { bad "$agent wrapper run"; cat "$work/err"; return 1; }
}
# expect_pair <label> <flag> <value>: the runtime argv holds <flag> immediately
# followed by exactly <value> as its own element, exactly once (and, for
# --model, no second --model anywhere).
expect_pair() {
  python3 - "$RUNTIME_ARGV" "$2" "$3" <<'PY' && ok "$1" || { bad "$1"; cat "$RUNTIME_ARGV"; echo; }
import json, sys
argv = json.load(open(sys.argv[1]))["argv"]
flag, value = sys.argv[2], sys.argv[3]
assert sum(1 for i, a in enumerate(argv) if a == flag and argv[i + 1:i + 2] == [value]) == 1, argv
if flag in ("--model", "--effort"):
    assert argv.count(flag) == 1, argv
PY
}

e2e claude --full-access --model "$evil" && expect_pair "claude: --model reaches the runtime verbatim" --model "$evil"

PROFILE="$work/m.codex.toml"
printf '%s\n' 'sandbox = "workspace-write"' 'ask_for_approval = "on-request"' 'network_access = false' \
  'model = "gpt-6-sol"' 'model_reasoning_effort = "xhigh"' >"$PROFILE"
e2e codex --profile "$PROFILE" --model "$evil" && expect_pair "codex: --model override reaches the runtime verbatim" --model "$evil"
e2e pi --model "$evil" && expect_pair "pi: --model reaches the runtime verbatim" --model "$evil"
[[ ! -e "$work/pwned" ]] && ok "no model value was ever shell-interpolated" || bad "model value was interpolated"

# Refuse an installed helper that accepts the option but cannot guarantee transport.
stale_root="$work/stale"; make_root "$stale_root"
python3 - "$stale_root/scripts/session-launch" <<'CHECK'
import pathlib, sys
p = pathlib.Path(sys.argv[1]); p.write_text(p.read_text().replace(',"claude-effort-forwarding"', ''))
CHECK
rm -f "$TMUX_ARGV"
if NOGGING_ROOT="$stale_root" "$stale_root/scripts/nogg" session launch --role lead --bead SPEC-mdl \
  --cwd "$stale_root" --effort high >"$work/stale-out" 2>&1; then
  bad "stale helper launch accepted"
else
  python3 - "$stale_root" "$TMUX_ARGV" "$work/stale-out" <<'CHECK' && ok "stale helper refused before session side effects" || bad "stale helper side effects"
import pathlib, sys
root, tmux, out = map(pathlib.Path, sys.argv[1:])
assert not tmux.exists()
assert not list(root.glob('.nogging/state/sessions/*.json'))
assert 'run Nogging update' in out.read_text()
CHECK
fi

# --- direct wrapper calls fail closed ---------------------------------------
wroot="$work/w"; make_root "$wroot"
refuse() {
  local label="$1"; shift; rm -f "$RUNTIME_ARGV"
  if "$wroot/scripts/session-launch" --cwd "$wroot" "$@" >/dev/null 2>&1 || [[ -e "$RUNTIME_ARGV" ]]; then
    bad "wrapper accepted: $label"
  else
    ok "wrapper refuses $label"
  fi
}
refuse "a flag-like model" --model --dangerously-skip-permissions
refuse "a model with whitespace" --agent codex --model "a b"
refuse "an unsupported reasoning effort" --agent codex --reasoning-effort turbo
refuse "an injected reasoning effort" --agent codex --reasoning-effort 'high" -c x="y'
refuse "reasoning effort for Claude" --reasoning-effort high
refuse "reasoning effort for Pi" --agent pi --reasoning-effort high

for invalid in '' ' high' HIGH turbo; do
  refuse "invalid Claude effort '$invalid'" --effort "$invalid"
done
refuse "missing Claude effort" --effort
for agent in codex pi antigravity; do
  refuse "Claude effort for $agent" --agent "$agent" --effort high
done

# --- Pi authority, tools and extensions (pi-harness-parity TASK-PIH-001) -----
# The operator's Pi home holds a personal extension and a package; neither may
# reach a supervised session.
export HOME="$work/home" PI_CODING_AGENT_DIR="$work/home/.pi/agent"
mkdir -p "$PI_CODING_AGENT_DIR/extensions" "$work/home/local-package"
echo 'export default function () {}' >"$PI_CODING_AGENT_DIR/extensions/personal.ts"
printf '{"packages": ["npm:pi-glm-usage", "%s"]}\n' "$work/home/local-package" >"$PI_CODING_AGENT_DIR/settings.json"
# pi_launch <label> <launch args...>: launch through nogg, run the wrapper argv,
# and leave the record in $work/rec.json beside $RUNTIME_ARGV.
pi_launch() {
  local label="$1"; shift
  e2e pi "$@" || return 1
  cp "$(ls "$root"/.nogging/state/sessions/*.json | grep -v '\.settings\.json$')" "$work/rec.json"
}
# pi_expect <label> <python assertion over argv, env, rec, exts>
pi_expect() {
  python3 - "$RUNTIME_ARGV" "$work/rec.json" "$2" <<'PY2' && ok "$1" || { bad "$1"; cat "$RUNTIME_ARGV"; echo; }
import json, sys
run, rec = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
argv, env = run["argv"], run["env"]
exts = [argv[i + 1] for i, a in enumerate(argv) if a == "--extension"]
snap = rec["pi_extension_snapshot"]["path"]
assert eval(sys.argv[3]), (argv, env)
PY2
}

pi_launch restricted && {
  grep -qF "restricted Pi has no approval prompts" "$work/out" && ! grep -qF "approve each step" "$work/out" \
    && ok "the launch notice for a restricted Pi Lead promises no approval prompts" || { bad "Pi launch notice"; cat "$work/out"; }
  pi_expect "Restricted Pi has no MCP tools: --no-mcp and no built-in MCP" \
    '"--no-mcp" in argv and "builtin:mcp" not in argv and "--tools" not in argv'
  pi_expect "a restricted Pi gets NOGG_SESSION_AUTHORITY=restricted and is not read-only" \
    'env == {"NOGG_SESSION_AUTHORITY": "restricted", "NOGG_SESSION_READ_ONLY": None} and rec["pi_authority"] == "restricted"'
  pi_expect "Only the listed extensions load: --no-extensions and exactly the snapshot's guard and lifecycle" \
    'argv[:2] == ["--approve", "--no-extensions"] and exts == [snap + "/nogging-guard.ts", snap + "/nogging-lifecycle.ts"]'
  pi_expect "Only the listed extensions load: no personal extension or package path" \
    'not any("personal" in a or "local-package" in a or "glm-usage" in a for a in argv)'
  pi_expect "a tmux launch asks no herdr integration" 'rec["pi_herdr_integration"] is None'
  # A Lead edits the guard in its checkout after the launch: the session keeps
  # loading the snapshot, whose hash is in the record.
  echo '// edited by a Lead' >>"$root/.pi/extensions/nogging-guard.ts"
  python3 - "$work/rec.json" "$root/.pi/extensions/nogging-guard.ts" "$RUNTIME_ARGV" <<'PY2' && ok "An edited worktree guard is not used: the argv and the recorded hash name the snapshot" || bad "edited guard"
import hashlib, json, os, stat, sys
rec, edited, run = json.load(open(sys.argv[1])), sys.argv[2], json.load(open(sys.argv[3]))
snap = rec["pi_extension_snapshot"]
digest = lambda p: hashlib.sha256(open(p, "rb").read()).hexdigest()
guard = os.path.join(snap["path"], "nogging-guard.ts")
assert run["argv"][run["argv"].index("--extension") + 1] == guard
assert snap["sha256"]["nogging-guard.ts"] == digest(guard) != digest(edited)
assert set(snap["sha256"]) == {"nogging-guard.ts", "nogging-lifecycle.ts"}
assert stat.S_IMODE(os.stat(guard).st_mode) == 0o400, oct(os.stat(guard).st_mode)
assert stat.S_IMODE(os.stat(snap["path"]).st_mode) == 0o700
PY2
}

# A Pi Lead enters the OpenSpec mount boundary before Pi starts: the launch asks
# for the fence, and the wrapper hands itself to openspec-sandbox (stubbed here:
# the real helper needs mount namespaces) before it dispatches Pi.
pi_launch restricted && {
  cat >"$root/scripts/openspec-sandbox" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$1" >"$SANDBOX_CALLED"
export NOGG_OPENSPEC_FENCED=1
exec "$@"
STUB
  chmod +x "$root/scripts/openspec-sandbox"
  rm -f "$RUNTIME_ARGV" "$work/sandbox-called"
  mapfile -d '' inner <"$work/inner"
  NOGG_OPENSPEC_FENCE=1 SANDBOX_CALLED="$work/sandbox-called" "${inner[@]}" >/dev/null 2>"$work/err"
  python3 - "$TMUX_ARGV.env" "$RUNTIME_ARGV" "$work/sandbox-called" <<'PY2' && ok "openspec-sandbox wraps a Pi launch: the fence is asked for and entered before Pi runs" || { bad "Pi launch fence"; cat "$work/err"; }
import json, sys
session_env, run = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
assert session_env.get("NOGG_OPENSPEC_FENCE") == "1", session_env
assert open(sys.argv[3]).read().strip().endswith("scripts/session-launch")
assert run["bin"] == "pi" and run["fenced"] == "1", run
PY2
}

pi_launch trusted --full-access && {
  pi_expect "Trusted Pi keeps MCP: --extension builtin:mcp after --no-extensions, no --no-mcp" \
    '"--no-mcp" not in argv and exts[-1] == "builtin:mcp" and argv.index("--no-extensions") < argv.index("builtin:mcp")'
  pi_expect "a trusted Pi gets NOGG_SESSION_AUTHORITY=trusted" \
    'env["NOGG_SESSION_AUTHORITY"] == "trusted" and rec["pi_authority"] == "trusted"'
}

pi_launch read-only --read-only && {
  pi_expect "Read-only is honoured: --tools read,grep,find,ls and --no-mcp" \
    'argv[argv.index("--tools") + 1] == "read,grep,find,ls" and "--no-mcp" in argv and "builtin:mcp" not in argv'
  pi_expect "a read-only Pi gets NOGG_SESSION_READ_ONLY=1" 'env["NOGG_SESSION_READ_ONLY"] == "1" and rec["read_only"] is True'
  # Read-only is honoured: the snapshot's guard blocks a write in that session.
  if command -v node >/dev/null 2>&1; then
    cat >"$work/ro.mjs" <<'NODE'
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
const run = JSON.parse(readFileSync(process.argv[2], "utf8"));
const guard = run.argv[run.argv.indexOf("--extension") + 1];
let mod;
try { mod = await import(pathToFileURL(guard).href); } catch { process.exit(2); }
Object.assign(process.env, run.env, { NOGG_SESSION_NAME: "sf-ro" });
let handler; mod.default({ on(_, fn) { handler = fn; } });
const verdict = await handler({ toolName: "write", input: { path: "src/x.ts", content: "x" } }, { cwd: process.cwd(), hasUI: false });
process.exit(verdict?.block === true ? 0 : 1);
NODE
    rc=0; node "$work/ro.mjs" "$RUNTIME_ARGV" >/dev/null 2>&1 || rc=$?
    if [[ $rc -eq 0 ]]; then ok "Read-only is honoured: a write call is blocked by the snapshot's guard"
    elif [[ $rc -eq 2 && -z "${CI:-}" ]]; then echo "SKIP - read-only guard check: this node cannot load TypeScript"
    else bad "a read-only session's write was not blocked (rc=$rc)"; fi
  elif [[ -n "${CI:-}" ]]; then bad "node is required under CI"
  else echo "SKIP - read-only guard check: node is not installed"; fi
}

# The restricted loop flags: a restricted Pi loop run is read-only, a trusted one is not.
loop_root="$work/loop"; make_root "$loop_root"
git -C "$loop_root" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m seed
NOGGING_ROOT="$loop_root" python3 - "$loop_root/scripts/nogg" <<'PY2' && ok "the restricted loop flags: a restricted Pi loop launches read-only, a trusted one does not" || bad "Pi loop authority"
import contextlib, io, json, os, sys
from importlib.machinery import SourceFileLoader
from unittest.mock import patch
m = SourceFileLoader("pi_loop", sys.argv[1]).load_module()
m.session_backend_module()
from session_backend_tmux import TmuxBackend
with patch.object(TmuxBackend, "pid", return_value=os.getpid()):
    for authority in ("restricted", "trusted"):
        data = {"name": "nightly-scan", "run_id": authority, "kickoff_message": "[nogg loop] look", "authority": authority}
        with contextlib.redirect_stdout(io.StringIO()):
            name = m.session_launch("loop", None, None, False, None, agent="pi", loop=data, kickoff=False)
        rec = next(r for _, r in m.session_records() if r["name"] == name)
        command = rec["command"]
        assert rec["pi_authority"] == authority, rec
        assert ("--read-only" in command) == (authority == "restricted"), command
        assert rec["read_only"] == (authority == "restricted"), rec
PY2

# herdr's Pi integration loads only on the herdr backend, and only when herdr
# reports it installed.
cat >"$work/bin/herdr-stub" <<'STUB'
#!/usr/bin/env bash
echo called >>"$HERDR_CALLS"
[[ "$*" == "integration status" ]] || exit 3
printf 'omp: not installed (/x/omp.ts)\npi: %s (%s)\nclaude: current (v11) (/x/c.sh)\n' "$HERDR_PI_STATE" "$HERDR_PI_PATH"
STUB
chmod +x "$work/bin/herdr-stub"
: >"$work/herdr-agent-state.ts"
HERDR_CALLS="$work/herdr-calls" HERDR_PI_PATH="$work/herdr-agent-state.ts" \
  python3 - "$here/nogg" "$work/bin/herdr-stub" <<'PY2' && ok "herdr's Pi integration is passed only on herdr, when installed" || bad "herdr integration selection"
import os, sys
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
m = SourceFileLoader("pi_herdr", sys.argv[1]).load_module()
backend, path, calls = SimpleNamespace(binary=sys.argv[2]), os.environ["HERDR_PI_PATH"], os.environ["HERDR_CALLS"]
os.environ["HERDR_PI_STATE"] = "current (v9)"
assert m.pi_herdr_extension("tmux", backend) is None and not os.path.exists(calls), "herdr was asked on tmux"
assert m.pi_herdr_extension("herdr", backend) == path
os.environ["HERDR_PI_STATE"] = "not installed"
assert m.pi_herdr_extension("herdr", backend) is None
os.environ["HERDR_PI_STATE"], os.environ["HERDR_PI_PATH"] = "current (v9)", path + ".gone"
assert m.pi_herdr_extension("herdr", backend) is None, "a missing file is not loaded"
assert m.pi_herdr_extension("herdr", SimpleNamespace(binary="/nonexistent/herdr")) is None
PY2
: >"$RUNTIME_ARGV"
"$wroot/scripts/session-launch" --agent pi --cwd "$wroot" --pi-herdr-integration "$work/herdr-agent-state.ts" >/dev/null 2>&1
python3 - "$RUNTIME_ARGV" "$work/herdr-agent-state.ts" <<'PY2' && ok "the wrapper loads herdr's Pi integration it is given" || bad "wrapper herdr integration"
import json, sys
argv = json.load(open(sys.argv[1]))["argv"]
assert [argv[i + 1] for i, a in enumerate(argv) if a == "--extension"][-1] == sys.argv[2], argv
PY2

# A direct wrapper call without an authority fails closed to restricted.
"$wroot/scripts/session-launch" --agent pi --cwd "$wroot" >/dev/null 2>&1
python3 - "$RUNTIME_ARGV" <<'PY2' && ok "a wrapper call without --authority runs restricted, without MCP" || bad "wrapper default authority"
import json, sys
run = json.load(open(sys.argv[1]))
assert run["env"]["NOGG_SESSION_AUTHORITY"] == "restricted" and "--no-mcp" in run["argv"], run
PY2

# An unhonourable flag refuses instead of being dropped; an exact session is
# honoured (scripts/pi-exact-resume.test.sh), but not both forms or a bad one.
for flag in --continue "--session-id 00000000-0000-4000-8000-000000000001 --resume 00000000-0000-4000-8000-000000000001" \
            "--session-id not-a-uuid" "--session-dir /tmp/x" \
            "--sandbox read-only" "--approval never" "--network off" "--settings x.json" "--mode plan" \
            "--remote-control x" "--writable-roots []" "--readonly-root x" "--authority root"; do
  # shellcheck disable=SC2086
  refuse "Pi: an unhonourable flag refuses: $flag" --agent pi $flag
done
refuse "--authority for Codex" --agent codex --authority trusted
# A supervised session never loads the editable worktree guard.
NOGG_SESSION_NAME=sf-lead-pi refuse "Pi: a supervised call without --pi-snapshot" --agent pi

# --- Pi tiers and thinking levels (pi-harness-parity TASK-PIH-004) -----------
# No Z.ai usage probe from a fixture launch.
export PI_NOGG_USAGE_PROBE=0
rm -f "$PI_AUTH_LOG"
pi_launch "A Pi tier launch forwards provider, model and thinking" --tier complex && {
  [[ ! -e "$PI_AUTH_LOG" ]] && grep -qF "pi provider=zai source=table" "$work/out" \
    && ok "Without an order nothing changes: no credential check runs" || { bad "a check without an order"; cat "$work/out"; }
  grep -qF "tier=complex provider=zai model=glm-5.3 effort=high" "$work/out" \
    && ok "the Pi tier launch line names provider, model and level" || { bad "Pi tier launch line"; cat "$work/out"; }
  pi_expect "A Pi tier launch forwards provider, model and thinking" \
    '(argv[argv.index("--provider") + 1] == "zai" and argv[argv.index("--model") + 1] == "glm-5.3"
      and argv[argv.index("--thinking") + 1] == "high" and argv.count("--thinking") == 1)'
  pi_expect "the Pi tier launch records the selection with its sources" \
    '(rec["selection_tier"], rec["selection_tier_effort"], rec["selection_tier_effort_source"],
      rec["selection_tier_model_source"], rec["requested_model"], rec["requested_provider"],
      rec["reasoning_effort"], rec["reasoning_effort_source"]) == (
      "complex", "high", "table", "table", "glm-5.3", "zai", "high", "launch")'
}

# pi_override_root <python statement over `cfg`>: a fresh fixture root with an edited config.
pi_override_root() {
  n=$((n + 1)); root="$work/r$n"; make_root "$root"
  python3 -c 'import json, sys
cfg = json.load(open(sys.argv[1])); exec(sys.argv[2]); json.dump(cfg, open(sys.argv[1], "w"))' \
    "$root/.nogging/config.json" "$1"
}
# pi_run <launch args...>: launch Pi in the prepared $root and run the wrapper argv.
pi_run() {
  rm -f "$TMUX_ARGV" "$RUNTIME_ARGV"
  NOGGING_ROOT="$root" "$root/scripts/nogg" session launch --role lead --bead SPEC-mdl \
    --cwd "$root" --agent pi "$@" >"$work/out" 2>&1 || { cat "$work/out"; return 1; }
  python3 -c 'import json, sys; print("\0".join(json.load(open(sys.argv[1]))), end="")' "$TMUX_ARGV" >"$work/inner"
  local -a inner=(); mapfile -d '' inner <"$work/inner"
  "${inner[@]}" >/dev/null 2>"$work/err" || { cat "$work/err"; return 1; }
  cp "$(ls -t "$root"/.nogging/state/sessions/*.json | grep -v '\.settings\.json$' | head -1)" "$work/rec.json"
}
pi_override_root 'cfg["tier_overrides"] = {"standard": {"pi": {"effort": "high"}}}'
if pi_run --tier standard; then
  pi_expect "A project override changes the Pi thinking level" \
    '(argv[argv.index("--thinking") + 1] == "high" and argv[argv.index("--model") + 1] == "glm-5.3-flash"
      and (rec["selection_tier_effort"], rec["selection_tier_effort_source"], rec["reasoning_effort_source"]) == ("high", "project", "project"))'
else bad "A project override changes the Pi thinking level: launch failed"; fi

pi_launch "A Pi effort becomes a thinking level" --effort high && pi_expect "A Pi effort becomes a thinking level" \
  '(argv[argv.index("--thinking") + 1] == "high" and (rec["reasoning_effort"], rec["reasoning_effort_source"]) == ("high", "launch")
    and "--provider" not in argv and rec["selection_tier"] is None)'

pi_override_root 'pass'
printf '%s\n' 'authority = "restricted"' 'thinking = "low"' >"$work/low.pi.toml"
if pi_run --profile "$work/low.pi.toml"; then
  pi_expect "A profile thinking level is used when no effort is given" \
    'argv[argv.index("--thinking") + 1] == "low" and (rec["reasoning_effort"], rec["reasoning_effort_source"]) == ("low", "profile")'
else bad "A profile thinking level is used when no effort is given: launch failed"; fi
if pi_run --profile "$work/low.pi.toml" --effort max; then
  pi_expect "an explicit --effort wins over the profile thinking level" \
    'argv[argv.index("--thinking") + 1] == "max" and rec["reasoning_effort_source"] == "launch"'
else bad "an explicit --effort wins over the profile thinking level: launch failed"; fi

# pi_refused <label> <expected text> <launch args...>: refused before any side effect.
pi_refused() {
  local label="$1" expect="$2"; shift 2
  n=$((n + 1)); local r="$work/r$n"; make_root "$r"; rm -f "$TMUX_ARGV"
  if NOGGING_ROOT="$r" "$r/scripts/nogg" session launch --role lead --bead SPEC-mdl --cwd "$r" "$@" >"$work/out" 2>&1; then
    bad "$label: accepted"; return
  fi
  if [[ ! -e "$TMUX_ARGV" ]] && ! ls "$r"/.nogging/state/sessions/*.json >/dev/null 2>&1 && grep -qF -- "$expect" "$work/out"; then
    ok "$label"
  else bad "$label"; cat "$work/out"; fi
}
pi_refused "An unknown Pi level is refused" \
  "--effort: effort 'extreme' must be one of Pi's thinking levels off, minimal, low, medium, high, xhigh, max" \
  --agent pi --effort extreme
printf '%s\n' 'effort = "high"' >"$work/effort.pi.toml"
pi_refused "an effort key in a .pi.toml is refused" "effort is not a Pi key; set Pi's thinking level with thinking" \
  --agent pi --profile "$work/effort.pi.toml"
printf '%s\n' 'thinking = "ultra"' >"$work/ultra.pi.toml"
pi_refused "an unknown profile thinking level is refused" "thinking: effort 'ultra' must be one of Pi's thinking levels" \
  --agent pi --profile "$work/ultra.pi.toml"
printf '%s\n' 'sandbox = "workspace-write"' 'ask_for_approval = "on-request"' 'network_access = false' \
  'thinking = "high"' >"$work/thinking.codex.toml"
pi_refused "a thinking key in a Codex profile is refused" "thinking is Pi-only" \
  --agent codex --profile "$work/thinking.codex.toml"
pi_refused "an Antigravity effort is still refused" "--effort is Claude-, Codex- and Pi-only" --agent agy --effort high

# A helper without the pi-thinking capability is refused, not given a level it would drop.
stale_root="$work/stale-thinking"; make_root "$stale_root"
sed -i 's/,"pi-thinking"//' "$stale_root/scripts/session-launch"
rm -f "$TMUX_ARGV"
if NOGGING_ROOT="$stale_root" "$stale_root/scripts/nogg" session launch --role lead --bead SPEC-mdl \
  --cwd "$stale_root" --agent pi --effort low >"$work/out" 2>&1; then bad "a stale helper without pi-thinking: accepted"
elif [[ ! -e "$TMUX_ARGV" ]] && grep -qF "lacks Pi thinking forwarding; run Nogging update" "$work/out"; then
  ok "a helper without pi-thinking is refused before side effects"
else bad "a stale helper without pi-thinking"; cat "$work/out"; fi

refuse "--thinking for Claude" --thinking high
refuse "an unsupported --thinking for Pi" --agent pi --thinking extreme
"$wroot/scripts/session-launch" --agent pi --cwd "$wroot" --thinking minimal >/dev/null 2>&1
python3 - "$RUNTIME_ARGV" <<'PY2' && ok "the wrapper forwards --thinking to Pi as its own argument" || bad "wrapper --thinking"
import json, sys
argv = json.load(open(sys.argv[1]))["argv"]
assert argv[argv.index("--thinking") + 1] == "minimal" and argv.count("--thinking") == 1, argv
PY2

# An exact resume keeps the recorded selection: a later table edit changes nothing.
r="$work/pi-resume"; make_root "$r"; mkdir -p "$r/.nogging/state/sessions"
cat >"$r/.nogging/state/sessions/sf-lead-old.json" <<'JSON'
{"name": "sf-lead-old", "bead_id": "SPEC-mdl", "role": "lead", "agent": "pi",
 "pi_session_id": "0190f6a2-0000-7000-8000-000000000001", "selection_tier": "complex",
 "selection_tier_effort": "high", "selection_tier_effort_source": "table",
 "selection_tier_model_source": "table", "requested_model": "glm-5.3", "requested_provider": "zai",
 "model_source": "launch"}
JSON
NOGGING_ROOT="$r" python3 - "$r/scripts/nogg" "$r/.nogging/model-selection.json" <<'PY2' \
  && ok "a Pi resume keeps the recorded selection" || bad "a Pi resume keeps the recorded selection"
import json, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("pi_resume", sys.argv[1]).load_module()
table = json.load(open(sys.argv[2]))
table["agents"]["pi"]["complex"] = {"provider": "anthropic", "model": "claude-opus-5-5", "effort": "xhigh"}
json.dump(table, open(sys.argv[2], "w"))
sel = m.resolve_launch_tier("complex", "pi", resume="0190f6a2-0000-7000-8000-000000000001")
assert (sel["provider"], sel["model"], sel["effort"], sel["effort_source"]) == ("zai", "glm-5.3", "high", "table"), sel
assert m.pi_launch_provider({}, sel, None, "launch") == ("zai", "table")
try:
    m.resolve_launch_tier("standard", "pi", resume="0190f6a2-0000-7000-8000-000000000001")
    raise SystemExit("a different tier was accepted")
except RuntimeError as exc:
    assert "pass --tier complex or drop --tier" in str(exc), exc
PY2

# --- Pi providers (pi-harness-parity TASK-PIH-011) ---------------------------
# This repository's order for `complex` (design OQ6): anthropic at thinking high, then zai.
order='cfg["tier_overrides"] = {"complex": {"pi": {"providers": ["anthropic", "zai"], "rows": {"anthropic": {"model": "claude-opus-5-5", "effort": "high"}}}}}'
auth_log() { python3 -c 'import json, sys; print(json.dumps([json.loads(l) for l in open(sys.argv[1])]))' "$PI_AUTH_LOG" 2>/dev/null || echo '[]'; }
pi_override_root "$order"; rm -f "$PI_AUTH_LOG"
if PI_AUTH_STATES="anthropic=ready zai=ready" pi_run --tier complex; then
  pi_expect "A Pi tier launch uses the first ready provider" \
    '((argv[argv.index("--provider") + 1], argv[argv.index("--model") + 1], argv[argv.index("--thinking") + 1]) == (
      "anthropic", "claude-opus-5-5", "high")
     and (rec["requested_provider"], rec["requested_provider_source"], rec["skipped_providers"]) == ("anthropic", "project", [])
     and (rec["selection_tier_effort"], rec["selection_tier_effort_source"], rec["selection_tier_model_source"]) == ("high", "project", "project"))'
  [[ "$(auth_log)" == '[["auth", "check", "--provider", "anthropic"]]' ]] \
    && ok "the walk asks Pi about the first provider only, refresh allowed and no credential requested" \
    || bad "the walk's auth checks: $(auth_log)"
else bad "A Pi tier launch uses the first ready provider: launch failed"; fi

pi_override_root "$order"; rm -f "$PI_AUTH_LOG"
if PI_AUTH_STATES="anthropic=not_ready zai=ready" pi_run --tier complex; then
  pi_expect "Without credentials GLM stays the default: zai runs, anthropic is recorded as skipped" \
    '((argv[argv.index("--provider") + 1], argv[argv.index("--model") + 1], argv[argv.index("--thinking") + 1]) == ("zai", "glm-5.3", "high")
     and (rec["requested_provider"], rec["requested_provider_source"]) == ("zai", "project")
     and rec["skipped_providers"] == [{"provider": "anthropic", "state": "not_ready"}])'
  grep -qF "pi provider=zai source=project skipped=anthropic:not_ready" "$work/out" \
    && ok "the launch line names zai in effect and anthropic skipped as not_ready" || { bad "fallback launch line"; cat "$work/out"; }
else bad "Without credentials GLM stays the default: launch failed"; fi

pi_override_root "$order"; rm -f "$PI_AUTH_LOG"
if PI_AUTH_STATES="anthropic=not_ready" pi_run --tier complex --model anthropic/claude-sonnet-5-5; then
  pi_expect "an explicit provider/model sets both and skips the check" \
    '((argv[argv.index("--provider") + 1], argv[argv.index("--model") + 1]) == ("anthropic", "claude-sonnet-5-5")
     and (rec["requested_provider"], rec["requested_provider_source"], rec["requested_model"]) == ("anthropic", "launch", "claude-sonnet-5-5"))'
  [[ ! -e "$PI_AUTH_LOG" ]] && ok "an explicit provider/model runs no credential check" || bad "explicit provider/model checked: $(auth_log)"
else bad "an explicit provider/model: launch failed"; fi

# No ready provider: refused before any side effect, naming each state and fix, never a value.
n=$((n + 1)); r="$work/r$n"; make_root "$r"; rm -f "$TMUX_ARGV" "$PI_AUTH_LOG"
python3 -c 'import json, sys
cfg = json.load(open(sys.argv[1])); exec(sys.argv[2]); json.dump(cfg, open(sys.argv[1], "w"))' "$r/.nogging/config.json" \
  'cfg["tier_overrides"] = {"complex": {"pi": {"providers": ["anthropic", "openai-codex", "zai"]}}}'
if PI_SENTINEL_KEY="sk-sentinel-0000" PI_AUTH_STATES="anthropic=not_ready openai-codex=invalid zai=maybe" \
   NOGGING_ROOT="$r" timeout 60 "$r/scripts/nogg" session launch --role lead --bead SPEC-mdl --cwd "$r" \
   --agent pi --tier complex >"$work/out" 2>&1; then bad "No ready provider refuses before side effects: accepted"
elif [[ ! -e "$TMUX_ARGV" ]] && ! ls "$r"/.nogging/state/sessions/*.json >/dev/null 2>&1 \
   && grep -qF "no provider of the Pi tier complex is ready: anthropic not_ready, openai-codex invalid, zai unknown" "$work/out" \
   && grep -qF "anthropic: run /login anthropic in Pi, or set ANTHROPIC_API_KEY" "$work/out" \
   && grep -qF "openai-codex: run /login openai-codex in Pi" "$work/out" \
   && ! grep -qF "sk-sentinel" "$work/out" && ! grep -qF -- "--credentials" "$PI_AUTH_LOG"; then
  ok "No ready provider refuses before side effects, naming each provider, its state and the fix"
else bad "No ready provider refuses before side effects"; cat "$work/out"; fi

# A check that does not answer within its bound is `unknown` (the bound shortened here).
PI_AUTH_STATES="zai=hang anthropic=ready" NOGGING_ROOT="$root" python3 - "$root/scripts/nogg" <<'PY2' \
  && ok "a hung pi auth check is unknown, an answered one is read from its state word" || bad "pi auth check bound"
import sys, time
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("pi_auth", sys.argv[1]).load_module()
m.PI_AUTH_CHECK_TIMEOUT = 0.5
started = time.monotonic()
assert m.pi_auth_state("zai") == "unknown"
assert time.monotonic() - started < 5
assert m.pi_auth_state("anthropic") == "ready" and m.pi_auth_state("openai") == "not_ready"
PY2

n=$((n + 1)); r="$work/r$n"; make_root "$r"; rm -f "$TMUX_ARGV" "$PI_AUTH_LOG"
python3 -c 'import json, sys
cfg = json.load(open(sys.argv[1])); cfg["tier_overrides"] = {"standard": {"pi": {"providers": ["openrouter", "zai"]}}}
json.dump(cfg, open(sys.argv[1], "w"))' "$r/.nogging/config.json"
if NOGGING_ROOT="$r" "$r/scripts/nogg" session launch --role lead --bead SPEC-mdl --cwd "$r" --agent pi --tier standard \
   >"$work/out" 2>&1; then bad "A listed provider without a row: launch accepted"
elif [[ ! -e "$TMUX_ARGV" && ! -e "$PI_AUTH_LOG" ]] && ! ls "$r"/.nogging/state/sessions/*.json >/dev/null 2>&1 \
   && grep -qF "tier_overrides.standard.pi.providers: 'openrouter' has no row" "$work/out"; then
  ok "A listed provider without a row is refused at launch before any side effect"
else bad "A listed provider without a row at launch"; cat "$work/out"; fi

if [[ $fail -ne 0 ]]; then echo "session model forwarding checks failed" >&2; exit 1; fi
echo "all session model forwarding checks passed"
