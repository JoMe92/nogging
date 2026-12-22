#!/usr/bin/env bash
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
import os, pathlib, subprocess, sys, tempfile
source = pathlib.Path(sys.argv[1])
launcher = os.environ.get('T3_SETUP_TEST_LAUNCHER', str(source/'scripts/nogg'))
env = {k: v for k, v in os.environ.items() if not k.startswith(('GIT_', 'NOGGING_', 'T3CODE_', 'BEADS_'))}
env.update(GIT_AUTHOR_NAME='Fixture', GIT_AUTHOR_EMAIL='f@example.invalid', GIT_COMMITTER_NAME='Fixture', GIT_COMMITTER_EMAIL='f@example.invalid')
with tempfile.TemporaryDirectory() as tmp:
    base = pathlib.Path(tmp); main = base/'main'; linked = base/'linked'; main.mkdir()
    def git(*args):
        subprocess.run(['git', '-C', str(main), *args], env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    git('init'); git('commit', '--allow-empty', '-m', 'fixture'); git('worktree', 'add', '-b', 'linked', str(linked))
    for repo in (main, linked):
        (repo/'.nogging').mkdir()
        (repo/'.nogging/config.json').write_text('{}')
    bindir = base/'bin'; bindir.mkdir(); bd = bindir/'bd'
    bd.write_text('#!/bin/sh\n[ "$BEADS_DOLT_AUTO_START" = 0 ] && [ "$1 $2 $3" = "--readonly --sandbox list" ] || exit 99\nprintf "exact database error\\nsecond line\\n" >&2\nexit 7\n'); bd.chmod(0o755)
    def run(where, **extra):
        return subprocess.run([launcher, 't3', 'setup'], cwd=where, capture_output=True, text=True,
            env={**env, 'PATH': str(bindir)+os.pathsep+env['PATH'], 'NOGGING_ROOT': str(where), **extra}, timeout=60)
    result = run(main)
    assert result.returncode and 'worktree' in result.stderr.lower(), result
    result = run(linked, T3CODE_WORKTREE_PATH=str(linked), T3CODE_PROJECT_ROOT=str(main))
    assert result.returncode and 'exact database error\nsecond line\n' in result.stderr, result
    bd.write_text('#!/bin/sh\n[ "$BEADS_DOLT_AUTO_START" = 0 ] && [ "$1 $2 $3" = "--readonly --sandbox list" ]\n'); bd.chmod(0o755)
    def snapshot():
        return {str(p.relative_to(base)): p.read_bytes() for p in base.rglob('*') if p.is_file()}
    before = snapshot()
    result = run(linked, T3CODE_WORKTREE_PATH=str(linked), T3CODE_PROJECT_ROOT=str(main))
    assert result.returncode == 0, result
    assert snapshot() == before, 'setup changed a file'
    for text in (f'worktree adopt {linked} --plan', 'plan-begin', f'worktree adopt {linked} --bead', 'hooks'):
        assert text in result.stdout, result
    for extra in ({'T3CODE_WORKTREE_PATH':str(main)}, {'T3CODE_PROJECT_ROOT':str(base)}):
        result = run(linked, **extra)
        assert result.returncode, result
    print('ok - t3 setup linked worktree, database, hooks and next commands')
PY
