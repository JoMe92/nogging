#!/usr/bin/env bash
# `doctor` audits the checkout's .claude/settings.local.json read-only
# (harness-refresh TASK-HRF-001, Decision 4). The pure audit gets both settings
# documents passed in; one real `doctor` run in a temporary repository proves
# the local file is byte-identical afterwards. No agent is started.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

python3 - "$here/nogg" <<'PY' && ok "the audit notes shadowed, malformed, stale and non-canonical rules and stays quiet otherwise" || bad "the pure audit"
import sys, tempfile, pathlib
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("audit_nogg", sys.argv[1]).load_module()
tracked = {"permissions": {"allow": ["Bash(*)"]}}
root = tempfile.mkdtemp()
(pathlib.Path(root) / "scripts").mkdir()
(pathlib.Path(root) / "scripts/here").write_text("")

# Shadowed and malformed rules are noted.
notes = m.local_permission_notes(tracked, {"permissions": {"allow": ["Bash(git status*)", "Bash(git commit -m ' *)"]}}, root)
text = "\n".join(notes)
assert "1 rule(s) already covered by a tracked allow" in text and "Bash(git status*)" in text, text
assert "1 malformed rule(s)" in text and "git commit -m '" in text, text

# Stale paths and odd floor spellings are noted.
notes = m.local_permission_notes({}, {"permissions": {"allow": ["Bash(bash -n scripts/gone)", "Bash(bash -n scripts/here)"],
                                                      "deny": ["Bash(rm -rf *)", "Bash(rm -rf:*)"]}}, root)
text = "\n".join(notes)
assert "1 rule(s) naming a script or directory that no longer exists" in text and "scripts/gone" in text, text
assert "1 floor deny(ies) in a non-canonical spelling" in text and "Bash(rm -rf *)" in text, text
assert "scripts/here" not in text

# At most three examples per kind, with a count.
many = {"permissions": {"allow": [f"Bash(git x{i}*)" for i in range(5)]}}
note = m.local_permission_notes(tracked, many, root)[0]
assert note.count("Bash(git x") == 3 and "5 rule(s)" in note and "+2 more" in note, note

# A credential-looking value is never printed.
secret = {"permissions": {"allow": ["Bash(API_TOKEN=abcd1234abcd1234abcd1234abcd1234abcd curl *)"]}}
text = "\n".join(m.local_permission_notes(tracked, secret, root))
assert "abcd1234" not in text and "credential-looking" in text, text

# A narrower tracked allow does not shadow an unrelated or longer-word rule.
narrow = {"permissions": {"allow": ["Bash(git:*)"]}}
assert m.local_permission_notes(narrow, {"permissions": {"allow": ["Bash(npm test)", "Bash(gitk)"]}}, root) == []
assert "Bash(git log*)" in "\n".join(m.local_permission_notes(narrow, {"permissions": {"allow": ["Bash(git log*)"]}}, root))

# A clean file and an absent section are quiet.
assert m.local_permission_notes(tracked, {"permissions": {"allow": ["Read(src/**)"], "deny": ["Bash(rm -rf:*)"]}}, root) == []
assert m.local_permission_notes(tracked, {}, root) == []
PY

# No local file, no note; and a real doctor run leaves the local file untouched.
root="$work/repo"
mkdir -p "$root/.nogging/state" "$root/.claude" "$root/scripts" "$root/openspec"
git init -q "$root"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
printf '{"permissions":{"allow":["Bash(*)"]}}\n' >"$root/.claude/settings.json"
export NOGGING_ROOT="$root"
rc_none=0; "$here/nogg" doctor >"$work/none.out" 2>&1 || rc_none=$?
! grep -q "settings.local.json" "$work/none.out" && ok "no local file, no local-permission note" || bad "a note without a local file"

printf '{"permissions":{"allow":["Bash(git status*)","Bash(git commit -m '"'"' *)","Bash(bash -n scripts/gone)"],"deny":["Bash(rm -rf *)"]}}\n' >"$root/.claude/settings.local.json"
before=$(sha256sum "$root/.claude/settings.local.json")
rc=0; "$here/nogg" doctor >"$work/with.out" 2>&1 || rc=$?
[[ "$(sha256sum "$root/.claude/settings.local.json")" == "$before" ]] && ok "the local file is byte-identical after doctor" || bad "doctor changed the local file"
grep -c "^NOTE  .claude/settings.local.json" "$work/with.out" | grep -q '^4$' && ok "doctor prints four notes, one per kind" || { bad "doctor notes"; grep settings.local "$work/with.out"; }
[[ $rc -eq $rc_none ]] && ok "the notes leave the exit status unchanged" || bad "exit status changed ($rc vs $rc_none)"

[[ $fail -eq 0 ]] && echo "all doctor local-permission checks passed" || exit 1
