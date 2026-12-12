#!/usr/bin/env bash
# Regression checks for session model forwarding (TASK-SCM-002).
#
# Covered:
#   - a model value carrying shell metacharacters reaches stub Claude, Codex
#     and Pi binaries verbatim as ONE argv element and is never interpolated;
#   - a stale launch helper is refused before any session side effect;
#   - direct wrapper calls fail closed on a flag-like model, an unsupported
#     effort, or an effort for the wrong agent.
#
# tmux, bd, claude, codex and pi are PATH-injected stubs; no real session or
# runtime is ever started.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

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
STUB
# Each runtime stub records its exact argv and touches nothing else.
for rt in claude codex pi; do
  cat >"$work/bin/$rt" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
if sys.argv[1:] == ["--help"]:   # the Pi 1.4.0 check of a Pi launch
    print("  --session-id <id>"); sys.exit(0)
with open(os.environ["RUNTIME_ARGV"], "w") as f:
    json.dump({"bin": os.path.basename(sys.argv[0]), "argv": sys.argv[1:]}, f)
STUB
done
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" RUNTIME_ARGV="$work/runtime.json" TMUX_ARGV="$work/tmux.json"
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
  cp "$repo_root/.pi/extensions/nogging-guard.ts" "$r/.pi/extensions/"
  : >"$r/.codex/rules/nogging.rules"
  git init -q "$r"
  cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$r/.nogging/"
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

if [[ $fail -ne 0 ]]; then echo "session model forwarding checks failed" >&2; exit 1; fi
echo "all session model forwarding checks passed"
