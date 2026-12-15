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
    # An old pre-update broker refuses: one request, a relaunch instruction,
    # a non-zero exit and nothing ticked (no second request, no local fallback).
    old_server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    old_server.bind(str(address))
    old_server.listen(1)
    old_requests = []

    def serve_old():
        connection, _ = old_server.accept()
        with connection:
            raw = b''
            while chunk := connection.recv(4096):
                raw += chunk
            old_requests.append(json.loads(raw))
            connection.sendall(json.dumps({'ok': False, 'error': 'broker accepts only one closed Bead identifier'}).encode())

    old_worker = threading.Thread(target=serve_old)
    old_worker.start()
    old_env = {**env, 'NOGGING_ROOT': str(main), 'NOGG_TASK_DONE_SOCKET': str(address)}
    old_result = subprocess.run([str(source / 'scripts/nogg'), 'task-done', 'SPEC-proof'],
                                cwd=checkout, env=old_env, text=True, capture_output=True, timeout=15)
    old_worker.join(timeout=15)
    old_server.close()
    address.unlink()
    assert old_result.returncode != 0, (old_result.stdout, old_result.stderr)
    assert 'predates checkout-aware ticks; relaunch the session' in old_result.stderr + old_result.stdout, old_result
    assert old_requests == [{'bead_id': 'SPEC-proof', 'checkout': str(checkout)}], old_requests
    assert '- [ ] TASK-PROOF-001' in (checkout / 'openspec/changes/proof/tasks.md').read_text(), 'an old broker ticked a task'
    assert '- [ ] TASK-PROOF-001' in task_file.read_text(), 'an old broker ticked the launch checkout'

    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(str(address))
    server.listen(1)
    request_seen = {}
    response_seen = {}

    def serve_one():
        connection, _ = server.accept()
        with connection:
            raw = b''
            while chunk := connection.recv(4096):
                raw += chunk
            request_seen.update(json.loads(raw))
            response_seen.update(broker.handle_task_done_request(bridge, request_seen, repository))
            connection.sendall(json.dumps(response_seen).encode())

    worker = threading.Thread(target=serve_one)
    worker.start()
    client_env = {**env, 'NOGGING_ROOT': str(main), 'NOGG_TASK_DONE_SOCKET': str(address)}
    result = subprocess.run([str(source / 'scripts/nogg'), 'task-done', 'SPEC-proof'],
                            cwd=checkout, env=client_env, text=True,
                            capture_output=True, timeout=15)
    worker.join(timeout=15)
    server.close()
    assert not worker.is_alive(), 'broker handler did not finish'
    assert result.returncode == 0, (result.stdout, result.stderr)
    assert request_seen == {'bead_id': 'SPEC-proof', 'checkout': str(checkout)}
    assert response_seen.get('ok'), response_seen
    assert '- [x] TASK-PROOF-001' in (checkout / 'openspec/changes/proof/tasks.md').read_text()
    assert '- [ ] TASK-PROOF-001' in task_file.read_text(), 'broker ticked launch checkout'
    # repair-lead-completion §1: the broker also stages exactly the tick in the
    # caller's index and records its proof, bound to that checkout and base.
    assert response_seen.get('tick_proof') == bridge.TASK_TICK_PROOF_VERSION, response_seen
    assert 'staged and verified' in result.stdout, result.stdout
    staged_names = subprocess.run(['git', '-C', str(checkout), 'diff', '--cached', '--name-only'], check=True,
                                  capture_output=True, text=True, env=env).stdout
    assert staged_names == 'openspec/changes/proof/tasks.md\n', staged_names
    proof = json.loads((main / '.nogging/state/task-ticks/SPEC-proof.json').read_text())
    head = subprocess.run(['git', '-C', str(checkout), 'rev-parse', 'HEAD'], check=True,
                          capture_output=True, text=True, env=env).stdout.strip()
    assert (proof['checkout'], proof['base'], proof['task']) == (str(checkout), head, 'TASK-PROOF-001'), proof
    subprocess.run(['git', '-C', str(checkout), 'reset', '-q'], check=True, env=env)
    (checkout / 'openspec/changes/proof/tasks.md').write_text('- [ ] TASK-PROOF-001 tick a closed task\n')
    (main / '.nogging/state/task-ticks/SPEC-proof.json').unlink()

    # A broker from before verified ticks writes the checkbox but neither stages
    # nor records it: the requester says so and asks for a relaunch.
    address.unlink()
    unverified = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    unverified.bind(str(address))
    unverified.listen(1)
    def serve_unverified():
        connection, _ = unverified.accept()
        with connection:
            while connection.recv(4096):
                pass
            connection.sendall(json.dumps({'ok': True, 'output':
                'task-done: ticked TASK-PROOF-001 in openspec/changes/proof/tasks.md\n'}).encode())
    unverified_worker = threading.Thread(target=serve_unverified)
    unverified_worker.start()
    stale = subprocess.run([str(source / 'scripts/nogg'), 'task-done', 'SPEC-proof'], cwd=checkout, env=client_env,
                           text=True, capture_output=True, timeout=15)
    unverified_worker.join(timeout=15)
    unverified.close()
    address.unlink()
    assert stale.returncode != 0 and 'predates verified ticks' in stale.stderr, (stale.stdout, stale.stderr)
    (checkout / 'openspec/changes/proof/tasks.md').write_text('- [x] TASK-PROOF-001 tick a closed task\n')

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
    for bid, expected in [('SPEC-standalone', None), ('SPEC-followup', None),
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
    print('task-done broker: caller checkout is ticked; malformed, unregistered, and foreign paths are refused; '
          'a fast-lane Bead finishes with nothing to tick only while the ceremony switch is on')
PY
