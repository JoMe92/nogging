#!/usr/bin/env bash
# TASK-SCL-004: the internal `loop` session role (design Decisions 1 and 4).
# Command floor and read-only openspec/ for one agent only (feature frozen).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
from importlib.machinery import SourceFileLoader
from unittest.mock import patch
from pathlib import Path
import contextlib, io, json, os, shutil, subprocess, sys, tempfile
source = Path(sys.argv[1])
with tempfile.TemporaryDirectory(prefix='nogg loop role ') as td:
    root = Path(td) / 'main'; root.mkdir()
    for d in ('.pi/extensions', '.codex/rules', '.nogging/launch-profiles', '.nogging/launch-prompts'):
        shutil.copytree(source / d, root / d)
    subprocess.run(['bash', str(source / 'scripts/lib/test-fixture-config.sh'),
                    str(source / '.nogging/config.json'), str(root / '.nogging/config.json')], check=True)
    (root / 'scripts').mkdir()
    for name in ['session-launch', 'session-log-writer', 'openspec-sandbox', 'nogg']:
        shutil.copy2(source / 'scripts' / name, root / 'scripts' / name)
    (root / '.gitignore').write_text('.nogging/state/\n.nogging/locks/\n')
    subprocess.run(['git', 'init', '-q', str(root)], check=True)
    subprocess.run(['git', '-C', str(root), 'add', '.'], check=True)
    subprocess.run(['git', '-C', str(root), '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                    'commit', '-qm', 'seed'], check=True)
    os.environ['NOGGING_ROOT'] = str(root)
    m = SourceFileLoader('loop_role', str(source / 'scripts/nogg')).load_module()
    m.session_backend_module()
    from session_backend_tmux import TmuxBackend
    assert m.normalize_role('loop') == ('loop', 'loop')

    def loop(**extra):
        return {'name': 'nightly-scan', 'run_id': 'r-1', 'kickoff_message': '[nogg loop nightly-scan run r-1]\nlook', **extra}
    def records():
        return [r for _, r in m.session_records()]
    def refused(**kw):
        before = records()
        try:
            m.session_launch(**kw)
        except RuntimeError:
            pass
        else:
            raise AssertionError(f'accepted: {kw}')
        assert records() == before, 'a refused loop launch left a session record'

    calls = []
    with patch.object(m, 'tmux', side_effect=lambda *a, **k: calls.append(a)), \
         patch.object(TmuxBackend, 'pid', return_value=os.getpid()), \
         patch.object(m, 'tmux_sessions', return_value=set()), \
         patch.object(m, 'tmux_has_session', return_value=False), \
         patch.object(m, 'bead_records', side_effect=AssertionError('loop consulted a Bead')), \
         patch.object(m, 'unmet_dependencies', side_effect=AssertionError('loop consulted blockers')):
        # --- floor and fence, per authority ------------------------------------
        for authority in ('restricted', 'trusted'):
            data = loop(authority=authority, run_id=authority)
            with contextlib.redirect_stdout(io.StringIO()):
                name = m.session_launch('loop', None, None, False, None, agent='claude', loop=data)
            rec = next(r for r in records() if r['name'] == name)
            assert rec['profile'] == authority and not rec['floor_lifted'] and rec['openspec_readonly'] is True
            eff = json.loads(Path(rec['effective_settings_path']).read_text())
            deny = eff['permissions']['deny']
            for entry in m.FLOOR_DENY + m.OPENSPEC_READONLY_DENY + m.LOOP_DENY:
                assert entry in deny, f'{authority}: missing {entry}'
            assert 'Bash(./scripts/nogg session launch:*)' in deny
            allow = eff['permissions'].get('allow', [])
            assert not any('nogg session' in a for a in allow if a != m.INBOX_RULE), 'loop gained child-control rules'

        # --- no way to lift the floor ------------------------------------------
        base = dict(role='loop', bead=None, cwd=None, read_only=False, owner=None, loop=loop())
        refused(**{**base, 'profile': 'orchestrator'})
        refused(**{**base, 'full_access': True})
print('session-loop-role: ok')
PY
