"""Console source boundaries and late-bound CLI delegates."""
import os
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import console_api_evidence as evidence
import console_sources_cli as sources


class ConsoleSourcesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        (cls.root / '.nogging').mkdir()
        (cls.root / '.nogging/config.json').write_text('{}')
        with patch.dict(os.environ, NOGGING_ROOT=tmp.name):
            cls.cli = SourceFileLoader('nogg_console_sources_test', str(HERE.parent / 'nogg')).load_module()
        cls.host = cls.cli.WORKTREE_HOST

    def test_classifier_delegates_with_one_query_per_answer(self):
        record = {'name': 'worker', 'state': 'idle'}
        detail = {'state': 'running', 'source': 'live'}
        for classify in (self.cli.console_session_classifier(), sources.console_session_classifier(self.host)):
            with patch.object(self.cli, 'tmux_sessions', return_value={'worker'}) as query, \
                    patch.object(self.cli, 'classify_session_detail', return_value=detail) as inspect:
                self.assertEqual(classify(record), detail)
                self.assertEqual(classify(record), detail)
                query.assert_called_once_with()
                inspect.assert_called_with(record, {'worker'})
                inspect.side_effect = RuntimeError('bad record')
                self.assertEqual(classify(record), {'state': 'idle', 'source': 'record'})

    def test_plan_commit_delegate_checks_develop_before_log(self):
        sha = 'a' * 40
        for lookup in (self.cli.console_ticket_plan_commit,
                       lambda name: sources.console_ticket_plan_commit(self.host, name)):
            with patch.object(subprocess, 'run') as run:
                self.assertIsNone(lookup('../invalid'))
                run.assert_not_called()
                run.return_value = subprocess.CompletedProcess([], 1)
                self.assertIsNone(lookup('some-change'))
                self.assertEqual(run.call_count, 1)
                self.assertEqual(run.call_args.args[0][-1], 'develop:openspec/changes/some-change/tasks.md')
                run.return_value = subprocess.CompletedProcess([], 0, sha + '\n')
                self.assertEqual(lookup('some-change'), sha)
                self.assertEqual(run.call_args.args[0][-3:], ['develop', '--', 'openspec/changes/some-change'])
                self.assertEqual(run.call_args.kwargs['env']['GIT_OPTIONAL_LOCKS'], '0')
                run.return_value.stdout = 'invalid'
                self.assertIsNone(lookup('some-change'))

    def test_ticket_sources_read_only_and_silent_bd_is_unavailable(self):
        import console_api_tickets as tickets
        from types import SimpleNamespace
        args = SimpleNamespace(session_entry=str), [], SimpleNamespace(scrub_secrets=str), object()
        with patch.dict(self.cli.CFG, beads_command='bd --quiet'), patch.object(self.cli, 'secret_values', return_value=[]):
            for src in (self.cli.console_ticket_sources(*args), sources.console_ticket_sources(self.host, *args)):
                with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, '[]')) as run:
                    self.assertEqual(src.beads(), [])
                    self.assertEqual(src.ready(), [])
                    self.assertEqual(src.ticket_comments('SPEC-abc'), [])
                    for call in run.call_args_list:
                        self.assertEqual(call.args[0][:4], ['bd', '--quiet', '--readonly', '--sandbox'])
                        self.assertEqual(call.kwargs['cwd'], self.host.ORCHESTRATOR_HOME)
                        self.assertEqual(call.kwargs['env']['BEADS_DOLT_AUTO_START'], '0')
                        self.assertEqual(call.kwargs['env']['DOLT_DISABLE_EVENT_FLUSH'], '1')
                        self.assertEqual(call.kwargs['stdin'], subprocess.DEVNULL)
                    run.return_value.stdout = ''
                    with self.assertRaises(tickets.BeadsUnavailable):
                        tickets.build_graph(src.beads(), src.ready())
                    run.return_value.returncode = 1
                    with self.assertRaises(tickets.BeadsUnavailable):
                        src.beads()

    def test_cache_delegate_tracks_checkout(self):
        args = evidence, object(), 'github.com'
        with patch.dict(os.environ, XDG_CACHE_HOME=str(self.root)):
            first = self.cli.console_pr_cache(*args)
            with patch.object(self.cli, 'ORCHESTRATOR_HOME', self.root / 'other'):
                second = self.cli.console_pr_cache(*args)
                self.assertEqual(second, sources.console_pr_cache(self.host, *args))
        self.assertNotEqual(first.folder, second.folder)
        self.assertEqual(second.folder.parent, self.root / 'nogging/console-pr')
        self.assertFalse(second.folder.exists())

    def test_view_delegate_and_noninteractive_call(self):
        with patch.object(self.cli, 'tool_on_path', return_value=True), patch.object(subprocess, 'run') as run:
            run.return_value = subprocess.CompletedProcess([], 0, '{"state":"OPEN"}')
            result = self.cli.console_gh_pr_view(23, 7)
            self.assertEqual(result, {'state': 'OPEN'})
            self.assertEqual(result, sources.console_gh_pr_view(self.host, 23, 7))
            args, kwargs = run.call_args
            self.assertEqual(args[0], ['gh', 'pr', 'view', '23', '--json', 'url,state,isDraft,statusCheckRollup'])
            self.assertEqual(kwargs['cwd'], self.host.ORCHESTRATOR_HOME)
            self.assertEqual(kwargs['timeout'], 7)
            self.assertEqual(kwargs['stdin'], subprocess.DEVNULL)
            for name in ('GH_PROMPT_DISABLED', 'GH_NO_UPDATE_NOTIFIER'):
                self.assertEqual(kwargs['env'][name], '1')

    def test_failed_view_refuses_even_valid_output(self):
        with patch.object(self.cli, 'tool_on_path', return_value=True), patch.object(subprocess, 'run') as run:
            run.return_value = subprocess.CompletedProcess([], 1, '{}')
            with self.assertRaisesRegex(RuntimeError, 'gh pr view failed'):
                self.cli.console_gh_pr_view(1, 2)

    def test_missing_gh_never_spawns(self):
        with patch.object(self.cli, 'tool_on_path', return_value=False), patch.object(subprocess, 'run') as run:
            with self.assertRaisesRegex(RuntimeError, 'gh is not installed'):
                self.cli.console_gh_pr_view(1, 2)
            run.assert_not_called()

    def test_signing_read_leaves_no_state_or_process(self):
        with tempfile.TemporaryDirectory() as home, patch.object(self.cli, 'ORCHESTRATOR_HOME', Path(home)):
            with patch.object(subprocess, 'Popen', side_effect=AssertionError('unexpected process')):
                read = sources.console_automation_signing(self.host, create=False)
                self.assertEqual(read, self.cli.console_automation_signing(create=False))
                self.assertIsNone(read['key'])
                self.assertEqual(list(Path(home).iterdir()), [])
            (Path(home) / '.nogging/state').mkdir(parents=True)
            written = self.cli.console_automation_signing(create=True)
            self.assertIsNotNone(written['key'])
            self.assertTrue(sources.console_automation_signing(self.host, create=False) == written)

    def test_missing_reader_named(self):
        missing = ModuleNotFoundError(name='console_sources_cli')
        with patch.object(self.cli, '_lib_import', side_effect=missing):
            with self.assertRaisesRegex(RuntimeError, 'scripts/lib/console_sources_cli.py'):
                self.cli.console_gh_pr_view(1, 2)


if __name__ == '__main__':
    unittest.main()
