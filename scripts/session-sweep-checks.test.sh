#!/usr/bin/env bash
# TASK-CSL-003: explicit `session sweep --checks`, cached fingerprints,
# `session checks-ack`, and doctor cache reuse without network calls.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import contextlib, io, json, pathlib, sys, tempfile, time
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest.mock import patch
m = SourceFileLoader('sweep_checks', str(pathlib.Path(sys.argv[1])/'scripts/nogg')).load_module()
def result(code=0, out=''): return SimpleNamespace(returncode=code, stdout=out)
HEAD = 'a'*40
def pr(*checks, head=HEAD, state='OPEN'):
    return [dict(number=7, url='https://example.invalid/pr/7', state=state,
                 headRefOid=head, statusCheckRollup=list(checks))]
def run_check(name, conclusion, run_id, status='COMPLETED'):
    return dict(name=name, workflowName='CI', status=status, conclusion=conclusion,
                detailsUrl=f'https://example.invalid/runs/{run_id}')
remote = {'rows': pr(run_check('test', 'SUCCESS', 1)), 'fail': False}
calls = []
def fake_run(*args, **kwargs):
    calls.append(args)
    if args[0] == 'gh':
        return result(1) if remote['fail'] else result(out=json.dumps(remote['rows']))
    if args[0] == 'git' and 'rev-parse' in args: return result(out=HEAD + '\n')
    return result(1)
with tempfile.TemporaryDirectory() as tmp:
    sdir = pathlib.Path(tmp)
    rec = dict(name='sf-lead-x', bead_id='B1', role='lead', working_dir=tmp)
    (sdir/'sf-lead-x.json').write_text(json.dumps(rec))
    patches = [patch.object(m, 'sessions_dir', return_value=sdir),
               patch.object(m, 'run', side_effect=fake_run),
               patch.object(m, '_session_worktree_branch', return_value='feature')]
    with contextlib.ExitStack() as stack:
        for p in patches: stack.enter_context(p)
        # The cache file is never mistaken for a session record.
        line = m.session_sweep_checks(rec)
        assert [r['name'] for _p, r in m.session_records()] == ['sf-lead-x']
        assert 'checks passing' in line and 'unchecked' in line, line
        # Read-only inspection: observing never acknowledges.
        m.session_sweep_checks(rec)
        assert 'ack' not in m._load_checks_cache('sf-lead-x')
        assert m._checks_summary(m._load_checks_cache('sf-lead-x'))[1], 'unacked needs attention'
        # An explicit ack clears the unchecked flag for that fingerprint.
        fp = m._load_checks_cache('sf-lead-x')['observation']['fingerprint']
        with contextlib.redirect_stdout(io.StringIO()):
            try: m.session_checks_ack('sf-lead-x', fingerprint='0'*16)
            except RuntimeError: pass
            else: raise AssertionError('mismatched fingerprint acknowledged')
            m.session_checks_ack('sf-lead-x', fingerprint=fp)
        text, attention = m._checks_summary(m._load_checks_cache('sf-lead-x'))
        assert 'acknowledged' in text and not attention, text
        # The observation carries what a pull request decision needs.
        remote['rows'] = [dict(pr(run_check('test', 'SUCCESS', 1))[0], mergeable='CONFLICTING', additions=12, deletions=3)]
        m.session_sweep_checks(rec)
        obs = m._load_checks_cache('sf-lead-x')['observation']
        assert (obs['mergeable'], obs['additions'], obs['deletions']) == ('CONFLICTING', 12, 3), obs
        # A new failing CI run (new run id) appears unchecked again.
        remote['rows'] = pr(run_check('test', 'FAILURE', 2))
        line = m.session_sweep_checks(rec)
        assert 'checks failing' in line and 'unchecked' in line and 'failed=test' in line, line
        # A re-run that fails again is a new run, hence a new fingerprint.
        fp_fail = m._load_checks_cache('sf-lead-x')['observation']['fingerprint']
        remote['rows'] = pr(run_check('test', 'FAILURE', 3))
        m.session_sweep_checks(rec)
        assert m._load_checks_cache('sf-lead-x')['observation']['fingerprint'] != fp_fail
        # The previous acknowledgement is preserved, but does not cover it.
        assert m._load_checks_cache('sf-lead-x')['ack']['fingerprint'] == fp
        # Pending and status-context entries are classified, never passing.
        remote['rows'] = pr(run_check('test', None, 4, status='IN_PROGRESS'), dict(context='legacy', state='PENDING'))
        assert 'checks pending' in m.session_sweep_checks(rec)
        remote['rows'] = pr(dict(context='legacy', state='ERROR'))
        assert 'checks failing' in m.session_sweep_checks(rec)
        # TASK-ORF-006: a valid empty rollup says no checks were reported, never a pass or a running check;
        # a check that appears later replaces it, and a skipped check is not a failure.
        remote['rows'] = pr()
        line = m.session_sweep_checks(rec)
        assert 'no checks reported' in line and 'unverified' in line and 'passing' not in line, line
        assert m._load_checks_cache('sf-lead-x')['observation']['status'] == 'pending'
        remote['rows'] = pr(run_check('test', None, 6, status='QUEUED'))
        line = m.session_sweep_checks(rec)
        assert 'pending=test' in line and 'no checks reported' not in line, line
        remote['rows'] = pr(run_check('test', 'SKIPPED', 7))
        line = m.session_sweep_checks(rec)
        assert 'checks passing' in line and 'no checks reported' not in line, line
        remote['rows'] = pr()
        m.session_sweep_checks(rec)
        remote['fail'] = True
        line = m.session_sweep_checks(rec)
        assert line.startswith('checks unknown') and 'no checks reported' not in line, line
        remote['fail'] = False
        # Network errors and undecodable output never imply success.
        remote['fail'] = True
        line = m.session_sweep_checks(rec)
        assert line.startswith('checks unknown') and 'passing' not in line, line
        with contextlib.redirect_stdout(io.StringIO()):
            try: m.session_checks_ack('sf-lead-x')
            except RuntimeError: pass
            else: raise AssertionError('unknown observation acknowledged')
        remote['fail'] = False
        for rows in ('broken', {}, [dict(state='OPEN', headRefOid=HEAD)], pr()+pr()):
            remote['rows'] = rows
            if rows == 'broken':
                with patch.object(m, 'run', side_effect=lambda *a, **k: result(out='not json') if a[0]=='gh' else fake_run(*a)):
                    assert m.session_sweep_checks(rec).startswith('checks unknown')
            else:
                assert m.session_sweep_checks(rec).startswith('checks unknown'), rows
        remote['rows'] = []
        assert m.session_sweep_checks(rec).startswith('checks no-pr')
        # Doctor reuse: cached summaries without any remote call.
        remote['rows'] = pr(run_check('test', 'FAILURE', 5))
        m.session_sweep_checks(rec)
        calls.clear()
        cache = m._load_checks_cache('sf-lead-x')
        text, attention = m._checks_summary(cache)
        assert 'checks failing' in text and attention and not calls
        stale = time.time() + m._checks_stale_seconds() + 120
        text, attention = m._checks_summary(cache, now_ts=stale)
        assert 'stale' in text and attention, text
        text, attention = m._checks_summary({})
        assert text.startswith('checks unknown') and attention
    # The doctor note path reads only the cache (no gh in its source).
    import inspect
    assert 'gh' not in inspect.getsource(m._checks_summary)
    src = inspect.getsource(m.doctor_module_cli().doctor)   # doctor lives in scripts/lib/doctor_cli.py
    assert 'h._checks_summary(h._load_checks_cache(' in src and 'session_sweep_checks' not in src
