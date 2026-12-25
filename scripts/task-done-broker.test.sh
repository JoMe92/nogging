#!/usr/bin/env bash
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
from pathlib import Path
import importlib.machinery
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading

source = Path(sys.argv[1])
env = {key: value for key, value in os.environ.items()
       if not key.startswith(('NOGG_', 'HERDR_')) and key != 'TMUX'}
with tempfile.TemporaryDirectory(prefix='nogg.') as temporary:
    base = Path(temporary)
    main = base / 'main'
    main.mkdir()
    (main / '.nogging').mkdir()
    tasks_dir = main / 'openspec/changes/proof'
    tasks_dir.mkdir(parents=True)
    task_file = tasks_dir / 'tasks.md'
    task_file.write_text('- [ ] TASK-PROOF-001 tick a closed task\n')
    bd = main / 'bd-stub'
    bd.write_text('''#!/usr/bin/env python3
import json, sys
bid = sys.argv[2]
if bid == 'SPEC-missing':
    print('[]'); sys.exit()
if bid == 'SPEC-unreadable':
    print('not json'); sys.exit()
labels = {'SPEC-fast': ['ceremony:fast'], 'SPEC-standalone': ['discovery'],
          'SPEC-followup': ['openspec:change:proof', 'openspec:followup'],
          'SPEC-badlabels': {'bad': 'labels'}, 'SPEC-change': ['openspec:change:proof'],
          'SPEC-ambiguous': ['ceremony:fast', 'ceremony:fast']}.get(
              bid, ['openspec:change:proof', 'openspec:task:TASK-PROOF-001'])
print(json.dumps([{'id': bid, 'status': 'open' if bid == 'SPEC-open' else 'closed', 'labels': labels}]))
''')
    bd.chmod(0o755)
    (main / '.nogging/config.json').write_text(json.dumps({'beads_command': str(bd)}))

    def git(*args):
        return subprocess.run(['git', '-C', str(main), *args], check=True,
                              capture_output=True, text=True, env=env)
    git('init', '-q')
    git('add', '.')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        'commit', '-qm', 'seed')
    checkout = base / 'execution'
    git('worktree', 'add', '-q', '-b', 'execution', str(checkout))

    os.environ.clear()
    os.environ.update(env)
    os.environ['NOGGING_ROOT'] = str(main)
    bridge = importlib.machinery.SourceFileLoader(
        'nogg_task_done_test', str(source / 'scripts/nogg')).load_module()
    broker = importlib.machinery.SourceFileLoader(
        'openspec_sandbox_test', str(source / 'scripts/openspec-sandbox')).load_module()
    repository = bridge.canonical_repository_state(main)

    # Classification must not mistake discovery labels for a mapping or repair
    # malformed mapping pairs by selecting one of the conflicting labels.
    matrix = [
        ([], 'unmapped'), (['discovery'], 'unmapped'),
        (['openspec:change:proof', 'openspec:followup'], 'followup'),
        (['openspec:change:proof', 'openspec:task:TASK-PROOF-001'], 'mapped'),
        (['openspec:change:proof'], 'invalid'),
        (['openspec:task:TASK-PROOF-001'], 'invalid'),
        (['openspec:change:', 'openspec:task:TASK-PROOF-001'], 'invalid'),
        (['openspec:change:proof', 'openspec:change:proof', 'openspec:task:TASK-PROOF-001'], 'invalid'),
        (['openspec:change:proof', 'openspec:task:TASK-PROOF-001', 'openspec:task:TASK-PROOF-001'], 'invalid'),
        (['openspec:followup'], 'invalid'),
        (['openspec:change:proof', 'openspec:followup', 'openspec:task:TASK-PROOF-001'], 'invalid'),
        ([42], 'invalid'),
    ]
    for labels, kind in matrix:
        result = bridge.classify_mapping({'id': 'SPEC-matrix', 'labels': labels})
        assert result.kind == kind, (labels, result)

    socket_dir = Path(temporary) / 's'
    socket_dir.mkdir()
    address = socket_dir / 'b'
    assert len(str(address).encode()) < 108, f'Unix socket path too long: {address}'

    def tree_and_index(where):
        files = {p.relative_to(where).as_posix(): p.read_bytes() for p in sorted(where.rglob('*'))
                 if p.is_file() and '.git' not in p.relative_to(where).parts[:1]}
        index = subprocess.run(['git', '-C', str(where), 'ls-files', '-s'], check=True, capture_output=True,
                               text=True, env=env).stdout
        return files, index

    # beads-owned-status, Decision 2: task-done sends no broker request. A broker of any
    # age listens on the session's socket and is never contacted; task-done checks the
    # closure in the caller's checkout and writes nothing there or in the launch checkout.
    for reply in ({'ok': False, 'error': 'broker accepts only one closed Bead identifier'},
                  {'ok': True, 'output': 'task-done: ticked TASK-PROOF-001 in openspec/changes/proof/tasks.md\n'}):
        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        server.bind(str(address))
        server.listen(1)
        server.settimeout(0.5)
        before, launch = tree_and_index(checkout), tree_and_index(main)
        result = subprocess.run([str(source / 'scripts/nogg'), 'task-done', 'SPEC-proof'], cwd=checkout,
                                env={**env, 'NOGGING_ROOT': str(main), 'NOGG_TASK_DONE_SOCKET': str(address)},
                                text=True, capture_output=True, timeout=15)
        try:
            connection, _ = server.accept()
        except socket.timeout:
            connection = None
        else:
            connection.sendall(json.dumps(reply).encode())
            connection.close()
        server.close()
        address.unlink()
        assert connection is None, 'task-done opened the broker socket'
        assert result.returncode == 0, (result.stdout, result.stderr)
        assert 'status lives in Beads; nothing to tick' in result.stdout, result.stdout
        assert tree_and_index(checkout) == before, 'task-done changed the caller checkout'
        assert tree_and_index(main) == launch, 'task-done changed the launch checkout'
        assert not (main / '.nogging/state/task-ticks').exists(), 'task-done wrote a tick record'

    # The broker itself is unchanged (Decision 10): its task-done request runs the same
    # check in the caller's checkout, and nothing is ticked or staged there.
    before = tree_and_index(checkout)
    response = broker.handle_task_done_request(bridge, {'bead_id': 'SPEC-proof', 'checkout': str(checkout)},
                                               repository)
    assert response.get('ok') and 'nothing to tick' in response.get('output', ''), response
    assert tree_and_index(checkout) == before, 'the broker request changed the caller checkout'

    def refused(request, phrase):
        response = broker.handle_task_done_request(bridge, request, repository)
        assert not response.get('ok') and phrase in response.get('error', ''), response
    refused({'bead_id': 'SPEC-proof'}, 'exactly')
    refused({'bead_id': 'SPEC-proof', 'checkout': str(base / 'unknown')}, 'registered')
    refused({'bead_id': 'SPEC-proof', 'checkout': str(checkout), 'extra': True}, 'exactly')

    other = base / 'other'
    other.mkdir()
    subprocess.run(['git', '-C', str(other), 'init', '-q'], check=True, env=env)
    refused({'bead_id': 'SPEC-proof', 'checkout': str(other)}, 'different repository')

    # Exercise the same completion contract directly and through the broker.
    checked = checkout / 'openspec/changes/proof/tasks.md'
    snapshot = checked.read_bytes()
    for bid, expected in [('SPEC-proof', None), ('SPEC-standalone', None), ('SPEC-followup', None),
                          ('SPEC-missing', 'no such Bead'), ('SPEC-open', 'not closed'),
                          ('SPEC-unreadable', 'unreadable tracker'),
                          ('SPEC-badlabels', 'unreadable OpenSpec labels'),
                          ('SPEC-change', 'incomplete OpenSpec labels'),
                          ('SPEC-ambiguous', 'ambiguous ceremony:fast')]:
        for _ in range(2):
            direct = subprocess.run([str(source / 'scripts/nogg'), 'task-done', bid],
                                    cwd=checkout, env={**env, 'NOGGING_ROOT': str(checkout)},
                                    capture_output=True, text=True, timeout=15)
            response = broker.handle_task_done_request(bridge, {'bead_id': bid, 'checkout': str(checkout)}, repository)
            assert (direct.returncode == 0) == (expected is None), (bid, direct.stderr)
            assert response.get('ok') == (expected is None), (bid, response)
            if expected:
                assert expected in direct.stderr + direct.stdout and expected in response['error']
            assert checked.read_bytes() == snapshot and '- [ ]' in task_file.read_text()

    # Duplicate approved task definitions must never be ticked, directly or via broker.
    checked.write_text('- [ ] TASK-PROOF-001 first\n- [ ] TASK-PROOF-001 duplicate\n')
    duplicate = checked.read_bytes()
    direct = subprocess.run([str(source / 'scripts/nogg'), 'task-done', 'SPEC-proof'],
                            cwd=checkout, env={**env, 'NOGGING_ROOT': str(checkout)},
                            capture_output=True, text=True, timeout=15)
    response = broker.handle_task_done_request(bridge, {'bead_id': 'SPEC-proof', 'checkout': str(checkout)}, repository)
    assert direct.returncode != 0 and 'ambiguous or mismatched approved task' in direct.stderr + direct.stdout, direct
    assert not response.get('ok') and 'ambiguous or mismatched approved task' in response['error'], response
    assert checked.read_bytes() == duplicate and '- [ ]' in task_file.read_text()
    checked.write_bytes(snapshot)

    # TASK-CER-002 (adaptive-ceremony): "task-done finishes a fast-lane Bead"
    # through the broker. Under the default mode the unmapped Bead is refused as
    # before; with the switch on the broker ticks nothing and reports success.
    fast_request = {'bead_id': 'SPEC-fast', 'checkout': str(checkout)}
    ticked = (checkout / 'openspec/changes/proof/tasks.md').read_text()
    assert bridge.ceremony_mode(bridge.CFG) == 'always-full'
    refused(fast_request, 'carries no openspec:task: label')
    bridge.CFG['ceremony'] = {'mode': 'adaptive'}
    try:
        response = broker.handle_task_done_request(bridge, fast_request, repository)
    finally:
        del bridge.CFG['ceremony']
    assert response.get('ok'), response
    assert 'SPEC-fast is a fast-lane Bead (ceremony:fast); there is no task to tick' in response['output'], response
    assert (checkout / 'openspec/changes/proof/tasks.md').read_text() == ticked, 'a fast-lane Bead ticked a task'
    assert '- [ ] TASK-PROOF-001' in task_file.read_text(), 'a fast-lane Bead ticked the launch checkout'

    # A real staged production diff over the fast-lane file limit is refused in
    # both paths, without touching either checkout's task file.
    git('branch', 'develop')
    for name in ('one.py', 'two.py', 'three.py'):
        (checkout / name).write_text('value = 1\n')
    subprocess.run(['git', '-C', str(checkout), 'add', 'one.py', 'two.py', 'three.py'], check=True, env=env)
    config = checkout / '.nogging/config.json'
    saved_config = config.read_text()
    config.write_text(json.dumps({'beads_command': str(bd), 'ceremony': {'mode': 'adaptive'}}))
    bridge.CFG['ceremony'] = {'mode': 'adaptive'}
    try:
        direct = subprocess.run([str(source / 'scripts/nogg'), 'task-done', 'SPEC-fast'],
                                cwd=checkout, env={**env, 'NOGGING_ROOT': str(checkout)},
                                capture_output=True, text=True, timeout=15)
        response = broker.handle_task_done_request(bridge, fast_request, repository)
        assert direct.returncode != 0 and 'needs-spec' in direct.stderr + direct.stdout, direct
        assert not response.get('ok') and 'needs-spec' in response['error'], response
        assert checked.read_bytes() == snapshot and '- [ ]' in task_file.read_text()
    finally:
        del bridge.CFG['ceremony']
        config.write_text(saved_config)

    contract = subprocess.run([str(source / 'scripts/openspec-sandbox'), '--contract'],
                              check=True, capture_output=True, text=True, env=env)
    assert {'checkout-task-broker', 'verified-task-tick'} <= set(json.loads(contract.stdout)['features'])
    print('task-done broker: task-done opens no broker socket and changes no checkout; malformed, unregistered, '
          'and foreign broker requests are refused; a fast-lane Bead finishes with nothing to tick only while the '
          'ceremony switch is on')
PY
