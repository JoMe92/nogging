#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
check_script="$root/scripts/check-openspec-writes"
# Exercise classification in process, without a Git repository per case.
python3 - "$check_script" <<'PY'
import importlib.machinery
import importlib.util
import os
import subprocess
import sys
import tempfile
loader = importlib.machinery.SourceFileLoader('check_openspec_writes', sys.argv[1])
module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
loader.exec_module(module)
row = b'- [ ] TASK-EXAMPLE-001 description\n'
ticked = row.replace(b'[ ]', b'[x]')
cases = [
    ('one tick', row, ticked, True),
    ('changed text', row, ticked.replace(b'description', b'other'), False),
    ('added row', row, ticked + row, False),
    ('two ticks', row * 2, ticked * 2, False),
    ('generic checkbox', b'- [ ] prose\n', b'- [x] prose\n', False),
    ('fake task id', b'- [ ] TASK-fake example\n', b'- [x] TASK-fake example\n', False),
    ('id suffix', row.replace(b'001 ', b'001x '), ticked.replace(b'001 ', b'001x '), False),
    ('backtick fence', b'```md\n' + row + b'```\n', b'```md\n' + ticked + b'```\n', False),
    ('tilde fence', b'~~~~\n' + row + b'~~~\n', b'~~~~\n' + ticked + b'~~~\n', False),
    ('closed fence', b'```\nexample\n```\n' + row, b'```\nexample\n```\n' + ticked, True),
    ('CRLF', row.replace(b'\n', b'\r\n'), ticked.replace(b'\n', b'\r\n'), True),
]
for name, old, new, expected in cases:
    assert module.tick_rows(old, new) == expected, name
metadata = b':100644 100644 old new M'
changes = [(metadata, b'openspec/changes/a/tasks.md')]
module.git = lambda *args: {b'old': row, b'new': ticked}[args[-1]]
for subject, expected in [(b'feat: done [SPEC-abc]', True), (b'feat: [BEAD-XXX]', False),
                          (b'feat: [1SPEC-abc]', False), (b'feat: [SPEC-a.b]', False),
                          (b'feat: [spec-a1]', True), (b'feat: [SPEC-abc-def]', False)]:
    assert module.is_tick(changes, subject) == expected, subject
