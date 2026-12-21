"""Interrupted-run report, scope and lazy loading at the CLI boundary."""
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import recover_cli


class RecoverTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        (cls.root / '.nogging').mkdir()
        (cls.root / '.nogging/config.json').write_text('{}')
        with patch.dict(os.environ, NOGGING_ROOT=tmp.name):
            cls.cli = SourceFileLoader('nogg_recover_test', str(HERE.parent / 'nogg')).load_module()

    def setUp(self):
        env = patch.dict(os.environ, NOGG_SESSION_NAME='')
        env.start()
        self.addCleanup(env.stop)
        for name in ('_lib_import', 'recover_scan', 'session_store'):
            self.addCleanup(setattr, self.cli, name, getattr(self.cli, name))

    def report(self, command):
        output = io.StringIO()
        with redirect_stdout(output):
            try:
                command()
            except SystemExit as exc:
                return exc.code, output.getvalue()
        return 0, output.getvalue()

    def test_delegate_and_module_render_the_same_stale_lock(self):
        self.cli.recover_scan = lambda: ([('Locks', ['sync.lock: STALE'])], ['stale sync.lock'])
        direct = self.report(lambda: recover_cli.recover(self.cli.WORKTREE_HOST))
        self.assertEqual(self.report(self.cli.recover), direct)
        self.assertEqual(direct, (1, '== Locks ==\n  sync.lock: STALE\n\n'
                                     'recover: 1 item(s) need attention: stale sync.lock\n'))

    def test_scope_read_each_time_and_only_for_a_lead(self):
        self.cli.recover_scan = lambda: ([], [])
        self.cli.session_store = lambda name: self.root
        name = 'sf-lead-spec-example'
        os.environ['NOGG_SESSION_NAME'] = name
        record = self.root / (name + '.json')
        for fields, expected in [({}, 'this session works only Bead SPEC-example'),
                                 ({'authorized_change': 'example'}, 'this session works only change example'),
                                 ({'role': 'planner'}, 'clear to select work with bd ready')]:
            with self.subTest(fields=fields):
                record.write_text(json.dumps({'bead_id': 'SPEC-example', **fields}))
                self.assertEqual(self.report(self.cli.recover),
                                 (0, f'recover: nothing in flight — {expected}\n'))

    def test_missing_module_named(self):
        original = self.cli._lib_import

        def without_recover(*names):
            if 'recover_cli' in names:
                raise ModuleNotFoundError('recover_cli')
            return original(*names)

        self.cli._lib_import = without_recover
        with self.assertRaisesRegex(RuntimeError, 'scripts/lib/recover_cli.py is not installed'):
            self.cli.recover()


if __name__ == '__main__':
    unittest.main()