# The newest run of each check decides (TASK-SWF-003): committed rollup fixtures.
fixdir = pathlib.Path(sys.argv[1])/'scripts/fixtures/check-rollups'
def fixture(name): return json.loads((fixdir/f'{name}.json').read_text())
def observed(name, **kw):
    with patch.object(m, 'run', side_effect=lambda *a, **k: result(out=json.dumps(pr(*fixture(name)))) if a[0]=='gh' else fake_run(*a)):
        return m._observe_checks('feature')
for name, status, failed, pending in [
        ('superseded-failure', 'passing', [], []), ('newer-failure', 'failing', ['test'], []),
        ('shared-commit', 'passing', [], []), ('tie', 'failing', ['test'], []),
        ('pending-newer', 'pending', [], ['test']), ('no-time', 'failing', ['test'], []),
        ('status-context', 'passing', [], []), ('two-workflows', 'failing', ['test'], [])]:
    obs = observed(name)
    assert (obs['status'], obs['failed'], obs['pending']) == (status, failed, pending), (name, obs)
assert observed('superseded-failure')['total'] == 2
assert observed('malformed')['status'] == 'unknown'
# A superseded run no longer changes the fingerprint; a newer run does.
base = fixture('superseded-failure')
older = dict(base[0], detailsUrl='https://example.invalid/runs/0', startedAt='2026-10-31T07:00:00Z')
def fp(rollup):
    with patch.object(m, 'run', side_effect=lambda *a, **k: result(out=json.dumps(pr(*rollup))) if a[0]=='gh' else fake_run(*a)):
        return m._observe_checks('feature')['fingerprint']
