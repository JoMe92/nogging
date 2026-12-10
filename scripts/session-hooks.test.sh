#!/usr/bin/env bash
# TASK-SWK-003 (openspec/changes/session-wake), slimmed by TASK-TSL-006: `session-hooks` for
# Codex's user Stop hook against a stub app-server: the install and one malformed
# refusal. Offline, with a scratch HOME and CODEX_HOME.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

while IFS= read -r inherited; do
  case "$inherited" in
    NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_*) unset "$inherited" ;;
  esac
done < <(compgen -e)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
nogg="$here/nogg"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
export HOME="$work/home" CODEX_HOME="$work/codex"
mkdir -p "$HOME" "$CODEX_HOME" "$work/bin"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
expect() { if [[ "$3" == "$2" ]]; then ok "$1"; else bad "$1 (expected: $2, got: $3)"; fi; }
has() { if [[ "$3" == *"$2"* ]]; then ok "$1"; else bad "$1 (missing: $2, got: $3)"; fi; }

root="$work/root"
mkdir -p "$root/.nogging/state" "$root/scripts"
git init -q "$root"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
export NOGGING_ROOT="$root"

# A stub `codex`: speaks the app-server's line protocol, keeps trust in trust.json.
cat > "$work/bin/codex" <<'STUB'
#!/usr/bin/env python3
import hashlib, json, os, sys
home = os.environ["CODEX_HOME"]
if sys.argv[1:] == ["--version"]:
    print("codex-cli 0.0-stub"); sys.exit(0)
if sys.argv[1:] != ["app-server"]:
    sys.exit(0)
if os.environ.get("STUB_APP_SERVER") == "dead":
    sys.exit(1)
trust_path = os.path.join(home, "trust.json")
hooks_path = os.path.join(home, "hooks.json")
def trust_state():
    return json.load(open(trust_path)) if os.path.exists(trust_path) else {}
def listing():
    doc = json.load(open(hooks_path)) if os.path.exists(hooks_path) else {}
    state, hooks = trust_state(), []
    for event, groups in doc.get("hooks", {}).items():
        for g, group in enumerate(groups):
            for h, handler in enumerate(group.get("hooks", [])):
                key = f"{hooks_path}:{event.lower()}:{g}:{h}"
                digest = "sha256:" + hashlib.sha256(json.dumps(handler, sort_keys=True).encode()).hexdigest()
                known = state.get(key)
                status = "untrusted" if known is None else ("trusted" if known == digest else "modified")
                hooks.append({"key": key, "eventName": event.lower(), "handlerType": "command",
                              "command": handler.get("command"), "async": False,
                              "timeoutSec": handler.get("timeout", 600), "sourcePath": hooks_path, "source": "user",
                              "enabled": True, "isManaged": False, "currentHash": digest, "trustStatus": status})
    return {"data": [{"cwd": home, "hooks": hooks, "warnings": [], "errors": []}]}
for line in sys.stdin:
    message = json.loads(line)
    if "id" not in message:
        continue
    method, params = message["method"], message.get("params") or {}
    with open(os.path.join(home, "calls.log"), "a") as log:
        log.write(method + "\n")
    if os.environ.get("STUB_APP_SERVER") == "silent" and method != "initialize":
        continue
    if method == "hooks/list":
        result = listing()
    elif method == "config/value/write":
        key = json.loads(params["keyPath"][len("hooks.state."):])
        state = trust_state()
        if params["value"] is None:
            state.pop(key, None)
        else:
            state[key] = params["value"]["trusted_hash"]
        json.dump(state, open(trust_path, "w"))
        result = {"status": "ok"}
    else:
        result = {}
    print(json.dumps({"id": message["id"], "result": result}), flush=True)
STUB
chmod +x "$work/bin/codex"
export PATH="$work/bin:$PATH"