assert not module.is_tick(changes * 2, b'feat: [SPEC-abc]')
# Compare directly with the hook: a conventional subject without a Bead token
# passes there only when the writer-line exemption matches.
hook = os.path.join(os.path.dirname(sys.argv[1]), 'hooks', 'commit-msg')
env = os.environ.copy()
env.pop('NOGGING_WRITER', None)
env.pop('SPECFORGE_WRITER', None)
writer_cases = [
    (b'Nogging-Writer: planning', True),
    (b'nogging-writer:\t sync \t', True),
    (b'SpecForge-Writer: planning', True),
    (b'specforge-writer: sync', True),
    (b'specForge-Writer: planning\n\nlater paragraph', True),
    (b'Nogging-Writer:\n planning', True),
    (b'Nogging-Writer: planning\n\nlater paragraph', True),
    (b'prefix Nogging-Writer: planning', False),
    (b'Nogging-Writer: planning extra', False),
    (b'Nogging-Writer: Planning', False),
    (b'NOGGING-Writer: planning', False),
    (b'Nogging-Writer planning', False),
]
with tempfile.NamedTemporaryFile() as message_file:
    for body, expected in writer_cases:
        message = b'docs: plan\n\n' + body + b'\n'
        message_file.seek(0)
        message_file.truncate()
        message_file.write(message)
        message_file.flush()
        hook_passes = subprocess.run([hook, message_file.name], env=env,
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
        assert module.has_writer_line(message) == expected, body
        assert hook_passes == expected, (body, hook_passes)
print('ok - in-process classifier and commit-msg writer parity cases')
PY
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
git init -q -b main "$work/repo"
cd "$work/repo"
git config user.name test
git config user.email test@example.com
mkdir -p openspec/changes/a
printf '%s\n' '- [ ] TASK-EXAMPLE-001 first' '- [ ] TASK-EXAMPLE-002 second' > openspec/changes/a/tasks.md
printf 'original\n' > openspec/changes/a/spec.md
git add .; git commit -qm base
git branch base
reset_case() { git checkout -q -f -B work base; git clean -qfd; }
commit_all() { git add -A; git commit -qm "$@"; }
pass() { if ! "$check_script" base >"$work/out" 2>&1; then printf 'FAIL: %s\n' "$1"; /bin/cat "$work/out"; exit 1; fi; echo "ok - $1"; }
reject() { if "$check_script" base >"$work/out" 2>&1; then echo "FAIL: $1"; exit 1; fi; echo "ok - $1"; }
tick() { python3 -c 'from pathlib import Path; p=Path("openspec/changes/a/tasks.md"); p.write_text(p.read_text().replace("- [ ] TASK-EXAMPLE-001", "- [x] TASK-EXAMPLE-001"))'; }

# Shell writes are checked even if they did not pass through a file-tool guard.
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'fix: shell edit [SPEC-abc]'
sha=$(git rev-parse HEAD)
reject 'untrailed shell edit fails'
grep -Fq "$sha" "$work/out"; grep -Fq 'openspec/changes/a/spec.md' "$work/out"
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: plan' -m 'Nogging-Writer: planning'
pass 'planning trailer passes'
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: sync' -m 'Nogging-Writer: sync'
pass 'sync trailer passes'
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: plan' -m $'Nogging-Writer: planning\n\nlater paragraph'
pass 'writer line before a later paragraph passes'
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: legacy plan' -m $'specForge-writer: sync\n\nlater paragraph'
pass 'legacy mixed-case writer line before a later paragraph passes'
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: fake trailer' -m 'embedded Nogging-Writer: planning'
reject 'embedded writer text fails'
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: malformed trailer' -m 'Nogging-Writer: planning extra'
reject 'malformed writer line fails'
reset_case
tick; commit_all 'feat: done [SPEC-abc]'; pass 'one unchanged task row tick passes'
reset_case
tick; printf 'extra\n' >> openspec/changes/a/tasks.md
commit_all 'feat: done [SPEC-abc]'; reject 'tick plus added row fails'
reset_case
tick; python3 -c 'from pathlib import Path; p=Path("openspec/changes/a/tasks.md"); p.write_text(p.read_text().replace("first", "changed"))'
commit_all 'feat: done [SPEC-abc]'; reject 'tick plus changed text fails'
reset_case
tick; printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'feat: done [SPEC-abc]'; reject 'tick plus another OpenSpec file fails'
reset_case
tick; commit_all 'feat: done'; reject 'tick without bead token fails'
reset_case
tick; python3 -c 'from pathlib import Path; p=Path("openspec/changes/a/tasks.md"); p.write_text(p.read_text().replace("- [ ] TASK-EXAMPLE-002", "- [x] TASK-EXAMPLE-002"))'
commit_all 'feat: done [SPEC-abc]'; reject 'two ticks fail'
reset_case
printf 'unicode\n' > 'openspec/changes/a/é.md'
commit_all 'fix: unicode [SPEC-abc]'; reject 'non-ASCII path is seen'
grep -Fq 'openspec/changes/a/é.md' "$work/out"
reset_case
# Merge-only OpenSpec changes are intentionally not checked; both parents are clean.
git checkout -qb side
printf 'side\n' > unrelated; commit_all 'side'
git checkout -q work
printf 'main\n' > another; commit_all 'main'
git merge -q --no-ff --no-commit side
printf 'merge edit\n' > openspec/changes/a/spec.md
git add openspec/changes/a/spec.md; git commit -qm 'merge side'
pass 'merge commit is skipped'
# The install writer (t3-foundation, Decision 8): the first scaffold commit only.
git init -q -b main "$work/fresh"
cd "$work/fresh"
git config user.name test
git config user.email test@example.com
printf 'code\n' > code.py; git add .; git commit -qm 'chore: seed [SPEC-seed]'
git branch base
reset_case
install_msg=(-m 'chore(install): scaffold openspec' -m 'Nogging-Writer: install')
mkdir openspec; printf 'schema: x\n' > openspec/config.yaml; printf '# P\n' > openspec/project.md
git add -A; git commit -q "${install_msg[@]}"
pass 'install trailer passes for both scaffold additions'
reset_case
mkdir openspec; printf '# P\n' > openspec/project.md
git add -A; git commit -q "${install_msg[@]}"
pass 'install trailer passes for one scaffold addition'
reset_case
mkdir openspec; printf '# P\n' > openspec/project.md; printf 'x\n' > openspec/other.md
git add -A; git commit -q "${install_msg[@]}"
reject 'install trailer on a third openspec path fails'
reset_case
mkdir openspec; printf '# P\n' > openspec/project.md
git add -A; git commit -qm 'chore(install): scaffold openspec [SPEC-abc]'
reject 'scaffold addition without the install trailer fails'
reset_case
mkdir openspec; printf '# P\n' > openspec/project.md
git add -A; git commit -qm 'chore(install): scaffold openspec' -m 'Nogging-Writer: install extra'
reject 'malformed install line fails'
reset_case
mkdir openspec; printf '# P\n' > openspec/project.md; ln -s project.md openspec/config.yaml
git add -A; git commit -q "${install_msg[@]}"
reject 'install trailer on a symlink fails'
reset_case
mkdir openspec; printf '# P\n' > openspec/project.md
git add -A; git commit -q "${install_msg[@]}"
printf '# Q\n' > openspec/project.md
git add -A; git commit -qm 'chore(install): again' -m 'Nogging-Writer: install'
reject 'install trailer on a later modification fails'
reset_case
mkdir openspec; printf '# P\n' > openspec/project.md
git add -A; git commit -qm 'chore: scaffold [SPEC-abc]' -m 'Nogging-Writer: planning'
printf 'schema: x\n' > openspec/config.yaml
git add -A; git commit -q "${install_msg[@]}"
reject 'install trailer once the parent holds openspec/ fails'
# An established base: the install trailer grants nothing where the base tree already holds openspec/.
git checkout -q -f -B work base
mkdir openspec; printf '# P\n' > openspec/project.md
git add -A; git commit -qm 'docs: plan [SPEC-abc]' -m 'Nogging-Writer: planning'
git branch established
git checkout -q -f -B work base
mkdir openspec; printf 'schema: x\n' > openspec/config.yaml
git add -A; git commit -q "${install_msg[@]}"
if "$check_script" established >"$work/out" 2>&1; then echo 'FAIL: install on a branch off a pre-openspec commit'; exit 1; fi
echo 'ok - install trailer on a branch off a pre-openspec commit fails against an established base'
git checkout -q -f --orphan orphan
git rm -rfq --cached . >/dev/null; git clean -qfdx
mkdir openspec; printf 'schema: x\n' > openspec/config.yaml
git add -A; git commit -q "${install_msg[@]}"
if "$check_script" established >"$work/out" 2>&1; then echo 'FAIL: install from an orphan root'; exit 1; fi
echo 'ok - install trailer on an orphan root fails against an established base'
"$check_script" base >"$work/out" 2>&1 || { echo 'FAIL: install into a project with history'; /bin/cat "$work/out"; exit 1; }
echo 'ok - install into an existing project with history but no openspec/ still passes'
git checkout -q -f work
if "$check_script" missing-ref >"$work/out" 2>&1; then echo 'FAIL: invalid base'; exit 1; else code=$?; fi
[[ $code -eq 2 ]]; echo 'ok - invalid base is an error'
