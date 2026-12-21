"""Check token usage delegates against the extracted CLI and the live launcher."""
import argparse
import contextlib
import io
import importlib.machinery
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest import mock

import token_usage_cli as cli

loader = importlib.machinery.SourceFileLoader('nogg_usage_cli_test', str(Path(__file__).resolve().parents[1] / 'nogg'))
spec = importlib.util.spec_from_loader(loader.name, loader)
nogg = importlib.util.module_from_spec(spec)
sys.modules[loader.name] = nogg
loader.exec_module(nogg)


class RenderingTests(unittest.TestCase):
    def test_session_delegate_preserves_unknown_counters(self):
        tokens = dict(input_tokens=2, output_tokens=3, cache_read_tokens=0, cache_write_tokens=0)
        totals = dict(tokens=tokens, unknown_counters=dict.fromkeys(tokens, 1), events=1, inference_duration_ms=0)
        doc = dict(session='s', segment_id='seg', runtime='pi', totals=totals, wall_runtime_ms=None,
                   runtime_quality='unknown', by_model={}, attribution=[], notes=[])
        text = nogg.render_usage_session(doc)
        self.assertEqual(text, cli.render_usage_session(nogg.WORKTREE_HOST, doc))
        self.assertIn('input 2+?', text)

    def test_bead_report_uses_live_host(self):
        coverage = dict(events_in_window=0, unknown_model=0, unknown_task=0, unknown_complexity=0, untimed_events=0)
        doc = dict(window={'from': 'a', 'to': 'b'}, group_by='bead', filters={}, coarse=[], coverage=coverage,
                   pending={}, sync={}, as_of='b', notes=[])
        with mock.patch.object(nogg, 'usage_report_module') as report:
            report.return_value.render_bead_report.return_value = ['host report']
            text = nogg.render_usage_report(doc)
            self.assertEqual(text, cli.render_usage_report(nogg.WORKTREE_HOST, doc))
            self.assertIn('host report', text)

    def test_missing_module_names_file(self):
        with mock.patch.object(nogg, '_lib_import', side_effect=ModuleNotFoundError(name='token_usage_cli')):
            with self.assertRaisesRegex(RuntimeError, r'scripts/lib/token_usage_cli\.py'):
                nogg.render_usage_session({})

    def test_missing_dependency_is_not_misdiagnosed(self):
        error = ModuleNotFoundError(name='dependency')
        with mock.patch.object(nogg, '_lib_import', side_effect=error):
            with self.assertRaises(ModuleNotFoundError) as caught:
                nogg.render_usage_report({})
            self.assertIs(caught.exception, error)


class CommandTests(unittest.TestCase):
    def compare(self, **options):
        args = argparse.Namespace(**options)
        results = []
        for call in (nogg.token_usage_command, lambda a: cli.token_usage_command(nogg.WORKTREE_HOST, a)):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                try:
                    result = call(args)
                except (RuntimeError, SystemExit) as exc:
                    result = (type(exc), str(exc))
                results.append((result, out.getvalue()))
        self.assertEqual(*results)
        return results[0]

    def test_read_timeouts_name_command_and_remedy(self):
        rep = nogg.usage_report_module()
        store = mock.Mock(database='usage-db')
        error = rep.StoreTimeout('timed out', 7)
        with mock.patch.object(nogg, 'collect_store', return_value=store), \
             mock.patch.object(nogg, 'usage_query_timeout', return_value=7), \
             mock.patch.object(rep, 'load_counts', side_effect=error) as counts, \
             mock.patch.object(rep, 'load_facts', side_effect=error):
            for verb in ('report', 'session', 'export', 'status'):
                with self.subTest(verb=verb):
                    (kind, message), output = self.compare(usage_command=verb, from_=None, to=None)
                    self.assertIs(kind, RuntimeError)
                    self.assertIn(f'token-usage {verb}: local Dolt query timed out after 7s reading usage-db', message)
                    self.assertIn('raise token_usage_query_timeout_seconds in .nogging/config.json', message)
                    self.assertEqual(output, '')
            counts.assert_called_with(store, timeout=7)

    def test_collection_missing_session(self):
        with mock.patch.object(nogg, 'session_records', return_value=[]):
            (kind, message), _ = self.compare(usage_command='collect', drain=False, session='missing')
            self.assertIs(kind, RuntimeError)
            self.assertIn('see `nogg session list`', message)

    def test_sync_and_import_refused(self):
        record = dict(name='lead', role='lead', profile='restricted')
        with mock.patch.object(nogg, 'collect_store'), mock.patch.object(nogg, 'calling_session_record', return_value=record):
            for verb in ('sync', 'import'):
                (kind, message), _ = self.compare(usage_command=verb)
                self.assertIs(kind, RuntimeError)
                self.assertIn('remote sync is refused', message)

    def test_failed_compaction_prints_json_and_exits_one(self):
        with mock.patch.object(nogg, 'collect_store') as store:
            store.return_value.compact.return_value = dict(state='failed', error='busy')
            result, output = self.compare(usage_command='compact', json=True)
            self.assertEqual(result, (SystemExit, '1'))
            self.assertIn('nogg.token-usage.compact/v1', output)


class AuthorityTests(unittest.TestCase):
    def setUp(self):
        self.record = dict(name='sf-lead-test', role='lead', profile='restricted')
        for name, result in [('session_records', [(None, self.record)]), ('calling_session_record', self.record)]:
            patch = mock.patch.object(nogg, name, return_value=result)
            patch.start()
            self.addCleanup(patch.stop)

    def test_trusted_lead_drain_refused_before_store_access(self):
        self.record['profile'] = 'trusted'
        args = argparse.Namespace(usage_command='collect', drain=True, json=False)
        expected = ('token-usage collect --drain is refused inside supervised session sf-lead-test '
                    '(role lead): it drains the live usage store; the operator or the orchestrator runs it')
        with mock.patch.object(nogg, 'collect_store', side_effect=AssertionError('store accessed')) as store:
            for call in (lambda: nogg.token_usage_command(args),
                         lambda: cli.usage_drain_command(nogg.WORKTREE_HOST, args),
                         nogg.require_usage_drain_authority):
                with self.assertRaises(RuntimeError) as caught:
                    call()
                self.assertEqual(str(caught.exception), expected)
            store.assert_not_called()

    def test_restricted_sync_refusal_matches_delegate(self):
        expected = ("token-usage sync/import needs trusted operator or orchestrator authority; session "
                    "sf-lead-test runs profile 'restricted', so remote sync is refused (its usage is still "
                    "collected locally by host supervision)")
        for call in (nogg.require_usage_sync_authority,
                     lambda: cli.require_usage_sync_authority(nogg.WORKTREE_HOST)):
            with self.assertRaises(RuntimeError) as caught:
                call()
            self.assertEqual(str(caught.exception), expected)

    def test_trusted_lead_can_sync(self):
        self.record['profile'] = 'trusted'
        self.assertEqual(nogg.require_usage_sync_authority(), self.record['name'])

    def test_fenced_orchestrator_is_rejected_before_sync(self):
        self.record['role'] = 'orchestrator'
        with mock.patch.object(nogg, '_in_initial_userns', return_value=False):
            with self.assertRaisesRegex(RuntimeError, 'refusing remote usage operations'):
                nogg.require_usage_sync_authority()


if __name__ == '__main__':
    unittest.main()
