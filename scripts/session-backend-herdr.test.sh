#!/usr/bin/env bash
# HDR-006, slimmed by TASK-TSL-006 to launch, stop and the unsafe socket refusal, against
# the real fake CLI/socket boundary.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import contextlib
import importlib.machinery
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch

source = Path(sys.argv[1])
for key in list(os.environ):
    if key.startswith(('NOGG_', 'HERDR_')) or key in {'TMUX', 'NOGGING_ROOT'}:
        os.environ.pop(key)
sys.path.insert(0, str(source / 'scripts/lib'))
from session_backend import BackendError, LogCapture, resolve
from session_backend_herdr import HerdrBackend, process_start

def run(*args, check=False, **kw):
    return subprocess.run(args, text=True, capture_output=True, **kw)

with tempfile.TemporaryDirectory(prefix='nogg.', dir='/tmp') as temp:
    root = Path(temp)
    stub = root / 'stub'
    stub.mkdir()
    (root / 'scripts').symlink_to(source / 'scripts', target_is_directory=True)
    executable = root / 'herdr'
    executable.write_text('#!/bin/sh\nexport HERDR_STUB_DIR=' + shlex.quote(str(stub)) +
                          '\nexec ' + shlex.quote(str(source / 'scripts/fixtures/herdr/bin/herdr')) + ' "$@"\n')
    executable.chmod(0o755)
    config = {'session_herdr_command': str(executable), 'session_repository_root': str(root),
              'session_repository_slug': 'backend-test', 'session_stop_grace_seconds': 0}
    (root / '.nogging').mkdir()
    (root / '.nogging/config.json').write_text(json.dumps(config))
    backend = resolve('herdr', config, run)
    server_pid = None
    processes = []

    def state():
        return json.loads((stub / 'state.json').read_text())

    def save(value):
        (stub / 'state.json').write_text(json.dumps(value))

    def rejects(call, message):
        try:
            call()
        except BackendError as exc:
            assert message in str(exc), str(exc)
        else:
            raise AssertionError('expected refusal: ' + message)

    def fault(name, enabled=True):
        path = stub / name
        if enabled:
            path.touch()
        else:
            path.unlink(missing_ok=True)

    sessions = root / '.nogging/state/sessions'
    sessions.mkdir(parents=True)
    def record(name, ref):
        value = {'name': name, 'backend': 'herdr', 'backend_ref': ref,
                 'state': 'running', 'role': 'lead', 'working_dir': str(root),
                 'log_path': str(root / (name + '.log'))}
        for key in ('session_pid', 'session_pid_start', 'session_pid_ns'):
            if key in ref:
                value[key] = ref[key]
        (sessions / (name + '.json')).write_text(json.dumps(value))
        return value

    def launch(name):
        ref = backend.prepare(name, str(root))
        record(name, ref)  # The record must exist before layout.apply executes.
        log = root / (name + '.log')
        ref = backend.start(name, str(root), {'NOGG_SESSION_AGENT': 'codex',
                            'NOGG_SESSION_NAME': name, 'NOGG_OPENSPEC_FENCE': '1',
                            'NOGG_SESSION_ROOT': str(root), 'NOGG_STARTUP_LOG': str(log)},
                            ['/bin/sh', '-c', 'echo recorder-output; sleep 120'],
                            LogCapture(str(log), str(source / 'scripts/session-log-writer')))
        processes.append(ref['session_pid'])
        return record(name, ref)

    try:
        # Socket checks name every rejected condition, before layout/record.
        unsafe = root / 'unsafe'
        unsafe.write_text('regular file')
        rejects(lambda: backend.verify_socket(str(unsafe)), 'not a Unix socket')
        link = root / 'link'
        link.symlink_to(unsafe)
        rejects(lambda: backend.verify_socket(str(link)), 'symlink')
        rejects(lambda: backend.verify_socket('/tmp/' + 'x' * 110), '108 bytes')
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as local:
            path = str(root / 'check.sock')
            local.bind(path)
            os.chmod(path, 0o660)
            rejects(lambda: backend.verify_socket(path), '0600')
            os.chmod(path, 0o600)
            with patch('session_backend_herdr.os.getuid', return_value=os.getuid() + 1):
                rejects(lambda: backend.verify_socket(path), 'owned')
            backend.verify_socket(path)

        # Seed a stopped fake. A tiny executable adapter supplies its test-only
        # state location without adding test variables to the server allowlist.
        run(str(executable), 'server', 'stop')
        fault('real_process')
        os.environ.update(CLAUDECODE='synthetic-nesting', TMUX='synthetic-parent',
                          TEST_TOKEN='synthetic-token', HERDR_SOCKET_PATH='/untrusted/other.sock')
        first = launch('sf-test-first')
        receipt = json.loads((backend.state / 'server.json').read_text())
        server_pid = receipt['pid']
        server_env = dict(item.split('=', 1) for item in Path(f'/proc/{server_pid}/environ').read_bytes()
                          .decode().split('\0') if '=' in item)
        assert not {'CLAUDECODE', 'TMUX', 'TEST_TOKEN', 'HERDR_SOCKET_PATH'} & server_env.keys()
        assert server_env['HERDR_CONFIG_PATH'] == str(backend.state / 'config.toml')
        assert (backend.state / 'config.toml').read_text() == backend._CONFIG
        assert stat.S_IMODE((backend.state / 'config.toml').stat().st_mode) == 0o600
        assert backend.live([first]) == ({first['name']}, set())
        panes = state()['panes']
        pane = panes[first['backend_ref']['pane_id']]
        argv = pane['foreground_processes'][0]['argv']
        assert argv[0].endswith('/scripts/session-pty-recorder') and argv[4] == '--'
        assert argv[5:] == ['/bin/sh', '-c', 'echo recorder-output; sleep 120']
        assert pane['agent'] == 'codex'
        child_env = Path(f"/proc/{first['session_pid']}/environ").read_bytes()
        assert b'HERDR_AGENT=codex\0' in child_env
        assert b'NOGG_OPENSPEC_FENCE=1\0' in child_env
        assert b'TEST_TOKEN=' not in child_env
        assert 'synthetic-token' not in (stub / 'calls.log').read_text()
        assert backend.live([first]) == ({first['name']}, set())

        # Unsafe permissions are rejected before the next session is recorded.
        sock = Path(first['backend_ref']['socket_path'])
        sock.chmod(0o660)
        rejects(lambda: backend.prepare('sf-test-unsafe', str(root)), '0600')
        assert not (sessions / 'sf-test-unsafe.json').exists()
        sock.chmod(0o600)
        # Restoring the deliberately changed mode also changes ctime. Restore
        # the fixture's receipt to the new socket identity before further work.
        receipt['socket'] = backend.verify_socket(str(sock))
        (backend.state / 'server.json').write_text(json.dumps(receipt))

        # Stop: the pane's process is gone and the session is no longer live.
        backend.kill(first)
        assert backend.live([first]) == (set(), set())

        print('ok - herdr backend: launch, stop and the unsafe socket refusal')
    finally:
        for pid in processes:
            if process_start(pid):
                try:
                    os.killpg(pid, signal.SIGHUP)
                except ProcessLookupError:
                    pass
        run(str(executable), 'server', 'stop')
        if server_pid:
            for _ in range(30):
                if not process_start(server_pid):
                    break
                time.sleep(0.05)
PY
