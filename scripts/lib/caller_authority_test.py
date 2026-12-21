"""Exercise caller authority with synthetic process evidence, without unshare."""
import importlib.machinery
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock


loader = importlib.machinery.SourceFileLoader(
    'nogg_caller_authority_test', str(Path(__file__).resolve().parents[1] / 'nogg'))
spec = importlib.util.spec_from_loader(loader.name, loader)
nogg = importlib.util.module_from_spec(spec)
sys.modules[loader.name] = nogg
loader.exec_module(nogg)


class AncestryTests(unittest.TestCase):
    def setUp(self):
        self.record = dict(name='lead', state='running', session_pid=42, session_pid_start='100')
        ancestors = mock.patch.object(nogg, 'process_ancestors', return_value=[(42, '100'), (1, '5')])
        ancestors.start()
        self.addCleanup(ancestors.stop)

    def test_pid_and_start_must_match_the_same_ancestor(self):
        records = [
            dict(self.record, session_pid=99),
            dict(self.record, session_pid_start='5'),
            dict(self.record, session_pid=1),
            self.record,
        ]
        self.assertEqual(nogg.ancestry_proven_records(records), [self.record])

    def test_only_active_records_in_store_order(self):
        first = dict(self.record, name='outer', state='starting', session_pid=1, session_pid_start='5')
        idle = dict(self.record, name='idle', state='idle')
        records = [first, dict(self.record, state='stopped'), self.record, idle]
        self.assertEqual(nogg.ancestry_proven_records(records), [first, self.record, idle])

    def test_pid_must_be_an_integer_even_when_equal_to_an_ancestor_pid(self):
        for pid in (True, 1.0, '1'):
            with self.subTest(pid=pid):
                record = dict(self.record, session_pid=pid, session_pid_start='5')
                self.assertEqual(nogg.ancestry_proven_records([record]), [])

    @mock.patch.object(nogg, 'pid_namespace', return_value='pid:[10]')
    def test_herdr_recorded_namespace_must_match_even_outside_fence(self, _namespace):
        match = dict(self.record, backend='herdr', session_pid_ns='pid:[10]')
        other = dict(match, session_pid_ns='pid:[20]')
        for fenced in ('0', '1'):
            with self.subTest(fenced=fenced), mock.patch.dict(os.environ, NOGG_OPENSPEC_FENCED=fenced):
                self.assertEqual(nogg.ancestry_proven_records([other, match]), [match])

    def test_legacy_herdr_record_cannot_vouch_inside_fence(self):
        legacy = dict(self.record, backend='herdr')
        records = [legacy, self.record]
        with mock.patch.dict(os.environ, NOGG_OPENSPEC_FENCED='1'):
            self.assertEqual(nogg.ancestry_proven_records(records), [self.record])
        with mock.patch.dict(os.environ, NOGG_OPENSPEC_FENCED='0'):
            self.assertEqual(nogg.ancestry_proven_records(records), records)


class RecordFileTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.path = self.root / 'session.json'
        self.path.touch()
        self.path.chmod(0o600)

    def test_private_regular_file_is_trusted(self):
        self.assertTrue(nogg._host_owned_file(self.path))

    def test_different_owner_is_not_trusted(self):
        other_uid = self.path.stat().st_uid + 1
        with mock.patch.object(os, 'getuid', return_value=other_uid):
            self.assertFalse(nogg._host_owned_file(self.path))

    def test_write_access_for_group_or_world_disqualifies_file(self):
        for mode in (0o620, 0o602):
            with self.subTest(mode=oct(mode)):
                self.path.chmod(mode)
                self.assertFalse(nogg._host_owned_file(self.path))

    def test_symlink_to_trusted_file_is_not_trusted(self):
        link = self.root / 'link'
        link.symlink_to(self.path)
        self.assertFalse(nogg._host_owned_file(link))

    def test_private_directory_is_not_a_record(self):
        self.assertFalse(nogg._host_owned_file(self.root))

    def test_missing_record_is_not_trusted(self):
        self.assertFalse(nogg._host_owned_file(self.root / 'missing'))


