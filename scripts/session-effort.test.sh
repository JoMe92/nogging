#!/usr/bin/env bash
# Claude effort selection and validation, in process (TASK-CRE-001).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"

fail=0
ok() { echo "ok   - $1"; }

# --- Python unit checks: select_session_effort and validate_claude_effort ---
python3 - "$nogg" <<'PY' && ok "precedence: --effort > profile effort > runtime-default" || { echo "FAIL - python unit checks"; fail=1; }
import importlib.machinery, importlib.util, sys
loader = importlib.machinery.SourceFileLoader("nogg", sys.argv[1])
spec = importlib.util.spec_from_loader("nogg", loader)
nogg = importlib.util.module_from_spec(spec); sys.modules["nogg"] = nogg
loader.exec_module(nogg)

sel = nogg.select_session_effort
assert sel("low", {"effort": "high"}, "claude") == ("low", "launch")
assert sel(None, {"effort": "high"}, "claude") == ("high", "profile")
assert sel(None, {}, "claude") == (None, "runtime-default")
assert sel(None, None, "claude") == (None, "runtime-default")

# Non-claude agent ignores profile effort in select_session_effort
assert sel(None, {"effort": "high"}, "codex") == (None, "runtime-default")

# All five valid levels
for lvl in ("low", "medium", "high", "xhigh", "max"):
    assert sel(lvl, {}, "claude") == (lvl, "launch")
    assert sel(None, {"effort": lvl}, "claude") == (lvl, "profile")

# Invalid inputs raise
for bad in ("", "auto", "ultra", "none", "minimal", "HIGH", "low ", 1, True, None):
    if bad is not None:
        try:
            sel(bad, {}, "claude")
            raise AssertionError(f"--effort {bad!r} should have raised")
        except RuntimeError:
            pass

val = nogg.validate_claude_effort
for bad in ("", "auto", "ultra", "none", "minimal", "HIGH", "low ", 1, True, None, [], {}):
    try:
        val(bad, "test")
        raise AssertionError(f"validate_claude_effort({bad!r}) should have raised")
    except RuntimeError:
        pass
PY

if [[ $fail -ne 0 ]]; then echo "session effort checks failed" >&2; exit 1; fi
echo "all session effort checks passed"
