#!/usr/bin/env bash
# `doctor` notes Pi's prerequisites and never fails on them (pi-harness-parity
# TASK-PIH-009): an old Pi or Node, a missing Nogging extension, a project with
# no Pi trust decision, the personal extensions and packages a supervised
# session skips, an automatic-continuation extension beside Nogging's
# lifecycle extension; and it states that Pi has no OS isolation. Medium: a
# temporary repository, a scratch HOME, and stub `pi`, `node` and `herdr` on
# PATH; no real agent is asked.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PI_NOGG_AUTH_CHECK=0
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

root="$work/repo"
mkdir -p "$root/.nogging/state" "$root/scripts" "$root/openspec" "$root/.pi/extensions"
git init -q "$root"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
for ext in nogging-guard.ts nogging-lifecycle.ts nogging-context.ts nogging-specialists.ts; do
  cp "$repo_root/.pi/extensions/$ext" "$root/.pi/extensions/$ext"
done
export NOGGING_ROOT="$root" HOME="$work/home"
agent="$HOME/.pi/agent"
mkdir -p "$agent/extensions"

# The stub `pi` runs through `#!/usr/bin/env node` like the real one; the stub
# `node` answers --version itself and hands a script to bash.
mkdir -p "$work/stub"
cat >"$work/stub/node" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == --version ]] && { echo "$STUB_NODE_VERSION"; exit 0; }
exec bash "$@"
STUB
cat >"$work/stub/pi" <<'STUB'
#!/usr/bin/env node
[[ "${1:-}" == --version ]] && { echo "$STUB_PI_VERSION"; exit 0; }
exit 0
STUB
cat >"$work/stub/herdr" <<'STUB'
#!/usr/bin/env bash
[[ "$*" == "integration status" ]] && echo "pi: current (v9) ($HOME/.pi/agent/extensions/herdr-agent-state.ts)"
exit 0
STUB
chmod +x "$work/stub/node" "$work/stub/pi" "$work/stub/herdr"