status() { "$nogg" session-hooks status --agent codex; }
install() { "$nogg" session-hooks install --agent codex; }
remove() { "$nogg" session-hooks remove --agent codex; }
state() { "$nogg" session-hooks status --agent codex | sed -n 's/^codex stop hook: \([a-z]*\).*/\1/p'; }
hooks_py() { python3 -c "
import json, os, sys
doc = json.load(open(os.path.join(os.environ['CODEX_HOME'], 'hooks.json')))
$1"; }

# --- unit tests of the pure module ----------------------------------------------
if [[ -f "$here/lib/session_hooks_test.py" ]]; then
  python3 "$here/lib/session_hooks_test.py" >"$work/unit.out" 2>&1 && ok "session_hooks_test.py" \
    || { bad "session_hooks_test.py"; cat "$work/unit.out"; }
else
  ok "session_hooks_test.py skipped (installed consumer copy)"
fi

# --- status reads without changing anything --------------------------------------
expect "no file is missing" missing "$(state)"
[[ ! -e "$CODEX_HOME/hooks.json" ]] && ok "status writes nothing" || bad "status created hooks.json"
[[ ! -e "$CODEX_HOME/calls.log" ]] && ok "a missing hook needs no app-server" || bad "app-server started for nothing"
has "missing names the fix" "session-hooks install --agent codex" "$(status)"

# --- a foreign hook survives the install -----------------------------------------
cat > "$CODEX_HOME/hooks.json" <<'JSON'
{
  "hooks": {
    "SessionStart": [
      {"matcher": "startup", "hooks": [{"type": "command", "command": "bash '/x/herdr-agent-state.sh' sess ünï"}]}
    ]
  },
  "other": {"kept": true}
}
JSON
chmod 640 "$CODEX_HOME/hooks.json"
hooks_py "print(json.dumps(doc['hooks']['SessionStart'], ensure_ascii=False))" > "$work/foreign.before"
out=$(install)
has "install prints what it trusted" "sha256:" "$out"
has "install prints the command" "session emit turn_end --guard --runtime codex" "$out"
hooks_py "print(json.dumps(doc['hooks']['SessionStart'], ensure_ascii=False))" > "$work/foreign.after"
cmp -s "$work/foreign.before" "$work/foreign.after" && ok "the foreign entry is byte-equivalent" || bad "the foreign entry changed"
expect "unrelated top-level keys stay" True "$(hooks_py "print(doc['other']['kept'])")"
expect "only one Stop entry is added" 1 "$(hooks_py "print(len(doc['hooks']['Stop']))")"
expect "the mode is not widened" 640 "$(stat -c %a "$CODEX_HOME/hooks.json")"
expect "the install is trusted, as Codex reads it back" trusted "$(state)"
has "status keeps the warning while it is installed" "no sandbox boundary" "$(status)"
grep -q 'config/value/write' "$CODEX_HOME/calls.log" && ok "trust goes through config/value/write" || bad "no config write"
ls -A "$CODEX_HOME" | grep -q '^\.nogging' && bad "a temporary or lock file was left" || ok "no temporary or lock file is left"

hash_before=$(sha256sum "$CODEX_HOME/hooks.json")
out=$(install)
expect "a second install changes nothing" "$hash_before" "$(sha256sum "$CODEX_HOME/hooks.json")"
expect "a second install stays trusted" trusted "$(state)"


# --- refusals ---------------------------------------------------------------------
printf 'not json' > "$CODEX_HOME/hooks.json"
rc=0; out=$(install 2>&1) || rc=$?
expect "a malformed file is refused" 1 "$rc"
expect "a malformed file is left alone" "not json" "$(cat "$CODEX_HOME/hooks.json")"
rc=0; out=$(status) || rc=$?
expect "status still does not fail on a malformed file" 0 "$rc"
has "a malformed file is reported unknown" "unknown" "$out"


[[ $fail -eq 0 ]] && echo "all session-hooks checks passed" || { echo "session-hooks: checks failed" >&2; exit 1; }