class FencedOrchestratorTests(unittest.TestCase):
    def test_no_session_or_ordinary_session_is_allowed_in_nested_namespace(self):
        ordinary = dict(name='worker', role='lead', floor_lifted=False)
        with mock.patch.object(nogg, '_in_initial_userns', return_value=False):
            for record in (None, ordinary):
                with self.subTest(record=record):
                    nogg.refuse_fenced_orchestrator(record, 'check usage')

    def test_nested_orchestrator_refusal_names_session_and_purpose(self):
        record = dict(name='controller', role='orchestrator', floor_lifted=False)
        with mock.patch.object(nogg, '_in_initial_userns', return_value=False):
            with self.assertRaisesRegex(RuntimeError, 'session controller .*nested user namespace.*refusing check usage'):
                nogg.refuse_fenced_orchestrator(record, 'check usage')

    def test_floor_lifted_alone_is_enough_to_refuse(self):
        record = dict(name='privileged', role='lead', floor_lifted=True)
        with mock.patch.object(nogg, '_in_initial_userns', return_value=False):
            with self.assertRaisesRegex(RuntimeError, 'session privileged .*nested user namespace.*refusing pause'):
                nogg.refuse_fenced_orchestrator(record, 'pause')

    def test_initial_namespace_allows_both_claims(self):
        with mock.patch.object(nogg, '_in_initial_userns', return_value=True):
            nogg.refuse_fenced_orchestrator(dict(role='orchestrator'), 'pause')
            nogg.refuse_fenced_orchestrator(dict(role='lead', floor_lifted=True), 'pause')


class HostOperatorTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.store = Path(directory.name)
        self.path = self.store / 'launch.json'
        self.path.touch()
        self.path.chmod(0o600)
        self.record = dict(state='running', session_pid=42, session_pid_start='100',
                           launcher_pid_ns='launch')
        # Distinguish the launch namespace from PID 1 so the fallback cannot
        # accidentally make a test of record trust pass.
        self.namespaces = {None: 'launch', 42: 'launch', '1': 'root', 7: 'root'}
        self.records = self.patch('session_records', return_value=[(self.path, self.record)])
        self.patch('ORCHESTRATOR_LOCKS', new=self.store)
        self.patch('process_start', return_value='100')
        self.patch('pid_namespace', side_effect=lambda pid=None: self.namespaces[pid])
        self.patch('process_ancestors', return_value=[(42, '100'), (7, '20')])
        self.initial = self.patch('_in_initial_userns', return_value=True)
        environment = mock.patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        os.environ.pop('NOGG_SESSION_NAME', None)

    def patch(self, name, **kwargs):
        patcher = mock.patch.object(nogg, name, **kwargs)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def test_live_launch_vouches_for_matching_caller(self):
        self.assertEqual(nogg.require_host_operator(self.store, 'pause'), 'operator')
        self.records.assert_called_once_with(self.store)

    def test_reused_launch_pid_cannot_vouch_for_matching_caller(self):
        self.record['session_pid_start'] = '99'
        with self.assertRaisesRegex(RuntimeError, 'PID namespace launch.*refusing pause'):
            nogg.require_host_operator(self.store, 'pause')

    def test_writable_record_cannot_vouch_for_matching_caller(self):
        for mode in (0o620, 0o602):
            with self.subTest(mode=oct(mode)):
                self.path.chmod(mode)
                with self.assertRaisesRegex(RuntimeError, 'PID namespace launch.*refusing pause'):
                    nogg.require_host_operator(self.store, 'pause')

    def test_writable_record_does_not_override_host_fallback(self):
        self.path.chmod(0o622)
        self.namespaces[None] = 'root'
        self.assertEqual(nogg.require_host_operator(self.store, 'pause'), 'operator')

    def test_no_records_and_unreadable_init_uses_outermost_readable_ancestor(self):
        self.records.return_value = []
        self.namespaces['1'] = None
        self.namespaces[None] = 'root'
        self.assertEqual(nogg.require_host_operator(self.store, 'pause'), 'operator')

    def test_trusted_launch_takes_precedence_over_matching_pid_one(self):
        self.namespaces[None] = 'root'
        with self.assertRaisesRegex(RuntimeError, 'PID namespace root.*refusing pause.*login shell on the host'):
            nogg.require_host_operator(self.store, 'pause')

    def test_nested_user_namespace_cannot_use_matching_launch(self):
        self.initial.return_value = False
        with mock.patch.object(os.path, 'isdir', return_value=True):
            with self.assertRaisesRegex(RuntimeError, 'nested user namespace.*refusing pause'):
                nogg.require_host_operator(self.store, 'pause')

    def test_refusal_text_passes_through_unchanged(self):
        reason = 'namespace check failed; refusing pause'
        with mock.patch.object(nogg.pause_module(), 'unproven_caller_refusal', return_value=reason):
            with self.assertRaises(RuntimeError) as caught:
                nogg.require_host_operator(self.store, 'pause')
        self.assertEqual(str(caught.exception), reason)


if __name__ == '__main__':
    unittest.main()
