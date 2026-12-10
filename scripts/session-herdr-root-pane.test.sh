#!/usr/bin/env bash
# TASK-HHB-007 (Decision 8), slimmed by TASK-TSL-006 to one case: the operator pane
# is not closed.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile

source = Path(sys.argv[1])
sys.dont_write_bytecode = True
for key in list(os.environ):
    if key.startswith(('NOGG_', 'HERDR_')) or key in {'TMUX', 'NOGGING_ROOT'}:
        os.environ.pop(key)
sys.path.insert(0, str(source / 'scripts/lib'))
from session_backend import BackendError
from session_backend_herdr import HerdrBackend


class LogCapture:
    def __init__(self, path, writer):
        self.path = path
        self.writer = writer
        self.max_bytes = 1048576
        self.rotation_depth = 3


with tempfile.TemporaryDirectory(prefix='nogg.', dir='/tmp') as directory:
    tmp = Path(directory)
    stub = tmp / 'stub'
    stub.mkdir()
    sock = str(tmp / 'herdr.sock')
    assert len(os.fsencode(sock)) < 108
    (stub / 'socket_path').write_text(sock)
    (stub / 'real_process').touch()
    executable = tmp / 'herdr'
    executable.write_text('#!/bin/sh\nexport HERDR_STUB_DIR=' + shlex.quote(str(stub)) +
                          '\nexec ' + shlex.quote(str(source / 'scripts/fixtures/herdr/bin/herdr')) + ' "$@"\n')
    executable.chmod(0o755)

    repo = tmp / 'repo'
    repo.mkdir()
    subprocess.run(['git', 'init', '-q', str(repo)], check=True)
    subprocess.run(['git', '-C', str(repo), '-c', 'user.name=test', '-c', 'user.email=test@example.com',
                    'commit', '--allow-empty', '-m', 'init'], check=True)

    (repo / 'scripts').symlink_to(source / 'scripts', target_is_directory=True)
    (repo / '.nogging').mkdir(exist_ok=True)
    config = {'session_backend': 'herdr', 'session_herdr_command': str(executable),
              'session_herdr_session': 'nogging', 'usage_gate': {'enabled': False},
              'session_repository_root': str(repo), 'session_repository_slug': 'repo',
              'beads_command': 'bd', 'session_state_dir': '.nogging/state/sessions'}
    (repo / '.nogging/config.json').write_text(json.dumps(config))
    (repo / '.nogging/state/sessions').mkdir(parents=True, exist_ok=True)

    stub_bin = tmp / 'bin'
    stub_bin.mkdir()
    (stub_bin / 'bd').write_text('#!/bin/sh\necho "[]"\nexit 0\n')
    (stub_bin / 'bd').chmod(0o755)
    (stub_bin / 'dolt').write_text('#!/bin/sh\nexit 0\n')
    (stub_bin / 'dolt').chmod(0o755)

    # Stop any pre-existing server in the stub before starting ours
    subprocess.run([str(executable), '--session', 'nogging', 'server', 'stop'],
                   env=dict(os.environ, HERDR_STUB_DIR=str(stub)), check=True)

    # Start herdr server
    env_base = dict(os.environ, HERDR_STUB_DIR=str(stub), NOGGING_ROOT=str(repo),
                    PATH=str(stub_bin) + ':' + os.environ.get('PATH', ''))
    res = subprocess.run([str(source / 'scripts/nogg'), 'session', 'herdr-server', 'start'],
                         env=env_base, text=True, capture_output=True)
    assert res.returncode == 0, res.stderr

    backend = HerdrBackend(config, lambda *args, check=False, **kw: subprocess.run(
        args, text=True, capture_output=True, env=env_base, **kw))

    try:
        state_file = stub / 'state.json'
        ws_track = backend.state / 'workspace.json'

        # Unlabelled pane not matching workspace.json (e.g. operator pane) is NOT closed
        ref3 = backend.prepare('sf-test-3', str(repo))
        # Clear workspace.json to simulate an already established workspace
        ws_track.unlink(missing_ok=True)
        # Add an unlabelled operator pane manually to the workspace
        st = json.loads(state_file.read_text())
        op_pane_id = f"{ref3['workspace']}:p_operator"
        st['panes'][op_pane_id] = {
            'pane_id': op_pane_id,
            'workspace_id': ref3['workspace'],
            'terminal_id': 'term_operator',
            'cwd': str(repo)
        }
        state_file.write_text(json.dumps(st))

        started3 = backend.start('sf-test-3', str(repo), {}, ['/bin/sleep', '120'],
                                 LogCapture(str(repo / 'test3.log'), str(source / 'scripts/session-log-writer')))
        st_after3 = json.loads(state_file.read_text())
        assert op_pane_id in st_after3['panes'], "untracked unlabelled operator pane was unexpectedly closed!"
        backend.kill(started3)

        print('ok - the operator pane is not closed')
    finally:
        subprocess.run([str(executable), '--session', 'nogging', 'server', 'stop'],
                       env=dict(os.environ, HERDR_STUB_DIR=str(stub)), check=True)
PY
