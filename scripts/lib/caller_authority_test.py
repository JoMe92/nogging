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


if __name__ == '__main__':
    unittest.main()
