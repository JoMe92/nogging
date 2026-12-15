#!/usr/bin/env bash
# SPEC-9085: launch arguments must reopen actual Git metadata, including linked
# worktrees, and preserve SSH overrides inside the outer filesystem namespace.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root="$work/repo with \"quotes\""
mkdir -p "$root/scripts" "$work/bin" "$work/home with spaces/.ssh"
cp "$here/nogg" "$here/session-launch" "$root/scripts/"
cp -r "$here/lib" "$root/scripts/"  # session-launch loads scripts/nogg through lib/nogg_launch.py
mkdir -p "$root/.nogging"
printf '{}\n' > "$root/.nogging/config.json"
git init -q "$root"
git -C "$root" -c user.name=Test -c user.email=test@example.com commit -qm initial --allow-empty
git -C "$root" worktree add -qb linked "$work/linked"
: > "$work/home with spaces/.ssh/config"
cat > "$work/bin/codex" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
with open(os.environ['LAUNCH_RESULT'], 'w') as f:
    json.dump({'argv': sys.argv[1:], 'ssh': os.environ.get('GIT_SSH_COMMAND')}, f)
STUB
chmod +x "$work/bin/codex"
export PATH="$work/bin:$PATH" LAUNCH_RESULT="$work/result.json"
for cwd in "$root" "$work/linked"; do
  env -u GIT_SSH_COMMAND HOME="$work/home with spaces" "$root/scripts/session-launch" \
    --agent codex --cwd "$cwd" --sandbox workspace-write --network off >/dev/null
  python3 - "$root" "$cwd" "$LAUNCH_RESULT" <<'PY'
import json, subprocess, sys, tomllib, shlex
root, cwd, result = sys.argv[1:]
data = json.load(open(result))
arg = next(a for a in data['argv'] if a.startswith('sandbox_workspace_write.writable_roots='))
roots = tomllib.loads(arg)['sandbox_workspace_write']['writable_roots']
def git(path, *args):
    return subprocess.check_output(['git', '-C', path, 'rev-parse', *args], text=True).strip()
expected = list(dict.fromkeys([git(root, '--path-format=absolute', '--git-common-dir'), git(cwd, '--absolute-git-dir')]))
assert roots == expected, (roots, expected)
assert shlex.split(data['ssh'])[0:2] == ['ssh', '-F']
assert shlex.split(data['ssh'])[2].endswith('/home with spaces/.ssh/config')
assert 'sandbox_workspace_write.network_access=false' in data['argv']
PY
  echo "ok - writable Git roots for $cwd"
done
GIT_SSH_COMMAND='operator-ssh --custom' "$root/scripts/session-launch" --agent codex --cwd "$root" >/dev/null
python3 - "$LAUNCH_RESULT" <<'PY'
import json, sys
assert json.load(open(sys.argv[1]))['ssh'] == 'operator-ssh --custom'
PY
echo 'ok - explicit SSH command preserved'
mkdir -p "$work/home with spaces/.agy-state"
for bad in /etc "$work/home with spaces" "$work/missing" "relative/dir"; do
  if HOME="$work/home with spaces" NOGG_CODEX_EXTRA_WRITABLE_ROOTS="$bad" \
      "$root/scripts/session-launch" --agent codex --cwd "$root" >/dev/null 2>&1; then
    echo "FAIL: extra root accepted: $bad" >&2; exit 1
  fi
done
echo 'ok - extra roots outside HOME, HOME itself, missing and relative are refused'

# SPEC-lmju: a Bead launch adds the Bead's worktree and the usage reservations, and nothing else.
NOGGING_ROOT="$root" XDG_CACHE_HOME="$work/cache" python3 - "$here/nogg" "$root" "$work" <<'PY'
import sys
from importlib.machinery import SourceFileLoader
from pathlib import Path
nogg, root, work = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
m = SourceFileLoader('nogg_bead_roots', nogg).load_module()
linked = work / 'linked'
roots = m.codex_writable_roots(linked, (), 'SPEC-abc1')
want_wt = str(root.parent / f'{root.name}-spec-abc1')
want_res = str(work / 'cache/nogging/usage/reservations')
assert want_wt in roots and want_res in roots, roots
assert str(root / '.git') in roots, roots                # Git common directory
assert len(roots) == len(set(roots)) and len(roots) == 4, roots  # common dir, linked gitdir, worktree, reservations
print('ok - the Bead\'s worktree and the usage reservations are writable roots')
other = m.codex_writable_roots(linked, (), 'SPEC-abc1')
assert str(root.parent / f'{root.name}-spec-zzzz') not in other, other
assert str(work / 'cache/nogging/usage') not in other and str(work / 'cache') not in other, other
assert str(linked) not in other, other
print('ok - another worktree and the rest of the usage cache are not writable')
# a launch without a Bead gets neither root
bare = m.codex_writable_roots(linked, ())
assert want_wt not in bare and want_res not in bare, bare
m.prepare_codex_bead_roots('SPEC-abc1')
assert Path(want_wt).is_dir() and Path(want_res).is_dir()
print('ok - roots are created empty for the sandbox to bind, and absent without a Bead')
# two Beads get disjoint roots; a traversal-shaped id or a symlinked root is refused
one = set(m.codex_bead_roots('SPEC-abc1')) - set(m.codex_bead_roots('SPEC-abc2'))
assert one == {want_wt}, one
for bad in ('../x', 'a/b', '..', '', '.hidden'):
    try: m.codex_writable_roots(linked, (), bad) if bad else m.codex_bead_roots(bad)
    except RuntimeError as exc: assert 'plain Bead ID' in str(exc), exc
    else: raise AssertionError(f'bead id accepted: {bad!r}')
(work / 'elsewhere').mkdir()
(root.parent / f'{root.name}-spec-link').symlink_to(work / 'elsewhere', target_is_directory=True)
try: m.codex_bead_roots('SPEC-link')
except RuntimeError as exc: assert 'symlink' in str(exc), exc
else: raise AssertionError('symlinked root accepted')
try: m.implementation_worktree('SPEC-link', 'fix/x', str(root.parent / f'{root.name}-spec-link'))
except RuntimeError as exc: assert 'symlink' in str(exc), exc
else: raise AssertionError('symlinked worktree location accepted')
print('ok - disjoint roots per Bead; traversal ids and symlinked roots are refused')
(root.parent / f'{root.name}-spec-link').unlink()
# a read-only state write is explained, with the path, the sandbox and the next step
import errno
class ReadOnlyDir:
    parent = None
    def mkdir(self, **kw): raise OSError(errno.EROFS, 'Read-only file system', '/ro/.nogging/state')
try: m.data_dir(ReadOnlyDir())
except RuntimeError as exc:
    text = str(exc)
    assert '/ro/.nogging/state' in text and 'writable roots' in text and 'signal blocked' in text, text
else: raise AssertionError('EROFS not explained')
assert m.read_only_error(OSError(errno.ENOENT, 'x')) is None
spec = str(m.read_only_message(root / 'openspec/changes/x/tasks.md'))
assert str(root / 'openspec') in spec, spec
assert 'planning session' in spec and 'discovery' in spec, spec
print('ok - a read-only state write is explained')
PY
