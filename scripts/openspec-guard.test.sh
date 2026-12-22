#!/usr/bin/env bash
# Medium: the Claude write guard and the Antigravity guard decide from
# scripts/lib/openspec_guard.py alone, never from scripts/nogg, the launcher or
# a compiled file (architecture-improvements-8 TASK-AIE-001).
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 -B - "$root" <<'PY'
import datetime as dt, importlib.util, json, os, shutil, socket, subprocess, sys, tempfile
from pathlib import Path
root = Path(sys.argv[1])
failures = []
def check(ok, label):
    print(('ok   - ' if ok else 'FAIL - ') + label)
    if not ok: failures.append(label)
def git(*args):
    subprocess.run(['git', *args], check=True, capture_output=True)

with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    copies = {}
    for name in ('real', 'poisoned'):
        scripts = tmp / name / 'scripts'
        (scripts / 'hooks').mkdir(parents=True)
        (scripts / 'lib').mkdir()
        for rel in ('hooks/pre-tool-use-openspec-guard', 'hooks/agy-guard', 'lib/openspec_guard.py',
                    'lib/nogg_launch.py', 'nogg'):
            shutil.copy2(root / 'scripts' / rel, scripts / rel)
        copies[name] = scripts
    poisoned = copies['poisoned'] / 'nogg'
    poisoned.write_text('#!/bin/sh\nexit 99\n')
    (copies['poisoned'] / 'lib/nogg_launch.py').write_text('import sys\nsys.exit(99)\n')

    main, linked = tmp / 'main', tmp / 'linked'
    git('init', '-q', str(main))
    git('-C', str(main), '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'f')
    git('-C', str(main), 'worktree', 'add', '-qb', 'linked', str(linked))
    locks = main / '.nogging/locks'
    locks.mkdir(parents=True)
    (main / '.nogging/state/sessions').mkdir(parents=True)
    (main / '.nogging/config.json').write_text('{}')
    base = {k: v for k, v in os.environ.items() if not k.startswith(('NOGG_', 'NOGGING_', 'CLAUDE_', 'T3CODE_'))}

    def claude(scripts, cwd, target, env=None):
        payload = json.dumps({'tool_input': {'file_path': str(target)}})
        run = subprocess.run(['bash', str(scripts / 'hooks/pre-tool-use-openspec-guard')], input=payload, text=True,
                             capture_output=True, cwd=cwd, env={**base, 'CLAUDE_PROJECT_DIR': str(cwd), **(env or {})})
        return run.returncode, run.stderr
    def agy(scripts, cwd, target, env=None):
        payload = json.dumps({'toolCall': {'name': 'write_to_file', 'args': {'TargetFile': str(target)}}})
        run = subprocess.run(['python3', str(scripts / 'hooks/agy-guard')], input=payload, text=True, capture_output=True,
                             env={**base, 'NOGG_SESSION_WORKING_DIR': str(cwd), 'NOGG_SESSION_AUTHORITY': 'trusted', **(env or {})})
        return json.loads(run.stdout)['decision']
    def lock(age=0, **extra):
        created = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=age)
        (locks / 'planning.lock').write_text(json.dumps({'pid': os.getpid(), 'host': socket.gethostname(),
                                                         'created_at': created.isoformat(), **extra}))
    def session(name, workdir):
        start = Path(f'/proc/{os.getpid()}/stat').read_text().rsplit(')', 1)[1].split()[19]
        (main / f'.nogging/state/sessions/{name}.json').write_text(json.dumps({
            'name': name, 'role': 'planning', 'state': 'running', 'session_pid': os.getpid(),
            'session_pid_start': start, 'working_dir': str(workdir), 'host': socket.gethostname()}))
        return {'session_name': name, 'session_root': str(main), 'host': socket.gethostname(),
                'pid': os.getpid(), 'pid_start': start}
    planner = {'NOGG_SESSION_ROLE': 'planning', 'NOGG_SESSION_NAME': 'mine'}

    def matrix():
        rows = {}
        def row(label, cwd, target, env=None):
            rows[label] = {name: (claude(s, cwd, target, env)[0], agy(s, cwd, target, env)) for name, s in copies.items()}
        (locks / 'planning.lock').unlink(missing_ok=True)
        row('outside openspec', linked, linked / 'README.md')
        row('no lock', linked, linked / 'openspec/a.md')
        (locks / 'openspec.readonly').write_text('')
        lock()
        row('sentinel', linked, linked / 'openspec/a.md', {'NOGG_SESSION_ROLE': 'planning'})
        (locks / 'openspec.readonly').unlink()
        lock(age=10**6)
        row('stale lock', linked, linked / 'openspec/a.md', {'NOGG_SESSION_ROLE': 'planning'})
        session('mine', linked)
        lock(session_name='other', session_root=str(main), pid_start='x')
        row('foreign lock', linked, linked / 'openspec/a.md', planner)
        lock(**session('mine', linked))
        row('own live lock', linked, linked / 'openspec/a.md', planner)
        row('own lock, other checkout', linked, main / 'openspec/a.md', planner)
        # The owner table (t3-foundation Decision 1); the planning role lets the Antigravity guard
        # reach the shared module, which then decides as it does for Claude.
        thread = lambda tid: {'NOGG_SESSION_ROLE': 'planning', 'T3CODE_THREAD_ID': tid}
        lock(owner_kind='t3-thread', owner_id='A', checkout=str(linked))
        row('thread lock, owning thread', linked, linked / 'openspec/a.md', thread('A'))
        row('thread lock, other thread', linked, linked / 'openspec/a.md', thread('B'))
        row('thread lock, terminal caller', linked, linked / 'openspec/a.md', {'NOGG_SESSION_ROLE': 'planning'})
        row('thread lock, other checkout', linked, main / 'openspec/a.md', thread('A'))
        lock(checkout=str(linked))
        row('lock without an owner', linked, linked / 'openspec/a.md', {'NOGG_SESSION_ROLE': 'planning'})
        return rows
    rows = matrix()
    expected = {'outside openspec': (0, 'allow'), 'no lock': (2, 'deny'), 'sentinel': (2, 'deny'),
                'stale lock': (2, 'deny'), 'foreign lock': (2, 'deny'), 'own live lock': (0, 'allow'),
                'own lock, other checkout': (2, 'deny'), 'thread lock, owning thread': (0, 'allow'),
                'thread lock, other thread': (2, 'deny'), 'thread lock, terminal caller': (2, 'deny'),
                'thread lock, other checkout': (2, 'deny'), 'lock without an owner': (2, 'deny')}
    for label, result in rows.items():
        check(result['real'] == result['poisoned'] == expected[label],
              f'{label}: a copy whose scripts/nogg exits 99 decides as the real copy {result}')
    lock(owner_kind='t3-thread', owner_id='A', checkout=str(linked))
    code, message = claude(copies['real'], linked, linked / 'openspec/a.md', {'T3CODE_THREAD_ID': 'B'})
    check(code == 2 and f't3-thread A in {linked}' in message,
          f'the refusal names the owner kind, id and checkout: {message!r}')
    (locks / 'planning.lock').unlink()
    moved = tmp / 'moved'
    git('-C', str(main), 'worktree', 'move', str(linked), str(moved))
    for name, scripts in copies.items():
        check(claude(scripts, main, moved / 'openspec/a.md')[0] == 2 and agy(scripts, main, moved / 'openspec/a.md') == 'deny',
              f'{name}: a moved worktree\'s openspec/ stays protected')

    scripts = copies['poisoned']
    marker = tmp / 'compiled-ran'
    cache = scripts / 'lib/__pycache__'
    cache.mkdir()
    planted = compile(f'open({str(marker)!r}, "w").write("x")\n', str(scripts / 'lib/openspec_guard.py'), 'exec')
    import marshal
    pyc = cache / f'openspec_guard.{sys.implementation.cache_tag}.pyc'
    pyc.write_bytes(importlib.util.MAGIC_NUMBER + b'\0' * 12 + marshal.dumps(planted))
    claude(scripts, main, main / 'openspec/a.md'); agy(scripts, main, main / 'openspec/a.md')
    check(not marker.exists(), 'a compiled file planted for the module is never run')
    shutil.rmtree(cache)
    claude(scripts, main, main / 'README.md'); agy(scripts, main, main / 'README.md')
    left = [str(p) for name in copies for p in (tmp / name / 'scripts').rglob('__pycache__')]
    check(not left, f'the hooks leave no __pycache__ under scripts/ {left}')

    # TASK-AIN-003: a planted json module never changes a decision (isolated Python).
    real = copies['real']
    shadow = tmp / 'shadow'; shadow.mkdir()
    (shadow / 'json.py').write_text('raise RuntimeError("planted")\n')
    (moved / 'json.py').write_text('import sys\nsys.exit(0)\n')
    pypath = {'PYTHONPATH': str(shadow)}
    (locks / 'planning.lock').unlink(missing_ok=True)
    code, err = claude(real, moved, moved / 'openspec/x.md')
    check(code == 2 and 'Nogging write boundary' in err, 'a json.py exiting 0 in the working directory: the Claude guard still exits 2')
    code, err = claude(real, moved, moved / 'openspec/x.md', pypath)
    check(code == 2 and 'Nogging write boundary' in err, 'a raising json on PYTHONPATH: the Claude guard exits 2')
    lock(**session('mine', moved))
    check(claude(real, moved, moved / 'openspec/x.md', planner)[0] == 0, 'own live lock with a json.py in the working directory: allows')
    check(claude(real, moved, moved / 'openspec/x.md', {**planner, **pypath})[0] == 0, 'own live lock with a json on PYTHONPATH: allows')
    (locks / 'planning.lock').unlink()
    (moved / 'json.py').unlink()
    command = json.loads((root / '.agents/hooks.json').read_text())['nogging-guard']['PreToolUse'][0]['hooks'][0]['command']
    check(command == json.loads((root / 'templates/antigravity/hooks.json').read_text())['nogging-guard']['PreToolUse'][0]['hooks'][0]['command'],
          'the shipped and template Antigravity guard commands agree')
    agents = tmp / 'agyrepo/.agents'; agents.mkdir(parents=True)
    shutil.copytree(real, tmp / 'agyrepo/scripts')
    payload = json.dumps({'toolCall': {'name': 'write_to_file', 'args': {'TargetFile': str(moved / 'openspec/x.md')}}})
    run = subprocess.run(['bash', '-c', command], input=payload, text=True, capture_output=True, cwd=agents,
                         env={**base, 'NOGG_SESSION_WORKING_DIR': str(moved), 'NOGG_SESSION_AUTHORITY': 'trusted', **pypath})
    check(run.stdout.strip() and json.loads(run.stdout)['decision'] == 'deny',
          f'the shipped Antigravity hook command denies with a shadowing json on PYTHONPATH {run.stdout!r} {run.stderr[-200:]!r}')

    (scripts / 'lib/openspec_guard.py').unlink()
    code, err = claude(scripts, main, main / 'README.md')
    check(code == 2 and 'Nogging write boundary' in err, 'without the module the Claude hook exits 2 with its boundary message')
    check(agy(scripts, main, main / 'README.md') == 'deny', 'without the module the Antigravity guard denies')

manifest = json.loads((root / 'package.json').read_text())['files']
check('scripts/lib/openspec_guard.py' in manifest, 'the package payload lists the module')
check("'scripts/lib/openspec_guard.py'" in (root / 'bin/lib/manifest.js').read_text(), 'the install manifest lists the module')
sys.exit(1 if failures else 0)
PY
echo "all openspec guard checks passed"