assert fp(base) == fp([older] + base)
assert fp(base) != fp(base + [dict(base[1], detailsUrl='https://example.invalid/runs/3', startedAt='2026-10-31T09:00:00Z')])
# The merged-branch resolution reads the same reduction.
def pr_state(name):
    rows = [dict(state='MERGED', headRefOid=HEAD, statusCheckRollup=name if isinstance(name, list) else fixture(name))]
    with patch.object(m, 'run', side_effect=lambda *a, **k: result(out=json.dumps(rows)) if a[0]=='gh' else fake_run(*a)):
        return m._pr_state_for_branch('feature')
for name, expected in [('superseded-failure', 'MERGED'), ('newer-failure', 'CHECKS_UNRESOLVED'),
                       ('pending-newer', 'CHECKS_UNRESOLVED'), ('tie', 'CHECKS_UNRESOLVED'),
                       ('shared-commit', 'MERGED'), ('malformed', None)]:
    assert pr_state(name) == expected, (name, pr_state(name))
print('Sweep checks fingerprint, acknowledgement, unknown and doctor cache regressions passed')
PY
# TASK-LCF-002 (SPEC-p8wi): a verified replacement pull request on the rebased head, with a
# temporary origin, a stale same-name ref and a stub provider.
python3 - "$root" <<'PY'
import contextlib, io, json, os, pathlib, subprocess, sys, tempfile
from datetime import datetime, timedelta, timezone
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest.mock import patch
m = SourceFileLoader('lcf_replacement', str(pathlib.Path(sys.argv[1])/'scripts/nogg')).load_module()
d = m.dispatch_module()
env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
env.update(GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@example.invalid', GIT_COMMITTER_NAME='t',
           GIT_COMMITTER_EMAIL='t@example.invalid')
def git(*args, cwd):
    return subprocess.run(['git', '-C', str(cwd), *args], check=True, capture_output=True, text=True, env=env).stdout.strip()
def commit(cwd, text):
    (cwd/'nav.txt').write_text(text); git('add', 'nav.txt', cwd=cwd)
    git('commit', '-qm', f'feat: {text} [SPEC-p8wi]', cwd=cwd)
    return git('rev-parse', 'HEAD', cwd=cwd)
remote, calls = {}, []
real_run = m.run
def fake_run(*args, **kwargs):
    if args[0] != 'gh':
        return real_run(*args, **kwargs)
    calls.append(args)
    if remote.get('fail'):
        return SimpleNamespace(returncode=1, stdout='')
    key = ('view', args[3]) if args[2] == 'view' else ('list', args[args.index('--head') + 1])
    return SimpleNamespace(returncode=0, stdout=json.dumps(remote.get(key, [] if key[0] == 'list' else None)))
def pr(number, head, branch, state='OPEN', conclusion='SUCCESS', **fields):
    row = dict(number=number, url=f'https://github.com/o/r/pull/{number}', state=state, headRefOid=head,
               headRefName=branch, baseRefName='develop', isCrossRepository=False, mergeable='MERGEABLE',
               title='feat(console): navigation [SPEC-p8wi]', additions=5, deletions=1,
               statusCheckRollup=[dict(name='test', workflowName='CI', conclusion=conclusion,
                                       status='COMPLETED' if conclusion else 'IN_PROGRESS',
                                       detailsUrl=f'https://github.com/o/r/runs/{number}')])
    row.update(fields)
    return row
