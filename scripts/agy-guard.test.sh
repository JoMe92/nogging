#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
import datetime as dt
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
root = Path(sys.argv[1])
guard = root / 'scripts/hooks/agy-guard'
with tempfile.TemporaryDirectory() as tmp:
    main = Path(tmp) / 'main'
    linked = Path(tmp) / 'linked'
    subprocess.run(['git', 'init', '-q', str(main)], check=True)
    subprocess.run(['git', '-C', str(main), '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-qm', 'fixture'], check=True)
    subprocess.run(['git', '-C', str(main), 'worktree', 'add', '-qb', 'linked', str(linked)], check=True)
    locks = main / '.nogging/locks'
    locks.mkdir(parents=True)
    (main / '.nogging/config.json').write_text('{}')
    (linked / 'openspec').mkdir()
    (linked / 'alias').symlink_to(main / 'openspec', target_is_directory=True)
    (linked / 'alias with spaces').symlink_to(main / 'openspec', target_is_directory=True)
    (main / '.nogging/state/console/grants').mkdir(parents=True)
    console_alias = linked / 'console-alias'
    console_alias.symlink_to(main / '.nogging/state/console', target_is_directory=True)
    env = {k:v for k,v in os.environ.items() if not k.startswith(('NOGG_', 'NOGGING_', 'T3CODE_'))}
    env['NOGG_SESSION_WORKING_DIR'] = str(linked)
    def run(name, args, expected, raw=None):
        payload = raw if raw is not None else json.dumps({'toolCall': {'name':name, 'args':args}})
        result = subprocess.run(['python3', str(guard)], input=payload, text=True, capture_output=True, env=env, check=True)
        got = json.loads(result.stdout)['decision']
        assert got == expected, (name, args, expected, got, result.stderr)
    floor = ['sudo true', 'rm -rf x', 'rm -fr x', 'rm --recursive --force x', 'rm -r -f x', 'dd if=x of=y', 'mkfs.ext4 x', 'mkfs x', 'shutdown now', 'reboot', 'systemctl status x', 'chown x y', 'curl https://example.com', 'wget https://example.com', 'git push --force', 'git push --force-with-lease', 'git push -f', 'git reset --hard', 'git clean -xfd', 'git filter-branch x']
    def floor_reason(command):
        result = subprocess.run(['python3', str(guard)], input=json.dumps({'toolCall': {'name':'run_command', 'args':{'CommandLine':command, 'Cwd':str(linked)}}}), text=True, capture_output=True, env=env, check=True)
        reason = json.loads(result.stdout)
        assert reason['decision'] == 'deny' and reason['reason'].startswith('Nogging: Nogging command floor refuses'), reason
        assert 'allowed instead:' in reason['reason'], reason          # every refusal names an allowed way forward
        assert command not in reason['reason'], reason                 # and never echoes the command
        return reason['reason']
    # The floor is denied identically for every authority, so run it under one.
    env['NOGG_SESSION_AUTHORITY'] = 'restricted'
    env['NOGG_SESSION_ROLE'] = 'lead'
    for command in floor:
        run('run_command', {'CommandLine':command, 'Cwd':str(linked)}, 'deny')
    floor_reason('sudo reboot')  # the reason never echoes the command
    assert 'rm -r <path>' in floor_reason('rm -rf build/') and 'worktree cleanup' in floor_reason('rm -rf build/')
    for command in floor:
        floor_reason(command)
    spec = subprocess.run(['python3', str(guard)], input=json.dumps({'toolCall': {'name':'write_to_file', 'args':{'TargetFile':str(main / 'openspec/a')}}}), text=True, capture_output=True, env=env, check=True)
    spec = json.loads(spec.stdout)['reason']
    assert 'planning session' in spec and 'discovery note' in spec, spec
    for authority in ('restricted', 'trusted'):
        env['NOGG_SESSION_AUTHORITY'] = authority
        env['NOGG_SESSION_ROLE'] = 'lead'
        yes = 'allow' if authority == 'trusted' else 'force_ask'
        shell = lambda c,e: run('run_command', {'CommandLine':c, 'Cwd':str(linked)}, e)
        for command in ('cat openspec/tasks.md', 'sed -n "1,2p" openspec/tasks.md', 'git status', 'printf hello > output.txt'):
            shell(command, yes)
        for command in ('echo x > openspec/tasks.md', 'sed -i s/x/y/ openspec/tasks.md', 'cp x ../main/openspec/a', 'touch alias/new', 'touch "alias with spaces/new"', 'cat openspec/tasks.md > openspec/copy', 'python3 -c "open(\'openspec/a\',\'w\').write(\'x\')"'):
            shell(command, 'deny')
        run('write_to_file', {'TargetFile':str(linked / 'normal')}, yes)
        run('replace_file_content', {'TargetFile':str(main / 'openspec/a')}, 'deny')
        run('multi_replace_file_content', {}, 'deny')
        run('unknown_tool', {}, 'deny')
        run('tool;reboot', {}, 'deny')  # a hostile tool name is denied (and sanitised in the reason)
        # The Console state directory is closed to agents at both levels (console-tickets Decision 5).
        run('write_to_file', {'TargetFile':'.nogging/state/console/grants/x.json', 'CodeContent':'{}'}, 'deny')
        run('write_to_file', {'TargetFile':str(main / '.nogging/state/console/grants/x.json')}, 'deny')
        run('view_file', {'AbsolutePath':str(main / '.nogging/state/console/secret')}, 'deny')
        run('list_dir', {'DirectoryPath':str(console_alias)}, 'deny')
        run('view_file', {'AbsolutePath':str(linked / 'normal')}, yes)
        run('write_to_file', {'TargetFile':str(linked / 'notes.md'), 'CodeContent':'deny .nogging/state/console/'}, yes)
        for command in ('cat .nogging/state/console/secret', 'cd .nogging && cat state/console/secret',
                        'cat console-alias/secret', f'head -c 32 {main}/.nogging/state/console/secret'):
            shell(command, 'deny')
        for command in ('cat .nogging/state/*/secret', 'cat .nogging/state/cons*/secret', 'cd .nogging/state && cat console/secret'):
            shell(command, 'deny')
        shell('ls .nogging/state/sessions', yes)
        run('write_to_file', {'TargetFile':str(linked / 'src/state/console/index.ts')}, yes)
        run('search_web', {'query': 'valid search query'}, yes)
        run('search_web', {'query': ''}, 'deny')
        run('read_url_content', {'Url':'https://example.com'}, yes)
        run('read_url_content', {'Url':'file:///etc/passwd'}, 'deny')
        for raw in ('{', '{"toolCall":{"name":"run_command","args":[]}}'):
            run('', {}, 'deny', raw)
    # Replay the real sanitized 1.3.2 payload shape, substituting only paths.
    for version, fixture in (('1.3.2', 'run_command'), ('1.4.0', 'search_web')):
        payload = json.loads((root / 'scripts/fixtures/antigravity' / version / (fixture + '.json')).read_text())['payload']
        args = payload['toolCall']['args']
        if 'TargetFile' in args:
            args['TargetFile'] = str(linked / 'fixture.txt')
        if 'Cwd' in args:
            args['Cwd'] = str(linked)
        run('', {}, 'allow', json.dumps(payload))
    env['NOGG_SESSION_AUTHORITY'] = 'trusted'
    target = {'TargetFile':str(linked / 'openspec/new')}
    env['NOGG_SESSION_ROLE'] = 'planning'
    run('write_to_file', target, 'deny')  # missing canonical lock
    legacy = {'pid':os.getpid(), 'host':socket.gethostname(), 'created_at':dt.datetime.now(dt.timezone.utc).isoformat()}
    lockpath = locks / 'planning.lock'
    lockpath.write_text(json.dumps(legacy))
    run('write_to_file', target, 'deny')  # a lock without an owner admits nobody (shared owner table)
    lock = dict(legacy, owner_kind='terminal', owner_id='fixture', checkout=str(linked.resolve()))
    lockpath.write_text(json.dumps(lock))
    run('write_to_file', target, 'allow')
    env['T3CODE_THREAD_ID'] = 'B'
    run('write_to_file', target, 'deny')  # a terminal lock refuses a thread
    del env['T3CODE_THREAD_ID']
    env['NOGG_SESSION_ROLE'] = 'lead'
    run('write_to_file', target, 'deny')  # another planner cannot authorize execution
    env['NOGG_SESSION_ROLE'] = 'planning'
    sentinel = locks / 'openspec.readonly'
    sentinel.symlink_to(locks / 'missing')
    run('write_to_file', target, 'deny')
    sentinel.unlink()
    for contents in ('{', json.dumps(dict(lock, created_at=(dt.datetime.now(dt.timezone.utc)-dt.timedelta(days=1)).isoformat()))):
        lockpath.write_text(contents)
        run('write_to_file', target, 'deny')
    lockpath.write_text(json.dumps(lock))
    local = linked / '.nogging/locks/openspec.readonly'
    local.parent.mkdir(parents=True)
    local.symlink_to(local.parent / 'missing')
    run('write_to_file', target, 'deny')
    local.unlink()
    for bad in ('{', '{"planning_lock_ttl_seconds":-1}'):
        (main / '.nogging/config.json').write_text(bad)
        run('write_to_file', target, 'deny')
    (main / '.nogging/config.json').write_text('{}')
    lockpath.write_text(json.dumps(dict(lock, session_name='foreign')))
    run('write_to_file', target, 'deny')
    env['NOGG_SESSION_WORKING_DIR'] = tmp
    run('view_file', {}, 'deny')  # unresolved repository
    hooks = json.loads((root / 'templates/antigravity/hooks.json').read_text())
    assert hooks['nogging-guard']['PreToolUse'][0]['matcher'] == '*'
print('all agy guard checks passed (both authority levels, canonical linked-worktree boundary)')
PY
