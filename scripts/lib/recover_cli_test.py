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
from types import SimpleNamespace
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

    def scan_fixture(self, issues=(), owners=None):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        commits = {issue['id']: ('0123456789abcdef', 'work', 1) for issue in issues}
        fixture = patch.multiple(
            self.cli,
            ROOT=root,
            LOCKS=root,
            ORCHESTRATOR_LOCKS=root,
            planning_locks=lambda: root,
            orchestrator_local_lock_note=lambda: None,
            beads=lambda: issues,
            resolve_ref=lambda name: 'base',
            bead_owners=lambda: owners or {},
            commit_tokens_with_subject=lambda rng: commits,
            branch_commit_tokens=lambda: set(commits),
            mapping=lambda issue: (None, None),
            materialize_journals=lambda: {},
            changes=lambda root: [],
            materialized_change_state=lambda names: (set(), set()),
            validate=lambda fallback_ref: (None, None, [], None),
            recorded_worktree_lines=lambda: ([], []),
            worktree_integrity_diagnostics=lambda: ([], []),
            run=lambda *args, **kwargs: SimpleNamespace(stdout='', returncode=0),
            git_dir=lambda: None,
            read_last_success=lambda: {},
            FAILURE_RECORD=root / 'failure',
            SKIP_RECORD=root / 'skip',
            orchestrator_state_path=lambda: root / 'state',
            orchestrator_live_session=lambda: None,
        )
        fixture.start()
        self.addCleanup(fixture.stop)
        return root

    def test_committed_claim_is_limbo_and_resumable(self):
        self.scan_fixture([{'id': 'SPEC-a', 'status': 'in_progress'}])
        sections, attention = self.cli.recover_scan()
        self.assertEqual(sections, [
            ('Committed but not closed', [
                'LIMBO: SPEC-a committed in 0123456789ab "work" but status=in_progress']),
            ('Claimed (in_progress) Beads', [
                'SPEC-a [resumable] task=- assignee=- updated age unknown ago']),
        ])
        self.assertEqual(attention, ['LIMBO SPEC-a', 'resumable SPEC-a'])

    def test_live_owner_keeps_both_commit_reports_quiet(self):
        note = 'owned by session other'
        self.scan_fixture([{'id': 'SPEC-a', 'status': 'in_progress'}],
                          {'SPEC-a': (note, True)})
        sections, attention = self.cli.recover_scan()
        self.assertEqual(len(sections), 2)
        for _, lines in sections:
            self.assertIn(note, lines[0])
        self.assertEqual(attention, [])
        self.assertEqual(self.report(self.cli.recover)[0], 0)

    def test_diagnostic_sections_and_attention_order(self):
        root = self.scan_fixture()
        (root / 'sync.lock').write_text('invalid')
        (root / '.nogging/state/sessions').mkdir(parents=True)
        session = dict(name='lead', bead_id='SPEC-b', role='lead', state='running')
        with patch.multiple(
            self.cli,
            orchestrator_local_lock_note=lambda: 'local',
            materialize_journals=lambda: {'demo': {}},
            validate=lambda fallback_ref: (None, None, ['SPEC-c maps missing task'], None),
            recorded_worktree_lines=lambda: (['missing checkout'], ['missing']),
            worktree_integrity_diagnostics=lambda: (['dirty checkout'], ['dirty']),
            tmux_sessions=lambda: set(),
            session_records=lambda: [(None, session)],
            run=lambda *args, **kwargs: SimpleNamespace(stdout=' M file\n', returncode=0),
            read_last_success=lambda: {'at': 'then', 'branch': 'develop'},
            humanize_age=lambda at: '2h',
            orchestrator_live_session=lambda: True,
            orchestrator_status_document=lambda live_detail: {'detail': live_detail},
            orchestrator_status_module=lambda: SimpleNamespace(summary=lambda doc: str(doc)),
        ):
            sections, attention = self.cli.recover_scan()
        self.assertEqual(sections, [
            ('Locks', ['sync.lock: present but unreadable']),
            ('Notes', ['NOTE local']),
            ('Materialized but uncommitted', ['journal materialize-demo.json present']),
            ('Orphan Beads', ['SPEC-c maps missing task']),
            ('Worktrees', ['missing checkout', 'dirty checkout']),
            ('Crashed sessions', ['lead (bead SPEC-b, role lead): record running but tmux session gone']),
            ('Working tree', ['1 path(s) with uncommitted changes']),
            ('Last sync', ['last successful sync 2h ago on develop']),
            ('Orchestrator', ["{'detail': False}"]),
        ])
        self.assertEqual(attention, [
            'sync.lock unreadable', 'materialize journal for demo', 'orphan Bead',
            'missing', 'dirty', 'crashed session',
        ])

    def test_a_journal_names_an_epic_still_to_create_and_the_tasks(self):
        # beads-owned-status Decision 6: the materialize journal covers the change epic.
        self.scan_fixture()
        journals = {'demo': {'epic_planned': True, 'epic_created': None,
                             'tasks_planned': ['TASK-D-001'], 'tasks_created': []},
                    'made': {'epic_planned': True, 'epic_created': 'SPEC-e',
                             'tasks_planned': ['TASK-M-001'], 'tasks_created': ['TASK-M-001']}}
        with patch.multiple(self.cli, materialize_journals=lambda: journals):
            sections, _attention = self.cli.recover_scan()
        lines = dict(sections)['Materialized but uncommitted']
        self.assertIn("still needs the epic, a Bead: TASK-D-001", lines[0])
        self.assertIn("every planned task has a Bead", lines[1])

    def test_worktrees_lists_adopted_and_unrecorded_linked_worktrees(self):
        root = self.scan_fixture()
        state = root / '.nogging/state/worktrees'
        state.mkdir(parents=True)
        (state / 'plan--a--b.json').write_text(json.dumps(
            {'origin': 't3', 'kind': 'planning', 'branch': 'plan/a/b', 'path': '/w/.t3/worktrees/r/t3-1'}))
        listing = ('worktree /w/main\nbranch refs/heads/develop\n\n'
                   'worktree /w/.t3/worktrees/r/t3-1\nbranch refs/heads/plan/a/b\n\n'
                   'worktree /w/loose\nbranch refs/heads/t3/x\n')
        with patch.multiple(self.cli, WORKTREE_STATE=state, ORCHESTRATOR_HOME=root,
                            run=lambda *args, **kwargs: SimpleNamespace(
                                stdout=listing if args[:3] == ('git', 'worktree', 'list') else '', returncode=0)):
            sections, attention = self.cli.recover_scan()
        self.assertEqual(dict(sections)['Worktrees'], [
            'plan--a--b.json: adopted (t3) plan/a/b at /w/.t3/worktrees/r/t3-1',
            'NOTE: unrecorded worktree /w/loose on t3/x (git); adopt it with: ./scripts/nogg worktree adopt '
            '/w/loose (--plan <planning-id> <description> | --bead <id>)'])
        self.assertEqual(attention, [])

    def test_recover_names_the_planning_lock_owner(self):
        import datetime, socket
        root = self.scan_fixture()
        record = {'pid': os.getpid(), 'host': socket.gethostname(), 'owner_kind': 't3-thread', 'owner_id': 'A',
                  'checkout': '/work/w', 'created_at': datetime.datetime.now(datetime.timezone.utc).isoformat()}
        (root / 'planning.lock').write_text(json.dumps(record))
        with patch.dict(os.environ, T3CODE_THREAD_ID='B'):
            sections, attention = self.cli.recover_scan()
        lines = dict(sections)['Locks']
        self.assertIn('planning.lock owner: t3-thread A, checkout /work/w; release: its owner t3-thread A runs '
                      'nogg plan-end; anyone else may run nogg plan-end --force only once the lock is stale', lines)
        self.assertEqual(attention, [])
        with patch.dict(os.environ, T3CODE_THREAD_ID='A'):
            sections, _ = self.cli.recover_scan()
        self.assertIn('planning.lock owner: t3-thread A, checkout /work/w; release: nogg plan-end',
                      dict(sections)['Locks'])
        del record['owner_kind'], record['owner_id']
        (root / 'planning.lock').write_text(json.dumps(record))
        sections, attention = self.cli.recover_scan()
        self.assertIn('planning.lock owner: none -, checkout /work/w; release: nogg plan-end, then nogg plan-begin',
                      dict(sections)['Locks'])
        self.assertIn('planning.lock names no owner (run plan-end, then plan-begin)', attention)

    def test_missing_module_named(self):
        original = self.cli._lib_import

        def without_recover(*names):
            if 'recover_cli' in names:
                raise ModuleNotFoundError('recover_cli', name='recover_cli')
            return original(*names)

        self.cli._lib_import = without_recover
        with self.assertRaisesRegex(RuntimeError, 'scripts/lib/recover_cli.py is not installed'):
            self.cli.recover()


if __name__ == '__main__':
    unittest.main()