with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    origin, main, wt, sdir = tmp/'origin.git', tmp/'main', tmp/'wt', tmp/'sessions'
    sdir.mkdir()
    subprocess.run(['git', 'init', '-q', '--bare', '-b', 'develop', str(origin)], check=True, env=env)
    subprocess.run(['git', 'init', '-q', '-b', 'develop', str(main)], check=True, env=env)
    (main/'README').write_text('x'); git('add', 'README', cwd=main); git('commit', '-qm', 'init', cwd=main)
    git('remote', 'add', 'origin', str(origin), cwd=main); git('push', '-q', '-u', 'origin', 'develop', cwd=main)
    git('worktree', 'add', '-q', '--track', '-b', 'feat/nav', str(wt), 'origin/develop', cwd=main)
    old = commit(wt, 'one'); git('push', '-q', 'origin', 'feat/nav', cwd=wt)
    git('reset', '-q', '--hard', 'origin/develop', cwd=wt)
    head = commit(wt, 'two'); git('push', '-q', 'origin', 'HEAD:feat/nav-v2', cwd=wt)
    rec = dict(name='sf-lead-p8wi', bead_id='SPEC-p8wi', role='lead', agent='claude', state='running',
               launch_prompt='autonomous', kickoff_sent_at='2026-12-12T15:00:00Z',
               started_at='2026-12-12T15:00:00Z', working_dir=str(wt))
    (sdir/'sf-lead-p8wi.json').write_text(json.dumps(rec))
    events = sdir/'sf-lead-p8wi.events.jsonl'
    def signal(kind, reason):
        with events.open('a') as fh:
            fh.write(json.dumps(dict(schema=2, timestamp=datetime.now(timezone.utc).isoformat(), session=rec['name'],
                                     event=kind, source='session-signal', excerpt=reason)) + '\n')
    signal('done', 'PR #600 open')
    signal('done', 'PR #602 open, CI green (supersedes #600)')
    signal('done', 'PR #602 open, CI green (supersedes #600)')
    detail = dict(state='idle', excerpt=None, pane='', until=None, source=None, at=None)
    patches = [patch.object(m, 'sessions_dir', return_value=sdir), patch.object(m, 'run', side_effect=fake_run),
               patch.object(m, 'session_events_path', return_value=events),
               patch.object(m, '_session_checkout', return_value=str(wt)),
               patch.object(m, 'classify_session_detail', return_value=detail)]
    def cache(): return m._load_checks_cache(rec['name'])
    def age(seconds):
        stored = cache()
        stored['observation']['observed_at'] = (datetime.now(timezone.utc) - timedelta(seconds=seconds)).isoformat()
        m._write_checks_cache(rec['name'], stored)
    def gather(dry_run=False):
        calls.clear()
        return m._dispatch_evidence(rec, {rec['name']}, None, set(), dry_run)
    def passes(fact, count=3):
        memory, moment, seen = {}, datetime(2026, 12, 12, 17, 0, tzinfo=timezone.utc), []
        policy = d.policy_from({'enabled': True})
        fact = dict(fact, session=rec['name'], role='lead', agent='claude', bead='SPEC-p8wi', nudgeable=True)
        for _ in range(count):
            actions, memory = d.decide([fact], memory, policy, moment)
            for action in actions: d.record(memory, action, moment)
            seen += actions; moment += timedelta(seconds=d.SETTLE_SECONDS + 1)
        return seen
    def nudges(actions): return [a['text'] for a in actions if a['type'] == 'nudge']
    def lookups(): return [c[1:4] for c in calls]
    with contextlib.ExitStack() as stack:
        for p in patches: stack.enter_context(p)
        # The stale same-name ref is the closed original's; the old lookup searched it.
        remote[('list', 'feat/nav')] = [pr(600, old, 'feat/nav', state='CLOSED')]
        remote[('view', '602')] = pr(602, head, 'feat/nav-v2')
        assert git('rev-parse', 'origin/feat/nav', cwd=wt) == old
        fact = gather()
        assert lookups() == [('pr', 'view', '602')], calls
        checks = fact['checks']
        assert (checks['pr_number'], checks['status'], checks['delivery']) == (602, 'passing', {'pr': 602, 'head': head})
        assert fact['gaps'] == [], fact['gaps']
        actions = passes(fact)
        assert not nudges(actions), nudges(actions)
        assert {a['item']['kind'] for a in actions if a['type'] == 'queue'} == {'ready_for_review'}, actions
        assert all(a['item']['pr'] == 602 and 'gh pr view 602' in a['item']['next'] for a in actions if a['type'] == 'queue')
        # Repeated passes within the interval spend no provider call and stay clean.
        fact = gather()
        assert not calls and fact['gaps'] == [] and fact['checks']['pr_number'] == 602, calls
        # Dry run: no call and no write, even when due.
        age(600); before = m._checks_cache_path(rec['name']).read_text()
        gather(dry_run=True)
        assert not calls and m._checks_cache_path(rec['name']).read_text() == before
        # Red: the CI nudge names the replacement, never unpushed work.
        remote[('view', '602')] = pr(602, head, 'feat/nav-v2', conclusion='FAILURE')
        fact = gather()
        assert fact['checks']['status'] == 'failing' and fact['gaps'] == []
        texts = nudges(passes(fact))
        assert texts and all('PR #602' in t and 'unpushed' not in t for t in texts), texts
        # Pending: no nudge.
        age(600); remote[('view', '602')] = pr(602, head, 'feat/nav-v2', conclusion=None)
        fact = gather()
        assert fact['checks']['status'] == 'pending' and not nudges(passes(fact))
        # Unavailable: uncertainty, and the proven local gap stays.
        age(600); remote['fail'] = True
        fact = gather()
        assert fact['checks']['status'] == 'unknown' and fact['gaps'] == ['unpushed'], fact
        remote['fail'] = False
        # Untrustworthy candidates are refused and keep the gap.
        for row, words in ((pr(602, head, 'feat/nav-v2', baseRefName='main'), 'target develop'),
                           (pr(602, head, 'feat/nav-v2', isCrossRepository=True), 'fork'),
                           (pr(602, old, 'feat/nav'), 'current head'),
                           (pr(602, head, 'feat/nav-v2', title='fix: other [SPEC-zzzz]'), 'other work'),
                           (pr(602, head, 'feat/nav-v2', state='CLOSED'), 'closed')):
            age(600); remote[('view', '602')] = row
            fact = gather()
            assert fact['checks']['status'] == 'unknown' and words in fact['checks']['error'], (words, fact['checks'])
            assert fact['gaps'] == ['unpushed'], fact['gaps']
            assert any('unpushed commits' in t for t in nudges(passes(fact))), words
        # An acknowledgement of the old pull request never covers the replacement.
        age(600); remote[('view', '602')] = pr(602, head, 'feat/nav-v2')
        gather()
        stored = cache(); fp = stored['observation']['fingerprint']
        for ack in (dict(fingerprint=fp), dict(fingerprint=fp, pr_number=600)):
            stored['ack'] = ack; m._write_checks_cache(rec['name'], stored)
            assert 'unchecked' in m._checks_summary(cache())[0], ack
        with contextlib.redirect_stdout(io.StringIO()):
            m.session_checks_ack(rec['name'], fingerprint=fp)
        assert cache()['ack']['pr_number'] == 602 and 'acknowledged' in m._checks_summary(cache())[0]
        # `session sweep --checks` and the sweep read the same delivery.
        calls.clear()
        assert 'pr=#602' in m.session_sweep_checks(rec) and lookups() == [('pr', 'view', '602')]
        assert m._session_pr_state(rec) == 'OPEN'
        # Merged: final for this candidate and head, with no further call; the sweep sees it.
        age(600); remote[('view', '602')] = pr(602, head, 'feat/nav-v2', state='MERGED')
        fact = gather()
        assert fact['checks']['pr_state'] == 'MERGED' and fact['gaps'] == []
        age(99999)
        fact = gather()
        assert not calls and fact['checks']['pr_state'] == 'MERGED' and fact['gaps'] == []
        assert m._session_pr_state(rec) == 'MERGED'
        # A closed old pull request at the same head is no final answer for the replacement.
        stored = cache()
        stored['observation'] = dict(stored['observation'], pr_number=600, pr_state='CLOSED', candidate=None,
                                     branch='feat/nav')
        stored['observation'].pop('delivery'); m._write_checks_cache(rec['name'], stored)
        remote[('view', '602')] = pr(602, head, 'feat/nav-v2')
        fact = gather()
        assert lookups() == [('pr', 'view', '602')] and fact['checks']['pr_number'] == 602
        # A later blocker drops the hint and keeps the gap.
        signal('blocked', 'review needs a decision')
        fact = gather()
        assert fact['gaps'] == ['unpushed'] and not calls, (fact['gaps'], calls)
        signal('done', 'PR #602 open')
        # Later local work: the old CI result cannot certify the new head.
        newer = commit(wt, 'three')
        age(600); fact = gather()
        assert fact['head'] == newer and fact['gaps'] == ['unpushed'], fact['gaps']
        assert fact['checks']['status'] == 'unknown' and 'current head' in fact['checks']['error']
        git('reset', '-q', '--hard', head, cwd=wt)
        (wt/'dirt.txt').write_text('x')
        fact = gather()
        assert fact['gaps'] == ['dirty', 'unpushed'] and not calls, fact
        (wt/'dirt.txt').unlink()
        # The configured feature branch (`push -u`, the live cases): the normal path searches it.
        git('branch', '-q', '-u', 'origin/feat/nav-v2', cwd=wt)
        remote[('list', 'feat/nav-v2')] = [pr(602, head, 'feat/nav-v2')]
        age(600); fact = gather()
        assert [c[1:5] for c in calls] == [('pr', 'list', '--head', 'feat/nav-v2')], calls
        assert fact['gaps'] == [] and fact['checks']['pr_number'] == 602 and 'delivery' not in fact['checks']
        assert fact['checks']['local_head'] == head
        assert m._session_pr_state(rec) == 'OPEN'
print('Replacement pull request delivery regressions passed')
PY