# A PATH without any `pi`: every other tool of a directory that holds one stays.
nopi_path=""
IFS=: read -ra dirs <<<"$PATH"
for i in "${!dirs[@]}"; do
  d=${dirs[$i]}
  if [[ -e "$d/pi" ]]; then
    shadow="$work/nopi-$i"; mkdir -p "$shadow"
    for f in "$d"/*; do [[ "$(basename "$f")" == pi ]] || ln -s "$f" "$shadow/$(basename "$f")"; done
    d=$shadow
  fi
  nopi_path="${nopi_path:+$nopi_path:}$d"
done

doctor() { local out=$1; shift; local rc=0; env "$@" "$here/nogg" doctor >"$out" 2>&1 || rc=$?; echo "$rc"; }

# Pi absent: reported as not installed, no Pi NOTE, no FAIL naming Pi.
rc_absent=$(doctor "$work/absent.out" PATH="$nopi_path")
grep -qF "NOTE  pi not installed; only needed for the Pi agent path" "$work/absent.out" \
  && ! grep -qE "Pi extension missing|Pi trust decision|older than 1\.4\.0|Pi: no OS isolation" "$work/absent.out" \
  && ! grep -E "^FAIL" "$work/absent.out" | grep -qiE "\bpi\b" \
  && ok "Pi absent does not fail doctor" || { bad "Pi absent"; grep -iE "\bpi\b" "$work/absent.out"; }

# Current Pi and Node, a trusted project, every extension, no personal one: quiet.
printf '{"%s": true}\n' "$(cd "$root" && pwd -P)" >"$agent/trust.json"
touch "$agent/extensions/herdr-agent-state.ts"
rc_quiet=$(doctor "$work/quiet.out" PATH="$work/stub:$PATH" STUB_PI_VERSION=1.4.0 STUB_NODE_VERSION=v22.23.2)
grep -qF "NOTE  pi available" "$work/quiet.out" \
  && ! grep -qE "older than|Pi extension missing|Pi trust|untrusted in Pi|supervised Pi sessions skip|automatic continuation" "$work/quiet.out" \
  && grep -qF "NOTE  Pi: no OS isolation under any profile, by decision (no network or filesystem sandbox, none planned)" "$work/quiet.out" \
  && ok "a current Pi in a trusted project with herdr's integration gets no prerequisite NOTE, only the stated isolation limit" \
  || { bad "the quiet run"; grep -iE "\bpi\b" "$work/quiet.out"; }

# Old Pi and Node, no trust decision, a missing context extension, personal
# extensions and packages, one of them asking for automatic continuation.
rm "$agent/trust.json" "$root/.pi/extensions/nogging-context.ts"
cat >"$agent/extensions/keep-going.ts" <<'TS'
export default function (pi) {
  pi.on("agent_before_settle", async () => ({ continue: true }));
}
TS
mkdir -p "$agent/extensions/notes" "$agent/npm/node_modules/pi-sample" "$work/local-pkg"
echo 'export default function (pi) { pi.on("agent_start", () => {}); }' >"$agent/extensions/notes/index.ts"
echo 'export default function (pi) { pi.on("turn_end", () => ({ continue: false })); }' >"$agent/npm/node_modules/pi-sample/index.ts"
# A dependency's code is not the extension's: it is not scanned.
mkdir -p "$agent/npm/node_modules/pi-sample/node_modules/dep"
echo 'on("agent_before_settle", () => ({ continue: true }));' >"$agent/npm/node_modules/pi-sample/node_modules/dep/index.js"
printf '{"packages": ["npm:pi-sample@1.0.0", "%s"], "extensions": ["builtin:mcp", "-builtin:codemode"]}\n' "$work/local-pkg" >"$agent/settings.json"
rc_noted=$(doctor "$work/noted.out" PATH="$work/stub:$PATH" STUB_PI_VERSION=1.3.2 STUB_NODE_VERSION=v22.18.0)
grep -qF "NOTE  pi 1.3.2 is older than 1.4.0, the minimum for supervised Pi sessions" "$work/noted.out" \
  && ok "An old Pi is noted" || { bad "the old Pi NOTE"; grep -i "older" "$work/noted.out"; }
grep -qF "NOTE  the Node that runs pi ($work/stub/node) is 22.18.0, older than 22.19.0, which Pi needs" "$work/noted.out" \
  && ok "an old Node that runs pi is noted" || { bad "the old Node NOTE"; grep -i "node" "$work/noted.out"; }
grep -qF "NOTE  Pi extension missing: $root/.pi/extensions/nogging-context.ts; supervised Pi sessions still launch, but sessions start without Beads priming or path rules" "$work/noted.out" \
  && ! grep -qF "Pi extension missing: $root/.pi/extensions/nogging-lifecycle.ts" "$work/noted.out" \
  && ok "a missing extension is noted" || { bad "the missing-extension NOTE"; grep -i "missing" "$work/noted.out"; }
trust_note=$(grep -F "no Pi trust decision is recorded for this project" "$work/noted.out" || true)
[[ "$trust_note" == *"/trust"* && "$trust_note" == *"--approve"* && "$trust_note" == NOTE* ]] \
  && [[ ! -e "$agent/trust.json" ]] \
  && ok "An untrusted guard extension is surfaced, and Pi's trust store is left alone" \
  || { bad "the trust NOTE"; grep -i "trust" "$work/noted.out"; }
skip_note=$(grep -F "supervised Pi sessions skip 4 Pi extension(s) or package(s)" "$work/noted.out" || true)
[[ "$skip_note" == *"personal extension $agent/extensions/keep-going.ts"* \
   && "$skip_note" == *"personal extension $agent/extensions/notes"* \
   && "$skip_note" == *"personal package npm:pi-sample@1.0.0"* \
   && "$skip_note" == *"personal package $work/local-pkg"* \
   && "$skip_note" != *"herdr-agent-state"* && "$skip_note" != *"builtin:"* ]] \
  && ok "Skipped personal extensions are named, herdr's integration and built-ins are not" \
  || { bad "the skipped-extensions NOTE"; echo "$skip_note"; }
cont=$(grep -c "requests automatic continuation beside Nogging's lifecycle extension" "$work/noted.out" || true)
grep -qF "NOTE  personal extension $agent/extensions/keep-going.ts requests automatic continuation beside Nogging's lifecycle extension" "$work/noted.out" \
  && [[ $cont -eq 1 ]] \
  && ok "an automatic-continuation extension beside the lifecycle extension is noted, and only that one" \
  || { bad "the continuation NOTE ($cont)"; grep -i "continuation" "$work/noted.out"; }
[[ $rc_absent -eq $rc_quiet && $rc_noted -eq $rc_quiet ]] \
  && ok "the Pi NOTEs leave doctor's exit status unchanged" || bad "exit status changed (absent $rc_absent, quiet $rc_quiet, noted $rc_noted)"

# A project marked untrusted, and how the Node that runs pi is found.
python3 - "$here/nogg" "$root" "$agent" "$work" <<'PY' && ok "an untrusted project and the shebang forms are read without changing anything" || bad "the in-process checks"
import json, os, sys
from pathlib import Path
from importlib.machinery import SourceFileLoader
nogg, root, agent, work = sys.argv[1:]
m = SourceFileLoader("pi_prereq_nogg", nogg).load_module()
(Path(agent) / "trust.json").write_text(json.dumps({str(Path(root).resolve()): False}))
before = (Path(agent) / "trust.json").read_bytes()
os.environ.update(STUB_PI_VERSION="1.4.0", STUB_NODE_VERSION="v22.19.0",
                  PATH=f"{work}/stub:" + os.environ["PATH"])
notes = m.pi_prerequisite_notes(f"{work}/stub/pi")
assert any("marked untrusted in Pi's trust store" in n and "/trust" in n for n in notes), notes
assert not any("older than" in n for n in notes), notes
assert (Path(agent) / "trust.json").read_bytes() == before
script = Path(work) / "shebang"
for first, expected in ((f"#!/usr/bin/env -S node --no-warnings", f"{work}/stub/node"),
                        ("#!/opt/node22/bin/node", "/opt/node22/bin/node"),
                        ("#!/usr/bin/env bash", None), ("plain text", None)):
    script.write_text(first + "\n")
    assert m.pi_node_interpreter(script) == expected, (first, m.pi_node_interpreter(script))
assert m.pi_node_interpreter(Path(work) / "absent") is None
PY

[[ $fail -eq 0 ]] && echo "all doctor Pi prerequisite checks passed" || exit 1
